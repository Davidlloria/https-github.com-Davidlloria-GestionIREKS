import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { useState } from 'react'
import { FileCheck2, Upload, ArrowLeft, Check, X } from 'lucide-react'
import { apiPostForm } from '../api/http'
import { base, date, fmt, visibleNumber, sum, type Order } from './orderLedger'
import './DeliveryImport.css'

const labels = { all: 'Todas', ok: 'Validadas', unknown: 'Sin vincular', split: 'Reparto', check: 'Revisar' }
const tags = { ok: '✓ Validado', unknown: '! Sin vincular', split: '↔ Reparto', check: '! Revisar' }
type Status = keyof typeof tags
type Row = {
  code: string
  name: string
  units: number
  kg: number | null
  lot: string
  expiry: string | null
  notes: string[]
  state: Status
  alternatives: { order: string; units: number }[]
}
type Plan = {
  number: string
  day: string
  target: string
  reference: string | null
  previous: boolean
  warnings: string[]
  lines: Row[]
  token: string
}
type Result = { number: string; already: boolean; imported: number }
type Props = { order: Order; close: () => void; done: (r: Result) => void }

export function DeliveryImport({ order, close, done }: Props) {
  const [file, setFile] = useState<File>()
  const [plan, setPlan] = useState<Plan>()
  const [filter, setFilter] = useState<keyof typeof labels>('all')
  const [index, pick] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lines = plan?.lines ?? []
  const issues = lines.filter((l) => l.state !== 'ok')
  const warning = !!(issues.length || plan?.warnings.length)
  const current = lines[index]
  const kg = lines.every((l) => l.kg !== null) ? fmt(sum(lines, (l) => l.kg ?? 0)) : '—'
  const url = base + 'import/delivery/' + encodeURIComponent(order.pedido_id)
  function reset() {
    setConfirm(false)
    setAccept(false)
    setError('')
    setPlan(undefined)
    setFilter('all')
    pick(0)
  }
  async function submit() {
    if (!file || busy) return
    if (plan && !confirm) {
      setConfirm(true)
      return
    }
    if (plan && warning && !accept) return
    setBusy(true)
    setError('')
    const data = new FormData()
    data.set('file', file)
    try {
      if (plan) {
        data.set('confirm', plan.token)
        data.set('accept', String(accept))
        done(await apiPostForm<Result>(url, data))
      } else {
        const next = await apiPostForm<Plan>(url, data)
        setPlan(next)
        pick(
          Math.max(
            0,
            next.lines.findIndex((l) => l.state === 'unknown' || l.state === 'check' || l.state === 'split'),
          ),
        )
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : ''
      let detail = ''
      try {
        detail = JSON.parse(message).detail
      } catch {
        /* Network or non-JSON error */
      }
      setError(
        typeof detail === 'string' && detail
          ? detail
          : plan
            ? 'No se pudo verificar el resultado. Actualiza Pedidos antes de reintentar.'
            : 'No se pudo leer el documento. Revisa el archivo y la conexión.',
      )
      setAccept(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="od-mask">
      <form
        className="di"
        role="dialog"
        aria-modal="true"
        aria-label="Importar albarán"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h3>
          <FileCheck2 />
          Importar albarán{' '}
          <small>
            {order.almacen_nombre} · Semana {order.semana}
          </small>
        </h3>
        {!plan ? (
          <div className="di-file">
            <strong>
              Pedido {visibleNumber(order) || 'sin número'} · {date(order.pedido_fecha)}
            </strong>
            <FileField
              label="Seleccionar albarán"
              name={file?.name}
              onClear={() => {
                reset()
                setFile(undefined)
              }}
              accept=".pdf,.json,.csv,.xlsx,.xlsm"
              disabled={busy}
              onChange={(e) => {
                reset()
                setFile(e.target.files?.[0])
              }}
            />
            <small>PDF, Excel, CSV o JSON · Hasta 20 MB</small>
          </div>
        ) : (
          <>
            <div className="di-info">
              <span>
                Albarán<b>{plan.number}</b>
              </span>
              <span>
                Fecha albarán<b>{date(plan.day)}</b>
              </span>
              <span>
                Pedido en archivo<b>{plan.target || '—'}</b>
              </span>
              <span>
                Fecha pedido
                <b>
                  {date(order.pedido_fecha)}
                  {plan.reference && plan.reference !== order.pedido_fecha ? ' / ' + date(plan.reference) : ''}
                </b>
              </span>
              <span>
                Pedido local
                <b>
                  {visibleNumber(order) || 'Sin número'}
                  {!plan.previous && plan.target && plan.target !== visibleNumber(order)
                    ? ' → ' + plan.target
                    : ''}
                </b>
              </span>
              <ActionButton action="open"
                type="button"
                title={file?.name}
                disabled={busy}
                onClick={() => {
                  reset()
                  setFile(undefined)
                }}
              >
                Cambiar archivo
              </ActionButton>
            </div>
            {!confirm ? (
              <>
                <div className="di-tabs">
                  {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => {
                    const n = lines.filter((l) => k === 'all' || l.state === k).length
                    return (
                      n > 0 && (
                        <button
                          type="button"
                          data-kind={k}
                          key={k}
                          aria-pressed={filter === k}
                          onClick={() => {
                            setFilter(k)
                            pick(lines.findIndex((l) => k === 'all' || l.state === k))
                          }}
                        >
                          {labels[k]} · {n}
                        </button>
                      )
                    )
                  })}
                </div>
                <div key={filter} className="od-scroll">
                  <table aria-label="Artículos del albarán">
                    <thead>
                      <tr>
                        {['Código', 'Descripción', 'Kilos', 'Envases', 'Lote', 'Cons. pref.', 'Validación'].map(
                          (t) => (
                            <th key={t}>{t}</th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map(
                        (l, i) =>
                          (filter === 'all' || l.state === filter) && (
                            <tr
                              key={i}
                              data-kind={l.state}
                              className={index === i ? 'picked' : ''}
                              onClick={() => pick(i)}
                            >
                              <td>{l.code}</td>
                              <td>{l.name}</td>
                              <td>{l.kg === null ? '—' : fmt(l.kg)}</td>
                              <td>{fmt(l.units)}</td>
                              <td>{l.lot || '—'}</td>
                              <td>{date(l.expiry || '')}</td>
                              <td>
                                <button type="button" aria-pressed={index === i}>
                                  {tags[l.state]}
                                </button>
                              </td>
                            </tr>
                          ),
                      )}
                    </tbody>
                  </table>
                </div>
                {current && (
                  <div className="di-detail" data-kind={current.state} aria-live="polite">
                    <b>
                      {current.code} · {current.name}
                    </b>
                    <div>
                      {current.notes.join(' ')}
                      {current.state === 'ok' && 'Referencia reconocida en el pedido.'}
                      {current.alternatives.length > 0 &&
                        ' Posible reparto con ' +
                          current.alternatives
                            .slice(0, 3)
                            .map((a) => a.order + ' (' + fmt(a.units) + ' uds.)')
                            .join(', ') +
                          (current.alternatives.length > 3 ? ' y otros pedidos.' : '.')}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="di-tabs">
                  <strong>
                    {plan.previous ? 'Revisar actualización' : 'Confirmar importación'} · {file?.name}
                  </strong>
                </div>
                <div className="od-scroll di-review">
                  {!warning && <p>Todos los artículos están identificados y coinciden con el pedido.</p>}
                  {issues.map((l, i) => (
                    <p key={i} data-kind={l.state}>
                      <b>
                        {l.code} · {l.name} · {tags[l.state]}
                      </b>{' '}
                      {l.notes.join(' ')} {l.state === 'split' && 'Revisar asignación entre pedidos.'}
                    </p>
                  ))}
                </div>
              </>
            )}
            <div className="di-total">
              <b>Total albarán · {lines.length} líneas</b>
              <b>{kg} kg</b>
              <b>{fmt(sum(lines, (l) => l.units))} envases</b>
            </div>
            {plan.warnings.length > 0 && <div className="di-warning">{plan.warnings.join(' ')}</div>}
            {confirm && warning && (
              <label className="di-accept">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={accept}
                  onChange={(e) => setAccept(e.target.checked)}
                />
                Acepto los avisos
                {issues.some((l) => l.state === 'unknown')
                  ? ' y dejar las referencias sin vincular pendientes de revisión'
                  : ''}
              </label>
            )}
          </>
        )}
        {error && (
          <div className="di-error" role="alert">
            {error}
          </div>
        )}
        <footer>
          <small>La importación no confirma la llegada ni aumenta el stock.</small>
          <ActionButton action="close" customIcon type="button" disabled={busy} onClick={close}>
            <X />
            Cancelar
          </ActionButton>
          {confirm && (
            <ActionButton action="back" customIcon
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirm(false)
                setAccept(false)
                setError('')
              }}
            >
              <ArrowLeft />
              Volver
            </ActionButton>
          )}
          <ActionButton action={confirm?'import':'review'} customIcon
            className="primary"
            type="submit"
            disabled={busy || !file || (confirm && warning && !accept) || !!(plan && error)}
          >
            {confirm ? <Check /> : <Upload />}
            {busy
              ? 'Procesando…'
              : !plan
                ? 'Vista previa'
                : confirm
                  ? plan.previous
                    ? 'Confirmar actualización'
                    : 'Confirmar importación'
                  : plan.previous
                    ? 'Revisar actualización'
                    : 'Importar albarán'}
          </ActionButton>
        </footer>
      </form>
    </div>
  )
}
