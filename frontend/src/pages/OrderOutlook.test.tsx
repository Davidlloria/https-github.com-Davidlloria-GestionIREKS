import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { OrderOutlook } from './OrderOutlook'
import { apiPut } from '../api/http'
vi.mock('../api/http', () => ({ apiPut: vi.fn() }))
const put = vi.mocked(apiPut)
afterEach(() => {
  put.mockReset()
})
async function setup() {
  const done = vi.fn()
  put.mockResolvedValueOnce({
    token: 'demo',
    client: 'IGSA',
    day: '2026-12-17',
    week: 51,
    lines: [['8102', 'Muffin', 25, 2, 50]],
    to_email: 'demo@example.com',
    subject: 'Pedido',
    body: 'Hola',
    file: 'LPA_v2.xlsx',
  })
  render(
    <StrictMode>
      <OrderOutlook pid="p" done={done} close={vi.fn()} />
    </StrictMode>,
  )
  await screen.findByText('Muffin')
  expect(put).toHaveBeenCalledTimes(1)
  return done
}
it('mantiene el mensaje al ampliar y prepara un borrador con el adjunto revisado', async () => {
  const done = await setup()
  fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'Saludos' } })
  fireEvent.click(screen.getByText('Ampliar'))
  fireEvent.click(screen.getByText('Volver al correo'))
  expect(screen.getByLabelText('Mensaje')).toHaveValue('Saludos')
  put.mockResolvedValueOnce(true).mockResolvedValueOnce('drafted')
  fireEvent.click(screen.getByText('Abrir en Excel'))
  await waitFor(() => expect(screen.getByText('Abrir borrador en Outlook')).toBeEnabled())
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/open/demo'))
  fireEvent.click(screen.getByText('Abrir borrador en Outlook'))
  await waitFor(() => expect(done).toHaveBeenCalledWith('drafted'))
  expect(put).toHaveBeenLastCalledWith(
    expect.stringContaining('/send/demo'),
    expect.objectContaining({ body: 'Saludos', direct: false }),
  )
})
it('exige nueva confirmación tras editar y evita envíos duplicados', async () => {
  const done = await setup()
  fireEvent.click(screen.getByText('Envío directo'))
  fireEvent.click(screen.getByText('Revisar envío'))
  fireEvent.change(screen.getByLabelText('Para'), { target: { value: 'nuevo@example.com' } })
  expect(put).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Revisar envío'))
  expect(screen.getByRole('status')).toHaveTextContent('nuevo@example.com')
  put.mockResolvedValueOnce('sent')
  const button = screen.getByText('Confirmar envío')
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(done).toHaveBeenCalledWith('sent'))
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenLastCalledWith(
    expect.stringContaining('/send/demo'),
    expect.objectContaining({ confirmed: true, direct: true }),
  )
})
