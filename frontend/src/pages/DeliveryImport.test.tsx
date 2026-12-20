import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, it, expect, vi } from 'vitest'
import { DeliveryImport } from './DeliveryImport'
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
  const { container } = render(<DeliveryImport order={order} close={close} done={done} />)
  fireEvent.change(container.querySelector('input')!, { target: { files: [new File(['test'], 'a.pdf')] } })
  fireEvent.click(screen.getByText('Vista previa'))
  return { done, close }
}
it('filtra sin alterar totales y exige aceptación antes de importar', async () => {
  const row = { code: '123', name: 'Muffin', units: 2, kg: 50, notes: [], alternatives: [], state: 'ok' }
  vi.mocked(apiPostForm)
    .mockResolvedValueOnce({
      number: '44',
      day: '2026-05-07',
      target: '1234',
      lines: [row, { ...row, code: 'X', name: 'Mix', state: 'unknown', notes: ['Sin producto'] }],
      warnings: [],
      token: 'review',
    })
    .mockResolvedValueOnce({ number: '44', imported: 2 })
  const { done } = setup()
  fireEvent.click(await screen.findByText('Sin vincular · 1'))
  expect(screen.queryByText('Muffin')).toBeNull()
  expect(screen.getByText('100,00 kg')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Importar albarán' }))
  const button = screen.getByText('Confirmar importación') as HTMLButtonElement
  expect(button.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(button)
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  const data = vi.mocked(apiPostForm).mock.calls.at(-1)![1]
  expect(data.get('confirm')).toBe('review')
  expect(data.get('accept')).toBe('true')
})
it('bloquea una fecha anterior y permite cancelar', async () => {
  vi.mocked(apiPostForm).mockRejectedValueOnce(new Error(JSON.stringify({ detail: 'Fecha anterior' })))
  const { done, close } = setup()
  await screen.findByText('Fecha anterior')
  expect(screen.queryByText('Confirmar importación')).toBeNull()
  fireEvent.click(screen.getByText('Cancelar'))
  expect(close).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
})
