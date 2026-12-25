import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Excel } from './SalesExcel'
import { apiPost } from '../api/http'
import type { Filters } from './SalesPage'

vi.mock('../api/http', () => ({ apiPost: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
const filters: Filters = {
  source: 'ireks',
  year: 2026,
  month: 2,
  acumulado: true,
  cliente_id: '',
  producto_texto: '',
  fabricante_id: '',
  familia_id: '',
  subfamilia_id: '',
}
const row = {
  articulo_id: '1',
  codigo: '123',
  nombre: 'Miel',
  fabricante_id: '',
  familia_id: '',
  subfamilia_id: '',
  kilos_prev: 2,
  sc_prev: 1,
  ventas_prev: 20,
  kilos_curr: 4,
  sc_curr: 3,
  ventas_curr: 40,
  delta_kg: 2,
  delta_kg_pct: 100,
  delta_ventas: 20,
  delta_ventas_pct: 100,
}
const preview = {
  token: 'sample',
  folder: 'Carpeta',
  title: 'Ventas',
  subtitle: 'Mes',
  name: 'test.xlsx',
  headers: Array.from({ length: 12 }, (_, i) => 'H' + i),
  rows: [
    { kind: 'item', cells: ['123', 'Miel', 2, 1, 20, 4, 3, 40, 4, 133.33, 20, 100] },
    { kind: 'total', cells: ['', 'TOTAL GENERAL', 2, 1, 20, 4, 3, 40, 4, 133.33, 20, 100] },
  ],
}
it('previews monthly groups with free kilos and uses screen order when requested', async () => {
  vi.mocked(apiPost).mockResolvedValue(preview)
  render(<Excel filters={filters} rows={[row]} filterLabels="Todos" />)
  await screen.findByText('Miel')
  expect(apiPost).toHaveBeenCalledWith(
    '/sales/workspace/excel/preview',
    expect.objectContaining({ groups: ['Mes'], sort: 7, desc: true, subtotals: true }),
  )
  fireEvent.click(screen.getByText('Kg + S/C'))
  expect(screen.getByRole('table')).toHaveTextContent('7,00')
  fireEvent.click(screen.getByText('Listado en pantalla'))
  await screen.findByText('Miel')
  expect(apiPost).toHaveBeenLastCalledWith(
    '/sales/workspace/excel/preview',
    expect.objectContaining({ groups: [], screen: [['123', 'Miel', 2, 1, 20, 4, 3, 40, 2, 100, 20, 100]] }),
  )
})
it('requires explicit overwrite confirmation and opens only after saving', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.mocked(apiPost).mockImplementation(async (path, body) =>
    path.endsWith('preview')
      ? preview
      : path.includes('/save/')
        ? { exists: !(body as { replace: boolean }).replace, path: 'test.xlsx' }
        : true,
  )
  render(<Excel filters={{ ...filters, source: 'clientes' }} rows={[row]} filterLabels="Todos" />)
  await screen.findByText('Miel')
  expect(screen.getByLabelText('Cliente')).toBeDisabled()
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(apiPost).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await screen.findByText('Abrir carpeta')
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/save/sample', { name: 'test.xlsx', replace: true })
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/open/sample/file', {})
})
