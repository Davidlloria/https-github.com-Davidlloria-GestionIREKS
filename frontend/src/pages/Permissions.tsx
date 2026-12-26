import { ActionButton } from '../components/AppButton'
import { useEffect, useState } from 'react'
import { apiGet, apiPut } from '../api/http'

const roles = ['Administrador', 'Gestión', 'Consulta']
const areas = [
  'Clientes y contactos',
  'Técnicos y distribuidores',
  'Agenda y cursos',
  'Fórmulas y catálogo',
  'Pedidos y almacén',
  'Ventas y objetivos',
  'Trabajo · Archivos',
  'Usuarios y configuración',
]
const actions = ['Ver', 'Crear', 'Editar', 'Eliminar']
export function Permissions() {
  const [role, setRole] = useState(roles[0])
  const [policies, load] = useState<Record<string, number[]>>({})
  const [busy, wait] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    apiGet<Record<string, number[]>>('/auth/permissions')
      .then(load)
      .catch(() => setMessage('Error al cargar los permisos'))
  }, [])
  const rights = policies[role]
  function update(i: number, j: number, value: boolean) {
    const next = [...rights]
    next[i] = value ? next[i] | 1 | (1 << j) : j === 0 ? 0 : next[i] & ~(1 << j)
    load({ ...policies, [role]: next })
    setMessage('Cambios sin guardar')
  }
  async function save() {
    wait(true)
    try {
      await apiPut('/auth/permissions', { profile: role, rights })
      setMessage('Permisos guardados. El perfil deberá iniciar sesión de nuevo.')
    } catch {
      setMessage('No se pudieron guardar los permisos.')
    } finally {
      wait(false)
    }
  }
  return (
    <article className="policy">
      <header>
        <h2>Permisos por perfil</h2>
        <div>
          {roles.map((r) => (
            <button
              key={r}
              disabled={busy}
              aria-pressed={r === role}
              onClick={() => {
                setRole(r)
                setMessage('')
              }}
            >
              {r}
            </button>
          ))}
        </div>
      </header>
      {rights && (
        <>
          <div className="policy-grid">
            <b>Área</b>
            {actions.map((a) => (
              <b key={a}>{a}</b>
            ))}
          </div>
          {areas.map((area, i) => (
            <div className="policy-grid" key={area}>
              <span>{area}</span>
              {actions.map((a, j) => (
                <input
                  type="checkbox"
                  key={a}
                  aria-label={area + ' · ' + a}
                  checked={Boolean(rights[i] & (1 << j))}
                  disabled={busy || role === roles[0] || i === 7 || (role === roles[2] && j > 0)}
                  onChange={(e) => update(i, j, e.target.checked)}
                />
              ))}
            </div>
          ))}
        </>
      )}
      <footer>
        <span role="status">
          {message ||
            (role === roles[0]
              ? 'Perfil protegido con acceso completo.'
              : 'Se aplica a todas las cuentas del perfil. Abrir archivos externos requiere Editar.')}
        </span>
        {role !== roles[0] && rights && (
          <>
            <ActionButton action="reset"
              disabled={busy}
              onClick={() => {
                load({
                  ...policies,
                  [role]: role === roles[1] ? [7, 7, 7, 7, 7, 1, 7, 0] : [1, 1, 1, 1, 1, 1, 1, 0],
                })
                setMessage('Cambios sin guardar')
              }}
            >
              Restablecer perfil
            </ActionButton>
            <ActionButton action="save" className="db-primary" disabled={busy} onClick={save}>
              Guardar permisos
            </ActionButton>
          </>
        )}
      </footer>
    </article>
  )
}
