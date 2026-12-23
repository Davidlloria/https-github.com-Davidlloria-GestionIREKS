import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SalesPage } from './SalesPage'
import { getSalesAnnualSummary } from '../api/sales'

vi.mock('../api/sales', () => ({
  listSalesAnnualYears: vi.fn(async () => ({ items: [{ year: 2026, label: '2026' }] })),
  listSalesAnnualClients: vi.fn(async () => ({ items: [{ id: 'IGSA-CLIENTE-HISTORICO', name: 'IGSA', code: '690' }] })),
  listSalesAnnualManufacturers: vi.fn(async () => ({ items: [] })),
  listSalesAnnualFamilies: vi.fn(async () => ({ items: [] })),
  listSalesAnnualSubfamilies: vi.fn(async () => ({ items: [] })),
  getSalesAnnualSummary: vi.fn(async () => ({ source: 'ireks', year: 2026, month: 0, acumulado: false, total: 0, items: [] })),
}))

it('keeps the existing IGSA historical customer ID available in IREKS sales', async () => {
  render(<SalesPage />)
  const selector = await screen.findByLabelText('Cliente/Distribuidor')
  await waitFor(() => expect(selector).toBeEnabled())
  expect(screen.getByRole('option', { name: 'IGSA' })).toHaveValue('IGSA-CLIENTE-HISTORICO')
  fireEvent.change(selector, { target: { value: 'IGSA-CLIENTE-HISTORICO' } })
  await waitFor(() => expect(getSalesAnnualSummary).toHaveBeenCalledWith(expect.objectContaining({
    source: 'ireks', year: 2026, clienteId: 'IGSA-CLIENTE-HISTORICO',
  })))
})

afterEach(cleanup)
vi.mock('../api/http', () => ({ apiGet: vi.fn(async () => []) }))

it('opens the selected product with its sales year', async () => {
  const openProduct = vi.fn()
  vi.mocked(getSalesAnnualSummary).mockResolvedValue({
    source: 'ireks', year: 2026, month: 0, acumulado: false, total: 1,
    items: [{ articulo_id: 'p1', codigo: 'A1', nombre: 'Miel', fabricante_id: '', familia_id: '', subfamilia_id: '',
      kilos_prev: 10, sc_prev: 0, ventas_prev: 20, kilos_curr: 12, sc_curr: 0, ventas_curr: 24,
      delta_kg: 2, delta_kg_pct: 20, delta_ventas: 4, delta_ventas_pct: 20 }],
  })
  render(<SalesPage openProduct={openProduct} />)
  fireEvent.doubleClick(await screen.findByRole('cell', { name: 'Miel' }))
  expect(openProduct).toHaveBeenCalledWith({ article: 'p1', code: 'A1', year: 2026 })
})
