import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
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
  pack: number | null
  vat: number | null
  rate: number | null
  year: number | null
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
const metrics = { kg: 'Peso', net: 'Neto', total: 'Total factura' }
const keys = Object.keys(metrics) as (keyof typeof metrics)[]
type Amount = { declared: number | null; calculated: number; status: 'ok' | 'missing' | 'error' }
type Invoice = {
  reference: string
  totals: Record<keyof typeof metrics, Amount> & { tax: number }
  number: string
  day: string
  note: string
  existing: boolean
  lines: Line[]
}
type Plan = { token: string; invoices: Invoice[]; checks: Record<string, Comparison[] | null> }
type Result = { message: string; imported: number }
type Props = { order: Order; close: () => void; done: (r: Result) => void }

function Totals({ invoice }: { invoice: Invoice }) {
  return (
    <div className="fi-stats">
      {keys.map((k) => {
        const a = invoice.totals[k],
          unit = k === 'kg' ? ' kg' : ' €'
        return (
          <div key={k} data-status={a.status}>
            <span>{metrics[k]} · documento</span>
            <strong>{a.declared === null ? 'Sin dato' : fmt(a.declared) + unit}</strong>
            <small>
              {a.status === 'ok' ? '✓ ' : a.status === 'error' ? 'No cuadra · ' : ''}Calculado {fmt(a.calculated)}
              {unit}
            </small>
          </div>
        )
      })}
    </div>
  )
}
function alerts(i: Invoice, state: Amount['status']) {
  return keys
    .filter((k) => i.totals[k].status === state)
    .map((k) => metrics[k])
    .join(', ')
}
export function InvoiceImport({ order, close, done }: Props) {
  const [file, setFile] = useState<File>()
  const [plan, setPlan] = useState<Plan>()
  const [selected, select] = useState(0)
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
  const review = invoices.flatMap((i) => i.lines).filter((l) => l.tariff || l.recovered || l.vat === null).length
  const active = lines[selected]
  const invalid = invoices.filter((i) => !i.existing && alerts(i, 'error'))
  const incomplete = invoices.filter((i) => !i.existing && alerts(i, 'missing'))
  const warning = !!(differences || changes || review || incomplete.length)
  const fresh = invoices.filter((i) => !i.existing)
  const url = base + 'import/invoice/' + encodeURIComponent(order.pedido_id)
  function reset() {
    setConfirm(false)
    setAccept(false)
    setError('')
    setPlan(undefined)
    select(0)
    setView(0)
    pick(0)
  }
  async function submit() {
    if (!file || busy || invalid.length) return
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
          {busy ? (
            <small role="status">
              {plan ? 'Importando facturas…' : 'Leyendo y validando…'}{' '}
              <progress aria-label={plan ? 'Importación de facturas' : 'Validación de facturas'} style={{ width: 'min(16vw, 140px)', accentColor: 'var(--blue)' }} />
            </small>
          ) : (
            <small>
              {order.almacen_nombre} · Semana {order.semana}
            </small>
          )}
        </h3>
        {!plan ? (
          <div className="di-file">
            <strong>
              Pedido {visibleNumber(order) || 'sin número'} · {date(order.pedido_fecha)}
            </strong>
            <FileField
              label="Seleccionar archivo"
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
                      select(0)
                      setView(0)
                    }}
                  >
                    {invoices.map((i, k) => (
                      <option key={i.number} value={k}>
                        {k + 1}/{invoices.length} · Factura {i.number} · {date(i.day)}
                        {alerts(i, 'error') ? ' · No cuadra' : ''} {i.existing ? '· Ya importada' : ''}
                      </option>
                    ))}
                  </select>
                  <span className="fi-ref">
                    Referencia<b title={invoice.reference}>{invoice.reference || '—'}</b>
                  </span>
                  <span>
                    Albarán{' '}
                    <b>
                      {invoice.note} · {check === null ? 'Por crear' : 'Existente'}
                    </b>
                  </span>
                </>
              )}
              <ActionButton action="open" type="button" disabled={busy} onClick={reset}>
                Cambiar archivo
              </ActionButton>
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
                      · {date(i.day)} · Ref. {i.reference || '—'} · Albarán {i.note} · Neto{' '}
                      {fmt(i.totals.net.calculated)} € · IVA {fmt(i.totals.tax)} € · Total calculado{' '}
                      {fmt(i.totals.total.calculated)} €
                      {!i.existing && alerts(i, 'missing') && (
                        <small>Se completará por cálculo · {alerts(i, 'missing')}</small>
                      )}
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
                      .filter((l) => l.recovered || l.tariff || l.vat === null)
                      .map((l, k) => (
                        <p key={i.number + '-' + k}>
                          {i.number} · {l.code} · {l.tariff ? 'Precio distinto de tarifa ' : ''}
                          {l.recovered ? 'Cifras recuperadas ' : ''}
                          {l.vat === null ? 'IVA ausente · se aplicará 0,00 %' : ''}
                        </p>
                      )),
                  )}
                </div>
                <div className="di-total">
                  <b>Neto a importar</b>
                  {fmt(sum(fresh, (i) => i.totals.net.declared ?? i.totals.net.calculated))} € · Total a importar{' '}
                  {fmt(sum(fresh, (i) => i.totals.total.declared ?? i.totals.total.calculated))} €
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
                <Totals invoice={invoice} />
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
                    <table className="fi-lines">
                      <thead>
                        <tr>
                          {[
                            'Código',
                            'Artículo',
                            'Uds.',
                            'Env. kg',
                            'Kg',
                            ...(view ? ['Lote', 'Caducidad'] : ['€/kg', 'Dto. %', 'IVA %', 'Neto €']),
                          ].map((t) => (
                            <th key={t}>{t}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l, k) => (
                          <tr
                            key={k}
                            className={(l.recovered ? 'fi-ocr ' : '') + (selected === k ? 'picked' : '')}
                            onClick={() => select(k)}
                          >
                            <td>{l.code}</td>
                            <td>
                              <button type="button" aria-pressed={selected === k} onClick={() => select(k)}>
                                {l.name || l.code}
                              </button>
                              {l.recovered && <small>Cifras recuperadas</small>}
                            </td>
                            <td>{fmt(l.units)}</td>
                            <td>{l.pack === null ? '—' : fmt(l.pack)}</td>
                            <td>{fmt(l.kg)}</td>
                            {view ? (
                              <>
                                <td>{l.lot || '—'}</td>
                                <td>{l.expiry ? date(l.expiry) : '—'}</td>
                              </>
                            ) : (
                              <>
                                <td className={l.tariff ? 'fi-price' : ''}>
                                  {l.tariff ? '! ' : ''}
                                  {fmt(l.price)}
                                </td>
                                <td>{fmt(l.discount)}</td>
                                <td>{l.vat === null ? 'Sin dato' : fmt(l.vat)}</td>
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
                {!view && active && (
                  <div className="fi-selection">
                    <b>
                      Línea {selected + 1} · {active.code}
                    </b>
                    <span>Lote {active.lot || '—'}</span>
                    <span>Caducidad {active.expiry ? date(active.expiry) : '—'}</span>
                    <span className={active.tariff ? 'fi-price' : ''}>
                      {active.rate
                        ? (active.tariff ? 'Precio distinto · ' : '') +
                          'Tarifa ' +
                          active.year +
                          ' · ' +
                          fmt(active.rate) +
                          ' €/kg · Impacto neto ' +
                          fmt(active.net - active.kg * active.rate * (1 - active.discount / 100)) +
                          ' €'
                        : 'Sin tarifa'}
                    </span>
                  </div>
                )}
                <div className="di-total">
                  <b>Factura {invoice.number}</b>
                  {fmt(sum(lines, (l) => l.units))} uds. · {fmt(invoice.totals.kg.calculated)} kg · IVA{' '}
                  {fmt(invoice.totals.tax)} € · Total calculado {fmt(invoice.totals.total.calculated)} €
                </div>
              </>
            )}
            {invalid.length ? (
              <div role="alert" className="di-error">
                Importación bloqueada · Factura {invalid[0].number} · No cuadra {alerts(invalid[0], 'error')}
                {invalid.length > 1 ? ' y otras ' + (invalid.length - 1) + ' facturas' : ''}
              </div>
            ) : (
              warning && (
                <div className="di-warning">
                  {!!incomplete.length && <b>Totales incompletos en {incomplete.length} · </b>}
                  Archivo completo · {differences} diferencias · {review} líneas a revisar · {changes} albaranes
                  por crear
                </div>
              )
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
            disabled={
              invalid.length > 0 ||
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
          </ActionButton>
        </footer>
      </form>
    </div>
  )
}
