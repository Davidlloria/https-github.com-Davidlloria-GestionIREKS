import { ActionButton } from '../components/AppButton'
import { ImportFile } from './productUi'
import { useRights } from './productData'
import { Permissions } from './Permissions'
import { FileField } from '../components/FileField'
import { apiPostForm } from '../api/http'
import { useCan, useSession } from '../session'
import { useRef, useState, useEffect, type FormEvent, type CSSProperties } from 'react'
import {
  Trash2,
  ShieldCheck,
  Users,
  UserRound,
  UserPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  Database,
  Wrench,
  Plug,
  Mail,
  SlidersHorizontal,
} from 'lucide-react'
import { apiGet, apiPost, apiPut, apiDelete } from '../api/http'
import './ConfigurationPage.css'
interface ConfigurationPageProps {
  onBack: () => void
}

type ConfigTabKey = 'export' | 'import' | 'maintenance' | 'api' | 'mail' | 'aux'

const CONFIG_TABS: Array<{ key: ConfigTabKey; label: string }> = [
  { key: 'export', label: 'Exportación BD' },
  { key: 'import', label: 'Importación BD' },
  { key: 'maintenance', label: 'Mantenimiento BD' },
  { key: 'api', label: 'API' },
  { key: 'mail', label: 'Correo' },
  { key: 'aux', label: 'Auxiliares' },
]

const CONFIG_TAB_CONTENT: Record<
  Exclude<ConfigTabKey, 'import'>,
  {
    title: string
    description: string
    badges: string[]
    notes: string[]
  }
> = {
  export: {
    title: 'Exportación BD',
    description:
      'Maqueta visual de la consola de exportación. Las exportaciones reales quedan bloqueadas en este corte.',
    badges: [
      'Clientes',
      'Contactos',
      'Técnicos',
      'Distribuidores',
      'Colaboradores',
      'Cursos',
      'Fórmulas',
      'Almacén',
      'Productos IREKS',
      'Materias primas',
      'Pedidos',
      'Ventas',
      'Configuración',
    ],
    notes: [
      'No se ejecuta ninguna exportación.',
      'La selección de módulos se muestra solo como referencia visual.',
      'Las rutas de salida y el botón Exportar permanecen deshabilitados.',
    ],
  },
  maintenance: {
    title: 'Mantenimiento BD',
    description: 'Panel de mantenimiento bloqueado para evitar acciones destructivas o de alto impacto.',
    badges: ['Integridad', 'Backups', 'Reparaciones', 'Optimización'],
    notes: [
      'Integridad, backup y reparaciones permanecen bloqueados.',
      'No se ejecuta ninguna operación de mantenimiento.',
      'Las acciones reales exigirán revisión previa de permisos.',
    ],
  },
  api: {
    title: 'API',
    description: 'Configuración técnica reservada. En este corte solo se presenta como referencia.',
    badges: ['Proveedores', 'JSON', 'Claves', 'Conexión'],
    notes: [
      'No se guardan parámetros.',
      'No se editan proveedores.',
      'La integración real quedará para una fase posterior.',
    ],
  },
  mail: {
    title: 'Correo',
    description: 'Zona controlada para parámetros de correo de pedidos. Sin envío ni persistencia en este corte.',
    badges: ['orders_mail', 'Destino', 'Histórico'],
    notes: [
      'No se envían correos.',
      'No se guarda configuración de salida.',
      'Solo se muestra el bloque visual de referencia.',
    ],
  },
  aux: {
    title: 'Auxiliares',
    description: 'Bloque auxiliar para catálogos y utilidades visuales sin acciones reales.',
    badges: ['Catálogos', 'Utilidades', 'Pendiente'],
    notes: [
      'No hay acciones ejecutables.',
      'Solo se reserva el espacio visual.',
      'La funcionalidad concreta se definirá más adelante.',
    ],
  },
}

