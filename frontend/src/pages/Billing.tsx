import { ActionButton } from '../components/AppButton'
import { AppTableTotals } from '../components/AppTableTotals'
import { useEffect, useRef, useState } from 'react'
import { Pencil, Calculator, Delete } from 'lucide-react'
import { apiGet, apiPut } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { base, fmt, date, sum } from './orderLedger'
import './Billing.css'

const numbers = {
  articulo_cantidad: 'Unidades',
  articulo_envase: 'Kg/envase',
  articulo_kilos: 'Kg facturados',
  precio_unitario: 'Precio €/kg',
  dto_pct: 'Dto. %',
  iva_pct: 'IVA %',
}
const lineFields = {
  articulo_codigo: 'Código',
  articulo_descripcion: 'Descripción',
  articulo_lote: 'Lote',
  articulo_caducidad: 'Caducidad',
  ...numbers,
}
const headFields = {
  factura_numero: 'Factura',
  factura_fecha: 'Fecha de factura',
  factura_referencia: 'Referencia',
  albaran_numero: 'Albarán',
}
type Header = Record<keyof typeof headFields, string> & {
  total_factura: number
  importe_neto: number
  total_kilos: number
}
type Line = Record<keyof typeof numbers, number> & {
  item_id: string
  articulo_codigo: string
  articulo_descripcion: string
  articulo_lote: string
  articulo_caducidad: string | null
  total_linea: number
  rate: number | null
  year: number | null
  catalog: string
}
type Bill = {
  header: Header
  lines: Line[]
  totals: { units: number; kg: number; net: number; tax: number; total: number }
  original: { header: Header; lines: Line[] }
  version: string
  token: string
  warnings: string[]
}
type Props = { id: string; edit: boolean; refresh: () => void }
const cents = (v: number) => Math.round(v * 100)
const review = (l: Line) => !l.rate || Math.abs(cents(l.precio_unitario) - cents(l.rate)) > 1
const signed = (v: number) => (v > 0 ? '+' : '') + fmt(v)
function Rate({ l }: { l: Line }) {
  if (!l.rate) return <span className="bi-warn">Sin tarifa · revisión manual</span>
  const delta = (cents(l.precio_unitario) - cents(l.rate)) / 100
  const impact = (cents(l.total_linea) - cents(l.rate * l.articulo_kilos * (1 - l.dto_pct / 100))) / 100
  return (
    <span className={review(l) ? 'bi-warn' : 'bi-good'}>
      Tarifa {l.year} · {fmt(l.rate)} €/kg · {signed(delta)} €/kg ({signed((delta / l.rate) * 100)} %) · Impacto
      neto {signed(impact)} €
    </span>
  )
}
function Stats({ bill }: { bill: Bill }) {
  const t = bill.totals
  return (
    <div className="bi-stats">
      <div>
        {fmt(t.units)} uds.<b>{fmt(t.kg)} kg</b>
      </div>
      <div>
        IVA {fmt(t.tax)} €<b>Neto {fmt(t.net)} €</b>
      </div>
      <div>
        Original {fmt(bill.original.header.total_factura)} €<b>Total {fmt(bill.header.total_factura)} €</b>
      </div>
    </div>
  )
}
function message(e: unknown) {
  if (e instanceof Error)
    try {
      const d = JSON.parse(e.message).detail
      if (typeof d === 'string') return d
      if (Array.isArray(d)) return 'Revisa los campos obligatorios, las cantidades y los porcentajes.'
    } catch {
      return e.message
    }
  return 'No se pudo comprobar la factura.'
}
const val = (raw: string) => Number(raw.replace(',', '.'))
const fixed = (n: number) => n.toFixed(2).replace('.', ',')
function Editor({
  bill,
  item,
  url,
  close,
  saved,
}: {
  bill: Bill
  item?: Line
  url: string
  close: () => void
  saved: () => void
}) {
  const fields = item ? lineFields : headFields
  const [values, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.keys(fields).map((k) => {
        const v = (item ?? bill.header) as unknown as Record<string, string | number>
        return [
          k,
          typeof v[k] === 'number'
            ? Number(v[k].toFixed(2)) === v[k]
              ? fixed(v[k])
              : String(v[k]).replace('.', ',')
            : (v[k] ?? ''),
        ]
      }),
    ),
  )
  const [pad, toggle] = useState(false),
    [active, focus] = useState('articulo_cantidad')
  const replace = useRef(true),
    dialog = useRef<HTMLDialogElement>(null)
  const [result, show] = useState<{ input: typeof values; plan?: Bill; error?: string }>()
  const [busy, lock] = useState(false),
    [error, fail] = useState('')
  const line = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [
      k,
      k in numbers ? (v.trim() ? val(v) : null) : v || (k === 'articulo_caducidad' ? null : ''),
    ]),
  )
  const body = JSON.stringify({
    version: bill.version,
    ...(item ? { line: { ...line, item_id: item.item_id } } : { header: values }),
  })
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(
      () =>
        apiPut<Bill>(url, JSON.parse(body))
          .then((plan) => {
            if (!cancelled) show({ input: values, plan })
          })
          .catch((e) => {
            if (!cancelled) show({ input: values, error: message(e) })
          }),
      220,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [body, url, values])
  const current = result?.input === values ? result : undefined
  const plan = current?.plan
  const l = plan?.lines.find((a) => a.item_id === item?.item_id)
  const original = bill.original.lines.find((a) => a.item_id === item?.item_id)
  function change(k: string, v: string) {
    if (k in numbers && !/^\d{0,8}([.,]\d{0,6})?$/.test(v)) return
    const next = { ...values, [k]: v }
    fail('')
    if (k === 'articulo_cantidad' || k === 'articulo_envase')
      next.articulo_kilos = fixed(val(next.articulo_cantidad) * val(next.articulo_envase))
    set(next)
  }
  function press(key: string) {
    const keys = Object.keys(numbers)
    if (key === '↑' || key === '↓') {
      const k = keys[(keys.indexOf(active) + (key === '↑' ? keys.length - 1 : 1)) % keys.length]
      dialog.current?.querySelector<HTMLInputElement>('input[name=' + k + ']')?.focus()
      return
    }
    const raw = values[active]
    change(
      active,
      key === 'Borrar'
        ? ''
        : key === 'Retroceso'
          ? raw.slice(0, -1)
          : key === ','
            ? replace.current
              ? '0,'
              : raw + ','
            : (replace.current ? '' : raw) + key,
    )
    replace.current = false
  }
  async function save() {
    if (!plan || busy) return
    if (
      !window.confirm(
        'Total anterior ' +
          fmt(bill.header.total_factura) +
          ' € → ' +
          fmt(plan.header.total_factura) +
          ' €.' +
          (plan.warnings.length ? ' Hay diferencias con el albarán.' : '') +
          ' ¿Guardar los cambios?',
      )
    )
      return
    lock(true)
    try {
      await apiPut(url, { ...JSON.parse(body), confirm: plan.token })
      saved()
    } catch (e) {
      fail(message(e))
      lock(false)
    }
  }
  return (
    <dialog
      ref={dialog}
      className="bi-editor"
      aria-label={item ? 'Editar línea' : 'Editar cabecera'}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <h3>
        <Pencil />
        {item ? 'Editar línea · ' + bill.header.factura_numero : 'Editar cabecera · todas las líneas'}
      </h3>
      <fieldset disabled={busy}>
        <Stats bill={plan ?? bill} />
        <div className="bi-layout">
          <div className="bi-fields">
            {Object.entries(fields).map(([k, label]) => (
              <label key={k} className={k === 'articulo_descripcion' ? 'bi-name' : ''}>
                {label}
                <input
                  name={k}
                  type={k === 'factura_fecha' || k === 'articulo_caducidad' ? 'date' : 'text'}
                  inputMode={k in numbers ? (pad ? 'none' : 'decimal') : 'text'}
                  value={values[k]}
                  onFocus={(e) => {
                    if (k in numbers) {
                      focus(k)
                      replace.current = true
                      e.target.select()
                    }
                  }}
                  onChange={(e) => {
                    replace.current = false
                    change(k, e.target.value)
                  }}
                  className={pad && active === k ? 'bi-active' : ''}
                />
              </label>
            ))}
            {item && (
              <div className="bi-rate">
                {l ? (
                  <>
                    <Rate l={l} />
                    <ActionButton action="save" disabled={!l.rate} onClick={() => change('precio_unitario', fixed(l.rate!))}>
                      Aplicar tarifa
                    </ActionButton>
                  </>
                ) : (
                  'Comprobando tarifa…'
                )}
              </div>
            )}
            {item && (
              <div className="bi-row">
                Neto original {original ? fmt(original.total_linea) + ' €' : '—'} · Anterior{' '}
                {fmt(item.total_linea)} € <b>Nuevo {l ? fmt(l.total_linea) + ' €' : '—'}</b>
              </div>
            )}
          </div>
          {item && pad && (
            <div
              className="bi-pad"
              role="group"
              aria-label="Teclado de factura"
              onPointerDown={(e) => e.preventDefault()}
            >
              <b>
                {numbers[active as keyof typeof numbers]} · {values[active] || '—'}
              </b>
              {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', 'Retroceso', '↑', 'Borrar', '↓'].map(
                (k) => (
                  <button key={k} aria-label={k} onClick={() => press(k)}>
                    {k === 'Retroceso' ? <Delete /> : k}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
        <div className="bi-feedback" aria-live="polite">
          {error || current?.error ? (
            <span role="alert">{error || current?.error}</span>
          ) : !plan ? (
            'Calculando…'
          ) : (
            <>
              {l && l.catalog && l.catalog !== l.articulo_descripcion && <span>Catálogo · {l.catalog} </span>}
              {l && cents(l.articulo_cantidad * l.articulo_envase) !== cents(l.articulo_kilos) && (
                <span>El peso difiere de unidades × envase. </span>
              )}
              {plan.warnings.length ? (
                <span className="bi-warn" title={plan.warnings.join(' / ')}>
                  Albarán · {plan.warnings[0]}{' '}
                  {plan.warnings.length > 1 ? ' y ' + (plan.warnings.length - 1) + ' más' : ''}
                </span>
              ) : (
                'Albarán comprobado'
              )}
            </>
          )}
        </div>
        <footer>
          {item && (
            <ActionButton action="keyboard" customIcon
              aria-pressed={pad}
              onClick={() => {
                toggle(!pad)
                replace.current = true
              }}
            >
              <Calculator />
              Teclado numérico
            </ActionButton>
          )}
          <ActionButton action="close" onClick={close}>Cancelar</ActionButton>
          <ActionButton action="save" className="primary" disabled={!plan || !!error} onClick={save}>
            {busy ? 'Guardando…' : 'Guardar cambios'}
          </ActionButton>
        </footer>
      </fieldset>
    </dialog>
  )
}
export function Billing({ id, edit, refresh }: Props) {
  const url = base + 'billing/' + encodeURIComponent(id)
  const query = useAsyncResource<Bill | null>(() => apiGet<Bill>(url), null, [url])
  const [only, filter] = useState(false),
    [selected, pick] = useState(''),
    [editing, open] = useState('')
  const [sort, order] = useState({ key: 'articulo_descripcion' as keyof Line, d: 1 })
  const [context, menu] = useState(false)
  const bill = query.data
  if (!bill) return <p>{query.error || 'Consultando precios…'}</p>
  const flagged = bill.lines.filter(review)
  const rows = [...(only ? flagged : bill.lines)].sort((a, b) => {
    const x = a[sort.key],
      y = b[sort.key]
    return (
      sort.d *
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x ?? '').localeCompare(String(y ?? ''), 'es'))
    )
  })
  const l = rows.find((r) => r.item_id === selected) || rows[0]
  const cols = {
    articulo_descripcion: 'Artículo',
    articulo_cantidad: 'Uds.',
    articulo_kilos: 'Kg',
    precio_unitario: '€/kg',
    rate: 'Tarifa',
    dto_pct: 'Dto. %',
    total_linea: 'Neto €',
  }
  const h = bill.header
  return (
    <>
      <Stats bill={bill} />
      <div className="od-tools bi-tools">
        <ActionButton action="edit" disabled={!edit} onClick={() => open('header')}>
          Cabecera
        </ActionButton>
        <span>
          Alb. {h.albaran_numero} · {date(h.factura_fecha)}
        </span>
        <ActionButton action="review" aria-pressed={only} onClick={() => filter(!only)}>
          {only ? 'Ver todas' : 'Revisar precios · ' + flagged.length}
        </ActionButton>
        <ActionButton action="edit" customIcon className="primary" disabled={!edit || !l} onClick={() => open(l.item_id)}>
          <Pencil />
          Editar línea
        </ActionButton>
      </div>
      <div className="od-scroll">
        <table className="bi-table">
          <thead>
            <tr>
              {Object.entries(cols).map(([k, v]) => (
                <th key={k}>
                  <button onClick={() => order({ key: k as keyof Line, d: sort.key === k ? -sort.d : 1 })}>
                    {v}
                    {sort.key === k ? (sort.d === 1 ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.item_id}
                className={r === l ? 'picked' : ''}
                onClick={() => pick(r.item_id)}
                onDoubleClick={() => edit && open(r.item_id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  pick(r.item_id)
                  menu(true)
                }}
              >
                <td>
                  <button onClick={() => pick(r.item_id)}>{r.articulo_descripcion}</button>
                  <small>
                    {r.articulo_codigo} · {r.articulo_lote}
                  </small>
                </td>
                <td>{fmt(r.articulo_cantidad)}</td>
                <td>{fmt(r.articulo_kilos)}</td>
                <td
                  className={review(r) ? 'bi-warn' : 'bi-good'}
                  title={
                    r.rate
                      ? 'Tarifa ' + r.year + ' · ' + signed(r.precio_unitario - r.rate) + ' €/kg'
                      : 'Sin tarifa'
                  }
                >
                  {review(r) ? '⚠ ' : '✓ '}
                  {fmt(r.precio_unitario)}
                </td>
                <td>{r.rate ? fmt(r.rate) : 'Sin tarifa'}</td>
                <td>{fmt(r.dto_pct)}</td>
                <td>{fmt(r.total_linea)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7}>{only ? 'Sin diferencias de precio' : 'Sin líneas'}</td>
              </tr>
            )}
          </tbody>
          <AppTableTotals
            label={only ? 'SUBTOTAL' : 'TOTAL'}
            count={rows.length}
            cells={[
              only ? sum(rows, (r) => r.articulo_cantidad) : bill.totals.units,
              only ? sum(rows, (r) => r.articulo_kilos) : bill.totals.kg,
              null,
              null,
              null,
              { value: only ? sum(rows, (r) => cents(r.total_linea)) / 100 : bill.totals.net, unit: '€' },
            ]}
          />
        </table>
      </div>
      {l && (
        <div className="bi-bottom">
          <Rate l={l} />
        </div>
      )}
      <footer className="od-summary">
        <span>Ref. {h.factura_referencia || '—'}</span>
        <span>
          Neto <b>{fmt(bill.totals.net)} €</b>
        </span>
        <span>
          IVA <b>{fmt(bill.totals.tax)} €</b>
        </span>
        <b>Total factura {fmt(h.total_factura)} €</b>
      </footer>
      {context && l && (
        <div className="od-mask" onClick={() => menu(false)}>
          <div
            className="bi-menu"
            onKeyDown={(e) => {
              if (e.key === 'Escape') menu(false)
            }}
          >
            <b>{l.articulo_descripcion}</b>
            <ActionButton action="edit" autoFocus disabled={!edit} onClick={() => open(l.item_id)}>
              Editar línea
            </ActionButton>
            <ActionButton action="close" onClick={() => menu(false)}>Cerrar</ActionButton>
          </div>
        </div>
      )}
      {editing && (
        <Editor
          bill={bill}
          url={url}
          item={bill.lines.find((a) => a.item_id === editing)}
          close={() => open('')}
          saved={() => {
            open('')
            filter(false)
            query.reload()
            refresh()
          }}
        />
      )}
    </>
  )
}
