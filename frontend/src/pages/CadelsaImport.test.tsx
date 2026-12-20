import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { apiPostForm } from '../api/http'
import { CadelsaImport } from './CadelsaImport'
vi.mock('../api/http', () => ({ apiPostForm: vi.fn() }))
const post = vi.mocked(apiPostForm)
afterEach(() => {
  post.mockReset()
  vi.restoreAllMocks()
})
const row = {
  source: { code: '00000072', units: 2, description: 'Original', weight_kg: null },
  catalog_weight_kg: 12.5,
  article_id: 'a',
  reference: '27553',
  name: 'Muffin',
  issue: '',
}
const data = { client_id: 'c', source_ref: 'token', lines: [row] }
function setup() {
  const done = vi.fn()
  render(<CadelsaImport warehouses={[{ value: 'c', label: 'CADELSA LZA' }]} done={done} close={vi.fn()} />)
  return done
}
function choose(name = 'test.xlsx') {
  fireEvent.change(screen.getByLabelText('Documento'), { target: { files: [new File(['test'], name)] } })
  expect(screen.getByText('Vista previa')).toBeEnabled()
  fireEvent.submit(screen.getByRole('dialog'))
}
it('excluye incidencias del peso verificado y bloquea hasta volver a leer', async () => {
  post
    .mockResolvedValueOnce({
      ...data,
      lines: [row, { ...row, article_id: '', name: '', issue: 'Equivalencia ambigua' }],
    })
    .mockResolvedValueOnce(data)
  setup()
  choose()
  await screen.findByText('Equivalencia ambigua')
  expect(screen.getByText('Importar pedido')).toBeDisabled()
  fireEvent.click(screen.getByText('Solo incidencias'))
  expect(screen.queryByText('Muffin')).toBeNull()
  expect(screen.getByText('Original')).toBeVisible()
  expect(screen.getByText('Kg verificados')).toHaveTextContent('25,00')
  fireEvent.click(screen.getByText('Cambiar archivo'))
  expect(screen.getByText('Vista previa')).toBeDisabled()
  choose('nuevo.pdf')
  expect(await screen.findByText('Importar pedido')).toBeEnabled()
  expect(post).toHaveBeenCalledTimes(2)
})
it('usa el peso del documento o la ficha y confirma la fecha y el archivo revisados', async () => {
  post
    .mockResolvedValueOnce({ ...data, lines: [row, { ...row, source: { ...row.source, weight_kg: 10 } }] })
    .mockResolvedValueOnce('id')
  const done = setup()
  choose('a.pdf')
  await screen.findByText('Kg totales')
  expect(within(screen.getByRole('table')).getByText('45,00')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Fecha del pedido'), { target: { value: '2026-01-01' } })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByText('Importar pedido'))
  await waitFor(() => expect(done).toHaveBeenCalledWith('id', 'c'))
  const form = post.mock.calls[1][1] as FormData
  expect(form.get('day')).toBe('2026-01-01')
  expect(form.get('confirm')).toBe('token')
  expect(form.get('file')).toBe((post.mock.calls[0][1] as FormData).get('file'))
})
it('mantiene el peso desconocido pendiente sin bloquear un artículo válido', async () => {
  post.mockResolvedValueOnce({ ...data, lines: [{ ...row, catalog_weight_kg: null }] })
  setup()
  choose()
  expect(await screen.findByText('Peso pendiente')).toBeVisible()
  expect(screen.getByText('Importar pedido')).toBeEnabled()
})
it('muestra el rechazo de un archivo duplicado', async () => {
  post.mockRejectedValueOnce(new Error(JSON.stringify({ detail: 'Archivo duplicado' })))
  setup()
  choose()
  expect(await screen.findByRole('alert')).toHaveTextContent('Archivo duplicado')
  expect(screen.queryByText('Importar pedido')).toBeNull()
})
