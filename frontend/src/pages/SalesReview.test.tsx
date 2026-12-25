import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { SalesReview } from './SalesReview'
import { apiPostForm } from '../api/http'
vi.mock('../api/http', () => ({ apiPostForm: vi.fn() }))
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const location = { file: 'tmp.xlsx', sheet: 'Ventas', row: 8 }
const row = {
  kind: 'venta',
  product: 'a',
  igsa: '12',
  ireks: '10',
  difference: '2',
  status: 'diferencia',
  locations: [location],
}
const data = {
  products: [row, { ...row, product: 'b', igsa: 0, ireks: 0, difference: 0, status: 'correcto' }],
  lots: [{ ...row, lot: 'B1', ireks: null, difference: null, status: 'fuente_incompleta' }],
  lines: [
    {
      source: 'igsa',
      product: 'a',
      kind: 'venta',
      reference: '445',
      description: 'A',
      lot: 'B1',
      quantity: 12,
      location,
      issue_codes: [],
    },
  ],
  issues: [{ code: 'periodo', message: 'Mes incorrecto', location }],
  references: { a: '123' },
  product_names: { a: 'Miel', b: 'Pan' },
}
function start() {
  render(<SalesReview year={2026} month={11} back={vi.fn()} />)
  const compare = screen.getByText('Comparar documentos')
  expect(compare).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/Excel IGSA/), { target: { files: [new File(['a'], 'mes.xlsx')] } })
  fireEvent.click(compare)
}
it('compares only selected files, filters, sorts and shows the original source', async () => {
  vi.mocked(apiPostForm).mockResolvedValueOnce(data)
  start()
  const table = await screen.findByRole('table')
  const [url, form] = vi.mocked(apiPostForm).mock.calls[0]
  expect(url).toContain('year=2026&month=11')
  expect([...form.keys()]).toEqual(['workbook'])
  fireEvent.click(within(table).getByText('IGSA'))
  expect(table.querySelector('tbody tr')).toHaveTextContent('Pan')
  fireEvent.click(screen.getByLabelText('Solo diferencias'))
  expect(within(screen.getByRole('table')).queryByText('Pan')).toBeNull()
  fireEvent.contextMenu(within(screen.getByRole('table')).getByText('Miel'))
  fireEvent.click(document.querySelector('.ir-menu')!)
  expect(document.querySelector('.ir-info')).toHaveTextContent('mes.xlsx · Ventas · fila 8')
  fireEvent.click(screen.getByText(/Lotes ·/))
  expect(screen.getByRole('table')).toHaveTextContent('Fuente incompleta')
  expect(screen.getByRole('table')).not.toHaveTextContent('0,00')
  fireEvent.click(screen.getByText(/Revisar periodo/))
  expect(screen.getByRole('table')).toHaveTextContent('Mes incorrecto')
  fireEvent.click(screen.getByText(/Líneas ·/))
  expect(screen.getByRole('table')).toHaveTextContent('B1')
  fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '10' } })
  expect(screen.queryByRole('table')).toBeNull()
})
it('clears stale comparisons on file removal or failed analysis', async () => {
  vi.mocked(apiPostForm).mockResolvedValueOnce(data).mockRejectedValueOnce(new Error('Error de lectura'))
  start()
  await screen.findByRole('table')
  fireEvent.change(screen.getByLabelText('PDF ventas'), { target: { files: [new File(['b'], 'ventas.pdf')] } })
  expect(screen.queryByRole('table')).toBeNull()
  fireEvent.click(screen.getByLabelText('Quitar PDF ventas'))
  fireEvent.click(screen.getByText('Comparar documentos'))
  await screen.findByRole('alert')
  expect(screen.queryByRole('table')).toBeNull()
})
