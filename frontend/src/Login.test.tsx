import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Login } from './Login'
import { useCan, useSession } from './session'
import { apiGet, apiPost, setToken } from './api/http'

vi.mock('./api/http', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), setToken: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
function Demo() {
  const can = useCan()
  const session = useSession()
  return (
    <>
      <button disabled={!can('customers', 4)}>Editar</button>
      {can('settings') && <span>Configuración</span>}
      <button onClick={session?.logout}>Salir</button>
    </>
  )
}
it('requires a password change before allowing a temporary viewer to enter', async () => {
  const account = { profile: 'Consulta', name: 'Ana', rights: [1, 1, 1, 1, 1, 1, 1, 0], temporary: true }
  vi.mocked(apiGet)
    .mockResolvedValueOnce({ users: ['ana'] })
    .mockResolvedValueOnce(account)
    .mockResolvedValueOnce({ ...account, temporary: false })
    .mockResolvedValue({ users: ['ana'] })
  vi.mocked(apiPost).mockResolvedValue({ token: 'test' })
  render(
    <Login>
      <Demo />
    </Login>,
  )
  fireEvent.change(await screen.findByLabelText('Contraseña'), { target: { value: 'temporaryPassword' } })
  fireEvent.click(screen.getByText('Entrar'))
  await screen.findByText('Cambiar contraseña')
  expect(screen.queryByText('Editar')).toBeNull()
  for (const input of document.querySelectorAll('input'))
    fireEvent.change(input, { target: { value: 'newPassword123' } })
  fireEvent.click(screen.getByText('Guardar contraseña'))
  expect(await screen.findByText('Editar')).toBeDisabled()
  expect(screen.queryByText('Configuración')).toBeNull()
  fireEvent.click(screen.getByText('Salir'))
  await screen.findByText('Entrar')
  expect(setToken).toHaveBeenLastCalledWith('')
})
