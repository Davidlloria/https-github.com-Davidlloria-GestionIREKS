import { ActionButton } from '../components/AppButton'
import { oldestFirst, round, type Candidate } from './receiptAllocation'
import { useState } from 'react'
import { ArrowLeftRight, History, ListOrdered, RefreshCw, RotateCcw } from 'lucide-react'
import { apiGet, apiPut } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { base, fmt, date, isCadelsa, visibleNumber, sum, type Desk, type Order, type Receipt } from './orderLedger'
import './ReceiptSplit.css'

type Review = {
  units: number
  version: number
  fingerprint: string
  candidates: Candidate[]
  allocations: Record<string, number>
  reserved: Record<string, number>
  excess: number
  history: { day: string; kind: string; destinations: [string, number][]; excess: number }[]
}
type Props = {
  line: Receipt
  lines: Receipt[]
  order: Order
  orders: Order[]
  products: Desk['products']
  select: (line: Receipt, all: boolean) => void
  initialAll?: boolean
  close: () => void
  run: (fn: () => Promise<unknown>) => Promise<void>
  msg: string
  busy: boolean
}
const palette = ['#7644b4', '#a163cc', '#593197', '#864eca']
export function ReceiptSplit(props: Props) {
  const url = base + 'review/' + encodeURIComponent(props.line.item_id)
  const query = useAsyncResource(() => apiGet<Review>(url), null, [url])
  return (
    <div className="od-mask">
      <div role="dialog" aria-modal="true" aria-label="Asignar mercancía" className="rs">
        <h3>
          <ArrowLeftRight />
          Asignar mercancía
          <small>
            {props.order.almacen_nombre} ·{' '}
            {isCadelsa(props.order) ? date(props.order.pedido_fecha) : 'Pedido ' + visibleNumber(props.order)}
          </small>
        </h3>
        {query.data ? (
          <Editor {...props} review={query.data} url={url} />
        ) : (
          <div className="rs-row">
            {query.error || 'Consultando pedidos de destino…'}
            <ActionButton action="close" onClick={props.close}>Cerrar</ActionButton>
          </div>
        )}
      </div>
    </div>
  )
}
function Editor({
  line,
  lines,
  order,
  orders,
  products,
  select,
  initialAll,
  close,
  run,
  msg,
  busy,
  review: r,
  url,
}: Props & { review: Review; url: string }) {
  const [all, setAll] = useState(initialAll ?? !line.review)
  const [values, setValues] = useState(r.allocations)
  const [focused, focus] = useState<string | null>(null)
  const [extra, setExtra] = useState(r.excess)
  const [enabled, toggle] = useState(r.excess > 0)
  const [stage, setStage] = useState<'edit' | 'review' | 'history'>('edit')

  const editing = stage === 'edit'
  const pending = lines.filter((l) => l.review)
  const total = r.units
  const weight = products[line.articulo_id]?.weight || 0
  const kg = (n: number) => (weight ? fmt(n * weight) + ' kg' : '—')
  const origin = order.pedido_id
  const candidates = [...r.candidates].sort(
    (a, b) => Number(b.pedido_id === origin) - Number(a.pedido_id === origin) || a.fecha.localeCompare(b.fecha),
  )
  const rows = candidates.map((c, i) => {
    const id = c.pedido_id,
      own = id === origin,
      dest = orders.find((o) => o.pedido_id === id)
    const min = r.reserved[id] ?? 0,
      amount = values[id] ?? 0,
      max = Math.min(total, c.pendiente)
    const label = (isCadelsa(order) ? date(c.fecha) : c.numero) + (dest ? ' · S' + dest.semana : '')
    const invalid =
      !Number.isFinite(amount) ||
      amount < min - 1e-6 ||
      amount > max + 1e-6 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6
    return {
      ...c,
      id,
      own,
      min,
      max,
      amount,
      label,
      invalid,
      color: own ? '#305dc3' : palette[i % palette.length],
    }
  })
  const excess = enabled && Number.isFinite(extra) ? extra : 0
  const remaining = round(total - sum(rows, (c) => c.amount) - excess)
  const other = sum(rows, (c) => (c.own ? 0 : c.amount))
  const dirty =
    enabled !== r.excess > 0 || excess !== r.excess || rows.some((c) => c.amount !== (r.allocations[c.id] ?? 0))
  const bad = rows.find((c) => c.invalid)
  const missing = Object.keys(r.reserved).some((id) => !rows.some((c) => c.id === id))
  const error = missing
    ? 'Actualiza el pedido para revisar las reposiciones vinculadas.'
    : bad
      ? 'Pedido ' + bad.label + ' · Asigna entre ' + fmt(bad.min) + ' y ' + fmt(bad.max) + ' uds.'
      : enabled &&
          (!Number.isFinite(extra) ||
            extra <= 0 ||
            extra > total ||
            Math.abs(extra * 100 - Math.round(extra * 100)) > 1e-6)
        ? 'Indica un excedente válido o desmarca la opción.'
        : remaining < 0
          ? 'La asignación supera la cantidad del albarán.'
          : remaining > 0
            ? 'Quedan ' + fmt(remaining) + ' uds. por asignar o declarar como excedente.'
            : ''
  const segments = [
    ...rows.map((c) => ({ label: c.label, qty: c.amount, color: c.color })),
    { label: 'Excedente', qty: excess, color: '#cc851e' },
    { label: 'Por repartir', qty: remaining, color: '#9aabc0' },
  ].filter((a) => a.qty > 0)
  const reset = () => {
    setValues(r.allocations)
    setExtra(r.excess)
    toggle(r.excess > 0)
    setStage('edit')
  }
  const discard = () => !dirty || confirm('¿Descartar los cambios sin guardar en esta línea?')
  const go = (l: Receipt, show: boolean) => {
    if (l === line) {
      setAll(show)
      return
    }
    if (discard()) select(l, show)
  }
  function save() {
    if (error || stage !== 'review' || busy) return
    void run(() =>
      apiPut(url, {
        version: r.version,
        fingerprint: r.fingerprint,
        allocations: Object.fromEntries(rows.map((c) => [c.id, c.amount])),
        excess,
      }),
    )
  }
  return (
    <fieldset disabled={busy} className="rs-body">
      <div className="rs-source">
        <div>
          <small>Albarán de origen · {date(line.albaran_fecha)}</small>
          <strong>{line.albaran_numero}</strong>
          <small className={line.recepcion_fisica_pendiente ? 'rs-warn' : 'rs-ok'}>
            {line.recepcion_fisica_pendiente ? 'En tránsito · Sin recepción física' : '✓ Recepción confirmada'}
          </small>
        </div>
        <div>
          <label>
            Artículo y lote
            <select
              value={line.item_id}
              disabled={stage === 'review'}
              onChange={(e) => {
                const l = lines.find((l) => l.item_id === e.target.value)
                if (l) go(l, all)
              }}
            >
              {(all ? lines : pending).map((l) => (
                <option key={l.item_id} value={l.item_id}>
                  {l.review ? 'Por revisar' : 'Asignada'} · {l.albaran_numero} · {l.articulo_codigo} ·{' '}
                  {products[l.articulo_id]?.name} · {l.articulo_lote || 'Sin lote'} · {fmt(l.units)} uds.
                </option>
              ))}
            </select>
          </label>
          <label className="rs-check">
            <input
              type="checkbox"
              checked={all}
              disabled={!pending.length || stage === 'review'}
              onChange={(e) => {
                if (!e.target.checked && !line.review) go(pending[0], false)
                else setAll(e.target.checked)
              }}
            />
            Incluir confirmadas · {pending.length} por revisar
          </label>
        </div>
      </div>
      <div className="rs-stats">
        {[
          [line.recepcion_fisica_pendiente ? 'En albarán' : 'Recibidas', total, 'rs-blue'],
          ['Otros pedidos', other, 'rs-violet'],
          [
            remaining < 0 ? 'De más' : remaining ? 'Por repartir' : error ? 'Revisar' : 'Cuadrado',
            Math.abs(remaining),
            bad || remaining < 0 ? 'rs-bad' : error ? 'rs-warn' : 'rs-ok',
          ],
        ].map(([label, n, cls]) => (
          <div key={label} className={String(cls)}>
            {label}
            <b>{Number.isFinite(n) ? fmt(Number(n)) + ' uds.' : '—'}</b>
            <small>{Number.isFinite(n) ? kg(Number(n)) : '—'}</small>
          </div>
        ))}
      </div>
      <div className="rs-head">
        <b>
          {editing
            ? 'Pedidos de destino'
            : stage === 'history'
              ? 'Historial de la línea'
              : 'Comprobar antes de confirmar'}
        </b>
        {editing && (
          <ActionButton action="history" customIcon
            className="rs-violet"
            disabled={!rows.length}
            onClick={() => {
              setValues(oldestFirst(candidates, total, r.reserved))
              toggle(false)
              setExtra(0)
            }}
          >
            <ListOrdered />
            Priorizar antiguos
          </ActionButton>
        )}
        {stage !== 'review' && (
          <ActionButton action="history" customIcon onClick={() => setStage(editing ? 'history' : 'edit')}>
            <History />
            {editing ? 'Historial' : 'Volver al reparto'}
          </ActionButton>
        )}
      </div>
      {stage === 'history' ? (
        <div className="od-scroll">
          {!r.history.length && <p>Sin cambios anteriores registrados.</p>}
          {r.history.map((h, i) => (
            <div className="ic-event" key={i}>
              <b>
                {date(h.day.slice(0, 10))} · {h.day.slice(11, 16)} ·{' '}
                {h.kind === 'automatico' ? 'Automático' : 'Confirmado'}
              </b>
              <div>
                {h.destinations
                  .map(([num, n]) => (isCadelsa(order) ? 'Cadelsa' : 'Pedido ' + num) + ' · ' + fmt(n) + ' uds.')
                  .join(' / ')}{' '}
                · Excedente {fmt(h.excess)} uds.
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="od-scroll">
            <table aria-label="Pedidos de destino">
              <thead>
                <tr>
                  {['Pedido', 'Fecha', 'Pendiente', editing ? 'Asignar uds.' : 'Asignadas', 'Kg', 'Quedarán'].map(
                    (h) => (
                      <th key={h}>{h}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td
                      style={{ boxShadow: 'inset 3px 0 ' + c.color }}
                      className={c.own ? 'rs-blue' : 'rs-violet'}
                    >
                      <b>
                        {!c.own && '↗ '}
                        {c.label}
                      </b>
                      <small>{c.own ? 'Actual' : 'Otro pedido'}</small>
                    </td>
                    <td>{date(c.fecha)}</td>
                    <td>
                      {fmt(c.pendiente)}
                      {c.min > 0 && <small>Reserva {fmt(c.min)}</small>}
                    </td>
                    <td>
                      {editing ? (
                        <input
                          key={String(c.id)}
                          type="number"
                          step=".01"
                          min={c.min}
                          max={c.max}
                          aria-label={'Asignar al pedido ' + c.label}
                          aria-invalid={c.invalid}
                          value={
                            Number.isFinite(c.amount)
                              ? focused === c.id
                                ? String(c.amount)
                                : c.amount.toFixed(2)
                              : ''
                          }
                          onChange={(e) => setValues({ ...values, [c.id]: e.target.valueAsNumber })}
                          onFocus={() => focus(c.id)}
                          onBlur={() => focus(null)}
                        />
                      ) : (
                        fmt(c.amount)
                      )}
                    </td>
                    <td>{Number.isFinite(c.amount) ? kg(c.amount).replace(' kg', '') : '—'}</td>
                    <td className={c.invalid ? 'rs-bad' : c.amount === c.pendiente ? 'rs-ok' : ''}>
                      {Number.isFinite(c.amount) ? fmt(c.pendiente - c.amount) : '—'}
                    </td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={6}>No hay pedidos con pendiente disponible para este artículo.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="rs-extra">
            <label className="rs-check">
              <input
                type="checkbox"
                disabled={!editing}
                checked={enabled}
                onChange={(e) => {
                  toggle(e.target.checked)
                  setExtra(e.target.checked ? Math.max(0, remaining) : 0)
                }}
              />
              Registrar excedente
            </label>
            {enabled && (
              <input
                type="number"
                aria-label="Unidades excedentes"
                disabled={!editing}
                step=".01"
                min={0}
                max={total}
                onFocus={() => focus('extra')}
                onBlur={() => focus(null)}
                value={Number.isFinite(extra) ? (focused === 'extra' ? extra : extra.toFixed(2)) : ''}
                onChange={(e) => setExtra(e.target.valueAsNumber)}
              />
            )}
            <small>{enabled ? kg(excess) : 'Solo para unidades que no corresponden a ningún pedido.'}</small>
          </div>
          <div className="rs-track">
            {segments.map((s, i) => (
              <i
                key={i}
                style={{ flex: s.qty, background: s.color }}
                title={s.label + ' · ' + fmt(s.qty) + ' uds.'}
              />
            ))}
          </div>
          <div className="rs-legend">
            {segments.map((s, i) => (
              <span key={i}>
                <i style={{ background: s.color }} />
                {s.label} · {fmt(s.qty)} uds.
              </span>
            ))}
          </div>
          <div role="status" className={'rs-info ' + (error ? 'rs-warn' : 'rs-ok')}>
            {error ||
              (line.recepcion_fisica_pendiente
                ? 'El reparto no confirma la llegada de la mercancía.'
                : '✓ Reparto completo. No se duplicarán las entradas de almacén.')}
          </div>
        </>
      )}
      {msg && (
        <div className="od-msg" role="alert">
          {msg}
        </div>
      )}
      <footer>
        <ActionButton action="back"
          onClick={() => {
            if (discard()) close()
          }}
        >
          Resolver después
        </ActionButton>
        {editing && (
          <>
            <ActionButton action="refresh" customIcon
              onClick={() => {
                if (
                  confirm(
                    '¿Reevaluar las líneas pendientes de este pedido? Se guardarán las asignaciones automáticas sin ambigüedad y se descartará cualquier edición sin guardar.',
                  )
                )
                  void run(() => apiPut(base + 'reevaluate/' + origin))
              }}
            >
              <RefreshCw />
              Reevaluar pendientes
            </ActionButton>
            <ActionButton action="reset" customIcon onClick={reset}>
              <RotateCcw />
              Restablecer
            </ActionButton>
          </>
        )}
        {stage === 'review' && <ActionButton action="edit" onClick={() => setStage('edit')}>Volver a editar</ActionButton>}
        {stage !== 'history' && (
          <ActionButton action={editing?'review':'save'} className="primary" disabled={!!error} onClick={() => (editing ? setStage('review') : save())}>
            {editing ? 'Revisar reparto' : 'Confirmar reparto'}
          </ActionButton>
        )}
      </footer>
    </fieldset>
  )
}
