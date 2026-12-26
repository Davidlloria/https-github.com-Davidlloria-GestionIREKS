import { ActionButton } from '../components/AppButton'
import { useCan } from '../session'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, FilePen, Plus, Save, Trash, X } from 'lucide-react'
import { apiGet, apiPost, apiPut, apiDelete } from '../api/http'
import './AgendaDialog.css'

export type Activity = {
  agenda_id: string
  cliente_codigo: number
  cliente_nombre: string
  isla_nombre: string
  fecha_actividad: string
  fecha_seguimiento: string | null
  tipo: string
  estado: string
  prioridad: string
  responsable: string
  resumen: string
}
type Draft = Omit<Activity, 'agenda_id' | 'cliente_codigo' | 'cliente_nombre' | 'isla_nombre'> & {
  cliente_id: string
  detalle: string
}
type Choice = { cliente_id: string; label: string }
const types: Record<string, string> = {
  visita_prevista: 'Visita prevista',
  visita_realizada: 'Visita realizada',
  llamada: 'Llamada',
  seguimiento: 'Seguimiento',
  desarrollo_futuro: 'Desarrollo futuro',
  incidencia: 'Incidencia',
  nota: 'Nota',
}
const states: Record<string, string> = {
  pendiente: 'Pendiente',
  hecho: 'Hecha',
  aplazado: 'Aplazada',
  cancelado: 'Cancelada',
}
const priorities: Record<string, string> = { alta: 'Alta', media: 'Media', normal: 'Normal', baja: 'Baja' }
const dateLabel = (date: string | null) => (date ? date.split('-').reverse().join('/') : '—')
const customerLabel = (row: Activity) => [row.cliente_codigo || '', row.cliente_nombre].filter(Boolean).join(' · ')
const path = '/agenda/activities'
type Mode = 'new' | Activity
function Modal({
  title,
  children,
  close,
  busy = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    return () => el.close?.()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      className="ag-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <header>
        <CalendarDays />
        <h2>{title}</h2>
        <ActionButton action="close" customIcon type="button" aria-label="Cerrar ventana" disabled={busy} onClick={close}>
          <X />
        </ActionButton>
      </header>
      {children}
    </dialog>,
    document.body,
  )
}

