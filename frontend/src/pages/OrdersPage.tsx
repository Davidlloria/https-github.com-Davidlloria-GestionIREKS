import { ActionButton } from '../components/AppButton'
import { AppTableTotals, type TableTotals } from '../components/AppTableTotals'
import { orderTotals, receiptTotals } from './orderTotals'
import { Billing } from './Billing'
import { InvoiceImport } from './InvoiceImport'
import { DeliveryImport } from './DeliveryImport'
import { NewOrder } from './NewOrder'
import { useState, useMemo, useEffect, useRef, type ReactNode } from 'react'
import {
  Plus,
  FilePen,
  Trash2,
  Sheet,
  Mail,
  Printer,
  HelpCircle,
  RefreshCw,
  Maximize2,
  Minimize2,
  ClipboardList,
  ArrowLeftRight,
  FileText,
  TriangleAlert,
  Package,
  Clock,
} from 'lucide-react'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import { apiDelete, apiPut } from '../api/http'
import { deleteOrder } from '../api/orders'
import {
  isCadelsa,
  visibleNumber,
  base,
  date,
  fmt,
  loadDesk,
  project,
  sum,
  today,
  type Order,
  type Desk,
  type Receipt,
} from './orderLedger'
import { OrderOutlook } from './OrderOutlook'
import { OrderExcel } from './OrderExcel'
import { CadelsaImport } from './CadelsaImport'
import { OrderDialog, type Task } from './OrderDialog'
import { ReceiptIncident } from './ReceiptIncident'
import { CaseStatus, IncidentPanel } from './IncidentPanel'
import { ReceiptSplit } from './ReceiptSplit'
import './OrdersPage.css'
import { groupCases } from './orderLedger'
import { LotBadge, LotSummary } from './LotIncidents'

function receptionState(entries: Receipt[]) {
  const transit = entries.some((r) => r.recepcion_fisica_pendiente)
  const arrived = entries.map((r) => r.fecha_recepcion_fisica).filter(Boolean).sort().at(-1) || ''
  const status = !entries.length ? 'Sin líneas' : transit ? 'En tránsito' : 'Recibido'
  return { transit, arrived, status }
}

