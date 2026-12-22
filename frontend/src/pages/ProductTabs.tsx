import { Plus, Pencil, Trash2, Copy, CalendarRange } from 'lucide-react'
import { useState } from 'react'
import { apiGet, apiPost, apiPatch, apiPut, apiDelete } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { Grid, Modal } from './productUi'
import { type Product, type Cell, base, ireks, fmt, year, date, useRights, errorText } from './productData'
import type { TarifaPrecioIreksRead as Price, NutritionValues } from '../types/ingredients'
import { Documents } from './ProductDocuments'

type Payload = {
  rows: Cell[][]
  options?: { label: string; value: string; inventory?: string; lots?: Cell[][] }[]
  months?: number[][]
  years?: number[]
  year?: number
}
type Props = {
  p: Product
  tab: number
  attachments: Record<string, string>
  attach: (x: Record<string, string>) => void
}
export function ProductTabs(props: Props) {
  const { p, tab } = props
  if (tab === 1) return <Prices p={p} />
  if (tab === 7) return <Nutrition p={p} />
  if (tab === 8) return <Documents p={p} attachments={props.attachments} attach={props.attach} />
  return <Activity {...props} />
}
function Activity({ p, tab }: Props) {
  const [from, start] = useState(year + '-01-01'),
    [to, end] = useState(year + '-12-31'),
    [wh, set] = useState<string | undefined>(),
    [yr, annual] = useState(0),
    [compare, toggle] = useState(false)
  const mode = tab === 9 ? 'customers' : tab === 6 ? 'orders' : 'stock'
  const warehouse = tab === 6 ? (wh ?? '') : ''
  const { data, error, loading } = useAsyncResource(
    () => apiGet<Payload>(base + 'activity/' + p.id + '/' + mode, { year: yr || undefined, warehouse }),
    null,
    [p.id, mode, yr, warehouse],
  )
  const options = data?.options ?? [],
    current =
      options.find((o) => o.value === wh) ??
      (tab === 4 || tab === 5 ? options.find((o) => o.label.trim().toUpperCase() === 'IGSA') : undefined) ??
      options[0],
    y = yr || data?.year || year,
    weight = p.articulo_envase_peso_total
  const period = (r: Cell[]) => !!r[0] && (!from || r[0] >= from) && (!to || r[0] <= to)
  const yearPicker = (
    <select aria-label="Año" value={y} onChange={(e) => annual(+e.target.value)}>
      {(data?.years?.length ? data.years : Array.from({ length: 20 }, (_, i) => year - i)).map((v) => (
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
    if (tab === 6) {
      if (compare) {
        const values = (k: number) =>
          Array.from({ length: 12 }, (_, i) => a.months?.find((r) => r[0] === k && r[1] === i + 1)?.[2] ?? 0)
        const now = values(y),
          prev = values(y - 1),
          max = Math.max(1, ...now, ...prev)
        return (
          <div className="pr-list">
            <h4>Unidades recibidas por mes</h4>
            <div className="pr-bars">
              {'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ').map((m, i) => (
                <div key={m}>
                  <b>{m}</b>
                  {[now[i], prev[i]].map((v, j) => (
                    <span key={j}>
                      <i style={{ width: (v / max) * 100 + '%' }} />
                      {y - j} · {fmt(v)}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )
      }
      return (
        <Grid
          heads={['Fecha', 'Pedido', 'Albarán', 'Uds.', 'Lote', 'Caducidad']}
          rows={a.rows.filter(period)}
          dates={[0, 5]}
          totals={[3]}
        />
      )
    }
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
        {[4, 5, 6].includes(tab) && (
          <select
            aria-label={tab === 6 ? 'Pedidos de' : 'Almacén'}
            value={tab === 6 ? (wh ?? '') : current?.value || ''}
            onChange={(e) => set(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {tab === 6 && (
          <button onClick={() => toggle(!compare)}>{compare ? 'Ver pedidos' : 'Comparar años'}</button>
        )}
        {tab === 9 || compare
          ? yearPicker
          : tab !== 4 && (
              <>
                <input type="date" aria-label="Desde" value={from} onChange={(e) => start(e.target.value)} />
                <input type="date" aria-label="Hasta" value={to} onChange={(e) => end(e.target.value)} />
                <button
                  className="pr-edit"
                  onClick={() => {
                    start('')
                    end('')
                  }}
                >
                  <CalendarRange />
                  Todo
                </button>
              </>
            )}
      </div>
      {loading ? <p>Cargando…</p> : error ? <p role="alert">{error}</p> : data && grid(data)}
    </>
  )
}
function Prices({ p }: { p: Product }) {
  const { add, edit, del } = useRights()
  const [tick, refresh] = useState(0),
    [selected, pick] = useState(0),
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
    current = prices[selected]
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
      pick(0)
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
            pick(0)
          }}
        >
          <option value="">Todos los años</option>
          {sorted.map((x) => (
            <option key={x.id}>{x.tarifa_ano}</option>
          ))}
        </select>
        <button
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
        </button>
        <button className="pr-edit" disabled={!edit || !current || busy} onClick={() => open(current)}>
          <Pencil />
          Editar
        </button>
        <button
          className="pr-delete"
          disabled={!del || !current || busy}
          onClick={() => confirm('¿Eliminar tarifa de ' + current.tarifa_ano + '?') && void submit(current, true)}
        >
          <Trash2 />
          Eliminar
        </button>
        <button
          className="pr-copy"
          disabled={!rows.length}
          onClick={() =>
            void navigator.clipboard.writeText(
              rows.map((r) => r.map((n) => (typeof n === 'number' ? fmt(n) : n)).join('\t')).join('\n'),
            )
          }
        >
          <Copy />
          Copiar filas
        </button>
      </div>
      {loading ? (
        <p>Cargando…</p>
      ) : error ? (
        <p>{error}</p>
      ) : (
        <>
          <Grid
            heads={['Año', '€/Env.', '€/kg', 'Delta', 'Dto %', 'Costo', '€/Env.', '€/kg', 'Delta', 'Margen']}
            groups={[
              { start: 1, count: 3, title: 'IREKS' },
              { start: 5, count: 5, title: 'DISTRIBUIDOR' },
            ]}
            units={{ 1: ' €', 2: ' €', 3: ' %', 4: ' %', 5: ' €', 6: ' €', 7: ' €', 8: ' %', 9: ' %' }}
            rows={rows}
            selected={selected}
            choose={pick}
          />
          <div className="pr-chart">
            {[...prices]
              .reverse()
              .slice(-9)
              .map((x) => (
                <div key={x.id}>
                  <b>{fmt(x.precio_distribuidor)} €</b>
                  <i
                    style={{
                      height: Math.max(
                        1,
                        (52 * x.precio_distribuidor) / Math.max(1, ...prices.map((v) => v.precio_distribuidor)),
                      ),
                    }}
                  />
                  {x.tarifa_ano}
                </div>
              ))}
          </div>
        </>
      )}
      {draft && (
        <Modal title="Tarifa de producto" close={() => open(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit(draft)
            }}
          >
            {(['tarifa_ano', 'precio_fabricante', 'descuento_pct', 'precio_distribuidor'] as const).map((k, i) => (
              <label key={k}>
                {['Año', 'Precio IREKS (€)', 'Descuento (%)', 'Precio distribuidor (€)'][i]}
                <input
                  required
                  type="number"
                  min={i ? 0 : 1900}
                  max={i === 2 ? 100 : i ? undefined : 9999}
                  step={i ? 0.01 : 1}
                  defaultValue={i ? draft[k].toFixed(2) : draft[k]}
                  onChange={(e) => open({ ...draft, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
            <button className="primary" disabled={busy}>
              Guardar tarifa
            </button>
          </form>
        </Modal>
      )}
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
function Nutrition({ p }: { p: Product }) {
  const { edit } = useRights()
  const { data, error, loading } = useAsyncResource(
    () => apiGet<NutritionValues | null>(ireks + '/' + p.articulo_id + '/nutrition'),
    null,
    [p.articulo_id],
  )
  const [busy, lock] = useState(false)
  if (loading || error) return <p>{error || 'Cargando…'}</p>
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        const values = Object.fromEntries(Array.from(new FormData(e.currentTarget), ([k, v]) => [k, Number(v)]))
        lock(true)
        try {
          await apiPut(base + 'nutrition', { ...values, articulo_id: p.articulo_id })
          alert('Nutrición guardada')
        } catch (err) {
          alert(errorText(err))
        } finally {
          lock(false)
        }
      }}
    >
      <h4>Valores por 100 g {data ? '' : '· Sin registrar'}</h4>
      <div className="pr-tax">
        {Object.entries(nutrients).map(([k, v]) => (
          <label key={k}>
            {v}
            <input
              name={k}
              type="number"
              min={0}
              step="any"
              disabled={!edit}
              defaultValue={data ? Number(data[k as keyof NutritionValues]).toFixed(2) : ''}
            />
          </label>
        ))}
      </div>
      <button disabled={!edit || busy} className="primary">
        Guardar nutrición
      </button>
    </form>
  )
}
