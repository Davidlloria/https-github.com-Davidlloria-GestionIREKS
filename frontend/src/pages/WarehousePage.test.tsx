import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { apiGet, apiPost, apiPostForm } from '../api/http'
import { ProductTabs } from './ProductTabs'
import type { Product } from './productData'
import { WarehousePage } from './WarehousePage'
import { root } from './warehouseData'

vi.mock('../api/http', async (orig) => ({
  ...(await orig<typeof import('../api/http')>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPostForm: vi.fn(),
}))
const item = { article: 'A', id: 3, lot: 'L', expiry: '2026-10-01', day: '2026-02-02', units: 3, doc: '123' }
const data = {
  stock: [item],
  moves: [item, { ...item, id: 4, units: -5, day: '2025-08-31' }, { ...item, id: 5, units: -2 }],
  today: '2026-09-30',
  minimum: 1,
  options: [],
  products: { A: { ref: '123', name: 'Producto A', weight: 2 } },
}
function setup() {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path === root + 'locations'
      ? [
          { id: 'D', name: 'Otro' },
          { id: 'I', name: 'IGSA' },
        ]
      : data,
  )
  const open = vi.fn()
  render(<WarehousePage openProduct={open} />)
  return open
}
it('abre el artículo de IGSA y filtra caducidades por lote', async () => {
  const open = setup()
  fireEvent.doubleClick(await screen.findByRole('button', { name: 'Producto A' }))
  expect(open).toHaveBeenCalledWith({ article: 'A', code: '123', year: 2026, stockLocation: 'I' })
  expect(apiGet).toHaveBeenCalledWith(root + 'ledger', { scope: 'I' })
  fireEvent.click(screen.getByText('Caducidades'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ZZZ' } })
  expect(screen.getByText(/Sin resultados/)).toBeInTheDocument()
})
it('incluye el cero explícito y exige confirmar los ajustes', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByText('Inventarios'))
  vi.mocked(apiPost).mockResolvedValue([{}])
  fireEvent.change(screen.getByLabelText('Conteo Producto A L'), { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preparar ajustes' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Aplicar ajustes' })).toBeDisabled())
  expect(apiPost).toHaveBeenCalledWith(
    root + 'prepare?scope=I',
    expect.objectContaining({
      rows: [{ article: 'A', lot: 'L', expiry: item.expiry, count: 0, expected: 3 }],
    }),
  )
  expect(apiPost).toHaveBeenCalledTimes(1)
})

it('comparte la fila de filtros y mantiene iconos y nombres en modo compacto', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByRole('button', { name: 'Entradas' }))
  const line = screen.getByRole('searchbox').parentElement
  for (const name of ['Filtros', 'Abrir producto', 'Nueva manual', 'Editar manual', 'Anular manual']) {
    const button = screen.getByRole('button', { name })
    expect(button.parentElement).toBe(line)
    expect(button.querySelector('svg')).toBeInTheDocument()
    expect(button).toHaveAttribute('title', name)
  }
})

it('filtra las salidas por ejercicio e intervalo de meses y mantiene totales absolutos', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByText('Salidas'))
  expect(screen.getByText('-2,00')).toBeInTheDocument()
  expect(screen.queryByText('-5,00')).toBeNull()
  expect(document.querySelector('tfoot')).toHaveTextContent('4,00')
  fireEvent.change(screen.getByLabelText('Mes desde'), { target: { value: '3' } })
  expect(screen.getByText(/Sin resultados/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Todos los años'), { target: { value: '' } })
  expect(screen.getByText('-5,00')).toBeInTheDocument()
})
it('ordena las recepciones y abre el detalle del producto correcto tras ordenar', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  vi.mocked(apiGet)
    .mockResolvedValueOnce({
      year: 2026,
      years: [2026],
      rows: ['B', 'A'].map((articulo_id) => ({
        articulo_id,
        referencia: articulo_id,
        descripcion: articulo_id,
        monthly_quantities: Array(12).fill(1),
        total_quantity: 12,
        total_kg: 24,
        order_count: 2,
        last_order_date: '2026-12-01',
      })),
    })
    .mockResolvedValueOnce([])
  fireEvent.click(screen.getByText('Informes'))
  const modal = await screen.findByRole('dialog')
  await waitFor(() => expect(modal).toHaveTextContent('2 productos'))
  expect(modal).toHaveTextContent('IGSA')
  expect(modal.querySelector('tfoot')?.children[0].children[15]).toHaveTextContent('4,00')
  fireEvent.click(modal.querySelectorAll('thead button')[1])
  const first = modal.querySelector('tbody tr')!
  expect(first.children[1]).toHaveTextContent('A')
  fireEvent.click(first)
  await waitFor(() => expect(apiGet).toHaveBeenCalledWith(root + 'monthly', { scope: 'I', article: 'A' }))
})

it('abre Stock de Productos en el almacén de origen aunque exista IGSA', async () => {
  vi.mocked(apiGet).mockResolvedValueOnce({
    rows: [],
    options: [
      { value: 'I', label: 'IGSA' },
      { value: 'D', label: 'Otro', lots: [['Lote origen', 3, null]] },
    ],
  })
  render(
    <ProductTabs
      tab={4}
      p={{ id: 1, articulo_envase_peso_total: 2 } as Product}
      stockLocation="D"
      save={vi.fn()}
      waitForSaves={vi.fn()}
      blocked={false}
      attachments={{}}
      attach={vi.fn()}
    />,
  )
  expect(await screen.findByText('Lote origen')).toBeInTheDocument()
  expect(screen.getByLabelText('Almacén')).toHaveValue('D')
})
it('revisa un archivo sin aplicar ajustes y distingue los registros sin conteo', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  expect(screen.getByText(/1 en riesgo/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Caducidades'))
  expect(screen.getByText(/0 caducados/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Inventarios'))
  fireEvent.click(screen.getByText('Revisión histórica'))
  vi.mocked(apiPostForm).mockResolvedValueOnce([
    { row: 4, delta: -2 },
    { row: null, delta: null },
  ])
  fireEvent.change(screen.getByLabelText('Revisar inventario'), {
    target: { files: [new File([''], 'prueba.xlsx')] },
  })
  expect(await screen.findByText('INVENTARIO')).toBeInTheDocument()
  expect(screen.getByText('-2,00')).toHaveClass('negative')
  expect(screen.getByText('Almacén', { selector: 'td' }).closest('tr')).toHaveAttribute(
    'data-pending',
    'true',
  )
  expect(screen.getByText(/1 pendientes o excluidas/)).toBeInTheDocument()
  expect(apiPostForm).toHaveBeenCalledWith(root + 'read?scope=I&cutoff=2026-09-30', expect.any(FormData))
})
it('exporta el historial completo del almacén con el nombre elegido', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByText('Inventarios'))
  vi.mocked(apiGet)
    .mockResolvedValueOnce([{ inventario_id: 'INV-1' }])
    .mockResolvedValueOnce([])
  fireEvent.click(screen.getByText('Historial'))
  await screen.findByText('INV-1')
  fireEvent.change(screen.getByLabelText('Alcance de exportación'), { target: { value: 'all' } })
  fireEvent.change(screen.getByLabelText('Nombre del archivo Excel'), { target: { value: 'Resumen 1' } })
  vi.mocked(apiPost).mockResolvedValueOnce('Resumen 1.xlsx')
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await screen.findByText('Resumen 1.xlsx')
  expect(apiPost).toHaveBeenCalledWith(root + 'excel?scope=I&selected=&history=true&filename=Resumen%201')
})
