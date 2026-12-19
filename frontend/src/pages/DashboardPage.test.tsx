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
  islands: [{ name: 'Tenerife', total: 2, new: 1 }],
  purchase_month: '2026-08',
}
beforeEach(() => {
  vi.mocked(apiGet).mockImplementation((path, ...args) =>
    path === '/dashboard/summary' ? Promise.resolve(sample) : agendaGet(path, ...args),
  )
})
afterEach(() => {
  cleanup()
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
  expect(await screen.findByText('Agenda de hoy')).toBeInTheDocument()
  expect(screen.queryByText(/Última actualización|Variación kg ·/)).not.toBeInTheDocument()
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
  await screen.findByText('Agenda de hoy')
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
  await screen.findByText('Agenda de hoy')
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
  await screen.findByText('Agenda de hoy')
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
  expect(screen.getByText(/2026 · 123 kg/)).toBeInTheDocument()
  expect(screen.getByText(/primera compra registrada · Ago 2026/)).toBeInTheDocument()
  fireEvent.click(screen.getByText('Próximos cursos'))
  expect(open).toHaveBeenCalledWith('courses')
})

it('calcula el porcentaje sobre todas las islas y permite consultar el historial', async () => {
  agendaGet.mockResolvedValue({
    activities: [],
    island_rows: [
      { isla_nombre: 'Tenerife', pending: 1, postponed: 0, completed: 0, total: 1 },
      { isla_nombre: 'Gran Canaria', pending: 3, postponed: 0, completed: 0, total: 3 },
    ],
  })
  render(<DashboardPage onChangeView={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Agenda' }))
  const table = within(await screen.findByRole('table', { name: 'Agenda por isla' }))
  expect(table.getByText('25 %')).toBeInTheDocument()
  fireEvent.click(screen.getByLabelText('Agenda por isla siguiente'))
  expect(table.getByText('75 %')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Periodo por isla'), { target: { value: 'all' } })
  expect(screen.getByText('Sin actividades en este periodo')).toBeInTheDocument()
  expect(screen.queryByText(/Clientes sin seguimiento|Clientes a reactivar/)).toBeNull()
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
