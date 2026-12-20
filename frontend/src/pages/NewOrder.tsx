import { useMemo, useState, useRef } from 'react'
import { ClipboardPlus, ArrowUp, ArrowDown, Keyboard, ChevronDown, Check, Clock, X } from 'lucide-react'
import { apiPost, apiPut } from '../api/http'
import { createOrder } from '../api/orders'
import { base, fmt, date, today, visibleNumber, sum, type Desk, type Order } from './orderLedger'
import './NewOrder.css'

type Props = {
  d: Desk
  orders: Order[]
  initial: string
  close: () => void
  run: (fn: () => Promise<unknown>) => Promise<void>
  go: (id: string, w: string) => void
  busy: boolean
  msg: string
  canExport: boolean
}
const dims = ['maker', 'family', 'sub'] as const
const labels = ['Fabricante', 'Familia', 'Subfamilia']
function caption(o: Order) {
  return [visibleNumber(o) || 'Sin número', 'Sem. ' + o.semana, date(o.pedido_fecha)].join(' · ')
}
function number(s: string) {
  return Number(s.replace(',', '.'))
}
export function NewOrder({ d, orders, initial, close, run, go, busy, msg, canExport }: Props) {
  const [warehouse, setWarehouse] = useState(initial)
  const [day, setDay] = useState(today)
  const [selected, setSelected] = useState<string[] | null>(null)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(['', '', ''])
  const [only, setOnly] = useState(false)
  const [review, setReview] = useState(false)
  const [values, setValues] = useState<Record<string, string>>({})
  const [active, setActive] = useState('')
  const [popup, setPopup] = useState('')
  const [notice, setNotice] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const options = useMemo(
    () =>
      orders
        .filter((o) => o.almacen_id === warehouse && o.pedido_fecha <= day)
        .sort(
          (a, b) =>
            b.pedido_fecha.localeCompare(a.pedido_fecha) ||
            b.pedido_numero.localeCompare(a.pedido_numero) ||
            b.pedido_id.localeCompare(a.pedido_id),
        ),
    [orders, warehouse, day],
  )
  const ids = useMemo(
    () =>
      (selected ? options.filter((o) => selected.includes(o.pedido_id)) : options.slice(0, 1)).map(
        (o) => o.pedido_id,
      ),
    [selected, options],
  )
  const prev = useMemo(() => {
    const res: Record<string, number> = {}
    for (const r of d.receipts)
      if (ids.includes(r.pedido_id)) res[r.articulo_id] = (res[r.articulo_id] || 0) + r.units
    return res
  }, [d, ids])
  const pending = useMemo(() => {
    const earlier = new Set(options.filter((o) => o.pedido_fecha < day).map((o) => o.pedido_id))
    const res: Record<string, number> = {}
    for (const r of d.pending[warehouse] ?? []) if (earlier.has(r.origin)) res[r.id] = (res[r.id] || 0) + r.pending
    return res
  }, [d, warehouse, options, day])
  const products = useMemo(
    () =>
      Object.entries(d.products)
        .filter(([, a]) => a.active)
        .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code)),
    [d],
  )
  const lines = products
    .map(([articulo_id]) => ({ articulo_id, uds: number(values[articulo_id] || '') }))
    .filter((l) => l.uds > 0)
  const invalid = Object.values(values).some((s) => s !== '' && !/^\d+(?:[.,]\d{0,2})?$/.test(s))
  const matches = products.filter(([id, p]) =>
    review
      ? number(values[id] || '') > 0
      : (!only || number(values[id] || '') > 0 || (active === id && Object.hasOwn(values, id))) &&
        dims.every((key, i) => !filters[i] || filters[i] === p[key]) &&
        [p.short_code, p.code, p.name].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
  )
  function move(step: number) {
    const fields = grid.current?.querySelectorAll('input')
    if (!fields?.length) return
    const i = matches.findIndex(([id]) => active === id)
    const input =
      fields[i < 0 ? (step > 0 ? 0 : fields.length - 1) : Math.min(fields.length - 1, Math.max(0, i + step))]
    input.focus({ preventScroll: true })
    input.select()
    input.scrollIntoView?.({ block: 'nearest' })
  }
  function submit(is_pending: boolean) {
    if (busy || invalid || !warehouse || !day || !lines.length) return
    void run(async () => {
      const saved = await createOrder({
        almacen_id: warehouse,
        pedido_fecha: day,
        pedido_numero: '',
        lines,
        is_pending,
      })
      go(saved.pedido_id, warehouse)
      if (canExport && !is_pending && window.confirm('Pedido consignado. ¿Deseas exportarlo a Excel?')) {
        try {
          return await apiPut(base + 'output/' + saved.pedido_id + '/excel')
        } catch {
          return 'Pedido consignado. No se pudo exportar a Excel. Usa Exportar para reintentarlo.'
        }
      }
    })
  }
  const nothing = busy || invalid || !warehouse || !day || !lines.length
  const history = useMemo(() => {
    if (!popup || popup === 'previous') return []
    const totals = new Map<string, number>()
    for (const line of d.lines)
      if (line.articulo_id === popup)
        totals.set(line.pedido_id, (totals.get(line.pedido_id) ?? 0) + line.articulo_cantidad)
    return options
      .filter((o) => totals.has(o.pedido_id))
      .slice(0, 5)
      .map((o) => ({ o, qty: totals.get(o.pedido_id)! }))
  }, [popup, d.lines, options])
  return (
    <div
      className="od-mask"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setPopup('')
      }}
      onPointerDown={(e) => {
        if (!(e.target as Element).closest('.np-picker')) setPopup('')
      }}
    >
      <form
        className="np"
        role="dialog"
        aria-modal="true"
        aria-label="Nuevo pedido"
        onSubmit={(e) => e.preventDefault()}
      >
        <h3>
          <ClipboardPlus /> {review ? 'Revisar pedido' : 'Nuevo pedido'}{' '}
          <small>{d.warehouses.find((w) => w.value === warehouse)?.label}</small>
        </h3>
        <fieldset className="od-dialog" disabled={busy}>
          <div className="np-head">
            <label>
              Cliente / distribuidor
              <select
                disabled={review || !!lines.length}
                value={warehouse}
                onChange={(e) => {
                  setWarehouse(e.target.value)
                  setSelected(null)
                }}
              >
                <option value="">Selecciona…</option>
                {d.warehouses
                  .filter((w) => w.value)
                  .map((w) => (
                    <option key={w.value} value={w.value}>
                      {w.label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Fecha pedido
              <input
                type="date"
                disabled={review}
                value={day}
                onChange={(e) => {
                  setDay(e.target.value)
                  setSelected(null)
                }}
              />
            </label>
            <label>
              Número
              <input readOnly value="" placeholder="Al importar albarán" />
            </label>
            <div className="np-picker">
              Pedidos anteriores
              <button
                type="button"
                aria-expanded={popup === 'previous'}
                onClick={() => setPopup(popup ? '' : 'previous')}
              >
                {ids.length === 1
                  ? caption(options.find((o) => o.pedido_id === ids[0])!)
                  : ids.length + ' de 3 seleccionados'}{' '}
                <ChevronDown />
              </button>
              {popup && (
                <div className="np-menu">
                  <strong>
                    {popup === 'previous'
                      ? 'Pedidos anteriores · ' + ids.length + ' de 3'
                      : d.products[popup]?.name}
                  </strong>
                  <div>
                    {popup === 'previous'
                      ? options.length
                        ? options.map((o) => (
                            <label key={o.pedido_id}>
                              <input
                                type="checkbox"
                                disabled={!ids.includes(o.pedido_id) && ids.length >= 3}
                                checked={ids.includes(o.pedido_id)}
                                onChange={(e) =>
                                  setSelected(
                                    e.target.checked
                                      ? [...ids, o.pedido_id]
                                      : ids.filter((id) => id !== o.pedido_id),
                                  )
                                }
                              />
                              {caption(o)}
                            </label>
                          ))
                        : 'Sin pedidos anteriores'
                      : history.length
                        ? history.map(({ o, qty }) => (
                            <div key={o.pedido_id}>
                              {caption(o)} · {fmt(qty)} uds.
                            </div>
                          ))
                        : 'Sin pedidos del artículo'}
                  </div>
                  <button type="button" onClick={() => setPopup('')}>
                    Listo
                  </button>
                </div>
              )}
            </div>
          </div>
          {!review && (
            <div className="np-filters">
              {dims.map((key, i) => (
                <select
                  key={key}
                  aria-label={labels[i]}
                  value={filters[i]}
                  onChange={(e) => setFilters(filters.map((f, j) => (i === j ? e.target.value : f)))}
                >
                  <option value="">{labels[i]}</option>
                  {[...new Set(products.map(([, p]) => p[key]).filter(Boolean))].sort().map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              ))}
              <input
                type="search"
                placeholder="Buscar referencia o nombre"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <label>
                <input
                  type="checkbox"
                  checked={only}
                  onChange={(e) => {
                    setActive('')
                    setOnly(e.target.checked)
                  }}
                />
                Solo con uds.
              </label>
            </div>
          )}
          <div className="od-scroll" ref={grid}>
            <table>
              <thead>
                <tr>
                  {['Ref.', 'Nombre', 'Peso', 'Uds.', 'Total kg', 'Ped. Ant', 'Pendiente'].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matches.map(([id, p], i) => {
                  const raw = values[id] || ''
                  const qty = number(raw)
                  return (
                    <tr
                      key={id}
                      className={active === id ? 'picked' : ''}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setPopup(id)
                      }}
                      onClick={(e) => {
                        if (!review && e.target instanceof HTMLTableCellElement)
                          grid.current?.querySelectorAll('input')[i]?.focus()
                      }}
                    >
                      <td>{p.short_code || p.code}</td>
                      <td>{p.name}</td>
                      <td>{fmt(p.weight)}</td>
                      <td>
                        {review ? (
                          fmt(qty)
                        ) : (
                          <input
                            aria-label={'Uds. ' + p.name}
                            inputMode="decimal"
                            autoComplete="off"
                            value={raw}
                            onFocus={(e) => {
                              setActive(id)
                              e.target.select()
                            }}
                            onKeyDown={(e) => {
                              if (['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
                                e.preventDefault()
                                move(e.key === 'ArrowUp' ? -1 : 1)
                              }
                            }}
                            onChange={(e) => {
                              const v = e.target.value
                              if (/^\d*(?:[.,]\d{0,2})?$/.test(v)) setValues({ ...values, [id]: v })
                            }}
                            onBlur={() => {
                              if (Number.isFinite(qty))
                                setValues((old) => ({ ...old, [id]: qty ? qty.toFixed(2).replace('.', ',') : '' }))
                            }}
                          />
                        )}
                      </td>
                      <td>{fmt((qty || 0) * p.weight)}</td>
                      <td>{prev[id] ? fmt(prev[id]) : ''}</td>
                      <td>{pending[id] ? fmt(pending[id]) : ''}</td>
                    </tr>
                  )
                })}
                {!matches.length && (
                  <tr>
                    <td colSpan={7}>Sin artículos para estos filtros</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="np-total">
            <b>
              {lines.length} {lines.length === 1 ? 'artículo' : 'artículos'}
            </b>
            <span>
              Total uds. <b>{fmt(sum(lines, (l) => l.uds))}</b>
            </span>
            <span>
              Total kg <b>{fmt(sum(lines, (l) => l.uds * d.products[l.articulo_id].weight))}</b>
            </span>
          </div>
        </fieldset>
        {(msg || notice || invalid) && (
          <div role="alert" className="od-msg">
            {invalid ? 'Revisa las unidades introducidas.' : msg || notice}
          </div>
        )}
        <footer>
          {!review && (
            <>
              {[-1, 1].map((step) => (
                <button
                  className="np-arrow"
                  key={step}
                  type="button"
                  disabled={busy || !matches.length}
                  aria-label={step < 0 ? 'Fila anterior' : 'Fila siguiente'}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => move(step)}
                >
                  {step < 0 ? <ArrowUp /> : <ArrowDown />}
                </button>
              ))}
              <button
                type="button"
                disabled={busy}
                onPointerDown={(e) => e.preventDefault()}
                onClick={async () => {
                  setNotice('')
                  try {
                    await apiPost(base + 'keyboard')
                  } catch {
                    setNotice('No se pudo abrir el teclado. Usa Win + Ctrl + O.')
                  }
                }}
              >
                <Keyboard /> Teclado
              </button>
            </>
          )}
          <button type="button" disabled={busy} className="np-cancel" onClick={close}>
            <X /> Cancelar
          </button>
          <button type="button" disabled={(nothing && !review) || busy} onClick={() => setReview(!review)}>
            {review ? 'Volver a editar' : 'Revisar'}
          </button>
          <button type="button" className="np-later" disabled={nothing} onClick={() => submit(true)}>
            <Clock /> Pendiente
          </button>
          <button type="button" className="np-save" disabled={nothing} onClick={() => submit(false)}>
            <Check /> Consignar
          </button>
        </footer>
      </form>
    </div>
  )
}
