import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, it, expect, vi } from 'vitest'
import { InvoiceImport } from './InvoiceImport'
import { apiPostForm } from '../api/http'
import type { Order } from './orderLedger'
vi.mock('../api/http', () => ({ apiPostForm: vi.fn() }))
beforeEach(() => {
  vi.mocked(apiPostForm).mockReset()
})
const order = {
  pedido_id: 'p',
  pedido_fecha: '2026-05-04',
  almacen_nombre: 'IGSA',
  pedido_numero: '',
  semana: 19,
} as Order
function setup() {
  const done = vi.fn()
  const close = vi.fn()
  const { container } = render(<InvoiceImport order={order} close={close} done={done} />)
  fireEvent.change(container.querySelector('input')!, { target: { files: [new File(['test'], 'a.pdf')] } })
  fireEvent.click(screen.getByText('Vista previa'))
  return { done, close }
}
it('compara los lotes y requiere la aceptación para todo el archivo', async () => {
  const line = {
    vat: 0,
    pack: 25,
    code: 'A',
    name: 'Muffin',
    lot: '1',
    units: 2,
    kg: 50,
    price: 2,
    discount: 0,
    net: 100,
  }
  const metric = { status: 'ok', declared: 100, calculated: 100 }
  const invoice = {
    reference: 'IG-48',
    totals: { kg: { ...metric, declared: 50, calculated: 50 }, net: metric, total: metric, tax: 0 },
    number: '44',
    day: '2026-05-07',
    note: '777',
    existing: false,
    lines: [line],
  }
  vi.mocked(apiPostForm)
    .mockResolvedValueOnce({
      token: 'plan',
      invoices: [invoice, { ...invoice, number: '45', note: '778' }],
      checks: { '777': [{ ...line, dates: [], issue: 'Solo factura', delivered: 0, weight: null }], '778': null },
    })
    .mockResolvedValueOnce({ imported: 2 })
  const { done } = setup()
  expect(await screen.findByText('IG-48')).toBeTruthy()
  expect(screen.getByText('Env. kg')).toBeTruthy()
  expect(screen.getByText('IVA %')).toBeTruthy()
  fireEvent.click(screen.getByText('Diferencias · 1'))
  expect(screen.getByText('Solo factura')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Factura del archivo'), { target: { value: '1' } })
  expect(screen.getByText('Albarán por crear')).toBeTruthy()
  fireEvent.click(screen.getByText('Revisar importación'))
  const button = screen.getByText('Confirmar importación') as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(button)
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  const data = vi.mocked(apiPostForm).mock.calls.at(-1)![1]
  expect(data.get('confirm')).toBe('plan')
  expect(data.get('accept')).toBe('true')
})
it('bloquea un conflicto de pedido y permite cancelar', async () => {
  vi.mocked(apiPostForm).mockRejectedValueOnce(new Error(JSON.stringify({ detail: 'Albarán de otro pedido' })))
  const { done, close } = setup()
  await screen.findByText('Albarán de otro pedido')
  expect(screen.queryByText('Confirmar importación')).toBeNull()
  fireEvent.click(screen.getByText('Cancelar'))
  expect(close).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})

it('distingue el cero del dato ausente y bloquea todo el archivo', async () => {
  const line = {
    code: 'A',
    name: 'Muffin',
    lot: '101',
    units: 2,
    kg: 50,
    price: 2,
    discount: 0,
    net: 100,
    vat: 7,
    pack: 25,
  }
  const metric = { status: 'missing', declared: null, calculated: 100 }
  const invoice = {
    number: '12',
    day: '2026-10-01',
    note: '77',
    existing: false,
    lines: [line, { ...line, lot: '102', name: 'Mix' }],
    totals: { kg: metric, net: metric, total: { status: 'error', declared: 0, calculated: 214 }, tax: 14 },
  }
  vi.mocked(apiPostForm).mockResolvedValueOnce({ token: 't', invoices: [invoice], checks: { '77': [] } })
  const { done } = setup()
  expect((await screen.findByRole('alert')).textContent).toContain('Importación bloqueada')
  expect(screen.getByText('0,00 €')).toBeTruthy()
  expect(screen.getAllByText('Sin dato')).toHaveLength(2)
  fireEvent.click(screen.getByText('Mix'))
  expect(screen.getByText('Lote 102')).toBeTruthy()
  expect((screen.getByText('Revisar importación') as HTMLButtonElement).disabled).toBe(true)
  expect(done).not.toHaveBeenCalled()
})

it('muestra progreso indeterminado durante la lectura y lo retira tras un error', async () => {
  vi.mocked(apiPostForm).mockRejectedValueOnce(new Error('Archivo inválido'))
  setup()
  expect(screen.getByRole('progressbar').hasAttribute('value')).toBe(false)
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
})
