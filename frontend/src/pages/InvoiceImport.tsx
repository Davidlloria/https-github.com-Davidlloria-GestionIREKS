import { useState } from 'react'
import { FileCheck2, Upload, ArrowLeft, Check, X } from 'lucide-react'
import { apiPostForm } from '../api/http'
import { base, date, fmt, visibleNumber, sum, type Order } from './orderLedger'
import './DeliveryImport.css'

import './InvoiceImport.css'
type Line = {
  code: string
  name: string
  lot: string
  expiry: string | null
  units: number
  kg: number
  price: number
  discount: number
  net: number
  tariff: boolean
  recovered: boolean
}
type Comparison = Pick<Line, 'code' | 'name' | 'lot' | 'units' | 'kg'> & {
  delivered: number
  weight: number | null
  dates: string[]
  issue: string
}
type Invoice = { number: string; day: string; note: string; existing: boolean; lines: Line[] }
type Plan = { token: string; invoices: Invoice[]; checks: Record<string, Comparison[] | null> }
type Result = { message: string; imported: number }
type Props = { order: Order; close: () => void; done: (r: Result) => void }

export function InvoiceImport({ order, close, done }: Props) {
  const [file, setFile] = useState<File>()
  const [plan, setPlan] = useState<Plan>()
  const [view, setView] = useState(0)
  const [index, pick] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [accept, setAccept] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const invoices = plan?.invoices ?? []
  const invoice = invoices[index]
  const lines = invoice?.lines ?? []
  const checks = plan?.checks ?? {}
  const check = checks[invoice?.note]
  const changes = Object.values(checks).filter((rows) => rows === null).length
  const differences = Object.values(checks)
    .flatMap((rows) => rows ?? [])
    .filter((row) => row.issue).length
  const review = invoices.flatMap((i) => i.lines).filter((l) => l.tariff || l.recovered).length
  const warning = !!(differences || changes || review)
  const fresh = invoices.filter((i) => !i.existing)
  const url = base + 'import/invoice/' + encodeURIComponent(order.pedido_id)
  function reset() {
    setConfirm(false)
    setAccept(false)
    setError('')
    setPlan(undefined)
    setView(0)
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
        pick(0)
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
        className="di fi"
        role="dialog"
        aria-modal="true"
        aria-label="Importar facturas"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <h3>
          <FileCheck2 />
          Importar facturas{' '}
          <small>
            {order.almacen_nombre} · Semana {order.semana}
          </small>
        </h3>
        {!plan ? (
          <div className="di-file">
            <strong>
              Pedido {visibleNumber(order) || 'sin número'} · {date(order.pedido_fecha)}
            </strong>
            <label>
              Seleccionar archivo
              <input
                type="file"
                accept=".pdf,.json,.csv,.xlsx,.xlsm"
                disabled={busy}
                onChange={(e) => {
                  reset()
                  setFile(e.target.files?.[0])
                }}
              />
            </label>
            <small>PDF, Excel, CSV o JSON · Hasta 20 MB</small>
          </div>
        ) : (
          <>
            <div className="di-info">
              <span>
                Pedido{' '}
                <b>
                  {visibleNumber(order) || 'Sin número'} · {order.almacen_nombre}
                </b>
              </span>
              {!confirm && (
                <>
                  <select
                    aria-label="Factura del archivo"
                    disabled={busy}
                    value={index}
                    onChange={(e) => {
                      pick(Number(e.target.value))
                      setView(0)
                    }}
                  >
                    {invoices.map((i, k) => (
                      <option key={i.number} value={k}>
                        {k + 1}/{invoices.length} · Factura {i.number} · {date(i.day)}{' '}
                        {i.existing ? '· Ya importada' : ''}
                      </option>
                    ))}
                  </select>
                  <span>
                    Albarán{' '}
                    <b>
                      {invoice.note} · {check === null ? 'Por crear' : 'Existente'}
                    </b>
                  </span>
                </>
              )}
              <button type="button" disabled={busy} onClick={reset}>
                Cambiar archivo
              </button>
            </div>
            {confirm ? (
              <>
                <div className="di-total">
                  <b>Confirmar archivo completo</b>
                  {fresh.length} facturas nuevas · {changes} albaranes nuevos
                </div>
                <div className="od-scroll di-review">
                  {invoices.map((i) => (
                    <p key={i.number}>
                      <b>
                        {i.existing ? 'Omitir duplicado' : 'Importar'} · Factura {i.number}
                      </b>{' '}
                      · {date(i.day)} · {fmt(sum(i.lines, (l) => l.net))} € · Albarán {i.note}
                    </p>
                  ))}
                  {Object.entries(checks).map(([n, rows]) => (
                    <p key={n}>
                      <b>Albarán {n}</b> ·{' '}
                      {rows === null
                        ? 'Crear con fecha de factura, sin confirmar recepción'
                        : 'Conservar sin cambios · ' + rows.filter((r) => r.issue).length + ' diferencias'}
                    </p>
                  ))}
                  {invoices.map((i) =>
                    i.lines
                      .filter((l) => l.recovered || l.tariff)
                      .map((l, k) => (
                        <p key={i.number + '-' + k}>
                          {i.number} · {l.code} · {l.tariff ? 'Precio distinto de tarifa ' : ''}
                          {l.recovered ? 'Cifras recuperadas' : ''}
                        </p>
                      )),
                  )}
                </div>
                <div className="di-total">
                  <b>Neto a importar</b>
                  {fmt(sum(fresh, (i) => sum(i.lines, (l) => l.net)))} €
                </div>
                {warning && (
                  <label className="di-accept">
                    <input
                      type="checkbox"
                      checked={accept}
                      disabled={busy}
                      onChange={(e) => setAccept(e.target.checked)}
                    />
                    Acepto los avisos y las operaciones indicadas para todo el archivo.
                  </label>
                )}
              </>
            ) : (
              <>
                <div className="di-tabs">
                  {[
                    'Factura · ' + lines.length,
                    check === null ? 'Albarán por crear' : 'Cotejo por lote',
                    'Diferencias · ' + (check?.filter((r) => r.issue).length ?? 0),
                  ].map((label, k) => (
                    <button
                      key={k}
                      type="button"
                      data-kind={k === 0 ? 'all' : k === 2 ? 'check' : check === null ? 'split' : 'ok'}
                      aria-pressed={view === k}
                      disabled={k === 2 && !check}
                      onClick={() => setView(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {view > 0 && check && (
                  <small className="fi-hint">
                    Suma de las facturas del archivo para este albarán · Kg de albarán calculados con el peso del
                    catálogo
                  </small>
                )}
                <div className="od-scroll" key={index + '-' + view}>
                  {view === 0 || !check ? (
                    <table>
                      <thead>
                        <tr>
                          {[
                            'Código',
                            'Artículo',
                            'Lote',
                            'Cons. pref.',
                            'Uds.',
                            'Kg',
                            ...(view ? [] : ['€/kg', 'Dto. %', 'Neto €']),
                          ].map((t) => (
                            <th key={t}>{t}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l, k) => (
                          <tr key={k}>
                            <td>{l.code}</td>
                            <td>
                              {l.name}
                              {l.tariff && <small>Precio distinto de tarifa</small>}
                              {l.recovered && <small>Cifras recuperadas</small>}
                            </td>
                            <td>{l.lot || '—'}</td>
                            <td>{l.expiry ? date(l.expiry) : '—'}</td>
                            <td>{fmt(l.units)}</td>
                            <td>{fmt(l.kg)}</td>
                            {!view && (
                              <>
                                <td>{fmt(l.price)}</td>
                                <td>{fmt(l.discount)}</td>
                                <td>{fmt(l.net)}</td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          {[
                            'Código',
                            'Artículo',
                            'Lote',
                            'Uds. fact.',
                            'Uds. alb.',
                            'Kg fact.',
                            'Kg alb.',
                            'Δ kg',
                            'Validación',
                          ].map((t) => (
                            <th key={t}>{t}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {check
                          .filter((r) => view === 1 || r.issue)
                          .map((r, k) => (
                            <tr key={k}>
                              <td>{r.code}</td>
                              <td>{r.name}</td>
                              <td>
                                {r.lot || '—'}
                                <small>{r.dates.map(date).join(', ')}</small>
                              </td>
                              <td>{fmt(r.units)}</td>
                              <td>{fmt(r.delivered)}</td>
                              <td>{fmt(r.kg)}</td>
                              <td>{r.weight === null ? '—' : fmt(r.weight)}</td>
                              <td>{r.weight === null ? '—' : fmt(r.kg - r.weight)}</td>
                              <td data-kind={r.issue ? 'check' : 'ok'}>{r.issue || '✓ Cuadra'}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                  {view === 2 && !check?.some((r) => r.issue) && (
                    <p>Sin diferencias en el albarán {invoice.note}.</p>
                  )}
                </div>
                <div className="di-total">
                  <b>Factura {invoice.number}</b>
                  {fmt(sum(lines, (l) => l.units))} uds. · {fmt(sum(lines, (l) => l.kg))} kg · Neto{' '}
                  {fmt(sum(lines, (l) => l.net))} €
                </div>
              </>
            )}
            {warning && (
              <div className="di-warning">
                Archivo completo · {differences} diferencias · {review} líneas a revisar · {changes} albaranes por
                crear
              </div>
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
          <button type="button" disabled={busy} onClick={close}>
            <X />
            Cancelar
          </button>
          {confirm && (
            <button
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
            </button>
          )}
          <button
            className="primary"
            type="submit"
            disabled={
              (!!plan && !fresh.length && !changes) ||
              busy ||
              !file ||
              (confirm && warning && !accept) ||
              !!(plan && error)
            }
          >
            {confirm ? <Check /> : <Upload />}
            {busy
              ? 'Procesando…'
              : !plan
                ? 'Vista previa'
                : !fresh.length && !changes
                  ? 'Ya importado'
                  : confirm
                    ? 'Confirmar importación'
                    : 'Revisar importación'}
          </button>
        </footer>
      </form>
    </div>
  )
}
