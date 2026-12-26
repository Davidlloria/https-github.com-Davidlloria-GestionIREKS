import { ActionButton } from '../components/AppButton'
import { ProductOrders } from './ProductOrders'
import { Plus, Pencil, Trash2, Copy, CalendarRange } from 'lucide-react'
import { useState, useRef } from 'react'
import { apiGet, apiPost, apiPatch, apiPut, apiDelete } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { Grid, Modal } from './productUi'
import { type Product, type Cell, base, ireks, fmt, year, date, useRights, errorText } from './productData'
import type { TarifaPrecioIreksRead as Price, NutritionValues } from '../types/ingredients'
import { Documents } from './ProductDocuments'

type Payload = {
  rows: Cell[][]
  options?: { label: string; value: string; inventory?: string; lots?: Cell[][] }[]
  years?: number[]
  year?: number
}
type Props = {
  p: Product
  tab: number
  stockLocation?:string
  salesYear?:number
  save: (fn: () => Promise<unknown>) => void
  waitForSaves: () => Promise<unknown>
  blocked: boolean
  attachments: Record<string, string>
  attach: (x: Record<string, string>) => void
}
export function ProductTabs(props: Props) {
  const { p, tab } = props
  if (tab === 1) return <Prices p={p} />
  if (tab === 6) return <ProductOrders p={p} />
  if (tab === 7) return <Nutrition {...props} />
  if (tab === 8) return <Documents p={p} attachments={props.attachments} attach={props.attach} />
  return <Activity {...props} />
}
function Activity({ p, tab,salesYear,stockLocation }: Props) {
  const [from, start] = useState(year + '-01-01'),
    [to, end] = useState(year + '-12-31'),
    [wh, set] = useState<string | undefined>(stockLocation),
    [yr, annual] = useState(tab===9 ? salesYear??0 : 0)
  const mode = tab === 9 ? 'customers' : 'stock'
  const { data, error, loading } = useAsyncResource(
    () => apiGet<Payload>(base + 'activity/' + p.id + '/' + mode, { year: yr || undefined }),
    null,
    [p.id, mode, yr],
  )
  const options = data?.options ?? [],
    current =
      options.find((o) => o.value === wh) ??
      (tab === 4 || tab === 5 ? options.find((o) => o.label.trim().toUpperCase() === 'IGSA') : undefined) ??
      options[0],
    y = yr || data?.year || year,
    weight = p.articulo_envase_peso_total
  const reversed = from && to && from > to
  const [lower, upper] = reversed ? [to, from] : [from, to]
  const period = (r: Cell[]) => !!r[0] && (!lower || r[0] >= lower) && (!upper || r[0] <= upper)
  const yearPicker = (
    <select aria-label="Año" value={y} onChange={(e) => annual(+e.target.value)}>
      {(data?.years?.length ? Array.from(new Set([y,...data.years])) : Array.from({ length: 20 }, (_, i) => year - i)).map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  )
  function grid(a: Payload) {
    if (tab === 9)
      return <Grid heads={['Cliente', 'Isla', 'Último mes', 'Kg', 'Uds.', '€']} rows={a.rows} totals={[3, 4, 5]} />
    if (tab === 4)
      return (
        <>
          <Grid
            heads={['Lote', 'Uds.', 'Kg', 'Caducidad']}
            rows={(current?.lots ?? []).map(([lot, n, d]) => [lot, n, Number(n) * weight, d])}
            expiry={3}
            dates={[3]}
            totals={[1, 2]}
          />
          <footer>
            Último inventario aprobado · {current?.inventory ? date(current.inventory) : 'Sin registrar'}
          </footer>
        </>
      )
    const rows = a.rows
      .filter(period)
      .filter((r) => (tab === 2 ? Number(r[3]) > 0 : tab === 3 ? Number(r[3]) < 0 : r[6] === current?.value))
      .map(([day, no, note, n, lot, d]) => {
        const amount = tab === 3 ? Math.abs(Number(n)) : Number(n)
        return [
          day,
          ...(tab === 5
            ? [String(note).startsWith('INV-AJUSTE') ? 'Ajuste' : amount >= 0 ? 'Entrada' : 'Salida']
            : []),
          no,
          note,
          amount,
          amount * weight,
          lot,
          d,
        ]
      })
    const k = tab === 5 ? 4 : 3
    return (
      <Grid
        heads={['Fecha', ...(tab === 5 ? ['Tipo'] : []), 'Pedido', 'Albarán', 'Uds.', 'Kg', 'Lote', 'Caducidad']}
        rows={rows}
        totals={[k, k + 1]}
        dates={[0, k + 3]}
        expiry={k + 3}
      />
    )
  }
  return (
    <>
      <div className="pr-tools">
        {[4, 5].includes(tab) && (
          <select aria-label="Almacén" value={current?.value || ''} onChange={(e) => set(e.target.value)}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {tab === 9
          ? yearPicker
          : tab !== 4 && (
              <>
                <input type="date" aria-label="Desde" value={from} onChange={(e) => start(e.target.value)} />
                <input type="date" aria-label="Hasta" value={to} onChange={(e) => end(e.target.value)} />
                <ActionButton action="calendar" customIcon
                  className="pr-edit"
                  onClick={() => {
                    const y = from.slice(0, 4) || String(year)
                    start(y + '-01-01')
                    end(y + '-12-31')
                  }}
                >
                  <CalendarRange /> Año completo
                </ActionButton>
                <ActionButton action="history" customIcon
                  className="pr-edit"
                  onClick={() => {
                    start('')
                    end('')
                  }}
                >
                  <CalendarRange />
                  Todo el histórico
                </ActionButton>
              </>
            )}
      </div>
      {reversed && tab !== 4 && tab !== 9 && (
        <small role="status">Fechas invertidas · Se muestra el intervalo en orden cronológico.</small>
      )}
      {loading ? <p>Cargando…</p> : error ? <p role="alert">{error}</p> : data && grid(data)}
    </>
  )
}
function Prices({ p }: { p: Product }) {
  const { add, edit, del } = useRights()
  const [tick, refresh] = useState(0),
    [indices, pick] = useState([0]),
    [filter, set] = useState(''),
    [draft, open] = useState<Price>(),
    [busy, lock] = useState(false)
  const { data, error, loading } = useAsyncResource(
    () => apiGet<Price[]>(ireks + '/' + p.articulo_id + '/tarifas'),
    [],
    [tick, p.articulo_id],
  )
  const sorted = [...data].sort((a, b) => b.tarifa_ano - a.tarifa_ano)
  const prices = sorted.filter((v) => !filter || v.tarifa_ano === +filter),
    current = indices.length === 1 ? prices[indices[0]] : undefined
  const list = useRef<HTMLDivElement>(null)
  const weight = p.articulo_envase_peso_total
  async function copy(order: number[]) {
    const lines = order
      .filter((i) => indices.includes(i))
      .map((i) => rows[i].map((n) => (typeof n === 'number' ? fmt(n) : n)).join('\t'))
    if (!lines.length) return
    try {
      await navigator.clipboard.writeText(lines.join('\r\n'))
    } catch {
      alert('No se pudieron copiar las tarifas.')
    }
  }
  const rows = prices.map((x) => {
    const prev = sorted.find((v) => v.tarifa_ano < x.tarifa_ano),
      a = x.precio_fabricante,
      b = x.precio_distribuidor,
      d = x.descuento_pct,
      c = a * Math.max(0, 1 - d / 100),
      kg = p.articulo_envase_peso_total
    return [
      String(x.tarifa_ano),
      a,
      kg ? a / kg : 0,
      prev?.precio_fabricante ? (a / prev.precio_fabricante - 1) * 100 : null,
      d,
      c,
      b,
      kg ? b / kg : 0,
      prev?.precio_distribuidor ? (b / prev.precio_distribuidor - 1) * 100 : null,
      b ? ((b - c) / b) * 100 : 0,
    ]
  })
  async function submit(x: Price, remove = false) {
    lock(true)
    try {
      const { id, articulo_id, ...values } = x
      if (remove) await apiDelete(ireks + '/tarifas/' + id)
      else if (id) await apiPatch(ireks + '/tarifas/' + id, values)
      else {
        if (data.some((t) => t.tarifa_ano === x.tarifa_ano)) throw Error('Ya existe esa tarifa. Utiliza Editar.')
        await apiPost(ireks + '/tarifas', { ...values, articulo_id })
      }
      open(undefined)
      refresh(tick + 1)
      set('')
      pick([0])
    } catch (e) {
      alert(errorText(e))
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <div className="pr-tools">
        <select
          aria-label="Año de tarifa"
          value={filter}
          onChange={(e) => {
            set(e.target.value)
            pick([0])
          }}
        >
          <option value="">Todos los años</option>
          {sorted.map((x) => (
            <option key={x.id}>{x.tarifa_ano}</option>
          ))}
        </select>
        <ActionButton action="create" customIcon
          className="pr-new"
          disabled={!add || busy}
          onClick={() =>
            open({
              id: null,
              articulo_id: p.articulo_id,
              tarifa_ano: year,
              precio_fabricante: 0,
              precio_distribuidor: 0,
              descuento_pct: 0,
            })
          }
        >
          <Plus />
          Añadir tarifa
        </ActionButton>
        <ActionButton action="edit" customIcon className="pr-edit" disabled={!edit || !current || busy} onClick={() => open(current)}>
          <Pencil />
          Editar
        </ActionButton>
        <ActionButton action="delete" customIcon
          className="pr-delete"
          disabled={!del || !current || busy}
          onClick={() =>
            current && confirm('¿Eliminar tarifa de ' + current.tarifa_ano + '?') && void submit(current, true)
          }
        >
          <Trash2 />
          Eliminar
        </ActionButton>
        <ActionButton action="copy" customIcon
          className="pr-copy"
          disabled={!rows.length || !indices.length}
          onClick={() =>
            void copy(
              Array.from(list.current?.querySelectorAll('tbody tr[data-index]') ?? [], (tr) =>
                Number(tr.getAttribute('data-index')),
              ),
            )
          }
        >
          <Copy />
          Copiar filas ({rows.length ? indices.length : 0})
        </ActionButton>
      </div>
      {loading ? (
        <p>Cargando…</p>
      ) : error ? (
        <p>{error}</p>
      ) : (
        <Grid
          heads={['Año', '€/Env.', '€/kg', 'Delta', 'Dto %', 'Costo', '€/Env.', '€/kg', 'Delta', 'Margen']}
          groups={[
            { start: 1, count: 3, title: 'IREKS', tone: 'blue' },
            { start: 5, count: 5, title: 'DISTRIBUIDOR', tone: 'green' },
          ]}
          units={{ 1: ' €', 2: ' €', 3: ' %', 4: ' %', 5: ' €', 6: ' €', 7: ' €', 8: ' %', 9: ' %' }}
          rows={rows}
          key={filter + ':' + tick}
          multi={{ indices, update: pick, copy, ref: list }}
        />
      )}
      {draft && (
        <Modal title="Tarifa de producto" close={() => open(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit(draft)
            }}
          >
            <div className="pr-tax pr-price">
              <label>
                Año
                <input
                  type="number"
                  required
                  min={1900}
                  max={2100}
                  defaultValue={draft.tarifa_ano}
                  onChange={(e) => open({ ...draft, tarifa_ano: Number(e.target.value) })}
                />
              </label>
              <label>
                Descuento (%)
                <input
                  type="number"
                  required
                  min={0}
                  max={100}
                  step="0.01"
                  defaultValue={draft.descuento_pct.toFixed(2)}
                  onChange={(e) => open({ ...draft, descuento_pct: Number(e.target.value) })}
                />
              </label>
              {(['precio_fabricante', 'precio_distribuidor'] as const).map((k, i) => (
                <PricePair
                  key={k}
                  label={i ? 'Distribuidor' : 'IREKS'}
                  weight={weight}
                  initial={draft[k]}
                  change={(value) => open({ ...draft, [k]: value })}
                />
              ))}
            </div>
            {weight > 0 ? (
              <small>{fmt(weight)} kg por envase</small>
            ) : (
              <p role="alert">El producto no tiene un peso de envase válido.</p>
            )}
            <ActionButton action="save" className="primary" disabled={busy || !(weight > 0)}>
              Guardar tarifa
            </ActionButton>
          </form>
        </Modal>
      )}
    </>
  )
}
function PricePair({
  label,
  weight,
  initial,
  change,
}: {
  label: string
  weight: number
  initial: number
  change: (value: number) => void
}) {
  const [pack, setPack] = useState(initial.toFixed(2))
  const [kg, setKg] = useState(weight > 0 ? (initial / weight).toFixed(2) : '')
  return (
    <>
      <label>
        {label} (€/envase)
        <input
          type="number"
          min={0}
          step="0.01"
          required
          value={pack}
          onChange={(e) => {
            const v = e.target.value
            setPack(v)
            setKg(v && weight > 0 ? (Number(v) / weight).toFixed(2) : '')
            change(Number(v))
          }}
          onBlur={() => {
            if (pack) setPack(Number(pack).toFixed(2))
          }}
        />
      </label>
      <label>
        {label} (€/kg)
        <input
          type="number"
          min={0}
          step="0.01"
          required
          disabled={!(weight > 0)}
          value={kg}
          onChange={(e) => {
            const v = e.target.value
            const amount = v ? (Number(v) * weight).toFixed(2) : ''
            setKg(v)
            setPack(amount)
            change(Number(amount))
          }}
          onBlur={() => {
            if (kg) setKg(Number(kg).toFixed(2))
          }}
        />
      </label>
    </>
  )
}
const nutrients = {
  energia_kj: 'Energía (kJ)',
  energia_kcal: 'Energía (kcal)',
  grasas_g: 'Grasas',
  saturadas_g: 'Saturadas',
  hidratos_g: 'Hidratos de carbono',
  azucares_g: 'Azúcares',
  fibra_g: 'Fibra',
  proteinas_g: 'Proteínas',
  sal_g: 'Sal',
}
function Nutrition({ p, save, waitForSaves, blocked }: Props) {
  const { edit } = useRights()
  const { data, error, loading } = useAsyncResource(
    async () => {
      await waitForSaves()
      return apiGet<NutritionValues | null>(ireks + '/' + p.articulo_id + '/nutrition')
    },
    null,
    [p.articulo_id],
  )
  const previous = useRef('')
  if (loading || error) return <p>{error || 'Cargando…'}</p>
  function commit(form: HTMLFormElement) {
    if (!edit || blocked || !form.reportValidity()) return
    const values = Object.fromEntries(Array.from(new FormData(form), ([k, v]) => [k, Number(v)]))
    const key = JSON.stringify(values)
    if (previous.current === key) return
    previous.current = key
    save(() => apiPut(base + 'nutrition', { ...values, articulo_id: p.articulo_id }))
  }
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <h4>Valores por 100 g</h4>
      <div className="pr-tax">
        {Object.entries(nutrients).map(([k, v]) => (
          <label key={k}>
            {v}
            <input
              name={k}
              type="number"
              min={0}
              step="any"
              disabled={!edit || blocked}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.currentTarget.blur()
                }
              }}
              onFocus={(e) => {
                e.currentTarget.dataset.before = e.currentTarget.value
              }}
              onBlur={(e) => {
                const input = e.currentTarget
                if (input.dataset.before === input.value || !input.form) return
                if (!input.validity.valid) {
                  input.reportValidity()
                  return
                }
                input.value = Number(input.value).toFixed(2)
                commit(input.form)
              }}
              defaultValue={data ? Number(data[k as keyof NutritionValues]).toFixed(2) : ''}
            />
          </label>
        ))}
      </div>
    </form>
  )
}