export function AgendaList({
  rows,
  open,
  close,
}: {
  rows: Activity[]
  open: (mode: Mode) => void
  close: () => void
}) {
  const can = useCan()
  const [selected, setSelected] = useState('')
  const [page, setPage] = useState(0)
  const size = 8
  const offset = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1)) * size
  const visible = rows.slice(offset, offset + size)
  const current = visible.find((row) => row.agenda_id === selected) ?? visible[0]
  return (
    <Modal title="Agenda completa" close={close}>
      <div className="ag-list">
        <div className="ag-tools">
          <ActionButton action="create" customIcon className="ag-primary" disabled={!can('agenda', 2)} onClick={() => open('new')}>
            <Plus />
            Nueva actividad
          </ActionButton>
          <ActionButton action="edit" customIcon disabled={!current || !can('agenda', 12)} onClick={() => open(current)}>
            <FilePen />
            Editar
          </ActionButton>
          <span>{rows.length} actividades</span>
        </div>
        <table aria-label="Actividades de agenda">
          <thead>
            <tr>
              {['Fecha', 'Seguimiento', 'Cliente', 'Isla', 'Tipo', 'Estado', 'Resumen', 'Responsable'].map(
                (label) => (
                  <th key={label}>{label}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr
                key={row.agenda_id}
                aria-selected={row === current}
                tabIndex={0}
                onClick={() => setSelected(row.agenda_id)}
                onDoubleClick={() => can('agenda', 12) && open(row)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && can('agenda', 12)) open(row)
                  if (e.key === ' ') {
                    e.preventDefault()
                    setSelected(row.agenda_id)
                  }
                }}
              >
                {[
                  dateLabel(row.fecha_actividad),
                  dateLabel(row.fecha_seguimiento),
                  customerLabel(row),
                  row.isla_nombre || 'Sin isla',
                  types[row.tipo] || row.tipo,
                  states[row.estado] || row.estado,
                  row.resumen || '—',
                  row.responsable || '—',
                ].map((text, i) => (
                  <td key={i} title={text}>
                    {text}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={8}>Sin actividades registradas.</td>
              </tr>
            )}
          </tbody>
        </table>
        <footer>
          {rows.length > size && (
            <>
              <button
                disabled={!offset}
                aria-label="Página anterior"
                onClick={() => setPage((offset - size) / size)}
              >
                <ChevronLeft />
              </button>
              {offset + 1}–{offset + visible.length} de {rows.length}
              <button
                disabled={offset + size >= rows.length}
                aria-label="Página siguiente"
                onClick={() => setPage((offset + size) / size)}
              >
                <ChevronRight />
              </button>
            </>
          )}
          <ActionButton action="close" className="ag-end" onClick={close}>
            Cerrar
          </ActionButton>
        </footer>
      </div>
    </Modal>
  )
}

export function ActivityEditor({
  row,
  today,
  close,
  changed,
}: {
  row: Activity | null
  today: string
  close: () => void
  changed: () => void
}) {
  const can = useCan()
  const [draft, setDraft] = useState<Draft>()
  const [choices, setChoices] = useState<Choice[]>([])
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [follow, setFollow] = useState(today)
  const url = row ? path + '/' + encodeURIComponent(row.agenda_id) : path
  useEffect(() => {
    let active = true
    async function load() {
      if (row) {
        const result = await apiGet<Draft & { agenda_id: string }>(url)
        if (!active) return
        const { agenda_id, ...values } = result
        if (agenda_id !== row.agenda_id) throw Error()
        setDraft(values)
        setFollow(values.fecha_seguimiento || today)
      } else {
        const customers = await apiGet<Choice[]>('/agenda/customers')
        if (!active) return
        if (!customers.length) {
          setError('No hay clientes activos disponibles.')
          return
        }
        setChoices(customers)
        setDraft({
          cliente_id: '',
          fecha_actividad: today,
          fecha_seguimiento: null,
          tipo: 'seguimiento',
          estado: 'pendiente',
          prioridad: 'normal',
          responsable: '',
          resumen: '',
          detalle: '',
        })
      }
    }
    load().catch(() => {
      if (active) setError('No se pudo cargar el formulario. Cierra y vuelve a intentarlo.')
    })
    return () => {
      active = false
    }
  }, [row, today, url])
  function change(key: keyof Draft, value: string | null) {
    setError('')
    setDraft((d) => d && { ...d, [key]: value })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!draft || busy) return
    if (!draft.cliente_id) {
      setError('Selecciona un cliente.')
      return
    }
    if (!draft.resumen.trim() && !draft.detalle.trim()) {
      setError('Indica el resumen o el detalle de la actividad.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (row) await apiPut(url, draft)
      else await apiPost(url, draft)
      changed()
    } catch {
      setError('No se pudo guardar. Comprueba los datos y vuelve a intentarlo.')
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    if (!row || busy) return
    setBusy(true)
    try {
      await apiDelete(url)
      changed()
    } catch {
      setConfirm(false)
      setError('No se pudo eliminar la actividad. Vuelve a intentarlo.')
    } finally {
      setBusy(false)
    }
  }
  function cancel() {
    if (confirm) setConfirm(false)
    else close()
  }
  return (
    <Modal
      title={confirm ? 'Eliminar actividad' : row ? 'Editar actividad' : 'Nueva actividad'}
      close={cancel}
      busy={busy}
    >
      {confirm && row ? (
        <div className="ag-confirm">
          <p>
            Se eliminará la actividad de <strong>{row.cliente_nombre}</strong> del {dateLabel(row.fecha_actividad)}
            . ¿Continuar?
          </p>
          <footer>
            <ActionButton action="close" disabled={busy} onClick={cancel}>
              Cancelar
            </ActionButton>
            <ActionButton action="delete" customIcon className="ag-danger" disabled={busy || !can('agenda', 8)} onClick={remove}>
              <Trash />
              Confirmar eliminación
            </ActionButton>
          </footer>
        </div>
      ) : (
        <form className="ag-form" onSubmit={submit}>
          {draft ? (
            <fieldset disabled={busy}>
              <label className="ag-two">
                Cliente
                {row ? (
                  <input readOnly value={customerLabel(row)} />
                ) : (
                  <select value={draft.cliente_id} onChange={(e) => change('cliente_id', e.target.value)}>
                    <option value="">Selecciona un cliente</option>
                    {choices.map((c) => (
                      <option key={c.cliente_id} value={c.cliente_id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label>
                Fecha actividad
                <input
                  required
                  type="date"
                  value={draft.fecha_actividad}
                  onChange={(e) => change('fecha_actividad', e.target.value)}
                />
              </label>
              {(
                [
                  ['tipo', 'Tipo', types],
                  ['estado', 'Estado', states],
                  ['prioridad', 'Prioridad', priorities],
                ] as const
              ).map(([key, label, options]) => (
                <label key={key}>
                  {label}
                  <select value={draft[key]} required onChange={(e) => change(key, e.target.value)}>
                    {key === 'tipo' && row && ['visita', 'demo'].includes(row.tipo) && (
                      <option value={row.tipo}>{row.tipo === 'demo' ? 'Demo' : 'Visita'} (anterior)</option>
                    )}
                    {Object.entries(options).map(([value, name]) => (
                      <option key={value} value={value}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                Responsable
                <input
                  maxLength={255}
                  value={draft.responsable}
                  onChange={(e) => change('responsable', e.target.value)}
                />
              </label>
              <label className="ag-two">
                Resumen
                <input maxLength={255} value={draft.resumen} onChange={(e) => change('resumen', e.target.value)} />
              </label>
              <label className="ag-wide">
                Detalle
                <textarea rows={3} value={draft.detalle} onChange={(e) => change('detalle', e.target.value)} />
              </label>
              <label className="ag-follow">
                <input
                  type="checkbox"
                  checked={draft.fecha_seguimiento !== null}
                  onChange={(e) => change('fecha_seguimiento', e.target.checked ? follow : null)}
                />
                Tiene seguimiento
              </label>
              <label>
                Fecha de seguimiento
                <input
                  type="date"
                  required
                  disabled={draft.fecha_seguimiento === null}
                  value={follow}
                  onChange={(e) => {
                    setFollow(e.target.value)
                    change('fecha_seguimiento', e.target.value)
                  }}
                />
              </label>
            </fieldset>
          ) : (
            !error && <p>Cargando…</p>
          )}
          {error && <div role="alert">{error}</div>}
          <footer>
            {row && draft && (
              <ActionButton action="delete" customIcon
                type="button"
                className="ag-danger"
                disabled={busy || !can('agenda', 8)}
                onClick={() => setConfirm(true)}
              >
                <Trash />
                Eliminar
              </ActionButton>
            )}
            <ActionButton action="close" type="button" className="ag-end" disabled={busy} onClick={cancel}>
              Cancelar
            </ActionButton>
            <ActionButton action="save" customIcon type="submit" className="ag-primary" disabled={!draft || busy || !can('agenda', row ? 4 : 2)}>
              <Save />
              {busy ? 'Guardando…' : 'Guardar'}
            </ActionButton>
          </footer>
        </form>
      )}
    </Modal>
  )
}