const profiles = ['Administrador', 'Gestión', 'Consulta'] as const
type Draft = { name: string; username: string; profile: (typeof profiles)[number]; active: boolean }
type User = Draft & { id: number }
const blank: Draft = { name: '', username: '', profile: 'Consulta', active: true }
const descriptions = {
  Administrador: 'Administración de usuarios, configuración y acceso completo.',
  Gestión: 'Consulta y edición de datos operativos.',
  Consulta: 'Lectura de datos sin modificaciones.',
}
const icons = [Users, ShieldCheck, DatabaseBackup, Database, Wrench, Plug, Mail, SlidersHorizontal]
const colors = ['#245dd9', '#764dc8', '#087c61', '#af640a', '#7751bf', '#087e9b', '#b23e63', '#476285']
const url = '/settings/users'

export function ConfigurationPage({ onBack }: ConfigurationPageProps) {
  const [tab, setTab] = useState<ConfigTabKey | 'users' | 'permissions'>('users')
  const session = useSession()
  const [temporary, setTemporary] = useState('')
  async function resetAccess() {
    if (!id || !window.confirm('¿Generar una contraseña temporal e invalidar la anterior?')) return
    await generateTemporary(id, false)
  }
  async function copyTemporary() {
    try {
      await navigator.clipboard.writeText(temporary)
      setStatus('Contraseña copiada.')
    } catch {
      setStatus('Selecciona la contraseña y pulsa Ctrl+C.')
    }
  }
  async function generateTemporary(userId: number, created: boolean) {
    setSaving(true)
    try {
      const result = await apiPost<{ password: string }>('/auth/reset/' + userId)
      setTemporary(result.password)
      setStatus(created ? 'Usuario creado.' : 'Contraseña temporal creada.')
    } catch {
      setStatus(
        created ? 'Usuario creado sin contraseña. Vuelve a generarla.' : 'No se pudo generar la contraseña.',
      )
    } finally {
      setSaving(false)
    }
  }
  const [users, setUsers] = useState<User[]>([])
  const [draft, setDraft] = useState(blank)
  const [id, setId] = useState<number>()
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    apiGet<User[]>(url)
      .then((list) => {
        if (live) {
          setUsers(list)
          setError(false)
        }
      })
      .catch(() => {
        if (live) setError(true)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [attempt])
  function edit(user?: User) {
    setTemporary('')
    setId(user?.id)
    setDraft(
      user ? { name: user.name, username: user.username, profile: user.profile, active: user.active } : blank,
    )
    setStatus('')
    setTab('users')
  }
  const selected = users.find((u) => u.id === id)
  const protectedUser =
    selected &&
    (selected.id === session?.account.id ||
      (selected.profile === 'Administrador' &&
        selected.active &&
        !users.some((u) => u.id !== selected.id && u.active && u.profile === 'Administrador')))
  async function manage(remove: boolean) {
    if (!selected || protectedUser || saving) return
    const action = remove ? 'Eliminar definitivamente' : selected.active ? 'Desactivar' : 'Reactivar'
    const warning = remove ? ' Esta acción no se puede deshacer.' : ''
    if (!window.confirm(`¿${action} a ${selected.name} (@${selected.username})?${warning}`)) return
    setSaving(true)
    setTemporary('')
    try {
      const target = url + '/' + selected.id
      if (remove) {
        await apiDelete(target)
        const remaining = users.filter((u) => u.id !== selected.id)
        setUsers(remaining)
        setPage(Math.min(page, Math.max(0, Math.ceil(remaining.length / 5) - 1)))
        edit()
        setStatus('Usuario eliminado.')
      } else {
        const { name, username, profile, active } = selected
        const saved = await apiPut<User>(target, { name, username, profile, active: !active })
        setUsers(users.map((u) => (u.id === saved.id ? saved : u)))
        edit(saved)
        setStatus(saved.active ? 'Usuario reactivado.' : 'Usuario desactivado.')
      }
    } catch {
      setStatus('No se pudo cambiar la cuenta. Revisa los permisos y los administradores activos.')
    } finally {
      setSaving(false)
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    const body = { ...draft, name: draft.name.trim(), username: draft.username.trim() }
    if (!body.name || !body.username) {
      setStatus('Completa los dos nombres.')
      return
    }
    setSaving(true)
    setStatus('')
    try {
      const saved = id === undefined ? await apiPost<User>(url, body) : await apiPut<User>(url + '/' + id, body)
      const list = [...users.filter((u) => u.id !== saved.id), saved].sort((a, b) =>
        a.name.localeCompare(b.name, 'es'),
      )
      setUsers(list)
      setPage(Math.floor(list.indexOf(saved) / 5))
      edit(saved)
      if (id === undefined && saved.active) {
        await generateTemporary(saved.id, true)
        return
      }
      setStatus(
        id === undefined ? 'Usuario creado.' : saved.active ? 'Cambios guardados.' : 'Usuario desactivado.',
      )
    } catch (err) {
      setStatus(
        err instanceof Error && err.message.includes('en uso')
          ? 'Nombre de usuario en uso.'
          : 'No se pudo guardar. Revisa los datos.',
      )
    } finally {
      setSaving(false)
    }
  }
  const active = users.filter((u) => u.active).length
  const can = useCan()
  const [contactsImport,setContactsImport]=useState(false)
  const [importing,setImporting]=useState(false)
  const [report, setReport] = useState<ContactReport | null>(null)
  const { add, edit: canEditProducts } = useRights()
  const other = tab === 'import' || tab === 'users' || tab === 'permissions' ? null : CONFIG_TAB_CONTENT[tab]
  return (
    <section className="db-main cfg">
      {report && <ContactImportReport report={report} close={() => setReport(null)} />}
      <header className="db-title">
        <div>
          <h1>Configuración</h1>
          <span>Administración y preferencias de la aplicación</span>
        </div>
        <ActionButton action="back" disabled={saving} onClick={onBack}>
          Volver al inicio
        </ActionButton>
        {tab === 'users' && (
          <ActionButton action="create" customIcon className="db-primary" disabled={saving || loading || error} onClick={() => edit()}>
            <UserPlus />
            Nuevo usuario
          </ActionButton>
        )}
      </header>
      <div className="cfg-tabs">
        {[
          { key: 'users' as const, label: 'Usuarios' },
          { key: 'permissions' as const, label: 'Permisos' },
          ...CONFIG_TABS,
        ].map(({ key, label }, i) => {
          const Icon = icons[i]
          return (
            <button
              key={key}
              disabled={saving}
              style={{ '--metric-color': colors[i] } as CSSProperties}
              aria-pressed={tab === key}
              onClick={() => {
                setTemporary('')
                setTab(key)
              }}
            >
              <Icon />
              {label}
            </button>
          )
        })}
      </div>
      {tab === 'permissions' ? (
        <Permissions />
      ) : tab === 'import' ? (
        <article className="cfg-info cfg-product-import">
          <div className="ui-tabs">
            <button disabled={importing} aria-pressed={!contactsImport} onClick={()=>setContactsImport(false)}>Productos</button>
            <button aria-pressed={contactsImport} onClick={()=>setContactsImport(true)}>Contactos</button>
          </div>
          {contactsImport ? <>
            <p>Excel o CSV · Hasta 10 MB. Campos obligatorios: Contacto_ID, Contacto_Nombre y Cliente_ID.</p>
            <p>Los identificadores de cliente desconocidos crearán empresas provisionales.</p>
            {can('contacts',2) && can('contacts',4) ? <FileField label="Importar contactos" accept=".csv,.xlsx,.xlsm" disabled={importing}
              caption={importing?'Importando…':'Archivo de contactos'} onChange={async e=>{
                const file=e.target.files?.[0]
                e.target.value=''
                if(!file || !confirm('¿Importar '+file.name+'? Se crearán contactos y empresas provisionales para los Cliente_ID desconocidos. Las filas válidas se guardarán aunque otras fallen.'))return
                setImporting(true)
                try{
                  const data=new FormData()
                  data.set('file',file)
                  data.set('confirmed','true')
                  const result=await apiPostForm<{imported:number;errors:string[]}>('/contacts/import/file',data)
                  setReport({ ...result, file: file.name })
                } catch(error) {
                  let detail = error instanceof Error ? error.message : String(error)
                  try { detail = JSON.parse(detail)?.detail || detail } catch { /* Texto sin JSON */ }
                  setReport({file:file.name, imported:null, errors:[String(detail)]})
                } finally { setImporting(false) }
              }}/> : <b>Necesitas permisos de creación y edición de contactos.</b>}
          </> : <>
          <p>Importa el catálogo de productos desde Excel (.xlsx), CSV o JSON.</p>
          <p>Campos obligatorios: almacen_id y articulo_id.</p>
          <p>Al confirmar, se actualizarán los productos con el mismo identificador y se crearán los nuevos.</p>
          {add && canEditProducts ? (
            <ImportFile kind="productos" label="Archivo de productos" />
          ) : (
            <b>Necesitas permisos de creación y edición de productos para importar.</b>
          )}
          </>}
        </article>
      ) : other ? (
        <article className="cfg-info">
          <h2>{other.title}</h2>
          <p>{other.description}</p>
          <div>
            {other.badges.map((b) => (
              <span key={b}>{b}</span>
            ))}
          </div>
          {other.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          <b>Vista de referencia · Operaciones deshabilitadas</b>
        </article>
      ) : loading ? (
        <p>Cargando usuarios…</p>
      ) : error ? (
        <p role="alert">
          No se pudieron cargar los usuarios.{' '}
          <ActionButton action="refresh"
            onClick={() => {
              setLoading(true)
              retry(attempt + 1)
            }}
          >
            Reintentar
          </ActionButton>
        </p>
      ) : (
        <div className="cfg-cols">
          <article>
            <header>
              <h2>
                <Users />
                Usuarios
              </h2>
              <span>
                {active} activos · {users.length - active} inactivos
              </span>
            </header>
            <div className="cfg-list">
              {users.slice(page * 5, page * 5 + 5).map((u) => (
                <button key={u.id} disabled={saving} aria-pressed={u.id === id} onClick={() => edit(u)}>
                  <b>
                    {u.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((word) => word[0])
                      .join('')
                      .toUpperCase()}
                  </b>
                  <span title={u.name + ' · ' + u.username}>
                    <strong>{u.name}</strong>
                    <small>
                      {u.username} · {u.profile}
                    </small>
                  </span>
                  <em className={u.active ? '' : 'inactive'}>{u.active ? 'Activo' : 'Inactivo'}</em>
                </button>
              ))}
              {!users.length && <p>Aún no hay usuarios.</p>}
            </div>
            <footer>
              {users.length ? page * 5 + 1 : 0}–{Math.min(users.length, page * 5 + 5)} de {users.length} usuarios
              <div>
                <button aria-label="Página anterior" disabled={!page || saving} onClick={() => setPage(page - 1)}>
                  <ChevronLeft />
                </button>
                <button
                  aria-label="Página siguiente"
                  disabled={(page + 1) * 5 >= users.length || saving}
                  onClick={() => setPage(page + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </footer>
          </article>
          <article>
            <form onSubmit={submit}>
              <h2>
                <UserRound />
                {id ? 'Ficha de usuario' : 'Crear usuario'}
                {selected && (
                  <span className="cfg-actions">
                    <ActionButton action={selected.active?'reverse':'create'} type="button" disabled={saving || protectedUser} onClick={() => manage(false)}>
                      {selected.active ? 'Desactivar' : 'Reactivar'}
                    </ActionButton>
                    <ActionButton action="delete" customIcon type="button" disabled={saving || protectedUser} onClick={() => manage(true)}>
                      <Trash2 />
                      Eliminar
                    </ActionButton>
                  </span>
                )}
              </h2>
              <label>
                Nombre completo
                <input
                  required
                  maxLength={100}
                  disabled={saving}
                  value={draft.name}
                  placeholder="Nombre y apellidos"
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                Nombre de usuario
                <input
                  required
                  maxLength={48}
                  pattern="[A-Za-z0-9._\-]+"
                  title="Letras sin acentos, números, punto, guion y guion bajo"
                  disabled={saving}
                  value={draft.username}
                  placeholder="Identificador de acceso"
                  onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                />
              </label>
              <div className="cfg-fields">
                <label>
                  Perfil
                  <select
                    disabled={saving}
                    value={draft.profile}
                    onChange={(e) => setDraft({ ...draft, profile: e.target.value as Draft['profile'] })}
                  >
                    {profiles.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Estado
                  <select
                    disabled={saving || !!selected}
                    value={draft.active ? 'Activo' : 'Inactivo'}
                    onChange={(e) => setDraft({ ...draft, active: e.target.value === 'Activo' })}
                  >
                    <option>Activo</option>
                    <option>Inactivo</option>
                  </select>
                </label>
              </div>
              <div className="cfg-note">
                <b>{draft.profile}</b> {descriptions[draft.profile]}
                <br />
                {temporary ? (
                  <span>
                    Temporal · <code>{temporary}</code>{' '}
                    <ActionButton action="copy" type="button" onClick={copyTemporary}>
                      Copiar
                    </ActionButton>
                  </span>
                ) : id &&
                  id !== session?.account.id &&
                  draft.active &&
                  users.some((u) => u.id === id && u.active) ? (
                  <ActionButton action="key" type="button" disabled={saving} onClick={resetAccess}>
                    Generar contraseña temporal
                  </ActionButton>
                ) : id === session?.account.id && id ? (
                  'Tu cuenta se gestiona desde Inicio.'
                ) : draft.active ? (
                  id ? (
                    'Guarda los cambios antes de generar la contraseña.'
                  ) : (
                    'Al crear el usuario se generará una contraseña temporal.'
                  )
                ) : (
                  'Las cuentas inactivas no tienen acceso.'
                )}
              </div>
              <footer>
                <ActionButton action="close" type="button" disabled={saving} onClick={() => edit()}>
                  Cancelar
                </ActionButton>
                <span role="status">{status}</span>
                <ActionButton action="save" customIcon disabled={saving || Boolean(id && id === session?.account.id)} className="db-primary">
                  <Check />
                  {saving ? 'Guardando…' : id ? 'Guardar cambios' : 'Crear usuario'}
                </ActionButton>
              </footer>
            </form>
          </article>
        </div>
      )}
    </section>
  )
}

type ContactReport = {file: string; imported: number | null; errors: string[]}

function ContactImportReport({report, close}: {report: ContactReport; close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (element.showModal) element.showModal()
    else element.setAttribute('open', '')
    return () => element.close?.()
  }, [])
  return (
    <dialog ref={dialog} aria-labelledby="ct-report-title" className="ui-dialog ct-report" onCancel={close}>
      <div className="ui-head" id="ct-report-title"><Users />Importación de contactos</div>
      <div className="ct-result">
        <strong>{report.file}</strong>
        {report.imported === null ? <b role="alert">No se pudo confirmar el resultado</b> :
          <div className="ct-summary">
            <strong>Importados · {report.imported}</strong>
            <strong data-errors={report.errors.length > 0}>Errores · {report.errors.length}</strong>
          </div>}
        {!!report.errors.length && <div className="ct-issues">
          <table className="ui-table">
            <thead><tr><th>Fila</th><th>Incidencia</th></tr></thead>
            <tbody>{report.errors.map((error,index) => {
              const match = /^Fila (\d+):\s*/i.exec(error)
              const reason = error.slice(match?.[0].length ?? 0).split('[SQL:')[0].trim()
              return <tr key={index}><td>{match?.[1] ?? '—'}</td>
                <td>{/UNIQUE constraint failed: contactos\.contacto_id/i.test(reason)
                  ? 'El identificador del contacto ya existe.' : reason}</td>
              </tr>
            })}</tbody>
          </table>
        </div>}
        <div className="ui-tools"><ActionButton action="close" onClick={close}>Cerrar</ActionButton></div>
      </div>
    </dialog>
  )
}
