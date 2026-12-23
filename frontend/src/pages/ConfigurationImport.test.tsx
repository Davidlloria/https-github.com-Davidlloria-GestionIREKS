import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfigurationPage } from './ConfigurationPage'
import { Access } from '../session'
import { apiPostForm } from '../api/http'

vi.mock('../api/http', () => ({
  apiGet: async () => [],
  apiPostForm: vi.fn(async () => ({ imported: 2, errors: [] })),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function openImport(rights: number) {
  const account = {
    id: 1,
    name: 'Test',
    profile: 'Gestión',
    temporary: false,
    rights: [1, 1, 1, rights, 1, 1, 1, 1],
  }
  render(
    <Access.Provider value={{ account, logout: vi.fn(), change: vi.fn() }}>
      <ConfigurationPage onBack={vi.fn()} />
    </Access.Provider>,
  )
  fireEvent.click(await screen.findByText('Importación BD'))
}

it('confirma la importación de productos antes de enviar el archivo', async () => {
  await openImport(7)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  const input = screen.getByLabelText('Importar productos')
  const file = new File([''], 'catalogo.csv')
  const choose = () => fireEvent.change(input, { target: { files: [file] } })
  choose()
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('catalogo.csv'))
  expect(apiPostForm).not.toHaveBeenCalled()
  choose()
  await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining('2 importados')))
  expect(apiPostForm).toHaveBeenCalledTimes(1)
  expect(apiPostForm).toHaveBeenCalledWith('/ingredients/products/import/productos', expect.any(FormData))
  expect(vi.mocked(apiPostForm).mock.calls[0][1].get('file')).toBe(file)
})

it.each([3, 5])('exige alta y edición con permisos %i', async (rights) => {
  await openImport(rights)
  expect(screen.queryByLabelText('Importar productos')).toBeNull()
  expect(screen.getByText(/Necesitas permisos/)).toBeTruthy()
})
