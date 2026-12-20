import { it, vi, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { OrdersPage } from './OrdersPage'
import { loadDesk, type Desk, type Order } from './orderLedger'

vi.mock('../session', () => ({ useCan: () => () => true }))
vi.mock('./orderLedger', async (original) => ({
  ...(await original<typeof import('./orderLedger')>()),
  loadDesk: vi.fn(),
}))

it('prioriza referencia corta y ordena por pedido y cantidad en pendientes e historial', async () => {
  const orders = ['20', '10', '2'].map((id, i) => ({
    pedido_id: id, pedido_numero: id, almacen_id: 'x', almacen_nombre: 'IGSA',
    pedido_fecha: new Date().getFullYear() + '-02-0' + (5 - i), total_kg: 10, semana: 5,
  })) as Order[]
  const data = {
    warehouses: [{ label: 'IGSA', value: 'x' }],
    products: { a: { name: 'A', code: 'LONG', short_code: 'REF', weight: 1 }, b: { name: 'B', code: 'FULL', weight: 1 } },
    lines: ['a', 'b'].map((articulo_id) => ({ pedido_id: '20', articulo_id, articulo_cantidad: 5 })),
    pending: { x: [
      { origin: '10', id: 'a', qty: 10000, documented: 0, pending: 10000 },
      { origin: '2', id: 'b', qty: 2, documented: 0, pending: 2 },
    ] },
    receipts: [{ pedido_id: '20', item_id: 'r', articulo_id: 'a', split: { '2': 10000, '10': 2 }, albaran_numero: '55' }],
    notes: [], cancelled: {}, invoices: [], billed: [], incidents: [], images: [],
  } as unknown as Desk
  vi.mocked(loadDesk).mockResolvedValue({ orders, data })
  render(<OrdersPage />)
  await screen.findByText('REF')
  expect(screen.getByText('FULL')).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Pendientes' }))
  function first(label: string) {
    const button = screen.getByText(label, { selector: 'th button' })
    fireEvent.click(button)
    return button.closest('table')!.tBodies[0].rows[0].textContent
  }
  expect(first('Origen')).toContain('FULL')
  expect(first('Uds.')).toContain('FULL')
  expect(screen.getByText('REF')).toBeTruthy()
  fireEvent.click(screen.getByText('Historial de asignaciones'))
  expect(first('Pedido relacionado')).toContain('Para 2')
  expect(first('Uds.')).toContain('Para 10')
})
