import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CustomersPage } from './CustomersPage'
import { createCustomer, deleteCustomer, generateCustomerListing, getCustomerDetail, listCustomers } from '../api/customers'

const catalogs = {
  provincias: [{ id: 'P1', label: 'Provincia 1', parent_id: '', code: 'PR1' }],
  islas: [{ id: 'I1', label: 'Isla Uno', parent_id: 'P1', code: 'IU' }],
  municipios: [{ id: 'M1', label: 'Municipio 1', parent_id: 'I1', code: 'MU1' }],
  codigos_postales: [{ id: 'P1:35001', label: '35001', parent_id: 'M1', code: '35001' }],
  localidades: [{ id: 'L1', label: 'Localidad 1', parent_id: 'M1', code: 'LOC1' }],
}

const baseCustomer = {
  cliente_id: 'C-1',
  cliente_codigo: 101,
  cliente_codigo_distribuidor: '00-A7',
  cliente_nombre_comercial: 'Cliente Uno',
  cliente_nombre_fiscal: 'Cliente Uno SL',
  cliente_nombre_interno: 'Interno Uno',
  cliente_abreviatura: 'C1',
  cliente_cif: 'B123',
  cliente_telefono: '928000000',
  cliente_email: 'cliente1@example.com',
  cliente_direccion: 'Calle 1',
  cliente_direccion_cp: '35001',
  cliente_direccion_localidad_id: 'L1',
  cliente_direccion_municipio_id: 'M1',
  cliente_direccion_provincia_id: 'P1',
  cliente_direccion_isla_id: 'I1',
  cliente_tipo: 'CAFETERIA',
  cliente_actividad: 'PANADERIA',
  cliente_prospeccion: false,
  distribuidor_id: 'DIST-1',
  activo: true,
}

let customerStore = [baseCustomer]
let nextCustomerCode = 102
const mocks = vi.hoisted(() => ({
  updateCustomerMock: vi.fn(),
}))

function buildListResponse() {
  return {
    items: customerStore.map((item) => ({ ...item })),
    total: customerStore.length,
    limit: 25,
    offset: 0,
  }
}

vi.mock('../api/customers', () => ({
  getCustomerAddressCatalogs: vi.fn(async () => catalogs),
  getCustomerDetail: vi.fn(async (customerId: string) => {
    const customer = customerStore.find((item) => item.cliente_id === customerId)
    return customer ? { ...customer } : null
  }),
  listCustomers: vi.fn(async () => buildListResponse()),
  createCustomer: vi.fn(async (payload: Record<string, unknown>) => {
    const created = {
      ...baseCustomer,
      cliente_id: `C-${customerStore.length + 1}`,
      cliente_codigo: nextCustomerCode++,
      ...payload,
    }
    customerStore = [...customerStore, created]
    return { ...created }
  }),
  updateCustomer: mocks.updateCustomerMock.mockImplementation(async (customerId: string, payload: Record<string, unknown>) => {
    customerStore = customerStore.map((item) => (item.cliente_id === customerId ? { ...item, ...payload } : item))
    const customer = customerStore.find((item) => item.cliente_id === customerId)
    return customer ? { ...customer } : baseCustomer
  }),
  deleteCustomer: vi.fn(async (customerId: string) => {
    customerStore = customerStore.filter((item) => item.cliente_id !== customerId)
  }),
  generateCustomerListing: vi.fn(async () => ({
    status: 'ready',
    message: 'Generado con ChatGPT.',
    title: 'Listado de clientes activos',
    headers: ['Cod.', 'Nombre comercial'],
    rows: [['101', 'Cliente Uno']],
    source: 'ChatGPT',
    used_ai: true,
  })),
}))

vi.mock('../api/contacts', () => ({
  listContacts: vi.fn(async () => ({
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
  })),
}))

vi.mock('../api/http', () => ({
  apiGet: vi.fn(async (path: string) => {
    if (path.endsWith('/monthly')) return [{ year: 2026, month: 2, kg: 15 }]
    if (path.endsWith('/years')) return { items: [{ year: 2026 }] }
    if (path === '/recipes') return { items: [{ nombre: 'Pan integral', codigo_receta: 'R01', version: '1' }], total: 1 }
    return { items: [{ codigo: 'P01', nombre: 'Malta', kg_prev: 20, kg_curr: 15, unidades_curr: 1, euros_curr: 40, euros_prev: 10 }] }
  }),
}))

