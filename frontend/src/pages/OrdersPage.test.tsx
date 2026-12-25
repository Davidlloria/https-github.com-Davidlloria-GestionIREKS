import { it, vi, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { OrdersPage } from './OrdersPage'
import { loadDesk, type Desk, type Order } from './orderLedger'

const can = vi.hoisted(() => vi.fn(() => true))
vi.mock('../session', () => ({ useCan: () => can }))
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

it.each([
  [null, true, 'Sin albarán', true],
  [[], true, 'Sin líneas', true],
  [[''], true, 'Recibido', true],
  [['2026-12-11', '2026-12-09'], true, 'Recibido · 11/12/2026', true],
  [['2026-12-11', null], true, 'Confirmar recepción', false],
  [[null], false, 'Confirmar recepción', true],
] as const)('estado de recepción %j con permiso %s', async (dates, edit, label, disabled) => {
  can.mockReturnValue(edit)
  const order = {
    pedido_id: 'p', pedido_numero: '3446', almacen_id: 'x', almacen_nombre: 'IGSA',
    pedido_fecha: new Date().getFullYear() + '-01-01', total_kg: 10, semana: 1,
  } as Order
  const data = {
    warehouses: [{ value: 'x', label: 'IGSA' }], products: {}, lines: [], pending: {},
    cancelled: {}, invoices: [], billed: [], incidents: [], images: [],
    notes: dates ? [{ pedido_id: 'p', albaran_id: 'n', albaran_numero: '55', albaran_fecha: order.pedido_fecha }] : [],
    receipts: (dates ?? []).map((day, i) => ({
      pedido_id: 'p', albaran_id: 'n', albaran_numero: '55', item_id: String(i), articulo_id: 'a',
      articulo_cantidad: 1, units: 1, split: {}, recepcion_fisica_pendiente: day === null,
      fecha_recepcion_fisica: day ?? '',
    })),
  } as unknown as Desk
  vi.mocked(loadDesk).mockResolvedValue({ orders: [order], data })
  render(<OrdersPage />)
  const tab = await screen.findByRole('tab', { name: 'Albarán' })
  if (dates) {
    fireEvent.click(screen.getByRole('button', { name: 'Ver albarán 55' }))
  } else {
    expect(document.querySelector('.od-note-pending')?.textContent).toBe('Pendiente')
    fireEvent.click(tab)
  }
  expect(tab.getAttribute('aria-selected')).toBe('true')
  expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(disabled)
  can.mockReturnValue(true)
})

it('muestra el primer albarán, los adicionales y el estado de cada recepción', async () => {
  const order = {
    pedido_id: 'p', pedido_numero: '3446', almacen_id: 'x', almacen_nombre: 'IGSA',
    pedido_fecha: new Date().getFullYear() + '-01-01', total_kg: 10, semana: 1,
  } as Order
  const notes = ['2026090138', '2026090142', '2026090144'].map((number, i) => ({
    pedido_id: 'p', albaran_id: String(i), albaran_numero: number, albaran_fecha: '2026-12-0' + (i + 1),
  }))
  const data = {
    warehouses: [{ value: 'x', label: 'IGSA' }], products: {}, lines: [], pending: {},
    cancelled: {}, invoices: [], billed: [], incidents: [], images: [], notes,
    receipts: notes.map((n, i) => ({
      ...n, item_id: String(i), articulo_id: 'a', articulo_cantidad: 1, units: 1, split: {},
      recepcion_fisica_pendiente: i !== 0, fecha_recepcion_fisica: i ? '' : '2026-12-11',
    })),
  } as unknown as Desk
  vi.mocked(loadDesk).mockResolvedValue({ orders: [order], data })
  const { container } = render(<OrdersPage />)
  const link = await screen.findByRole('button', { name: 'Ver albarán 2026090138 y 2 más' })
  expect(link.textContent).toContain('+2')
  expect([...container.querySelectorAll('.od-fields > *')].map(e => e.firstChild?.textContent))
    .toEqual(['Semana','N.º albarán','N.º pedido','Fecha','Llegada estimada'])
  fireEvent.mouseEnter(link)
  const tip = screen.getByRole('tooltip')
  for (const note of notes) expect(tip.textContent).toContain(note.albaran_numero)
  expect(tip.textContent).toContain('Recibido · 11/12/2026')
  expect(tip.textContent).toContain('En tránsito')
  fireEvent.keyDown(link, { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.focus(link)
  expect(screen.getByRole('tooltip')).toBeTruthy()
  fireEvent.click(link)
  expect(screen.queryByRole('tooltip')).toBeNull()
  expect(screen.getByRole('tab', { name: 'Albarán' }).getAttribute('aria-selected')).toBe('true')
})
