import { render, screen, fireEvent, within, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DashboardPage } from './DashboardPage'
import { apiGet } from '../api/http'

vi.mock('../api/http', () => ({ apiGet: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('shows calendar activities, supports day and month selection and keeps writes disabled', async () => {
  const date = new Date()
  const day = date.getDate() === 1 ? 2 : 1
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = date.getFullYear()
  vi.mocked(apiGet).mockResolvedValue({
    pending_today: 0,
    overdue: 0,
    completed_today: 0,
    customers_without_follow_up: 1,
    activities: [
      {
        fecha_actividad: year + '-' + month + '-0' + day,
        cliente_nombre: 'Cliente de prueba',
        tipo: 'Visita',
        estado: 'pendiente',
        resumen: 'Seguimiento',
      },
    ],
  })
  render(<DashboardPage onChangeView={vi.fn()} />)
  expect(await screen.findByText('Agenda de hoy')).toBeInTheDocument()
  expect(screen.getByText('Nueva actividad')).toBeDisabled()
  expect(screen.queryByText('Cliente de prueba')).toBeNull()
  fireEvent.click(screen.getByLabelText('0' + day + '/' + month + '/' + year))
  expect(screen.getByText('Cliente de prueba')).toBeInTheDocument()
  fireEvent.click(screen.getByLabelText('Mes siguiente'))
  expect(screen.queryByText('Cliente de prueba')).toBeNull()
  fireEvent.click(screen.getByText('Ver agenda completa'))
  expect(screen.getByText('Cliente de prueba')).toBeInTheDocument()
  expect(apiGet).toHaveBeenCalledTimes(1)
})

it('retries failed requests and opens the corresponding React module', async () => {
  vi.mocked(apiGet).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ activities: [] })
  const open = vi.fn()
  render(<DashboardPage onChangeView={open} />)
  fireEvent.click(await screen.findByText('Reintentar'))
  await screen.findByText('Agenda de hoy')
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Pedidos'))
  expect(await screen.findByRole('heading', { name: 'Pedidos recientes' })).toBeInTheDocument()
  fireEvent.click(screen.getByText('Ver pedidos'))
  expect(open).toHaveBeenCalledWith('orders')
})
