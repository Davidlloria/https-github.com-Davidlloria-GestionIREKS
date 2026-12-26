import { ActionButton } from '../components/AppButton'
import { useEffect, useMemo, useState, useRef } from 'react'
import {
  Calculator,
  Delete,
  ClipboardPlus,
  ArrowUp,
  ArrowDown,
  Keyboard,
  ChevronDown,
  Check,
  Clock,
  X,
} from 'lucide-react'
import { apiPost, apiPut } from '../api/http'
import { createOrder, updateOrder } from '../api/orders'
import { base, fmt, date, today, isCadelsa, visibleNumber, sum, type Desk, type Order } from './orderLedger'
import './NewOrder.css'

type Props = {
  d: Desk
  orders: Order[]
  order?: Order
  focusId?: string
  initial: string
  close: () => void
  run: (fn: () => Promise<unknown>) => Promise<void>
  go: (id: string, w: string) => void
  busy: boolean
  msg: string
  canExport: boolean
  onExport?: (id: string) => void
}
const dims = ['maker', 'family', 'sub'] as const
const labels = ['Fabricante', 'Familia', 'Subfamilia']
function caption(o: Order) {
  return [visibleNumber(o) || 'Sin número', 'Sem. ' + o.semana, date(o.pedido_fecha)].join(' · ')
}
function number(s: string) {
  return Number(s.replace(',', '.'))
}
export function NewOrder({
  d,
  focusId,
  order,
  orders,
  initial,
  close,
  run,
  go,
  busy,
  msg,
  canExport,
  onExport,
}: Props) {
  const title = order ? 'Editar pedido' : 'Nuevo pedido'
  const sent = order?.pedido_estado?.trim().toUpperCase() === 'E'
  const [orderNumber, setOrderNumber] = useState(order?.pedido_numero || '')
  const [warehouse, setWarehouse] = useState(order?.almacen_id ?? initial)
  const [day, setDay] = useState(() => order?.pedido_fecha || today())
  const [selected, setSelected] = useState<string[] | null>(null)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(['', '', ''])
  const [only, setOnly] = useState(!!order)
  const [review, setReview] = useState(false)
  const [original] = useState(() => {
    const quantities = new Map<string, number>()
    if (order)
      for (const line of d.lines)
        if (line.pedido_id === order.pedido_id)
          quantities.set(line.articulo_id, (quantities.get(line.articulo_id) ?? 0) + line.articulo_cantidad)
    return quantities
  })
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Array.from(original, ([id, qty]) => [id, qty.toFixed(2).replace('.', ',')])),
  )
  const [active, setActive] = useState('')
  const [popup, setPopup] = useState('')
  const [notice, setNotice] = useState('')
  const [pad, setPad] = useState(false)
  const editing = useRef('')
  const grid = useRef<HTMLDivElement>(null)
  const options = useMemo(
    () =>
      orders
        .filter((o) => o.pedido_id !== order?.pedido_id && o.almacen_id === warehouse && o.pedido_fecha <= day)
        .sort(
          (a, b) =>
            b.pedido_fecha.localeCompare(a.pedido_fecha) ||
            b.pedido_numero.localeCompare(a.pedido_numero) ||
            b.pedido_id.localeCompare(a.pedido_id),
        ),
    [orders, warehouse, day, order?.pedido_id],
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
  const inProgress = useMemo(() => {
    const documented = new Set(d.notes.map((note) => note.pedido_id))
    // M is an already sent order edited after export.
    const open = new Set(options
      .filter((o) => (o.pedido_estado === 'E' || o.pedido_estado === 'M') && !documented.has(o.pedido_id))
      .map((o) => o.pedido_id))
    const totals = new Map<string, number>()
    for (const line of d.lines) {
      if (open.has(line.pedido_id))
        totals.set(line.articulo_id, (totals.get(line.articulo_id) ?? 0) + line.articulo_cantidad)
    }
    return totals
  }, [options, d.notes, d.lines])
  const products = useMemo(
    () =>
      Object.entries(d.products)
        .filter(([id, a]) => a.active || original.has(id))
        .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code)),
    [d, original],
  )
  const missing = Array.from(original.keys()).some((id) => !d.products[id])
  const lines = Array.from(new Set([...original.keys(), ...products.map(([id]) => id)]))
    .map((articulo_id) => ({ articulo_id, uds: number(values[articulo_id] || '') }))
    .filter((l) => l.uds > 0)
  const invalid = missing || Object.values(values).some((s) => s !== '' && !/^\d+(?:[.,]\d{0,2})?$/.test(s))
  const originalKg = sum([...original], ([id, qty]) => qty * (d.products[id]?.weight ?? 0))
  const currentKg = sum(lines, (l) => l.uds * (d.products[l.articulo_id]?.weight ?? 0))
  const delta = Number((currentKg - originalKg).toFixed(2))
  const changed = (id: string) => number(values[id] || '') !== Number((original.get(id) ?? 0).toFixed(2))
  const dirty =
    order &&
    (day !== order.pedido_fecha ||
      orderNumber !== (order.pedido_numero || '') ||
      Object.keys(values).some(changed))
  function cancel() {
    if (!dirty || window.confirm('Hay cambios sin guardar. ¿Descartarlos y cerrar el pedido?')) close()
  }
  useEffect(() => {
    if (!focusId) return
    const input = Array.from(grid.current?.querySelectorAll('input') ?? []).find(
      (el) => el.dataset.article === focusId,
    )
    input?.focus({ preventScroll: true })
    input?.select()
    input?.scrollIntoView?.({ block: 'center' })
  }, [focusId])
  const matches = products.filter(([id, p]) =>
    review
      ? number(values[id] || '') > 0
      : (!only ||
          (!!order && !!search.trim()) ||
          number(values[id] || '') > 0 ||
          (active === id && Object.hasOwn(values, id))) &&
        dims.every((key, i) => !filters[i] || filters[i] === p[key]) &&
        [p.short_code, p.code, p.name].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
  )
  const index = matches.findIndex(([id]) => id === active)
  const item = matches[index]?.[1]
  const rawUnits = values[active] || ''
  function press(key: string) {
    if (!item) return
    const field = grid.current?.querySelectorAll('input')[index]
    field?.focus({ preventScroll: true })
    field?.scrollIntoView?.({ block: 'nearest' })
    const current = editing.current === active ? rawUnits : ''
    const next =
      key === 'Borrar'
        ? ''
        : key === 'Retroceso'
          ? rawUnits.slice(0, -1)
          : key === ',' && !current
            ? '0,'
            : current + key
    if (!/^\d*(?:[.,]\d{0,2})?$/.test(next)) return
    editing.current = active
    setValues((old) => ({ ...old, [active]: next }))
  }
  function move(step: number) {
    const fields = grid.current?.querySelectorAll('input')
    if (!fields?.length) return
    const i = index
    const input =
      fields[i < 0 ? (step >= 0 ? 0 : fields.length - 1) : Math.min(fields.length - 1, Math.max(0, i + step))]
    input.focus({ preventScroll: true })
    editing.current = ''
    input.select()
    input.scrollIntoView?.({ block: 'nearest' })
  }
  function submit(is_pending: boolean) {
    if (busy || invalid || !warehouse || !day || !lines.length) return
    void run(async () => {
      if (order) {
        await updateOrder(order.pedido_id, {
          pedido_fecha: day,
          pedido_numero: orderNumber,
          lines,
          submit_mode: is_pending ? 'pendiente' : 'consignar',
        })
        if (day !== order.pedido_fecha) {
          go(order.pedido_id, warehouse)
          if (window.confirm('Fecha modificada. ¿Reevaluar las recepciones pendientes del pedido?')) {
            try {
              await apiPut(base + 'reevaluate/' + encodeURIComponent(order.pedido_id))
            } catch {
              return 'Pedido guardado. No se pudieron reevaluar las recepciones. Reintenta desde Asignar recepciones.'
            }
          }
        }
        return
      }
      const saved = await createOrder({
        almacen_id: warehouse,
        pedido_fecha: day,
        pedido_numero: '',
        lines,
        is_pending,
      })
      go(saved.pedido_id, warehouse)
      if (canExport && onExport && !is_pending && window.confirm('Pedido consignado. ¿Deseas exportarlo a Excel?'))
        onExport(saved.pedido_id)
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
      <form className="np" role="dialog" aria-modal="true" aria-label={title} onSubmit={(e) => e.preventDefault()}>
        <h3>
          <ClipboardPlus /> {review ? 'Revisar pedido' : title}{' '}
          <small>{d.warehouses.find((w) => w.value === warehouse)?.label}</small>
        </h3>
        <fieldset className="od-dialog" disabled={busy}>
          <div className="np-head">
            <label>
              Cliente / distribuidor
              <select
                disabled={!!order || review || !!lines.length}
                value={warehouse}
                onChange={(e) => {
                  setWarehouse(e.target.value)
                  setSelected(null)
                }}
              >
                <option value="">Selecciona…</option>
                {order && !d.warehouses.some((w) => w.value === warehouse) && (
                  <option value={warehouse}>{order.almacen_nombre}</option>
                )}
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
              <input
                readOnly={!order || review || isCadelsa(order)}
                maxLength={100}
                value={isCadelsa(order) ? '' : orderNumber}
                onChange={(e) => setOrderNumber(e.target.value)}
                placeholder={isCadelsa(order) ? '—' : 'Al importar albarán'}
              />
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
                  <ActionButton action="save" type="button" onClick={() => setPopup('')}>
                    Listo
                  </ActionButton>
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
              <ActionButton action="keyboard" customIcon
                type="button"
                aria-label="Teclado de Windows"
                disabled={busy}
                onPointerDown={(e) => e.preventDefault()}
                onClick={async () => {
                  setNotice('')
                  if (!(
                    document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'text'
                  ))
                    grid.current?.closest('form')?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
                  try {
                    await apiPost(base + 'keyboard')
                  } catch {
                    setNotice('No se pudo abrir el teclado. Usa Win + Ctrl + O.')
                  }
                }}
              >
                <Keyboard /> Windows
              </ActionButton>
              <label>
                <input
                  type="checkbox"
                  checked={only && !(order && search.trim())}
                  disabled={!!order && !!search.trim()}
                  onChange={(e) => {
                    setActive('')
                    setOnly(e.target.checked)
                  }}
                />
                Solo con uds.
              </label>
            </div>
          )}
          <div className="np-work">
            <div className="od-scroll" ref={grid}>
              <table>
                <thead>
                  <tr>
                    {['Ref.', 'Nombre', 'Peso', 'Uds.', 'Total kg', 'Ped. Ant', 'Pendiente'].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                    <th title="Unidades de pedidos enviados o modificados sin albarán, excepto el actual">En curso</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map(([id, p], i) => {
                    const raw = values[id] || ''
                    const qty = number(raw)
                    const modified = !!order && changed(id)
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
                        <td>
                          {p.name}
                          {modified && (
                            <small className="np-change">
                              {!Number.isFinite(qty)
                                ? 'Revisar'
                                : !qty
                                  ? 'Se eliminará'
                                  : original.has(id)
                                    ? 'Antes: ' + fmt(original.get(id)!) + ' uds.'
                                    : 'Añadido'}
                            </small>
                          )}
                        </td>
                        <td>{fmt(p.weight)}</td>
                        <td data-modified={modified}>
                          {review ? (
                            fmt(qty)
                          ) : (
                            <input
                              data-article={id}
                              aria-label={'Uds. ' + p.name}
                              inputMode={pad ? 'none' : 'decimal'}
                              autoComplete="off"
                              value={raw}
                              onFocus={(e) => {
                                editing.current = ''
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
                                editing.current = id
                                const v = e.target.value
                                if (/^\d*(?:[.,]\d{0,2})?$/.test(v)) setValues({ ...values, [id]: v })
                              }}
                              onBlur={() => {
                                if (Number.isFinite(qty))
                                  setValues((old) => ({
                                    ...old,
                                    [id]: qty ? qty.toFixed(2).replace('.', ',') : '',
                                  }))
                              }}
                            />
                          )}
                        </td>
                        <td>{fmt((qty || 0) * p.weight)}</td>
                        <td>{prev[id] ? fmt(prev[id]) : ''}</td>
                        <td>{pending[id] ? fmt(pending[id]) : ''}</td>
                        <td>{inProgress.has(id) ? fmt(inProgress.get(id)!) : ''}</td>
                      </tr>
                    )
                  })}
                  {!matches.length && (
                    <tr>
                      <td colSpan={8}>Sin artículos para estos filtros</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {pad && !review && (
              <div
                className="np-pad"
                role="group"
                aria-label="Introducir unidades"
                onPointerDown={(e) => e.preventDefault()}
              >
                <div className="np-screen" aria-live="polite">
                  <strong title={item?.name}>{item?.name || 'Selecciona un artículo'}</strong>
                  {item && (
                    <div>
                      <b>{rawUnits.replace('.', ',') || '0,00'} uds.</b>
                      <span>{fmt((number(rawUnits) || 0) * item.weight)} kg</span>
                    </div>
                  )}
                </div>
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'Retroceso'].map((key) => (
                  <button type="button" key={key} aria-label={key} disabled={!item} onClick={() => press(key)}>
                    {key === 'Retroceso' ? <Delete /> : key}
                  </button>
                ))}
                <ActionButton action="move" customIcon
                  type="button"
                  className="np-dir"
                  aria-label="Subir artículo"
                  disabled={!matches.length || index === 0}
                  onClick={() => move(-1)}
                >
                  <ArrowUp />
                </ActionButton>
                <ActionButton action="reset" type="button" className="np-clear" disabled={!item} onClick={() => press('Borrar')}>
                  Borrar
                </ActionButton>
                <ActionButton action="move" customIcon
                  type="button"
                  className="np-dir"
                  aria-label="Bajar artículo"
                  disabled={!matches.length || index === matches.length - 1}
                  onClick={() => move(1)}
                >
                  <ArrowDown />
                </ActionButton>
                <ActionButton action="save" customIcon
                  type="button"
                  className="np-accept"
                  disabled={!item}
                  onClick={() => {
                    if (index === matches.length - 1) {
                      grid.current?.querySelectorAll('input')[index]?.blur()
                      editing.current = ''
                    } else move(1)
                  }}
                >
                  <Check /> Aceptar
                </ActionButton>
              </div>
            )}
          </div>
          <div className="np-total">
            <b>
              {lines.length} {lines.length === 1 ? 'artículo' : 'artículos'}
            </b>
            <span>
              Total uds. <b>{fmt(sum(lines, (l) => l.uds))}</b>
            </span>
            {order && (
              <span>
                Original <b>{fmt(originalKg)} kg</b>
              </span>
            )}
            <span>
              {order ? 'Actual' : 'Total kg'}{' '}
              <b>
                {fmt(currentKg)}
                {order ? ' kg' : ''}
              </b>
            </span>
            {order && (
              <span>
                Diferencia{' '}
                <b className={delta < 0 ? 'loss' : ''}>
                  {delta > 0 ? '+' : ''}
                  {fmt(delta)} kg
                </b>
              </span>
            )}
          </div>
        </fieldset>
        {(msg || notice || invalid) && (
          <div role="alert" className="od-msg">
            {missing
              ? 'Faltan artículos del pedido en el catálogo. Actualiza antes de guardar.'
              : invalid
                ? 'Revisa las unidades introducidas.'
                : msg || notice}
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
              <ActionButton action="keyboard" customIcon
                type="button"
                aria-label="Teclado numérico"
                aria-pressed={pad}
                disabled={busy}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!pad) move(0)
                  setPad(!pad)
                }}
              >
                <Calculator />
                {pad ? 'Ocultar teclado' : 'Teclado numérico'}
              </ActionButton>
            </>
          )}
          <ActionButton action="close" customIcon type="button" disabled={busy} className="np-cancel" onClick={cancel}>
            <X /> Cancelar
          </ActionButton>
          <ActionButton action="review" type="button" disabled={(nothing && !review) || busy} onClick={() => setReview(!review)}>
            {review ? 'Volver a editar' : 'Revisar'}
          </ActionButton>
          {!sent && (
            <ActionButton action="history" customIcon type="button" className="np-later" disabled={nothing} onClick={() => submit(true)}>
              <Clock /> Pendiente
            </ActionButton>
          )}
          <ActionButton action="save" customIcon type="button" className="np-save" disabled={nothing} onClick={() => submit(false)}>
            <Check /> {sent ? 'Guardar' : 'Consignar'}
          </ActionButton>
        </footer>
      </form>
    </div>
  )
}
