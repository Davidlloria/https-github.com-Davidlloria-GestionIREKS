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

async function openImport(rights: number, contacts=1) {
  const account = {
    id: 1,
    name: 'Test',
    profile: 'Gestión',
    temporary: false,
    rights: [contacts, 1, 1, rights, 1, 1, 1, 1],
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

it('avisa de las empresas provisionales antes de importar contactos', async () => {
  await openImport(1,7)
  vi.mocked(apiPostForm).mockResolvedValueOnce({imported:2,errors:Array.from({length:12},(_,i)=>'Fila '+(i+2)+': Error de prueba '+i)})
  fireEvent.click(screen.getByText('Contactos'))
  const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.spyOn(window,'alert').mockImplementation(()=>{})
  const file=new File([''], 'contactos.csv')
  const choose=()=>fireEvent.change(screen.getByLabelText('Importar contactos'),{target:{files:[file]}})
  choose()
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('empresas provisionales'))
  expect(apiPostForm).not.toHaveBeenCalled()
  choose()
  await waitFor(()=>expect(apiPostForm).toHaveBeenCalledWith('/contacts/import/file',expect.any(FormData)))
  expect(vi.mocked(apiPostForm).mock.calls[0][1].get('confirmed')).toBe('true')
  expect(await screen.findByText('Importados · 2')).toBeVisible()
  expect(screen.getByText('Errores · 12')).toBeVisible()
  expect(screen.getByText('Error de prueba 11')).toBeVisible()
  expect(screen.getByText('13')).toBeVisible()
  fireEvent.click(screen.getByText('Cerrar'))
  expect(screen.queryByRole('dialog')).toBeNull()
})
