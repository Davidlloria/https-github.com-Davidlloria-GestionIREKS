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
it('navigates folders, filters, shows details and keeps Delete in the search box local', async () => {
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
  fireEvent.click(screen.getByLabelText('Detalles'))
  expect(screen.getByText('Ubicación')).toBeInTheDocument()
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

it('ajusta las carpetas, reserva espacio para detalles y recupera el ancho inicial', async () => {
  mount()
  const bar = await screen.findByRole('separator', { name: 'Ancho del panel de carpetas' })
  const width = () => bar.getAttribute('aria-valuenow')
  expect(width()).toBe('30')
  fireEvent.keyDown(bar, { key: 'ArrowRight' })
  expect(width()).toBe('32')
  fireEvent.keyDown(bar, { key: 'End' })
  expect(width()).toBe('55')
  fireEvent.click(screen.getByLabelText('Detalles'))
  expect(width()).toBe('40')
  fireEvent.click(screen.getByLabelText('Detalles'))
  expect(width()).toBe('55')
  fireEvent.doubleClick(bar)
  expect(width()).toBe('30')
})
