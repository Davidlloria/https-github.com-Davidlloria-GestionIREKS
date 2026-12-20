import { render, screen, fireEvent, within, cleanup, waitFor } from '@testing-library/react'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { DashboardPage } from './DashboardPage'
import { apiGet, apiPost, apiPut, apiDelete } from '../api/http'

vi.mock('../api/http', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }))

const agendaGet = vi.fn()
const sample = {
  today: '2026-12-19',
  today_count: 0,
  courses: 0,
  expired: 2,
  expiring: 3,
  sales: [{ source: 'IGSA', period: '2026-09', kg: 123, euros: 22 }],
  activities: [],
  islands: [
    { name: 'Tenerife', total: 3, new: 1 },
    { name: 'Sin isla', total: 1, new: 0 },
  ],
  purchase_month: '2026-08',
}
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.mocked(apiGet).mockImplementation((path, ...args) =>
    path === '/dashboard/summary' ? Promise.resolve(sample) : agendaGet(path, ...args),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('shows calendar activities, supports day and month selection and opens the full agenda', async () => {
  const date = new Date()
  const day = date.getDate() === 1 ? 2 : 1
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = date.getFullYear()
  agendaGet.mockResolvedValue({
    generated_at: '2026-12-19T11:11:00',
    reactivation_metric_label: 'Variación kg · 2026-11 vs 2026-12',
    pending_today: 0,
    overdue: 0,
    completed_today: 0,
    customers_without_follow_up: 1,
    activities: [
      {
        agenda_id: 'test',
        cliente_codigo: 0,
        fecha_actividad: year + '-' + month + '-0' + day,
        cliente_nombre: 'Cliente de prueba',
        tipo: 'Visita',
        estado: 'pendiente',
        resumen: 'Seguimiento',
      },
    ],
  })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  expect(await screen.findByText('Plan del día')).toBeInTheDocument()
  expect(screen.queryByText(/Última actualización|Variación kg ·/)).not.toBeInTheDocument()
  expect(screen.queryByText(/Agenda por isla|Clientes sin seguimiento|Clientes a reactivar/)).toBeNull()
  expect(screen.getByText('Nueva actividad')).toBeEnabled()
  expect(screen.queryByText('Cliente de prueba')).toBeNull()
  fireEvent.click(screen.getByLabelText('0' + day + '/' + month + '/' + year))
  expect(screen.getByText('Cliente de prueba')).toBeInTheDocument()
  fireEvent.click(screen.getByLabelText('Mes siguiente'))
  expect(screen.queryByText('Cliente de prueba')).toBeNull()
  fireEvent.click(screen.getByText('Ver agenda completa'))
  expect(screen.getByText('Cliente de prueba')).toBeInTheDocument()
  expect(agendaGet).toHaveBeenCalledTimes(1)
})

it('retries failed requests and opens the corresponding React module', async () => {
  agendaGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ activities: [] })
  const open = vi.fn()
  render(<DashboardPage onChangeView={open} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  fireEvent.click(await screen.findByText('Reintentar'))
  await screen.findByText('Plan del día')
  agendaGet.mockResolvedValue({ orders: [], start: '2025-12-20', end: '2026-12-19' })
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Pedidos'))
  expect(await screen.findByRole('heading', { name: 'Pedidos recientes' })).toBeInTheDocument()
  fireEvent.click(screen.getByText('Ver pedidos'))
  expect(open).toHaveBeenCalledWith('orders')
})

