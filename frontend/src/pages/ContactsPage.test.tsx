import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ContactsPage } from './ContactsPage'
import { listContacts, listContactCompanies, updateContact, createContact, deleteContact } from '../api/contacts'

const ana = {
  contacto_id: '1',
  contacto_codigo: 1,
  nombre: 'Ana',
  apellidos: 'Gil',
  cliente_id: 'a',
  cliente_nombre: 'Pan',
  nif: '',
  email: '',
  cargo: '',
  telefono: '123',
  created_at: null,
  updated_at: null,
}
vi.mock('../api/contacts', () => ({
  listContacts: vi.fn(async (_q: string, _id: string, _limit: number, offset: number) => ({
    items: [offset ? { ...ana, contacto_id: '2', nombre: 'José' } : ana],
    total: 2,
  })),
  listContactCompanies: vi.fn(async () => [{ cliente_id: 'a', nombre: 'Pan' }]),
  contactCourses: async (id: string) =>
    id === '1' ? [{ date: '2026-05-01', confirmed: true, name: 'Masas' }] : [],
  updateContact: vi.fn(),
  createContact: vi.fn(),
  deleteContact: vi.fn(),
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})
async function start() {
  const open = vi.fn()
  render(<ContactsPage openCustomer={open} onBusy={vi.fn()} />)
  await screen.findByText('Masas')
  return open
}
it('carga todas las páginas, filtra, cambia de contacto y abre la empresa', async () => {
  const open = await start()
  fireEvent.change(screen.getByLabelText('Buscar contacto'), { target: { value: 'ose' } })
  await screen.findByText('Sin cursos asociados')
  expect(screen.getByDisplayValue('José')).toBeTruthy()
  fireEvent.contextMenu(screen.getByText('José Gil'))
  fireEvent.click(screen.getByText('Abrir ficha del cliente'))
  expect(open).toHaveBeenCalledWith('a')
  fireEvent.click(screen.getByRole('button', { name: 'Empresa' }))
  fireEvent.click(screen.getByText('Ana Gil'))
  expect(screen.getByDisplayValue('Ana')).toBeTruthy()
})
it('agrupa las pulsaciones y conserva las ediciones durante el guardado', async () => {
  await start()
  let finish!: (value: typeof ana) => void
  vi.mocked(updateContact)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce({ ...ana, telefono: '345' })
  const tel = screen.getByLabelText('Teléfono')
  for (const value of ['3', '34']) fireEvent.change(tel, { target: { value } })
  await waitFor(() => expect(updateContact).toHaveBeenCalledWith('1', { telefono: '34' }))
  fireEvent.change(tel, { target: { value: '345' } })
  finish({ ...ana, telefono: '34' })
  await waitFor(() => expect(updateContact).toHaveBeenCalledWith('1', { telefono: '345' }))
  await screen.findByText('✓ Autoguardado')
  expect(updateContact).toHaveBeenCalledTimes(2)
  expect(screen.getByDisplayValue('345')).toBeTruthy()
})
it('mantiene el borrador si falla el guardado y permite reintentar', async () => {
  await start()
  vi.mocked(updateContact)
    .mockRejectedValueOnce(new Error('Fallo'))
    .mockResolvedValueOnce({ ...ana, cargo: 'Jefe' })
  fireEvent.change(screen.getByLabelText('Cargo'), { target: { value: 'Jefe' } })
  await screen.findByText('Fallo')
  expect(screen.getByDisplayValue('Jefe')).toBeTruthy()
  fireEvent.click(screen.getByText('Reintentar'))
  await screen.findByText('✓ Autoguardado')
})
it('exige nombre y empresa, crea explícitamente y confirma el borrado', async () => {
  await start()
  vi.mocked(createContact).mockResolvedValue({ ...ana, contacto_id: '3', nombre: 'Eva' })
  fireEvent.click(screen.getByText('Nuevo'))
  expect((screen.getByText('Crear contacto') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Eva' } })
  fireEvent.change(screen.getByLabelText('Empresa'), { target: { value: 'a' } })
  fireEvent.click(screen.getByText('Crear contacto'))
  await screen.findByText('Eva Gil')
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(screen.getByText('Eliminar'))
  expect(deleteContact).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Eliminar'))
  await waitFor(() => expect(screen.queryByText('Eva Gil')).toBeNull())
  expect(deleteContact).toHaveBeenCalledWith('3')
})

it('mantiene la primera selección implícita y la desplaza bajo la cabecera al invertir el orden', async () => {
  await start()
  const list = screen.getByText('Ana Gil').closest('.ct-scroll') as HTMLElement
  const tr = screen.getByText('Ana Gil').closest('tr')!
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 100))
  vi.spyOn(tr, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 190, 300, 30))
  fireEvent.click(screen.getByLabelText('Ordenar por Nombre'))
  expect(screen.getByLabelText('Nombre')).toHaveValue('Ana')
  expect(list.scrollTop).toBe(120)
  expect(list.querySelector('tbody tr')).toHaveTextContent('José')
  fireEvent.click(screen.getByText('José Gil'))
  fireEvent.click(screen.getByLabelText('Ordenar por Empresa'))
  expect(screen.getByLabelText('Nombre')).toHaveValue('José')
})

it('recupera la empresa actualizada y conserva pestaña, filtros y posición al volver', async () => {
  const props = { onBusy: vi.fn(), openCustomer: vi.fn() }
  const page = render(<ContactsPage {...props} />)
  await screen.findByText('Masas')
  fireEvent.change(screen.getByLabelText('Filtrar por empresa'), { target: { value: 'a' } })
  fireEvent.change(screen.getByLabelText('Buscar contacto'), { target: { value: 'gil' } })
  fireEvent.click(screen.getByText('José Gil'))
  fireEvent.click(screen.getByRole('button', { name: 'Empresa' }))
  const list = screen.getByText('José Gil').closest('.ct-scroll') as HTMLElement
  list.scrollTop = 55
  fireEvent.click(screen.getByText('Abrir ficha del cliente'))
  list.scrollTop = 0
  vi.mocked(listContactCompanies).mockResolvedValueOnce([{ cliente_id: 'a', nombre: 'Pan nuevo' }])
  vi.mocked(listContacts).mockResolvedValueOnce({
    items: [ana, { ...ana, contacto_id: '2', nombre: 'José' }].map((r) => ({ ...r, cliente_nombre: 'Pan nuevo' })),
    total: 2,
    limit: 1000,
    offset: 0,
  })
  page.rerender(<ContactsPage {...props} revision={1} />)
  await screen.findByText('Pan nuevo', { selector: 'strong' })
  expect(screen.getByLabelText('Filtrar por empresa')).toHaveDisplayValue('Pan nuevo')
  expect(screen.getByLabelText('Buscar contacto')).toHaveValue('gil')
  expect(screen.getByLabelText('Nombre')).toHaveValue('José')
  expect(list.scrollTop).toBe(55)
  expect(updateContact).not.toHaveBeenCalled()
})