const tabs = ['Pedido', 'Albarán', 'Incidencias', 'Factura', 'Pendientes']
const icons = [ClipboardList, Package, TriangleAlert, FileText, Clock]
const months = 'Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre'.split(
  ' ',
)
const current = today().slice(0, 4)
const compare = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), 'es', { numeric: true })
function Grid({
  totals,
  heads,
  rows,
  context,
  title,
}: {
  totals?: TableTotals
  title?: string
  context?: (e: React.MouseEvent, key: string) => void
  heads: string[]
  rows: {
    cells: ReactNode[]
    sort?: (string | number)[]
    key: string
    select?: () => void
    editRow?: () => void
    active?: boolean
  }[]
}) {
  const [by, set] = useState({ i: -1, d: 1 })
  const selected = useRef<HTMLTableRowElement>(null)
  const focusKey =
    title === 'Incidencias del pedido' || title === 'Artículos del albarán'
      ? rows.find((r) => r.active)?.key
      : undefined
  useEffect(() => {
    if (focusKey) selected.current?.scrollIntoView?.({ block: 'nearest' })
  }, [focusKey])

  const sorted =
    by.i < 0
      ? rows
      : [...rows].sort(
          (a, b) =>
            by.d * compare(a.sort?.[by.i] ?? String(a.cells[by.i]), b.sort?.[by.i] ?? String(b.cells[by.i])),
        )
  return (
    <div className="od-scroll" onContextMenu={context ? (e) => context(e, '') : undefined}>
      <table aria-label={title}>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i}>
                <button onClick={() => set({ i, d: by.i === i ? -by.d : 1 })}>
                  {h}
                  {by.i === i ? (by.d === 1 ? ' ↑' : ' ↓') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {!rows.length && (
            <tr>
              <td colSpan={heads.length} style={{ textAlign: 'center', padding: 18 }}>
                Sin registros para esta selección.
              </td>
            </tr>
          )}
          {sorted.map((row) => (
            <tr
              key={row.key}
              ref={row.active ? selected : null}
              onContextMenu={
                context
                  ? (e) => {
                      e.stopPropagation()
                      row.select?.()
                      context(e, row.key)
                    }
                  : undefined
              }
              className={row.active ? 'picked' : ''}
              onClick={row.select}
              onDoubleClick={
                row.editRow
                  ? (e) => {
                      if (!(e.target as Element).closest('a,button:not(td:first-child button)')) row.editRow?.()
                    }
                  : undefined
              }
            >
              {row.cells.map((cell, i) => (
                <td key={i}>{i === 0 && row.select ? <button onClick={row.select}>{cell}</button> : cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {totals && <AppTableTotals {...totals} />}
      </table>
    </div>
  )
}
function Header({ o, notes, receipts, open }: {
  o: Order
  notes: Desk['notes']
  receipts: Receipt[]
  open: () => void
}) {
  const [show, setShow] = useState(false)
  const eta = new Date(o.pedido_fecha)
  eta.setUTCDate(eta.getUTCDate() + 14)
  const first = notes[0]?.albaran_numero || 'Sin número'
  return (
    <div className="od-fields" data-cadelsa={isCadelsa(o)}>
      <label>
        Semana<b>{o.semana}</b>
      </label>
      <div className="od-note-field">
        N.º albarán
        {notes.length ? (
          <div className="od-note-link" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
            <button
              type="button"
              aria-label={'Ver albarán ' + first + (notes.length > 1 ? ' y ' + (notes.length - 1) + ' más' : '')}
              aria-describedby={show ? 'od-note-info' : undefined}
              onFocus={() => setShow(true)}
              onBlur={() => setShow(false)}
              onKeyDown={(e) => { if (e.key === 'Escape') setShow(false) }}
              onClick={() => {
                setShow(false)
                open()
              }}
            >
              <span>{first}</span>
              {notes.length > 1 && <strong>+{notes.length - 1}</strong>}
            </button>
            {show && (
              <div id="od-note-info" role="tooltip">
                {notes.map((n) => {
                  const { status, arrived, transit } = receptionState(receipts.filter(r => r.albaran_id === n.albaran_id))
                  return (
                    <div key={n.albaran_id}>
                      <strong>{n.albaran_numero || 'Sin número'}</strong>
                      <span>{date(n.albaran_fecha)}</span>
                      <span className={transit ? 'od-wait' : 'od-arrived'}>
                        {status}{!transit && arrived ? ' · ' + date(arrived) : ''}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : <b className="od-note-pending">Pendiente</b>}
      </div>
      {!isCadelsa(o) && (
        <label>
          N.º pedido<b>{visibleNumber(o) || '—'}</b>
        </label>
      )}
      <label>
        Fecha<b>{date(o.pedido_fecha)}</b>
      </label>
      <label>
        Llegada estimada<b>{isNaN(+eta) ? '—' : date(eta.toISOString().slice(0, 10))}</b>
      </label>
    </div>
  )
}
export function OrdersPage() {
  const [tick, reload] = useState(0)
  const query = useAsyncResource(loadDesk, null, [tick])
  return (
    <section className="od ui-grid">
      {query.error ? (
        <p role="alert">
          {query.error}
          <ActionButton action="refresh" onClick={() => reload(tick + 1)}>Reintentar</ActionButton>
        </p>
      ) : query.data ? (
        <Workspace {...query.data} refresh={() => reload(tick + 1)} loading={query.loading} />
      ) : (
        <p>Cargando pedidos…</p>
      )}
    </section>
  )
}
function Workspace({
  orders,
  data: d,
  refresh,
  loading,
}: {
  orders: Order[]
  data: Desk
  refresh: () => void
  loading: boolean
}) {
  const can = useCan(),
    add = can('orders', 2),
    edit = can('orders', 4),
    del = can('orders', 8)
  const [client, setClient] = useState(
    () =>
      d.warehouses.find((w) => /^igsa\b/i.test(w.label.trim()))?.value ??
      orders.find((a) => /^igsa\b/i.test(a.almacen_nombre))?.almacen_id ??
      '',
  )
  const [menu, showMenu] = useState<{ x: number; y: number; id: string; row?: string } | null>(null)
  useEffect(() => {
    if (!menu) return
    const close = () => showMenu(null)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const outside = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('.od-menu'))) close()
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', key)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', outside, true)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', key)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', outside, true)
    }
  }, [menu])
  const [year, Y] = useState(current),
    [from, F] = useState(1),
    [to, T] = useState(12),
    [search, S] = useState('')
  const [id, pick] = useState(''),
    [tab, choose] = useState(0),
    [wide, expand] = useState(false),
    [width, resize] = useState(38)
  const [noteId, N] = useState(''),
    [invoiceId, I] = useState(''),
    [lineId, L] = useState(''),
    [incidentId, J] = useState(''),
    [history, H] = useState(false)
  const [imported, markImported] = useState<{ before: Desk; pid: string; number: string } | null>(null)
  const [excel, setExcel] = useState('')
  const [task, open] = useState<Task | null>(null),
    [msg, say] = useState(''),
    [busy, lock] = useState(false)
  const [sort, order] = useState({ i: 2, d: -1 })
  const list = useRef<HTMLDivElement>(null)
  const map = useMemo(() => new Map(orders.map((o) => [o.pedido_id, project(d, o.pedido_id)])), [orders, d])
  const state = (o: Order) =>
    map.get(o.pedido_id)?.status ||
    ({ E: 'Enviado', M: 'Modificado', P: 'Pendiente' } as Record<string, string>)[o.pedido_estado] ||
    'Borrador'
  const key = (o: Order) =>
    [o.almacen_nombre, visibleNumber(o), o.pedido_fecha, o.semana, o.total_kg, state(o)][sort.i]
  const filtered = orders
    .filter((o) => {
      const m = +o.pedido_fecha.slice(5, 7)
      return (
        (!client || o.almacen_id === client) &&
        o.pedido_fecha.startsWith(year) &&
        m >= from &&
        m <= to &&
        (o.almacen_nombre + ' ' + visibleNumber(o)).toLowerCase().includes(search.toLowerCase())
      )
    })
    .sort((a, b) => sort.d * compare(key(a), key(b)))
  const o = filtered.find((x) => x.pedido_id === id) || filtered[0]
  const pid = o?.pedido_id || '',
    p = map.get(pid) ?? project(d, '')
  // Wait for the refreshed ledger so a review can never target a stale receipt.
  if (imported && imported.before !== d) {
    markImported(null)
    if (imported.pid === pid) {
      const note = p.notes.find((n) => n.albaran_numero === imported.number)
      const next = p.own.find((r) => r.review && r.albaran_id === note?.albaran_id) ?? p.own.find((r) => r.review)
      N(next?.albaran_id ?? note?.albaran_id ?? '')
      if (next) {
        L(next.item_id)
        say('')
        open({ kind: 'Repartir', line: next })
      }
    }
  }
  const number = (k: string) => {
    const a = orders.find((x) => x.pedido_id === k)
    return a && isCadelsa(a) ? date(a.pedido_fecha) : a?.pedido_numero || 'S/N'
  }
  function go(k: string, warehouse?: string) {
    filterLots('')
    setClient(warehouse ?? orders.find((a) => a.pedido_id === k)?.almacen_id ?? '')
    Y('')
    F(1)
    T(12)
    S('')
    pick(k)
    N('')
    L('')
  }
  useEffect(() => {
    list.current?.querySelector('.picked')?.scrollIntoView?.({ block: 'nearest' })
  }, [pid, wide, sort])
  const invoices = d.invoices.filter((x) => x.pedido_id === pid)
  const inv = invoices.find((x) => x.factura_id === invoiceId) || invoices[0]
  const note = p.notes.find((x) => x.albaran_id === noteId) || p.notes[0]
  const receipt = note ? p.own.filter((x) => x.albaran_id === note.albaran_id) : []
  const reception = receptionState(receipt)
  const [filterNote, filterLots] = useState('')
  const cases = groupCases(p.incidents)
  const affected = receipt.filter((r) => cases.has(r.item_id))
  const scope = JSON.stringify([pid, note?.albaran_id])
  const filteredLots = filterNote === scope && affected.length > 0
  const visibleLots = filteredLots ? affected : receipt
  const line = visibleLots.find((x) => x.item_id === lineId) || visibleLots[0]
  const selectedCases = line ? cases.get(line.item_id) : undefined
  const [caseView, showCase] = useState({ id: '', view: 'main' })
  const opened = p.incidents.filter((a) => a.shortage && a.shortage !== 'resuelta')
  const incident = p.incidents.find((x) => x.incidencia_id === incidentId) || opened[0] || p.incidents[0]
  const show = (view: string) => showCase({ id: incident.incidencia_id, view })
  const item = p.items.find((x) => x.id === lineId) || p.items[0]
  const reference = (id: string) => d.products[id]?.short_code?.trim() || d.products[id]?.code || ''
  const product = (k: string) => d.products[k]?.name || 'Sin descripción'
  const weight = (r: Receipt) => d.products[r.articulo_id]?.weight || 0
  const ordered = orderTotals(p.items)
  const delivered = receiptTotals(visibleLots, pid, weight)
  const received = (r: Receipt) => (r.recepcion_fisica_pendiente ? 0 : r.units)
  const pending = (d.pending?.[o?.almacen_id || ''] ?? []).map((a) => ({ ...a, w: d.products[a.id]?.weight || 0 }))
  async function run(fn: () => Promise<unknown>) {
    if (busy || loading) return
    lock(true)
    say('')
    try {
      const result = await fn()
      open(null)
      if (typeof result === 'string' && result) say(result)
      refresh()
    } catch (e) {
      let text = e instanceof Error ? e.message : 'No se pudo completar'
      try {
        const detail = JSON.parse(text).detail
        if (typeof detail === 'string') text = detail
      } catch {
        /* plain message */
      }
      say(text)
    } finally {
      lock(false)
    }
  }
  const ask = (text: string, fn: () => Promise<unknown>) => {
    if (window.confirm(text)) void run(fn)
  }
  const remove = (kind: string, uid: string, label: string) =>
    ask('¿Eliminar ' + label + ' del pedido ' + number(pid) + '?', () =>
      apiDelete(base + kind + '/' + uid + '?pid=' + encodeURIComponent(pid)),
    )
  const link = (k: string, text: string) => (
    <button
      className="violet"
      onClick={(e) => {
        e.stopPropagation()
        go(k)
      }}
    >
      {text} {number(k)}
    </button>
  )
  const action = (label: string, t: Task, ok: boolean) => (
    <ActionButton action={label.startsWith('Importar')?'import':label.startsWith('Editar')?'edit':label==='Repartir'?'assign':label==='Nueva'?'create':'alert'}
      disabled={!ok}
      onClick={() => {
        say('')
        open(t)
      }}
    >
      {label}
    </ActionButton>
  )
  function context(e: React.MouseEvent, row: string) {
    e.preventDefault()
    if (row || tab === 0) showMenu({ x: e.clientX, y: e.clientY, id: pid, row })
    else showMenu(null)
  }
  const selectedPending = pending.find((a) => a.origin + ':' + a.id === menu?.row)
  const historyRows =
    menu?.row && tab === 0
      ? orders
          .filter(
            (a) =>
              a.almacen_id === o.almacen_id &&
              a.pedido_id !== pid &&
              a.pedido_fecha <= o.pedido_fecha &&
              map.get(a.pedido_id)?.items.some((x) => x.id === menu.row && x.lines.length),
          )
          .sort(
            (a, b) =>
              b.pedido_fecha.localeCompare(a.pedido_fecha) || b.pedido_numero.localeCompare(a.pedido_numero),
          )
          .slice(0, 5)
      : []
  const splits = line ? Object.entries(line.split) : []
  const years = [...new Set([current, ...orders.map((x) => x.pedido_fecha.slice(0, 4))])].sort().reverse()
  const actions = (context: boolean) => (
    <>
      <ActionButton action="create" customIcon
        className="good"
        aria-label="Nuevo pedido"
        disabled={!add}
        onClick={() => open({ kind: 'Nuevo pedido' })}
      >
        <Plus />
        Nuevo
      </ActionButton>
      <ActionButton action="edit" customIcon disabled={!o || !edit} onClick={() => open({ kind: 'Editar pedido' })}>
        <FilePen />
        Editar
      </ActionButton>
      <ActionButton action="delete" customIcon
        className="danger"
        disabled={!o || !del}
        onClick={() => ask('¿Eliminar el pedido ' + number(pid) + ' definitivamente?', () => deleteOrder(pid))}
      >
        <Trash2 />
        Eliminar
      </ActionButton>
      {!context && (
        <ActionButton action="import" customIcon className="violet" disabled={!add || !edit} onClick={() => open({ kind: 'Importar Cadelsa' })}>
          <Sheet />
          Imp. Cadelsa
        </ActionButton>
      )}
      <ActionButton action="excel" customIcon
        data-action="excel"
        disabled={!edit || !o}
        onClick={() => {
          showMenu(null)
          setExcel(pid)
        }}
      >
        <Sheet />
        Exportar
      </ActionButton>
      <ActionButton action="mail" customIcon disabled={!edit || !o} onClick={() => open({ kind: 'Enviar' })}>
        <Mail />
        Enviar
      </ActionButton>
      <ActionButton action="print" customIcon
        disabled={!edit || !o}
        onClick={() =>
          ask('¿Imprimir el pedido ' + number(pid) + '?', () => apiPut(base + 'output/' + pid + '/print'))
        }
      >
        <Printer />
        Imprimir
      </ActionButton>
      {!context && (
        <ActionButton action="refresh" customIcon data-action="refresh" onClick={refresh} aria-label="Actualizar pedidos">
          <RefreshCw />
        </ActionButton>
      )}
      <ActionButton action="help" customIcon data-action="help" onClick={() => open({ kind: 'Ayuda' })}>
        <HelpCircle />
        Ayuda
      </ActionButton>

      {context && (
        <ActionButton action="assign" customIcon
          className="violet"
          disabled={!edit || !p.own.length}
          onClick={() => {
            say('')
            const r = p.own.find((r) => r.review) ?? p.own[0]
            filterLots('')
            choose(1)
            N(r.albaran_id)
            L(r.item_id)
            open({ kind: 'Repartir', line: r })
          }}
        >
          <ArrowLeftRight />
          Asignar recepciones
        </ActionButton>
      )}
    </>
  )
  return (
    <>
      <fieldset disabled={busy || loading} className="od-toolbar ui-toolbar">
        {actions(false)}
      </fieldset>
      {menu && menu.id === pid && (
        <div
          role="group"
          aria-label={menu.row === undefined ? 'Acciones del pedido' : 'Acciones de ' + tabs[tab]}
          className="od-menu"
          style={{
            left: Math.max(0, Math.min(menu.x, window.innerWidth - 318)),
            top: Math.max(0, Math.min(menu.y, window.innerHeight - 352)),
          }}
          onClick={() => showMenu(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menu.row === undefined ? (
            actions(true)
          ) : tab === 0 ? (
            <>
              {action('Editar pedido', { kind: 'Editar pedido', focusId: menu.row }, edit)}
              {menu.row && (
                <div className="od-history">
                  <b>Últimos pedidos del artículo</b>
                  {!historyRows.length && <small>Sin pedidos anteriores</small>}
                  {historyRows.map((a) => (
                    <small key={a.pedido_id}>
                      {date(a.pedido_fecha)} · {visibleNumber(a) || 'Sin número'} ·{' '}
                      {fmt(map.get(a.pedido_id)?.items.find((x) => x.id === menu.row)?.qty ?? 0)} uds.
                    </small>
                  ))}
                </div>
              )}
            </>
          ) : tab === 1 && line ? (
            <>
              <ActionButton action="refresh"
                disabled={!edit || d.products[line.articulo_id]?.mapping_pending === false}
                onClick={() => run(() => apiPut(base + 'mapping/' + encodeURIComponent(line.item_id)))}
              >
                Refrescar
              </ActionButton>
              {action(
                'Registrar faltante de recepción',
                { kind: 'Registrar faltante', receiptId: line.item_id },
                add && !line.recepcion_fisica_pendiente,
              )}
              {action('Registrar otra incidencia', { kind: 'Nueva incidencia', receiptId: line.item_id }, add)}
              <ActionButton action="delete"
                className="danger"
                disabled={!del}
                onClick={() =>
                  ask(
                    '¿Eliminar la línea de ' +
                      product(line.articulo_id) +
                      ' del albarán ' +
                      line.albaran_numero +
                      ' y su entrada de almacén?',
                    () => apiDelete(base + 'line/' + line.item_id + '?pid=' + encodeURIComponent(pid)),
                  )
                }
              >
                Eliminar
              </ActionButton>
            </>
          ) : tab === 2 && incident ? (
            <>
              <ActionButton action="edit" onClick={() => show('main')}>
                {incident.shortage ? 'Seguimiento' : 'Editar incidencia'}
              </ActionButton>
              <ActionButton action="attach" onClick={() => show('files')}>Adjuntos</ActionButton>
              <ActionButton action="delete"
                disabled={!del || !!incident.shortage}
                onClick={() => remove('incident', incident.incidencia_id, 'la incidencia')}
              >
                Eliminar incidencia
              </ActionButton>
            </>
          ) : selectedPending ? (
            <>
              {action('Editar', { kind: 'Editar pendiente', pending: selectedPending }, edit)}
              <ActionButton action="delete"
                disabled={!del}
                className="danger"
                onClick={() =>
                  ask(
                    '¿Eliminar el pendiente de ' +
                      fmt(selectedPending.pending) +
                      ' uds. de ' +
                      product(selectedPending.id) +
                      ' del pedido ' +
                      number(selectedPending.origin) +
                      '? Se conservarán las unidades recibidas.',
                    () =>
                      apiDelete(
                        base +
                          'pending/' +
                          encodeURIComponent(selectedPending.origin) +
                          '/' +
                          encodeURIComponent(selectedPending.id) +
                          '?expected=' +
                          encodeURIComponent(selectedPending.pending),
                      ),
                  )
                }
              >
                Eliminar
              </ActionButton>
            </>
          ) : null}
        </div>
      )}
      {msg && !task && (
        <div className="od-msg" role="status">
          {msg}
          <button onClick={() => say('')}>×</button>
        </div>
      )}
      <div
        className="od-work"
        style={{ gridTemplateColumns: wide ? '1fr' : width + '% 8px minmax(0,1fr)' }}
        inert={busy || loading}
      >
        {!wide && (
          <>
            <aside>
              <h3 className="ui-head" aria-label="Pedidos">
                <ClipboardList />
                Pedidos<small>{filtered.length} visibles</small>
              </h3>
              <div className="od-filters">
                <select aria-label="Año" value={year} onChange={(e) => Y(e.target.value)}>
                  <option value="">Todos</option>
                  {years.map((y) => (
                    <option key={y}>{y}</option>
                  ))}
                </select>
                {[from, to].map((m, i) => (
                  <select
                    key={i}
                    aria-label={i ? 'Mes final' : 'Mes inicial'}
                    value={m}
                    onChange={(e) => {
                      const v = +e.target.value
                      if (i) {
                        T(v)
                        F(Math.min(v, from))
                      } else {
                        F(v)
                        T(Math.max(v, to))
                      }
                    }}
                  >
                    {months.map((n, j) => (
                      <option key={n} value={j + 1}>
                        {n}
                      </option>
                    ))}
                  </select>
                ))}
                <label className="od-client">
                  Cliente/Distribuidor
                  <select
                    aria-label="Cliente/Distribuidor"
                    value={client}
                    onChange={(e) => {
                      setClient(e.target.value)
                      S('')
                      pick('')
                      L('')
                    }}
                  >
                    <option value="">Todos</option>
                    {d.warehouses
                      .filter((w) => w.value)
                      .map((w) => (
                        <option key={w.value} value={w.value}>
                          {w.label}
                        </option>
                      ))}
                  </select>
                </label>
                <input
                  type="search"
                  aria-label="Buscar pedido"
                  placeholder="Buscar pedido o cliente…"
                  value={search}
                  onChange={(e) => S(e.target.value)}
                />
              </div>
              <div className="od-head">
                {['Almacén', 'N.º', 'Fecha', 'Sem.', 'Kg', 'Estado'].map((s, i) => (
                  <button key={s} onClick={() => order({ i, d: sort.i === i ? -sort.d : 1 })}>
                    {s}
                    {sort.i === i ? (sort.d === 1 ? '↑' : '↓') : ''}
                  </button>
                ))}
              </div>
              <div className="od-scroll" ref={list}>
                {filtered.map((a) => {
                  const info = map.get(a.pedido_id)!
                  return (
                    <button
                      key={a.pedido_id}
                      className={'od-order ' + (a === o ? 'picked' : '')}
                      aria-pressed={a === o}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        filterLots('')
                        pick(a.pedido_id)
                        N('')
                        L('')
                        showMenu({ id: a.pedido_id, x: e.clientX, y: e.clientY })
                      }}
                      onClick={() => {
                        filterLots('')
                        pick(a.pedido_id)
                        N('')
                        L('')
                      }}
                    >
                      <span title={a.almacen_nombre}>{a.almacen_nombre}</span>
                      <b title={visibleNumber(a)}>{visibleNumber(a) || '—'}</b>
                      <span>{date(a.pedido_fecha).slice(0, 5)}</span>
                      <span>{a.semana}</span>
                      <b>{fmt(a.total_kg)}</b>
                      <em data-state={state(a)}>{state(a)}</em>
                      {!!info.links.length && (
                        <small
                          className="violet"
                          title={info.links
                            .map(
                              (l) =>
                                product(l.r.articulo_id) +
                                ' · ' +
                                fmt(l.qty) +
                                ' uds. · Albarán ' +
                                l.r.albaran_numero +
                                ' · ' +
                                number(l.other),
                            )
                            .join('\n')}
                        >
                          {info.links
                            .map(
                              (l) =>
                                (l.out ? '↗ Para ' : '↙ Desde ') + number(l.other) + ' · ' + fmt(l.qty) + ' uds.',
                            )
                            .join('　')}
                        </small>
                      )}
                    </button>
                  )
                })}
                {!filtered.length && <p>Sin pedidos en este periodo.</p>}
              </div>
              <footer>
                {filtered.length} pedidos <b>{fmt(sum(filtered, (a) => a.total_kg))} kg</b>
              </footer>
            </aside>
            <input
              className="od-divider"
              type="range"
              min="31"
              max="53"
              aria-label="Ancho del listado"
              value={width}
              onChange={(e) => resize(+e.target.value)}
              onPointerDown={(e) => {
                e.preventDefault()
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (e.buttons) {
                  const b = e.currentTarget.parentElement!.getBoundingClientRect()
                  resize(Math.min(53, Math.max(31, (100 * (e.clientX - b.left)) / b.width)))
                }
              }}
            />
          </>
        )}
        <div className="od-right">
          <article>
            <h3 className="ui-head" data-tone="detail">
              <ClipboardList />
              <span>{o ? o.almacen_nombre + ' · ' + number(pid) : 'Detalle del pedido'}</span>
              <ActionButton action="expand" aria-pressed={wide} customIcon style={{ marginLeft: 'auto' }} onClick={() => expand(!wide)}>
                {wide ? <Minimize2 /> : <Maximize2 />}
                {wide ? 'Restaurar' : 'Ampliar'}
              </ActionButton>
            </h3>
            {o && (
              <Header key={pid} o={o} notes={p.notes} receipts={p.own} open={() => {
                choose(1)
                N(p.notes[0].albaran_id)
                filterLots('')
                L('')
              }} />
            )}
          </article>
          <article>
            <div className="ui-tabs" role="tablist">
              {tabs.map((t, i) => {
                const Icon = icons[i]
                return (
                  <button
                    key={t}
                    role="tab"
                    aria-label={t}
                    aria-selected={i === tab}
                    onClick={() => {
                      choose(i)
                      if (i !== 1 || tab !== 2) L('')
                    }}
                  >
                    <Icon />
                    {t}
                    {i > 0 && o && (
                      <small>{[0, p.notes.length, p.incidents.length, invoices.length, pending.length][i]}</small>
                    )}
                  </button>
                )
              })}
            </div>
            {!o ? (
              <p>Selecciona un pedido.</p>
            ) : (
              <div role="tabpanel" aria-label={tabs[tab]} className="od-content" key={pid + tab}>
                {tab === 0 && (
                  <>
                    <div className="od-tools">{action('Editar pedido', { kind: 'Editar pedido' }, edit)}</div>
                    <Grid
                      context={context}
                      title="Artículos del pedido"
                      heads={['Cód.', 'Artículo', 'Uds. ped.', 'Kg ped.', 'Uds. recib.', 'Kg recib.', 'Δ uds.']}
                      totals={{
                        span: 2,
                        count: p.items.length,
                        cells: [
                          ordered.units,
                          ordered.kg,
                          ordered.received,
                          ordered.weight,
                          { value: ordered.delta, kind: 'delta' },
                        ],
                      }}
                      rows={p.items.map((a) => ({
                        key: a.id,
                        active: item === a,
                        select: () => L(a.id),
                        editRow:
                          edit && !busy && !loading
                            ? () => open({ kind: 'Editar pedido', focusId: a.id })
                            : undefined,
                        sort: [
                          reference(a.id),
                          product(a.id),
                          a.qty,
                          a.qty * a.w,
                          a.received,
                          a.received * a.w,
                          a.received - a.qty,
                        ],
                        cells: [
                          reference(a.id),
                          <>
                            {product(a.id)}
                            {a.incident && <span className="od-flag incident">Incidencia</span>}
                            {a.shared && <span className="od-flag shared">Reparto</span>}
                            {a.splits
                              .filter((r) => r.pedido_id !== pid)
                              .map((r) => (
                                <div key={r.item_id}>
                                  {link(
                                    r.pedido_id,
                                    (r.recepcion_fisica_pendiente ? 'En tránsito ' : '') +
                                      '↙ ' +
                                      fmt(r.split[pid]) +
                                      ' de',
                                  )}
                                </div>
                              ))}
                            {a.credit > 0 && <small> Abono {fmt(a.credit)}</small>}
                          </>,
                          fmt(a.qty),
                          fmt(a.qty * a.w),
                          fmt(a.received),
                          fmt(a.received * a.w),
                          <b
                            className={
                              'od-flag ' +
                              (a.outstanding > 0 ? 'waiting' : a.received >= a.qty && a.qty > 0 ? 'done' : '')
                            }
                            title={
                              a.outstanding > 0
                                ? 'Pendiente de recibir: ' + fmt(a.outstanding) + ' uds.'
                                : a.credit > 0
                                  ? 'Con abono'
                                  : 'Recibido'
                            }
                          >
                            {a.outstanding > 0 ? '↓ ' : a.received >= a.qty && a.qty > 0 ? '✓ ' : ''}
                            {fmt(a.received - a.qty)}
                          </b>,
                        ],
                      }))}
                    />
                    <footer className="od-summary">
                      <span>
                        En albarán para este pedido <b>{fmt(ordered.documented)} kg</b>
                      </span>
                      <b className={ordered.deltaKg <= -0.005 ? 'od-negative' : 'od-positive'}>
                        Diferencia de peso {ordered.deltaKg >= 0.005 ? '+' : ''}
                        {fmt(Math.abs(ordered.deltaKg) < 0.005 ? 0 : ordered.deltaKg)} kg
                      </b>
                    </footer>
                  </>
                )}
                {tab === 1 && (
                  <>
                    <div className="od-tools">
                      {action('Importar albarán', { kind: 'Importar albarán' }, add && edit)}
                      <ActionButton action="delete"
                        disabled={!note || !del}
                        onClick={() => remove('note', note.albaran_id, 'el albarán')}
                      >
                        Eliminar
                      </ActionButton>
                      <button
                        type="button"
                        className="od-reception"
                        data-state={!receipt.length ? 'empty' : reception.transit ? 'pending' : 'received'}
                        disabled={!edit || !reception.transit}
                        title={reception.transit && !edit ? 'Necesitas permiso de edición en Pedidos' : undefined}
                        onClick={() => {
                          say('')
                          open({ kind: 'Confirmar recepción', note })
                        }}
                      >
                        {!note
                          ? 'Sin albarán'
                          : reception.transit
                            ? 'Confirmar recepción'
                            : reception.arrived
                              ? 'Recibido · ' + date(reception.arrived)
                              : reception.status}
                      </button>
                      {action('Repartir', { kind: 'Repartir', line }, edit && !!line)}
                      <ActionButton action="alert"
                        className="od-short"
                        disabled={!add || !line || line.recepcion_fisica_pendiente}
                        onClick={() => open({ kind: 'Registrar faltante', receiptId: line.item_id })}
                      >
                        Registrar faltante
                      </ActionButton>
                      <ActionButton action="alert"
                        className="od-other"
                        disabled={!add || !line}
                        onClick={() => open({ kind: 'Nueva incidencia', receiptId: line.item_id })}
                      >
                        Otra incidencia
                      </ActionButton>
                    </div>
                    <div className="od-notes">
                      <Grid
                        title="Albaranes del pedido"
                        heads={['Albarán', 'Fecha del documento', 'Estado de recepción', 'Fecha de llegada']}
                        rows={p.notes.map((n) => {
                          const entries = p.own.filter((r) => r.albaran_id === n.albaran_id)
                          const { transit, arrived, status } = receptionState(entries)
                          return {
                            key: n.albaran_id,
                            active: n === note,
                            select: () => {
                              filterLots('')
                              N(n.albaran_id)
                              L('')
                            },
                            sort: [n.albaran_numero, n.albaran_fecha, status, arrived],
                            cells: [
                              n.albaran_numero,
                              date(n.albaran_fecha),
                              <strong className={transit ? 'od-wait' : 'od-arrived'}>{status}</strong>,
                              transit ? '—' : date(arrived),
                            ],
                          }
                        })}
                      />
                    </div>
                    {affected.length > 0 && (
                      <div className="lot-bar">
                        <b>Artículos del albarán</b>
                        <ActionButton action="filter" customIcon
                          aria-pressed={filteredLots}
                          onClick={() => {
                            filterLots(filteredLots ? '' : scope)
                            if (!filteredLots && !selectedCases) L(affected[0].item_id)
                          }}
                        >
                          <TriangleAlert />
                          {filteredLots ? 'Ver todas las líneas' : 'Con incidencias · ' + affected.length}
                        </ActionButton>
                      </div>
                    )}
                    <Grid
                      title="Artículos del albarán"
                      context={context}
                      heads={[
                        'Código',
                        'Artículo / lote',
                        'Uds.',
                        'Kg doc.',
                        'Recib.',
                        'Propias',
                        'Otros pedidos',
                      ]}
                      totals={{
                        span: 2,
                        tone: 'green',
                        label: filteredLots ? 'SUBTOTAL' : 'TOTAL',
                        count: visibleLots.length,
                        cells: [
                          delivered.units,
                          delivered.kg,
                          delivered.received,
                          delivered.own,
                          { value: delivered.other, kind: 'shared' },
                        ],
                      }}
                      rows={visibleLots.map((r) => ({
                        key: r.item_id,
                        active: r === line,
                        sort: [
                          r.articulo_codigo,
                          product(r.articulo_id),
                          r.articulo_cantidad,
                          r.articulo_cantidad * weight(r),
                          received(r),
                          r.split[pid] || 0,
                          r.units - (r.split[pid] || 0),
                        ],
                        select: () => L(r.item_id),
                        cells: [
                          r.articulo_codigo,
                          <>
                            <LotBadge
                              product={product(r.articulo_id)}
                              lot={r.articulo_lote}
                              cases={cases.get(r.item_id)}
                              select={() => L(r.item_id)}
                            />
                            <small>
                              {r.articulo_lote} · {date(r.articulo_caducidad)}
                            </small>
                          </>,
                          fmt(r.articulo_cantidad),
                          fmt(r.articulo_cantidad * weight(r)),
                          r.recepcion_fisica_pendiente ? '—' : fmt(r.units),
                          r.recepcion_fisica_pendiente ? '—' : fmt(r.split[pid] || 0),
                          <>
                            {r.recepcion_fisica_pendiente
                              ? '—'
                              : Object.entries(r.split)
                                  .filter(([k]) => k !== pid)
                                  .map(([k, n]) => <div key={k}>{link(k, fmt(n) + ' →')}</div>)}
                            {r.review && 'Revisar'}
                          </>,
                        ],
                      }))}
                    />
                    {line && selectedCases && (
                      <LotSummary
                        key={line.item_id}
                        lot={line.articulo_lote}
                        cases={selectedCases}
                        visit={(id) => {
                          J(id)
                          showCase({ id, view: 'main' })
                          choose(2)
                        }}
                      />
                    )}
                    {line && (
                      <div className="od-split">
                        <b>
                          <ArrowLeftRight /> {product(line.articulo_id)} · {fmt(line.units)} uds.
                        </b>
                        <div className="od-track">
                          {splits.map(([k, n], i) => (
                            <i
                              key={k}
                              style={{
                                width: (100 * n) / (line.units || 1) + '%',
                                background: k === pid ? '#4268d7' : 'hsl(' + (265 + i * 8) + ' 56% 57%)',
                              }}
                            />
                          ))}
                        </div>
                        <div className="od-links">
                          {splits.map(([k, n]) => (
                            <span key={k}>
                              {k === pid ? 'Este pedido' : link(k, 'Ver')} · {fmt(n)} uds. ·{' '}
                              {fmt(n * weight(line))} kg
                            </span>
                          ))}
                          {line.units - sum(splits, (x) => x[1]) > 0.00001 && (
                            <span>Sin asignar / excedente {fmt(line.units - sum(splits, (x) => x[1]))}</span>
                          )}
                        </div>
                      </div>
                    )}
                    <footer className="od-summary">
                      <span>
                        Entrada física <b>{fmt(delivered.receivedKg)} kg</b>
                      </span>
                      <span>
                        Este pedido <b>{fmt(delivered.ownKg)} kg</b>
                      </span>
                      <b className="od-shared">Otros pedidos {fmt(delivered.otherKg)} kg</b>
                    </footer>
                  </>
                )}
                {tab === 2 && (
                  <>
                    <div className="od-tools">
                      {action('Nueva', { kind: 'Nueva incidencia' }, add && !!p.own.length)}
                      {action(
                        'Registrar faltante',
                        { kind: 'Registrar faltante' },
                        add && p.own.some((r) => !r.recepcion_fisica_pendiente),
                      )}
                      <span className="ic-status pendiente">{opened.length} faltantes abiertos</span>{' '}
                      <ActionButton action="delete"
                        disabled={!incident || !del || !!incident.shortage}
                        onClick={() => remove('incident', incident.incidencia_id, 'la incidencia')}
                      >
                        Eliminar
                      </ActionButton>
                    </div>
                    <div className="ic-table">
                      <Grid
                        title="Incidencias del pedido"
                        context={context}
                        heads={['Fecha', 'Código', 'Artículo', 'Lote', 'Albarán', 'Uds.', 'Estado']}
                        rows={p.incidents.map((x) => {
                          const r = p.own.find((a) => a.item_id === x.albaran_item_id)
                          const code = r?.articulo_codigo || '',
                            name = r ? product(r.articulo_id) : '—',
                            lot = r?.articulo_lote || '',
                            note = r?.albaran_numero || ''
                          return {
                            key: x.incidencia_id,
                            select: () => {
                              J(x.incidencia_id)
                              showCase({ id: x.incidencia_id, view: 'main' })
                            },
                            active: incident === x,
                            sort: [
                              x.fecha_incidencia,
                              code,
                              name,
                              lot,
                              note,
                              x.unidades_afectadas,
                              x.shortage || '',
                            ],
                            cells: [
                              date(x.fecha_incidencia),
                              code,
                              <span title={name}>{name}</span>,
                              lot,
                              note,
                              fmt(x.unidades_afectadas),
                              <CaseStatus item={x} />,
                            ],
                          }
                        })}
                      />
                    </div>
                    {incident && (
                      <IncidentPanel
                        key={incident.incidencia_id + '-' + incident.shortage + '-' + incident.unidades_afectadas}
                        item={incident}
                        d={d}
                        line={p.own.find((a) => a.item_id === incident.albaran_item_id)}
                        view={caseView.id === incident.incidencia_id ? caseView.view : 'main'}
                        change={show}
                        run={run}
                      />
                    )}
                  </>
                )}
                {tab === 3 && (
                  <>
                    <div className="od-tools">
                      {action('Importar factura', { kind: 'Importar factura' }, add && edit)}
                      <ActionButton action="delete"
                        disabled={!del || !inv}
                        onClick={() => remove('invoice', inv.factura_id, 'la factura')}
                      >
                        Eliminar factura
                      </ActionButton>
                      {inv && (
                        <select aria-label="Factura" value={inv.factura_id} onChange={(e) => I(e.target.value)}>
                          {invoices.map((x) => (
                            <option key={x.factura_id} value={x.factura_id}>
                              {x.factura_numero} · {date(x.factura_fecha)}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    {inv ? (
                      <Billing key={inv.factura_id} id={inv.factura_id} edit={edit} refresh={refresh} />
                    ) : (
                      <p>Sin facturas para este pedido.</p>
                    )}
                  </>
                )}
                {tab === 4 && (
                  <>
                    <div className="od-tools">
                      <ActionButton action="list" aria-pressed={!history} onClick={() => H(false)}>
                        Pendientes actuales
                      </ActionButton>
                      <ActionButton action="history" aria-pressed={history} onClick={() => H(true)}>
                        Historial de asignaciones
                      </ActionButton>
                    </div>
                    {history ? (
                      <Grid
                        heads={['Albarán', 'Artículo', 'Pedido relacionado', 'Uds.', 'Kg', 'Estado']}
                        rows={p.links.map((l) => ({
                          key: l.r.item_id + l.other,
                          sort: [
                            l.r.albaran_numero,
                            product(l.r.articulo_id),
                            number(l.other),
                            l.qty,
                            l.qty * weight(l.r),
                            l.r.recepcion_fisica_pendiente ? 'En tránsito' : 'Recibido',
                          ],
                          cells: [
                            l.r.albaran_numero,
                            product(l.r.articulo_id),
                            link(l.other, l.out ? '↗ Para' : '↙ Desde'),
                            fmt(l.qty),
                            fmt(l.qty * weight(l.r)),
                            l.r.recepcion_fisica_pendiente ? 'En tránsito' : 'Recibido',
                          ],
                        }))}
                      />
                    ) : (
                      <Grid
                        context={context}
                        heads={['Código', 'Descripción', 'Origen', 'Uds.', 'Asignado', 'Sin servir', 'Kg']}
                        rows={pending.map((a) => ({
                          key: a.origin + ':' + a.id,
                          active: lineId === a.origin + ':' + a.id,
                          select: () => L(a.origin + ':' + a.id),
                          sort: [
                            reference(a.id),
                            product(a.id),
                            number(a.origin),
                            a.qty,
                            a.documented,
                            a.pending,
                            a.pending * a.w,
                          ],
                          cells: [
                            reference(a.id),
                            product(a.id),
                            link(a.origin, 'N.º'),
                            fmt(a.qty),
                            fmt(a.documented),
                            fmt(a.pending),
                            fmt(a.pending * a.w),
                          ],
                        }))}
                      />
                    )}
                    <footer>
                      {history ? 'Asignaciones del pedido' : 'Pendiente de albarán · almacén'}{' '}
                      <b>{history ? p.links.length : fmt(sum(pending, (a) => a.pending * a.w)) + ' kg'}</b>
                    </footer>
                  </>
                )}
              </div>
            )}
          </article>
        </div>
      </div>
      {excel && !task && <OrderExcel pid={excel} close={() => setExcel('')} refresh={refresh} />}
      {task?.kind === 'Enviar' ? (
        <OrderOutlook
          key={pid}
          pid={pid}
          close={() => open(null)}
          done={(status) => {
            open(null)
            say(status === 'drafted' ? 'Borrador abierto en Outlook.' : 'Envío solicitado a Outlook.')
          }}
        />
      ) : task?.kind === 'Importar factura' && o ? (
        <InvoiceImport
          key={pid}
          order={o}
          close={() => open(null)}
          done={(result) => {
            open(null)
            go(pid, o.almacen_id)
            I('')
            say(result.imported + ' líneas de factura importadas.')
            refresh()
          }}
        />
      ) : task?.kind === 'Importar Cadelsa' ? (
        <CadelsaImport
          warehouses={d.warehouses}
          close={() => open(null)}
          done={(id, warehouse) => {
            open(null)
            go(id, warehouse)
            say('Pedido de Cadelsa importado.')
            refresh()
          }}
        />
      ) : task?.kind === 'Importar albarán' && o ? (
        <DeliveryImport
          key={pid}
          order={o}
          close={() => open(null)}
          done={(result) => {
            open(null)
            go(pid, o.almacen_id)
            markImported({ before: d, pid, number: result.number })
            say(
              'Albarán ' +
                result.number +
                (result.already ? ' revisado.' : ' importado · ' + result.imported + ' líneas.'),
            )
            refresh()
          }}
        />
      ) : task?.kind === 'Nuevo pedido' || (task?.kind === 'Editar pedido' && o) ? (
        <NewOrder
          key={task.kind === 'Editar pedido' ? pid : 'new'}
          focusId={task.focusId}
          order={task.kind === 'Editar pedido' ? o : undefined}
          d={d}
          orders={orders}
          initial={client}
          close={() => {
            open(null)
            say('')
          }}
          run={run}
          go={go}
          busy={busy}
          msg={msg}
          canExport={edit}
          onExport={setExcel}
        />
      ) : task?.line && o ? (
        <ReceiptSplit
          key={task.line.item_id}
          initialAll={task.all}
          line={task.line}
          lines={p.own}
          order={o}
          orders={orders}
          products={d.products}
          select={(r, all) => {
            N(r.albaran_id)
            L(r.item_id)
            say('')
            open({ kind: 'Repartir', line: r, all })
          }}
          close={() => {
            open(null)
            say('')
          }}
          run={run}
          busy={busy}
          msg={msg}
        />
      ) : task && (task.kind === 'Registrar faltante' || task.kind === 'Nueva incidencia') ? (
        <ReceiptIncident
          shortage={task.kind === 'Registrar faltante'}
          initial={task.receiptId}
          rows={p.own}
          products={d.products}
          busy={busy}
          msg={msg}
          run={run}
          onCreated={(uid) => {
            J(uid)
            choose(2)
          }}
          close={(uid) => {
            open(null)
            say('')
            if (uid) {
              J(uid)
              choose(2)
              refresh()
            }
          }}
        />
      ) : (
        task && (
          <OrderDialog
            task={task}
            o={o}
            d={d}
            orders={orders}
            close={() => {
              open(null)
              say('')
            }}
            run={run}
            busy={busy}
            msg={msg}
          />
        )
      )}
    </>
  )
}
