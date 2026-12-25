import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Tools } from './SalesOperations'
import { warningsOf } from './salesReport'
import { SalesWarnings } from './SalesWarnings'
import { Excel } from './SalesExcel'
import { apiPost, apiGet } from '../api/http'
import type { Filters } from './SalesPage'

vi.mock('../api/http', () => ({ apiPost: vi.fn(), apiGet: vi.fn() }))
vi.mock('../session', () => ({ useCan: () => () => true }))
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
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/save/sample', {
    name: 'test.xlsx',
    replace: true,
  })
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/open/sample/file', {})
})

it('prepares the full tables independently of the active filters and sends the chosen name', async () => {
  vi.mocked(apiPost)
    .mockResolvedValueOnce({ token: 'raw', folder: 'test', name: 'datos.xlsx' })
    .mockResolvedValueOnce('destino')
    .mockResolvedValueOnce({ path: 'destino/ventas.xlsx' })
  render(<Excel filters={filters} rows={[]} filterLabels="" back={vi.fn()} />)
  const name = await screen.findByDisplayValue('datos.xlsx')
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/tables', {})
  fireEvent.click(screen.getByText('Elegir'))
  await screen.findByDisplayValue('destino')
  fireEvent.change(name, { target: { value: 'ventas' } })
  fireEvent.click(screen.getByLabelText('Abrir al terminar'))
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await screen.findByText('Abrir carpeta')
  expect(apiPost).toHaveBeenCalledWith('/sales/workspace/excel/save/raw', { name: 'ventas', replace: false })
})

it('sorts warning rows numerically and copies only matching rows as Excel columns', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    const warnings = warningsOf(JSON.stringify(['Fila 12 - Ana - 001: =test', 'Fila 2 - Luis - 002: aviso']))
    expect(warningsOf('histórico')).toEqual(['histórico'])
    render(<SalesWarnings warnings={warnings} back={vi.fn()} />)
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Luis')
    fireEvent.click(screen.getByText(/Fila/))
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Ana')
    fireEvent.change(screen.getByLabelText('Buscar aviso'), { target: { value: 'ana' } })
    fireEvent.click(screen.getByText('Copiar para Excel'))
    await screen.findByText('Tabla copiada')
    expect(writeText).toHaveBeenCalledWith("Fila\tCliente\tCódigo\tIncidencia\r\n12\tAna\t001\t'=test")
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('filters history before selecting a warning and returns to the same operation type', async () => {
  vi.mocked(apiGet).mockResolvedValueOnce([]).mockResolvedValueOnce([
    { action: 'import', detail: 'Lote de prueba', warnings_json: '["Fila 3 - Ana - 002: sin producto"]' },
  ])
  render(<Tools filters={filters} refresh={vi.fn()} />)
  fireEvent.click(screen.getByText('Historial'))
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith('/sales/workspace/history?action=all'))
  fireEvent.change(screen.getByLabelText('Tipo de operación'), { target: { value: 'import' } })
  fireEvent.doubleClick(await screen.findByText('Lote de prueba'))
  expect(apiGet).toHaveBeenCalledWith('/sales/workspace/history?action=import')
  expect(screen.getByText('sin producto')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Historial'))
  expect(screen.getByLabelText('Tipo de operación')).toHaveValue('import')
})