const activity = {
  agenda_id: 'a1',
  cliente_id: 'c1',
  fecha_actividad: '2026-01-01',
  fecha_seguimiento: '2026-01-04',
  tipo: 'demo',
  estado: 'pendiente',
  prioridad: 'alta',
  responsable: 'Ana',
  resumen: 'Revisar',
  detalle: 'Notas',
}
it('validates a new activity and refreshes the agenda only after saving', async () => {
  agendaGet
    .mockResolvedValueOnce({ activities: [] })
    .mockResolvedValueOnce([{ cliente_id: 'c1', label: 'Panadería' }])
    .mockResolvedValue({ activities: [] })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  await screen.findByText('Plan del día')
  fireEvent.click(screen.getByText('Nueva actividad'))
  const modal = within(screen.getByRole('dialog'))
  const client = await modal.findByLabelText('Cliente')
  expect(modal.getByLabelText('Tipo')).toHaveValue('seguimiento')
  fireEvent.change(client, { target: { value: 'c1' } })
  fireEvent.click(modal.getByText('Guardar'))
  expect(await modal.findByRole('alert')).toHaveTextContent('resumen')
  expect(apiPost).not.toHaveBeenCalled()
  fireEvent.change(modal.getByLabelText('Detalle'), { target: { value: 'Visita' } })
  fireEvent.click(modal.getByLabelText('Tiene seguimiento'))
  fireEvent.change(modal.getByLabelText('Fecha de seguimiento'), { target: { value: '2027-01-10' } })
  vi.mocked(apiPost).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(activity)
  fireEvent.click(modal.getByText('Guardar'))
  expect(await modal.findByText(/No se pudo guardar/)).toBeInTheDocument()
  expect(modal.getByLabelText('Detalle')).toHaveValue('Visita')
  fireEvent.click(modal.getByText('Guardar'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(apiPost).toHaveBeenCalledWith(
    '/agenda/activities',
    expect.objectContaining({ cliente_id: 'c1', detalle: 'Visita', fecha_seguimiento: '2027-01-10' }),
  )
  expect(agendaGet).toHaveBeenCalledTimes(3)
})

it('edits the selected activity, removes follow-up and requires confirmation to delete', async () => {
  const summary = {
    activities: [{ ...activity, cliente_codigo: 123, cliente_nombre: 'Panadería', isla_nombre: 'Tenerife' }],
  }
  agendaGet
    .mockResolvedValueOnce(summary)
    .mockResolvedValueOnce(activity)
    .mockResolvedValueOnce(summary)
    .mockResolvedValueOnce(activity)
    .mockResolvedValueOnce({ activities: [] })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  await screen.findByText('Plan del día')
  fireEvent.click(screen.getByText('Ver agenda completa'))
  fireEvent.doubleClick(screen.getByText('123 · Panadería'))
  const modal = within(screen.getByRole('dialog', { name: 'Editar actividad' }))
  await modal.findByDisplayValue('Notas')
  expect(modal.getByLabelText('Tipo')).toHaveValue('demo')
  fireEvent.click(modal.getByLabelText('Tiene seguimiento'))
  fireEvent.change(modal.getByLabelText('Estado'), { target: { value: 'hecho' } })
  fireEvent.click(modal.getByText('Guardar'))
  await waitFor(() => expect(agendaGet).toHaveBeenCalledTimes(3))
  expect(apiPut).toHaveBeenCalledWith(
    '/agenda/activities/a1',
    expect.objectContaining({ estado: 'hecho', tipo: 'demo', fecha_seguimiento: null }),
  )
  fireEvent.click(screen.getByText('Editar'))
  fireEvent.click(await screen.findByText('Eliminar'))
  fireEvent.click(screen.getByText('Cancelar'))
  expect(apiDelete).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Eliminar'))
  fireEvent.click(screen.getByText('Confirmar eliminación'))
  expect(await screen.findByText('Sin actividades registradas.')).toBeInTheDocument()
  expect(apiDelete).toHaveBeenCalledWith('/agenda/activities/a1')
})

it('starts with real summary fields and offers the agenda and courses', async () => {
  const open = vi.fn()
  render(<DashboardPage onChangeView={open} />)
  expect(await screen.findByText('Tenerife')).toBeInTheDocument()
  expect(screen.getByText('75,0 %')).toBeInTheDocument()
  expect(screen.getByText('25,0 %')).toBeInTheDocument()
  expect(screen.getByText(/2026 · 123 kg/)).toBeInTheDocument()
  expect(screen.getByText(/primera compra registrada · Ago 2026/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Próximos cursos'))
  expect(open).toHaveBeenCalledWith('courses')
})

it('muestra semanas de lunes a domingo y vuelve al día seleccionado', async () => {
  agendaGet.mockResolvedValue({ activities: [] })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Semana' }))
  const days = screen.getAllByLabelText(/^Abrir día /)
  expect(days).toHaveLength(7)
  expect(days[0]).toHaveTextContent('Lun')
  expect(days[6]).toHaveTextContent('Dom')
  const monday = days[0].getAttribute('aria-label')
  fireEvent.click(screen.getByLabelText('Semana siguiente'))
  expect(screen.getAllByLabelText(/^Abrir día /)[0].getAttribute('aria-label')).not.toBe(monday)
  fireEvent.click(screen.getByLabelText('Semana anterior'))
  fireEvent.click(screen.getAllByLabelText(/^Abrir día /)[0])
  expect(screen.getByRole('button', { name: 'Día' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText(monday!.replace('Abrir día ', ''))).toHaveAttribute('aria-pressed', 'true')
})

it('counts orders per article, uses all kg and filters receipts independently of the ranking', async () => {
  const lines = Array.from({ length: 11 }, (_, i) => ({
    code: String(i),
    name: 'Producto ' + i,
    ordered: 10,
    documented: 0,
    pending: 0,
    received: 0,
  }))
  lines[9].ordered = 110
  const orders = [
    { key: 'a', number: 'CENTRAL-A', day: '2026-12-01', lines },
    {
      key: 'b',
      number: 'CENTRAL-B',
      day: '2026-11-01',
      lines: [{ ...lines[4], ordered: 90, documented: 90, received: 60, pending: 30 }],
    },
  ]
  orders.push({
    key: 'c', number: 'EXCLUIDO', day: '2026-11-12',
    lines: [{ ...lines[4], ordered: 900, documented: 900, received: 600, pending: 300 }],
  })
  agendaGet.mockImplementation(async path => path === '/orders' ? {
    items: orders.map(o => ({
      pedido_id: o.key,
      almacen_nombre: 'Central',
      pedido_ref: o.key === 'c' ? 'CADELSA-XLSX:example' : '',
      semana: o.key === 'a' ? 49 : 44,
      pedido_albaran_numero: 'AL-' + o.key,
    })),
    total: 3,
  } : { orders, start: '2025-12-20', end: '2026-12-19' })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Pedidos'))
  expect(await screen.findByText('2 / 2')).toBeInTheDocument()
  expect(screen.getByText('Pedidos enviados').closest('button')?.querySelector('small')).toHaveTextContent(/^300 kg/)
  expect(screen.getByText('Mercancía por recibir').closest('button')?.querySelector('strong')).toHaveTextContent(/^30 kg/)
  expect(screen.getByText('Mercancía recibida').closest('button')?.querySelector('strong')).toHaveTextContent(/^60 kg/)
  expect(screen.queryByText('EXCLUIDO')).toBeNull()
  expect(screen.getAllByText('AL-a')).toHaveLength(2)
  expect(screen.getAllByText('49')).toHaveLength(2)
  expect(screen.getByText('Total kg')).toBeVisible()
  expect(agendaGet).toHaveBeenCalledWith('/dashboard/orders', { period: '12m' })
  fireEvent.click(screen.getByText('Mercancía por recibir'))
  expect(screen.queryByText('CENTRAL-A')).toBeNull()
  const ranked = screen.getByText('Artículos más pedidos').closest('article')!
  const products = within(ranked).getAllByText(/^Producto /)
  expect(products).toHaveLength(10)
  expect(products[0]).toHaveTextContent('Producto 9')
  expect(products[1]).toHaveTextContent('Producto 4')
  expect(within(ranked).getByText('110,00')).toBeInTheDocument()
  expect(screen.getByText('36,67 %')).toBeInTheDocument()
  expect(screen.getAllByText('3,33 %', { exact: true })).toHaveLength(8)
  fireEvent.change(screen.getByLabelText('Periodo de pedidos'), { target: { value: '30d' } })
  await screen.findByText('Pedidos recientes')
  expect(agendaGet).toHaveBeenCalledWith('/dashboard/orders', { period: '30d' })
})

it('separates expired, undated and soon-to-expire lots including today and the warning boundary', async () => {
  const lots = ['2026-01-01', '2026-01-02', '2026-02-01', '2026-02-02', null].map((caducidad, i) => ({
    caducidad,
    stock_kg: 10,
    articulo_id: 'a',
    nombre: 'Mella',
    lote: 'L' + i,
    almacen_nombre: 'Central',
  }))
  agendaGet.mockResolvedValue({ today: '2026-01-02', lots })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Almacén'))
  await screen.findByText('Lotes por caducidad')
  expect(screen.getByLabelText('Antelación')).toHaveValue('30')
  expect(screen.getByRole('button', { name: /Stock físico/ })).toHaveTextContent('50,00 kg')
  expect(screen.getByRole('button', { name: /Caducados/ })).toHaveTextContent('10,00 kg')
  const soon = screen.getByRole('button', { name: /Próximos a caducar/ })
  expect(soon).toHaveTextContent('20,00 kg')
  fireEvent.click(soon)
  expect(screen.queryByText('Sin fecha')).toBeNull()
  fireEvent.change(screen.getByLabelText('Antelación'), { target: { value: '60' } })
  expect(soon).toHaveTextContent('30,00 kg')
  fireEvent.click(screen.getByText('L3'))
  expect(screen.getByText('Caducidad').parentElement).toHaveTextContent('02/02/2026')
})

it('opens IREKS year to date, compares a selected month and resets on IGSA', async () => {
  const data = { year: 2026, current: [10, 25], previous: [8, 20], articles: [], products: [] }
  agendaGet.mockResolvedValue(data)
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Ventas'))
  expect(await screen.findByText('35,00 kg')).toBeInTheDocument()
  expect(agendaGet).toHaveBeenCalledWith('/dashboard/sales', { source: 'ireks', month: 0 })
  fireEvent.click(screen.getByLabelText('Ventas de Ene'))
  expect(await screen.findByText('10,00 kg')).toBeInTheDocument()
  expect(agendaGet).toHaveBeenCalledWith('/dashboard/sales', { source: 'ireks', month: 1 })
  agendaGet.mockResolvedValue({ ...data, previous: [null, 20] })
  fireEvent.click(screen.getByRole('button', { name: 'IGSA' }))
  expect(await screen.findByText('Sin periodo comparable')).toBeInTheDocument()
  expect(agendaGet).toHaveBeenCalledWith('/dashboard/sales', { source: 'igsa', month: 0 })
})

it('uses all positive products for Pareto and shows product and cumulative percentages', async () => {
  const products = [50, 30, 12, 6, 2, 0].map((kg, i) => ({ name: 'Producto ' + i, kg, previous: null }))
  agendaGet.mockResolvedValue({ year: 2026, current: [100], previous: [null], articles: [], products })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Ventas'))
  expect(await screen.findByText('1 de 5 · 20,00 %')).toBeInTheDocument()
  expect(screen.getByText('2 de 5 · 40,00 %')).toBeInTheDocument()
  const list = within(screen.getByRole('region', { name: /Productos hasta el 80/ }))
  expect(list.getAllByText(/^Producto /).map((row) => row.textContent)).toEqual(['Producto 0', 'Producto 1'])
  fireEvent.mouseEnter(screen.getByLabelText('Producto 1 · 30,00 %'))
  expect(screen.getByRole('tooltip')).toHaveTextContent('30,00 kg · 30,00 %')
  expect(screen.getByRole('tooltip')).toHaveTextContent('Acumulado · 80,00 %')
})

it('creates, deactivates and only deletes a profile after confirmation', async () => {
  agendaGet.mockResolvedValue([])
  const user = { id: 1, name: 'Ana Díaz', username: 'ana', profile: 'Gestión', active: true }
  vi.mocked(apiPost).mockResolvedValueOnce(user).mockResolvedValueOnce({ password: 'test-only' })
  vi.mocked(apiPut).mockResolvedValue({ ...user, active: false })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByText('Configuración'))
  fireEvent.change(await screen.findByLabelText('Nombre completo'), { target: { value: user.name } })
  fireEvent.change(screen.getByLabelText('Nombre de usuario'), { target: { value: 'ana' } })
  fireEvent.change(screen.getByLabelText('Perfil'), { target: { value: 'Gestión' } })
  fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))
  await screen.findByText('Usuario creado.')
  expect(apiPost).toHaveBeenLastCalledWith('/auth/reset/1')
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Copiar' }))
    await screen.findByText('Contraseña copiada.')
    expect(writeText).toHaveBeenCalledWith('test-only')
  } finally {
    vi.unstubAllGlobals()
  }
  expect(apiPost).toHaveBeenCalledWith(
    '/settings/users',
    expect.objectContaining({ profile: 'Gestión', username: 'ana' }),
  )
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByText('Desactivar'))
  await screen.findByText('Usuario desactivado.')
  expect(screen.queryByText('test-only')).toBeNull()
  expect(apiPut).toHaveBeenCalledWith('/settings/users/1', expect.objectContaining({ active: false }))
  expect(screen.getByText('Reactivar')).toBeEnabled()
  confirm.mockReturnValueOnce(false)
  fireEvent.click(screen.getByText('Eliminar'))
  expect(apiDelete).not.toHaveBeenCalledWith('/settings/users/1')
  fireEvent.click(screen.getByText('Eliminar'))
  await screen.findByText('Usuario eliminado.')
  expect(apiDelete).toHaveBeenCalledWith('/settings/users/1')
  confirm.mockRestore()
})
