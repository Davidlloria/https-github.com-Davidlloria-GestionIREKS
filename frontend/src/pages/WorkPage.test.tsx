import { afterEach, expect, it, vi } from 'vitest'
import { render, fireEvent, screen, cleanup, within, waitFor } from '@testing-library/react'
import { WorkPage } from './WorkPage'
import { apiGet, apiPost } from '../api/http'

vi.mock('../api/http', () => ({ apiGet: vi.fn(), apiPost: vi.fn() }))
const folder = { name: 'Visitas', folder: true, kind: 'Carpeta', size: 0, modified: 1 }
const file = { name: 'Informe.pdf', folder: false, kind: 'PDF', size: 2400, modified: 1 }
const root = { path: '', items: [folder, file], ancestors: [{ path: '', folders: ['Visitas'] }] }
function mount() {
  vi.mocked(apiGet).mockImplementation(async (_url, params) =>
    params?.path === 'Visitas'
      ? { path: 'Visitas', items: [], ancestors: [...root.ancestors, { path: 'Visitas', folders: [] }] }
      : root,
  )
  render(
    <div className="db-shell">
      <WorkPage active />
    </div>,
  )
}
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
it('navigates folders, filters, shows preview and keeps Delete in the search box local', async () => {
  mount()
  const first = await screen.findByRole('option', { name: /Visitas/ })
  fireEvent.doubleClick(first)
  await screen.findByText('Esta carpeta está vacía.')
  fireEvent.click(screen.getByLabelText('Atrás'))
  await screen.findByRole('option', { name: /Informe.pdf/ })
  fireEvent.click(screen.getByLabelText('Iconos'))
  const search = screen.getByLabelText('Filtrar esta carpeta')
  fireEvent.change(search, { target: { value: 'PDF' } })
  expect(screen.getAllByRole('option')).toHaveLength(1)
  fireEvent.click(screen.getByRole('option'))
  fireEvent.click(screen.getByLabelText('Vista previa'))
  expect(screen.getByRole('heading', { name: 'Vista previa' })).toBeInTheDocument()
  fireEvent.keyDown(search, { key: 'Delete' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(apiPost).not.toHaveBeenCalled()
})

it('requires confirmation before recycling and never sends a write on cancel', async () => {
  mount()
  const row = await screen.findByRole('option', { name: /Informe.pdf/ })
  fireEvent.click(row)
  fireEvent.keyDown(row, { key: 'Delete' })
  fireEvent.click(screen.getByText('Cancelar'))
  expect(apiPost).not.toHaveBeenCalled()
  fireEvent.contextMenu(row)
  fireEvent.click(
    within(document.querySelector('.wk-menu') as HTMLElement).getByRole('button', { name: 'Eliminar' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Enviar a la Papelera' }))
  await waitFor(() =>
    expect(apiPost).toHaveBeenCalledWith(
      '/work/action',
      expect.objectContaining({ action: 'recycle', path: 'Informe.pdf', confirmed: true }),
    ),
  )
})
it('asks again before changing an extension', async () => {
  mount()
  const row = await screen.findByRole('option', { name: /Informe.pdf/ })
  fireEvent.click(row)
  fireEvent.keyDown(row, { key: 'F2' })
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Informe.txt' } })
  fireEvent.click(screen.getByText('Guardar'))
  expect(apiPost).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Cambiar extensión'))
  await waitFor(() =>
    expect(apiPost).toHaveBeenCalledWith(
      '/work/action',
      expect.objectContaining({ action: 'rename', name: 'Informe.txt', confirmed: true }),
    ),
  )
})

it('ajusta las carpetas, reserva espacio para la vista previa y recupera el ancho inicial', async () => {
  mount()
  const bar = await screen.findByRole('separator', { name: 'Ancho del panel de carpetas' })
  const width = () => bar.getAttribute('aria-valuenow')
  expect(width()).toBe('30')
  fireEvent.keyDown(bar, { key: 'ArrowRight' })
  expect(width()).toBe('32')
  fireEvent.keyDown(bar, { key: 'End' })
  expect(width()).toBe('55')
  fireEvent.click(screen.getByLabelText('Vista previa'))
  expect(width()).toBe('40')
  fireEvent.click(screen.getByLabelText('Vista previa'))
  expect(width()).toBe('55')
  fireEvent.doubleClick(bar)
  expect(width()).toBe('30')
})

it('despliega y contrae sin navegar y permite redimensionar la vista previa', async () => {
  mount()
  fireEvent.click(await screen.findByLabelText('Desplegar Visitas'))
  await screen.findByText('Sin subcarpetas')
  fireEvent.click(screen.getByLabelText('Contraer Visitas'))
  expect(screen.queryByText('Sin subcarpetas')).toBeNull()
  expect(screen.getAllByRole('option')).toHaveLength(2)
  vi.mocked(apiGet).mockResolvedValueOnce({ kind: 'text', content: 'Prueba de lectura' })
  fireEvent.click(screen.getByRole('option', { name: /Informe/ }))
  fireEvent.click(screen.getByLabelText('Vista previa'))
  await screen.findByText('Prueba de lectura')
  const bar = screen.getByLabelText('Ancho de la vista previa')
  fireEvent.keyDown(bar, { key: 'ArrowLeft' })
  expect(bar.getAttribute('aria-valuenow')).toBe('32')
  expect(apiPost).not.toHaveBeenCalled()
})

it('navega por el PDF y permite saltar a una página', async () => {
  mount()
  fireEvent.click(await screen.findByRole('option', { name: /Informe/ }))
  vi.mocked(apiGet).mockResolvedValue({ kind: 'pdf', pages: 4, content: 'data:image/png;base64,AA==' })
  fireEvent.click(screen.getByLabelText('Vista previa'))
  fireEvent.click(await screen.findByLabelText('Página siguiente del PDF'))
  await waitFor(() =>
    expect(apiGet).toHaveBeenLastCalledWith('/work/preview', expect.objectContaining({ page: 2 })),
  )
  const input = screen.getByLabelText('Página del PDF')
  fireEvent.change(input, { target: { value: '4' } })
  fireEvent.submit(input.closest('form')!)
  await waitFor(() =>
    expect(apiGet).toHaveBeenLastCalledWith('/work/preview', expect.objectContaining({ page: 4 })),
  )
  expect(screen.getByLabelText('Página siguiente del PDF')).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Página anterior del PDF'))
  await waitFor(() =>
    expect(apiGet).toHaveBeenLastCalledWith('/work/preview', expect.objectContaining({ page: 3 })),
  )
})
it('selecciona hojas del libro', async () => {
  mount()
  fireEvent.click(await screen.findByRole('option', { name: /Informe/ }))
  const data = { kind: 'excel', sheets: ['Uno', 'Dos'] }
  vi.mocked(apiGet)
    .mockResolvedValueOnce({ ...data, rows: [['enero']] })
    .mockResolvedValueOnce({ ...data, rows: [['febrero']] })
  fireEvent.click(screen.getByLabelText('Vista previa'))
  await screen.findByText('enero')
  fireEvent.change(screen.getByLabelText('Hoja de Excel'), { target: { value: '1' } })
  await screen.findByText('febrero')
  expect(apiPost).not.toHaveBeenCalled()
})

it('amplía la página sin solicitar otra conversión y restablece el ancho', async () => {
  mount()
  fireEvent.click(await screen.findByRole('option', { name: /Informe/ }))
  vi.mocked(apiGet).mockResolvedValue({
    kind: 'pdf',
    pages: 2,
    sheets: ['Ventas', 'Resumen'],
    content: 'data:image/png;base64,AA==',
  })
  fireEvent.click(screen.getByLabelText('Vista previa'))
  const img = await screen.findByAltText('Informe.pdf')
  expect(screen.getByLabelText('Hoja de Excel')).toBeInTheDocument()
  const calls = vi.mocked(apiGet).mock.calls.length
  fireEvent.click(screen.getByLabelText('Ampliar zoom'))
  expect(img.style.width).toBe('125%')
  fireEvent.click(screen.getByLabelText('Ajustar al ancho'))
  expect(img.style.width).toBe('100%')
  fireEvent.click(screen.getByLabelText('Reducir zoom'))
  expect(img.style.width).toBe('75%')
  expect(apiGet).toHaveBeenCalledTimes(calls)
})

it('mantiene la cuadrícula y el zoom al cambiar de hoja sin paginación', async () => {
  mount()
  fireEvent.click(await screen.findByRole('option', { name: /Informe/ }))
  const grid = (text: string) => ({
    kind: 'excel',
    sheets: ['Uno', 'Dos'],
    grid: {
      widths: [120, 80],
      heights: [28],
      rows: [[{ text, style: { backgroundColor: '#123456' }, colspan: 2, rowspan: 1 }]],
    },
  })
  vi.mocked(apiGet).mockResolvedValueOnce(grid('Primera')).mockResolvedValueOnce(grid('Segunda'))
  fireEvent.click(screen.getByLabelText('Vista previa'))
  expect(await screen.findByText('Primera')).toHaveAttribute('colspan', '2')
  expect(screen.getByRole('columnheader', { name: 'B' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Página del PDF')).toBeNull()
  fireEvent.click(screen.getByLabelText('Ampliar zoom'))
  fireEvent.change(screen.getByLabelText('Hoja de Excel'), { target: { value: '1' } })
  await screen.findByText('Segunda')
  expect(screen.getByLabelText('Restablecer zoom')).toHaveTextContent('125%')
})
