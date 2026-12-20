import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, beforeEach } from 'vitest'
import { Billing } from './Billing'
import { apiGet, apiPut } from '../api/http'
vi.mock('../api/http', () => ({ apiGet: vi.fn(), apiPut: vi.fn() }))
const line = {
  item_id: 'l',
  articulo_codigo: 'A',
  articulo_descripcion: 'Muffin',
  articulo_lote: '123',
  articulo_caducidad: null,
  articulo_envase: 25,
  articulo_cantidad: 2,
  articulo_kilos: 50,
  precio_unitario: 3.2,
  rate: 3,
  year: 2025,
  dto_pct: 10,
  iva_pct: 0,
  total_linea: 144,
}
const header = {
  factura_fecha: '2026-01-01',
  factura_referencia: 'ABC',
  albaran_numero: '77',
  factura_numero: '22',
  total_factura: 144,
}
const bill = {
  lines: [line],
  header,
  version: 'v',
  token: 'preview',
  warnings: [],
  original: { header, lines: [line] },
  totals: { net: 144, total: 144, units: 2, kg: 50, tax: 0 },
}
beforeEach(() => {
  vi.clearAllMocks()
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = vi.fn()
  vi.mocked(apiGet).mockResolvedValue(bill)
  vi.mocked(apiPut).mockResolvedValue(bill)
})
it('solo permite consultar precios en lectura', async () => {
  render(<Billing id="f" edit={false} refresh={vi.fn()} />)
  expect(await screen.findByText(/Impacto neto/)).toBeTruthy()
  expect((screen.getByText('Editar línea') as HTMLButtonElement).disabled).toBe(true)
  expect(apiPut).not.toHaveBeenCalled()
})
it('recalcula kilos con el teclado y exige confirmación para aplicar la tarifa', async () => {
  const refresh = vi.fn()
  render(<Billing id="f" edit refresh={refresh} />)
  fireEvent.click(await screen.findByText('Editar línea'))
  fireEvent.click(screen.getByText('Teclado numérico'))
  fireEvent.click(screen.getByRole('button', { name: '3' }))
  expect((screen.getByLabelText('Kg facturados') as HTMLInputElement).value).toBe('75,00')
  await waitFor(() => expect((screen.getByText('Aplicar tarifa') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByText('Aplicar tarifa'))
  expect((screen.getByLabelText('Precio €/kg') as HTMLInputElement).value).toBe('3,00')
  await waitFor(() => expect((screen.getByText('Guardar cambios') as HTMLButtonElement).disabled).toBe(false))
  expect(refresh).not.toHaveBeenCalled()
  const ok = vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByText('Guardar cambios'))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(apiPut).toHaveBeenLastCalledWith(
    expect.stringMatching(/billing/),
    expect.objectContaining({
      version: 'v',
      confirm: 'preview',
      line: expect.objectContaining({ articulo_kilos: 75, precio_unitario: 3 }),
    }),
  )
  ok.mockRestore()
})