describe('CustomersPage CRUD', () => {
  it('shows purchases, recipes and classification without saving when browsing', async () => {
    const writes = mocks.updateCustomerMock.mock.calls.length
    const { unmount } = render(<CustomersPage />)
    try {
      expect(await screen.findByText('Malta', {}, { timeout: 3000 })).toBeInTheDocument()
      expect(screen.getByText('1,00 uds.')).toBeInTheDocument()
      expect(screen.getByText('15,00 kg')).toBeInTheDocument()
      expect(screen.getByText('00-A7')).toBeInTheDocument()
      expect(screen.getByLabelText('Código del distribuidor')).toHaveValue('00-A7')
      expect(screen.queryByText('Prospección')).not.toBeInTheDocument()
      expect(within(screen.getByLabelText('Tipo de cliente')).getAllByRole('option').map(item => item.textContent)).toEqual(['Directo', 'Indirecto'])
      fireEvent.click(screen.getByText(/Ampliar/))
      expect(screen.getByText(/Restaurar/)).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(screen.getByText(/Restaurar/))
      fireEvent.click(screen.getByRole('button', { name: 'Comparar' }))
      fireEvent.click(screen.getByText('Diferencia'))
      expect(screen.getByText('Diferencia').closest('th')).toHaveAttribute('aria-sort','descending')
      fireEvent.click(screen.getByRole('button', {name:'kg'}))
      expect(screen.getByText('-5,00 kg')).toHaveClass('purchase-loss')
      expect(screen.queryByText('Siguiente')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Gráfico' }))
      fireEvent.click(await screen.findByLabelText('Detalle de Feb 2026'))
      expect(screen.getByLabelText('Mes de compras')).toHaveValue('2')
      fireEvent.click(await screen.findByText('Kg ↓'))
      expect(screen.getByText('Kg ↑')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('tab', { name: 'Recetas' }))
      expect(await screen.findByText('Pan integral')).toBeInTheDocument()
      expect(screen.getByLabelText('Abrev. pedido')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /OTROS/ })).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('Clasificación del listado'), { target: { value: 'HOTEL' } })
      expect(screen.getByText('0 visibles')).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText('Limpiar busqueda'))
      expect(await screen.findByDisplayValue('Cliente Uno')).toBeInTheDocument()
      expect(mocks.updateCustomerMock.mock.calls).toHaveLength(writes)
    } finally {
      unmount()
    }
  })

  it('separates distributors across pages and keeps counter-sale customers accessible without writing data', async () => {
    const savedStore = customerStore
    const distributor = { ...baseCustomer, cliente_id: 'IGSA', cliente_codigo: 690, cliente_nombre_comercial: 'IGSA', cliente_tipo: '  DISTRIBUIDOR  ' }
    const counterNames = ['Contado CADELSA / IGSA', 'Contado IGSA TNF', 'Contado IGSA LPA']
    customerStore = [distributor, ...Array.from({ length: 24 }, (_, i) => ({
      ...baseCustomer, cliente_id: `NORMAL-${i}`, cliente_codigo: i + 1, cliente_codigo_distribuidor: String(i + 1),
      cliente_nombre_comercial: `Cliente normal ${i}`, cliente_tipo: 'directo',
    })), ...counterNames.map((name, i) => ({
      ...baseCustomer, cliente_id: `CONTADO-${i}`, cliente_codigo: 500 + i, cliente_codigo_distribuidor: '',
      cliente_nombre_comercial: name, cliente_tipo: 'indirecto',
    }))]
    vi.mocked(listCustomers)
      .mockResolvedValueOnce({ ...buildListResponse(), items: customerStore.slice(0, 25) })
      .mockResolvedValueOnce({ ...buildListResponse(), items: customerStore.slice(25), offset: 25 })
    const writesBefore = [vi.mocked(createCustomer).mock.calls.length, mocks.updateCustomerMock.mock.calls.length, vi.mocked(deleteCustomer).mock.calls.length]
    const { unmount } = render(<CustomersPage />)
    try {
      expect(await screen.findByText('27 visibles')).toBeInTheDocument()
      expect(screen.getByText(counterNames[0])).toBeInTheDocument()
      expect(screen.queryByLabelText('Página siguiente')).toBeNull()
      expect(await screen.findByText('Contado IGSA LPA')).toBeInTheDocument()
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2)

      expect(listCustomers).toHaveBeenCalledWith('', 25, 25)
      counterNames.slice(1).forEach((name) => expect(screen.getByText(name)).toBeInTheDocument())
      expect(screen.queryByText('IGSA', { exact: true })).not.toBeInTheDocument()
      expect(screen.getByText('27 visibles')).toBeInTheDocument()
      expect(screen.queryByLabelText('Vista de clientes o distribuidores')).not.toBeInTheDocument()
      expect(getCustomerDetail).not.toHaveBeenCalledWith('IGSA')
      vi.mocked(generateCustomerListing).mockResolvedValueOnce({
        status: 'ready', message: '', title: 'Distribuidores', headers: ['Cod.', 'Nombre comercial'],
        rows: [['690', 'IGSA']], source: 'ChatGPT', used_ai: true,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Listados' }))
      const dialog = within(await screen.findByRole('dialog', { name: 'Listados asistidos' }))
      fireEvent.change(dialog.getByLabelText('Solicitud'), { target: { value: 'Distribuidores' } })
      fireEvent.click(dialog.getByRole('button', { name: 'Generar listado' }))
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Pasar al listado' })).toBeEnabled())
      fireEvent.click(dialog.getByRole('button', { name: 'Pasar al listado' }))
      expect(await screen.findByText('No hay clientes para los filtros actuales.')).toBeInTheDocument()
      expect(screen.queryByText('IGSA', { exact: true })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Nuevo' })).toBeEnabled()
      expect([vi.mocked(createCustomer).mock.calls.length, mocks.updateCustomerMock.mock.calls.length, vi.mocked(deleteCustomer).mock.calls.length]).toEqual(writesBefore)
    } finally {
      unmount()
      customerStore = savedStore
    }
  })

  it('creates, updates and deletes customers from the page', async () => {
    render(<CustomersPage />)

    expect(await screen.findByRole('button', { name: 'Nuevo' })).toBeEnabled()
    expect(screen.getByText('Cliente Uno')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nuevo cliente' })
    const modal = within(dialog)

    fireEvent.change(modal.getByLabelText('Nombre comercial'), { target: { value: 'Cliente Dos' } })
    fireEvent.change(modal.getByLabelText('Nombre fiscal'), { target: { value: 'Cliente Dos SL' } })
    fireEvent.change(modal.getByLabelText('C.I.F.'), { target: { value: 'B999' } })
    fireEvent.change(modal.getByLabelText('Teléfono'), { target: { value: '928000002' } })

    fireEvent.submit(modal.getByLabelText('Nombre comercial').closest('form') as HTMLFormElement)

    expect(await screen.findByText('Cliente Dos')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Nuevo cliente' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Cliente Uno'))
    expect(await screen.findByDisplayValue('Cliente Uno')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Nombre comercial'), { target: { value: '' } })
    expect(await screen.findByText('Error al guardar')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('El nombre comercial es obligatorio.')
    fireEvent.change(screen.getByLabelText('Nombre comercial'), { target: { value: 'Cliente Uno Editado' } })

    await waitFor(() => {
      expect(mocks.updateCustomerMock).toHaveBeenCalled()
      expect(screen.getByRole('button', { name: /Cliente Uno Editado/ })).toBeInTheDocument()
    }, { timeout: 7000 })

    expect(screen.getByText('✓ Guardado')).toBeInTheDocument()
    expect(screen.queryByText('Error al guardar')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('Cliente Uno Editado'))
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))

    const deleteDialog = await screen.findByRole('dialog', { name: 'Eliminar cliente' })
    const deleteModal = within(deleteDialog)
    expect(deleteModal.getByText('Cliente Uno Editado')).toBeInTheDocument()

    fireEvent.click(deleteModal.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Eliminar cliente' })).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }))
    const confirmDialog = await screen.findByRole('dialog', { name: 'Eliminar cliente' })
    const confirmModal = within(confirmDialog)
    fireEvent.click(confirmModal.getByRole('button', { name: 'Eliminar' }))

    await waitFor(() => {
      expect(screen.queryByText('Cliente Uno Editado')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Listados' }))
    const listingsDialog = await screen.findByRole('dialog', { name: 'Listados asistidos' })
    const listingsModal = within(listingsDialog)
    fireEvent.change(listingsModal.getByLabelText('Solicitud'), { target: { value: 'Clientes activos' } })
    fireEvent.click(listingsModal.getByRole('button', { name: 'Generar listado' }))

    expect(await listingsModal.findByText('Listado de clientes activos')).toBeInTheDocument()
    expect(listingsModal.getByText('Cliente Uno')).toBeInTheDocument()

    fireEvent.click(listingsModal.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Listados asistidos' })).not.toBeInTheDocument()
    })
  }, 15000)
})
