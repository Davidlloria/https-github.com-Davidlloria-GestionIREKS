import { fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { ReceiptSplit } from './ReceiptSplit'
import { oldestFirst } from './receiptAllocation'
import type { Order, Receipt } from './orderLedger'
const candidates = [
  { pedido_id: 'b', numero: '2648', fecha: '2026-11-25', pendiente: 10 },
  { pedido_id: 'a', numero: '2645', fecha: '2026-11-04', pendiente: 4 },
  { pedido_id: 'c', numero: '2647', fecha: '2026-11-18', pendiente: 3 },
]
vi.mock('../api/http', () => ({
  apiGet: async () => ({
    units: 14,
    version: 2,
    fingerprint: 'test',
    candidates,
    allocations: { b: 10, a: 4 },
    excess: 0,
    reserved: {},
    history: [],
  }),
  apiPut: vi.fn(),
}))
it('respeta las reservas al priorizar pedidos por fecha', () => {
  expect(oldestFirst(candidates, 14, {})).toEqual({ a: 4, c: 3, b: 7 })
  expect(oldestFirst(candidates, 14, { b: 9 })).toEqual({ a: 4, c: 1, b: 9 })
})
it('bloquea el exceso y exige revisar antes de confirmar', async () => {
  const run = vi.fn()
  const order = { pedido_id: 'b', almacen_nombre: 'IGSA', pedido_numero: '2648', semana: 48 } as Order
  const line = {
    item_id: 'l',
    pedido_id: 'b',
    articulo_id: 'x',
    albaran_numero: 'AL',
    albaran_fecha: '2026-11-28',
    units: 14,
  } as Receipt
  render(
    <ReceiptSplit
      line={line}
      lines={[line]}
      order={order}
      orders={[order]}
      products={{}}
      select={vi.fn()}
      close={vi.fn()}
      run={run}
      busy={false}
      msg=""
    />,
  )
  const review = await screen.findByText('Revisar reparto')
  fireEvent.change(screen.getByLabelText(/Asignar al pedido 2647/), { target: { value: '2' } })
  expect(review).toBeDisabled()
  fireEvent.click(screen.getByText('Priorizar antiguos'))
  expect(screen.getByLabelText(/Asignar al pedido 2648/)).toHaveValue(7)
  fireEvent.click(review)
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Confirmar reparto'))
  expect(run).toHaveBeenCalledTimes(1)
})
