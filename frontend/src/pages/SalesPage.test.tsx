import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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
