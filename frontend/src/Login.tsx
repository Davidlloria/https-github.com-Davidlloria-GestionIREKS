import { ActionButton } from './components/AppButton'
import { useEffect, useState, type ReactNode, type FormEvent } from 'react'
import { Eye, EyeOff, LockKeyhole } from 'lucide-react'
import { apiGet, apiPost, setToken } from './api/http'
import { Access, type Account } from './session'
import './Login.css'

export function Login({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<{ setup: boolean; users: string[] }>()
  const [account, setAccount] = useState<Account>()
  const [changing, change] = useState(false)
  const [error, message] = useState('')
  const [busy, setBusy] = useState(false)
  const [show, toggle] = useState(false)
  const [attempt, retry] = useState(0)
  function clear() {
    setToken('')
    setAccount(undefined)
    change(false)
    toggle(false)
    setStatus(undefined)
    message('')
    retry((x) => x + 1)
  }
  useEffect(() => {
    let live = true
    apiGet<{ setup: boolean; users: string[] }>('/auth/status')
      .then((s) => {
        if (live) setStatus(s)
      })
      .catch(() => {
        if (live) message('No se pudo conectar con la API.')
      })
    return () => {
      live = false
    }
  }, [attempt])
  useEffect(() => {
    if (!account) return
    const lost = () => {
      clear()
      message('Sesión finalizada. Vuelve a entrar.')
    }
    window.addEventListener('session-ended', lost)
    const timer = setInterval(() => {
      apiGet('/auth/me').catch(() => {})
    }, 30000)
    return () => {
      window.removeEventListener('session-ended', lost)
      clearInterval(timer)
    }
  }, [account])
  async function logout() {
    try {
      await apiPost('/auth/logout')
    } finally {
      clear()
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const { confirm, ...fields } = Object.fromEntries(new FormData(e.currentTarget))
    if (confirm !== undefined && confirm !== fields.password) {
      message('Las contraseñas no coinciden.')
      return
    }
    setBusy(true)
    message('')
    try {
      const result = await apiPost<{ token: string }>(
        '/auth/' + (account ? 'password' : status?.setup ? 'setup' : 'login'),
        fields,
      )
      setToken(result.token)
      const me = await apiGet<Account>('/auth/me')
      setAccount(me)
      change(Boolean(me.temporary))
      toggle(false)
    } catch (err) {
      message(
        err instanceof Error && err.message.includes('Espera')
          ? 'Espera un minuto antes de reintentar.'
          : account
            ? 'Comprueba la contraseña actual y elige otra distinta.'
            : status?.setup
              ? 'Comprueba el código, el usuario y la contraseña.'
              : 'Usuario o contraseña incorrectos.',
      )
    } finally {
      setBusy(false)
    }
  }
  if (account && !changing)
    return (
      <Access.Provider
        value={{
          account,
          logout,
          change: () => {
            message('')
            change(true)
          },
        }}
      >
        {children}
      </Access.Provider>
    )
  const setup = status?.setup && !account
  const password = Boolean(account || setup)
  return (
    <main className="login">
      <form key={account ? 'password' : setup ? 'setup' : 'login'} onSubmit={submit}>
        <b>GESTIÓN</b>
        <LockKeyhole />
        <h1>{account ? 'Cambiar contraseña' : setup ? 'Crear primer administrador' : 'Iniciar sesión'}</h1>
        {!status ? (
          error ? (
            <ActionButton action="refresh" type="button" onClick={clear}>
              Reintentar
            </ActionButton>
          ) : (
            <span>Conectando…</span>
          )
        ) : (
          <>
            {setup ? (
              <>
                <label>
                  Código de activación
                  <input required name="code" autoComplete="off" />
                </label>
                <small>Archivo en %LOCALAPPDATA%&#92;GestionIREKSReact&#92;activacion.txt</small>
                <label>
                  Nombre completo
                  <input required maxLength={100} name="name" />
                </label>
                <label>
                  Usuario
                  <input
                    required
                    name="username"
                    pattern="[A-Za-z0-9._\-]+"
                    maxLength={48}
                    title="Letras sin acentos, números, punto, guion o guion bajo"
                  />
                </label>
              </>
            ) : account ? (
              <label>
                {account.temporary ? 'Contraseña temporal' : 'Contraseña actual'}
                <input type="password" required name="current" autoComplete="current-password" />
              </label>
            ) : (
              <label>
                Usuario
                <select name="username" required>
                  {status.users.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {password ? 'Nueva contraseña · mínimo 12 caracteres' : 'Contraseña'}
              <span>
                <input
                  name="password"
                  type={show ? 'text' : 'password'}
                  required
                  minLength={password ? 12 : 1}
                  maxLength={256}
                  autoComplete={password ? 'new-password' : 'current-password'}
                />
                <button aria-label="Mostrar u ocultar contraseña" type="button" onClick={() => toggle(!show)}>
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            {password && (
              <label>
                Confirmar contraseña
                <input name="confirm" required type="password" autoComplete="new-password" />
              </label>
            )}
            <ActionButton action="signin" disabled={busy} type="submit">
              {setup ? 'Activar y entrar' : account ? 'Guardar contraseña' : 'Entrar'}
            </ActionButton>
            {account ? (
              <ActionButton action="close"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (account.temporary) void logout()
                  else change(false)
                }}
              >
                {account.temporary ? 'Cerrar sesión' : 'Cancelar'}
              </ActionButton>
            ) : (
              !setup && (
                <ActionButton action="help"
                  type="button"
                  onClick={() =>
                    message('Pide a otro administrador una contraseña temporal en Configuración → Usuarios.')
                  }
                >
                  ¿Has olvidado tu contraseña?
                </ActionButton>
              )
            )}
          </>
        )}
        {error && <small role="alert">{error}</small>}
      </form>
    </main>
  )
}
