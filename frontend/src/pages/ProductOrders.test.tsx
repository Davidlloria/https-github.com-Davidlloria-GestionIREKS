import { expect, it, vi, afterEach } from 'vitest'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import { forecast, type OrderRow } from './productForecast'
import { ProductOrders } from './ProductOrders'
import type { Product } from './productData'
const row = (day: string, units: number): OrderRow => ({ day, units, warehouse: 'i', number: '123', notes: '1' })
afterEach(cleanup)
it('usa los días naturales del trimestre cerrado y mantiene la previsión al consultar otro año', () => {
  const date = new Date(2026, 11, 22)
  const rows = [
    row('2026-09-01', 18),
    row('2026-10-30', 30),
    row('2026-11-30', 30),
    row('2026-12-01', 12),
    row('2025-12-01', 9),
  ]
  expect(forecast(rows, 2026, 7, date)).toMatchObject({
    total: 90,
    prior: 9,
    average: 78 / 11,
    span: 91,
    estimate: 6,
  })
  expect(forecast(rows, 2025, 14, date)).toMatchObject({ total: 9, estimate: 12 })
})
it('cruza de año, redondea hacia arriba y omite los meses futuros', () => {
  const rows = [row('2025-10-01', 14), row('2026-01-10', 18)]
  const result = forecast(rows, 2026, 7, new Date(2026, 0, 11))
  expect(result).toMatchObject({ values: [18], average: null, span: 92, estimate: 2 })
  expect(forecast([row('2024-02-29', 20)], 2024, 7, new Date(2024, 3, 8)).span).toBe(91)
})
vi.mock('../api/http', () => ({
  apiGet: async () => ({
    orders: [
      { day: '2024-04-01', number: 'A', warehouse: 'i', notes: 'AA, BB', units: 5 },
      { day: '2024-02-01', number: 'B', warehouse: 'b', notes: 'CC', units: 14 },
    ],
    options: [
      { value: '', label: 'Todos' },
      { value: 'b', label: 'Otro' },
      { value: 'i', label: 'IGSA (Distribuidor)' },
    ],
  }),
}))
it('selecciona IGSA y mantiene el distribuidor y fechas al cambiar de vista', async () => {
  render(<ProductOrders p={{ articulo_id: 'prod' } as Product} />)
  const select = (await screen.findByLabelText('Distribuidor')) as HTMLSelectElement
  expect(select.value).toBe('i')
  fireEvent.click(screen.getByText('Todo el histórico'))
  expect(screen.getByText('AA, BB')).toBeTruthy()
  expect(screen.getAllByText('5,00')).toHaveLength(2)
  expect(screen.queryByText('B')).toBeNull()
  fireEvent.change(select, { target: { value: 'b' } })
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2024-02-01' } })
  fireEvent.click(screen.getByText('Tendencia y previsión'))
  expect(screen.getByText('Histórico insuficiente')).toBeTruthy()
  expect(screen.queryByText('Ver pedidos')).toBeNull()
  fireEvent.change(screen.getByLabelText('Año'), { target: { value: '2024' } })
  expect(screen.getAllByText('14,00').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByText('Pedidos'))
  expect((screen.getByLabelText('Desde') as HTMLInputElement).value).toBe('2024-02-01')
  expect(screen.getByText('B')).toBeTruthy()
})

it('calcula el ritmo con los seis últimos pedidos y cinco intervalos, sin fechas futuras', () => {
  const rows = [
    row('2025-12-01', 100),
    ...[1, 3, 5, 7, 9, 11].map((n, i) => row('2026-01-' + String(n).padStart(2, '0'), i + 1)),
    row('2026-01-12', 300),
  ]
  expect(forecast(rows, 2025, 14, new Date(2026, 0, 11)).rhythm).toEqual({ count: 6, units: 3.5, interval: 2 })
})
it('necesita dos pedidos y mide días naturales entre años', () => {
  const rows = [row('2025-12-25', 18), row('2026-01-08', 26)]
  const now = new Date(2026, 0, 9)
  expect(forecast(rows.slice(1), 2026, 7, now).rhythm).toBeNull()
  expect(forecast(rows, 2026, 7, now).rhythm).toEqual({ count: 2, units: 22, interval: 14 })
})
