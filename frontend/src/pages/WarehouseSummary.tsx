import { ActionButton } from '../components/AppButton'
import { useEffect, useRef, useState } from 'react'
import {
  Warehouse,
  CalendarClock,
  CircleAlert,
  Layers,
  Package,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChartBar,
} from 'lucide-react'
import { apiGet } from '../api/http'
import './OrdersSummary.css'
import './WarehouseSummary.css'

type Lot = {
  articulo_id: string
  nombre: string
  referencia: string
  almacen_nombre: string
  lote: string
  caducidad: string | null
  stock_kg: number
  stock_units: number
}
type Snapshot = { today: string; lots: Lot[] }
const number = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
})
const kg = (n: number) => number.format(n) + ' kg'
const sum = (rows: Lot[]) => rows.reduce((s, l) => s + l.stock_kg, 0)
const date = (s: string) => s.split('-').reverse().join('/')
const label = (n: number) =>
  n === Infinity
    ? 'Sin fecha'
    : n === 0
      ? 'Hoy'
      : (n < 0 ? 'Hace ' : 'En ') + Math.abs(n) + (Math.abs(n) === 1 ? ' día' : ' días')
const colors = ['#c43852', '#d97122', '#e3a12c', '#179984', '#376fde']
function Bars({
  title,
  rows,
}: {
  title: string
  rows: { id: string; name: string; value: number; color: string }[]
}) {
  const max = Math.max(0, ...rows.map((r) => r.value))
  return (
    <article>
      <header>
        <ChartBar />
        <h3>{title}</h3>kg
      </header>
      <div className="wh-bars">
        {rows.map((r) => (
          <div key={r.id}>
            <div>
              <span title={r.name}>{r.name}</span>
              <b>{number.format(r.value)}</b>
            </div>
            <div className="wh-track">
              <div style={{ width: (max ? (r.value / max) * 100 : 0) + '%', background: r.color }} />
            </div>
          </div>
        ))}
        {!rows.length && <p>Sin existencias</p>}
      </div>
    </article>
  )
}

export function WarehouseSummary({ open }: { open: () => void }) {
  const [data, load] = useState<Snapshot>()
  const [failed, fail] = useState(false)
  const [refresh, reload] = useState(0)
  const [days, change] = useState(30)
  const [filter, setFilter] = useState(0)
  const [index, select] = useState(0)
  const [size, resize] = useState(5)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    apiGet<Snapshot>('/dashboard/warehouse', { lots: 'true' })
      .then((d) => {
        if (active) load(d)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [refresh])
  useEffect(() => {
    if (!list.current) return
    const observer = new ResizeObserver(([e]) => resize(Math.max(1, Math.floor(e.contentRect.height / 41))))
    observer.observe(list.current)
    return () => observer.disconnect()
  }, [data])
  function reset() {
    fail(false)
    load(undefined)
    select(0)
    reload((n) => n + 1)
  }
  function show(i: number) {
    setFilter(i)
    select(0)
  }
  const lots = data?.lots ?? []
  const today = data ? Date.parse(data.today) : 0
  const left = (l: Lot) => (l.caducidad ? (Date.parse(l.caducidad) - today) / 86400000 : Infinity)
  const between = (min: number, max: number) => lots.filter((l) => left(l) >= min && left(l) <= max)
  const expired = lots.filter((l) => left(l) < 0)
  const groups = [lots, expired, between(0, days)]
  const visible = groups[filter]
  const current = visible[index]
  const same = current ? lots.filter((l) => l.articulo_id === current.articulo_id) : []
  const page = Math.floor(index / size)
  const start = page * size
  const pages = Math.ceil(visible.length / size)
  const metrics = [
    ['Stock físico', Warehouse, 'Incluye caducados'],
    ['Caducados', CircleAlert, 'Fuera de plazo'],
    ['Próximos a caducar', CalendarClock, 'En ' + days + ' días'],
  ] as const
  const articles = new Map<string, { id: string; name: string; value: number; color: string }>()
  for (const lot of lots) {
    const id = lot.articulo_id
    const row = articles.get(id) ?? { id, name: lot.nombre, value: 0, color: colors[4] }
    row.value += lot.stock_kg
    articles.set(id, row)
  }
  const top = [...articles.values()]
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'es'))
    .slice(0, 5)
  const buckets = [expired, between(0, 7), between(8, 30), between(31, 60), between(61, 90)].map((a, i) => ({
    id: String(i),
    name: ['Caducado', '0–7 días', '8–30 días', '31–60 días', '61–90 días'][i],
    value: sum(a),
    color: colors[i],
  }))
  const tone = (l: Lot) => (left(l) < 0 ? 'expired' : left(l) <= days ? 'soon' : 'normal')
  return (
    <section className="db-main os wh">
      <div className="db-title">
        <div>
          <h1>Almacén</h1>
          <span>Existencias y caducidades {data && '· ' + date(data.today)}</span>
        </div>
        <label htmlFor="wh-days">Antelación</label>
        <select
          id="wh-days"
          value={days}
          onChange={(e) => {
            change(Number(e.target.value))
            show(2)
          }}
        >
          {[15, 30, 60, 90].map((d) => (
            <option key={d} value={d}>
              {d} días
            </option>
          ))}
        </select>
        <ActionButton action="refresh" customIcon aria-label="Actualizar almacén" onClick={reset}>
          <RefreshCw />
        </ActionButton>
        <ActionButton action="open" className="db-primary" onClick={open}>
          Ver almacén
        </ActionButton>
      </div>
      {failed ? (
        <p>
          No se pudo cargar el almacén. <ActionButton action="refresh" onClick={reset}>Reintentar</ActionButton>
        </p>
      ) : !data ? (
        <p>Cargando lotes…</p>
      ) : (
        <>
          <div className="os-metrics">
            {metrics.map(([title, Icon, hint], i) => (
              <button key={title} aria-pressed={filter === i} onClick={() => show(i)}>
                <Icon />
                <span>
                  {title}
                  <strong>{kg(sum(groups[i]))}</strong>
                  <small>
                    {groups[i].length} {groups[i].length === 1 ? 'lote' : 'lotes'} · {hint}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <div className="os-grid">
            <article>
              <header>
                <Layers />
                <h3>{['Lotes por caducidad', 'Lotes caducados', 'Próximas caducidades'][filter]}</h3>
                {pages > 1 && (
                  <div className="os-pages">
                    <button aria-label="Página anterior" disabled={!page} onClick={() => select(start - size)}>
                      <ChevronLeft />
                    </button>
                    {page + 1}/{pages}
                    <button
                      aria-label="Página siguiente"
                      disabled={page + 1 >= pages}
                      onClick={() => select(start + size)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                )}
              </header>
              <div className="os-row os-cap">
                <span>Artículo / lote</span>
                <span>Caduca ↑</span>
                <span>Kg</span>
                <span>Plazo</span>
              </div>
              <div className="os-list" ref={list}>
                {visible.slice(start, start + size).map((l, i) => (
                  <button
                    className="os-row"
                    key={start + i}
                    aria-pressed={l === current}
                    onClick={() => select(start + i)}
                  >
                    <span title={l.nombre + ' · ' + l.lote}>
                      <b>{l.nombre}</b>
                      <small>{l.lote || 'Sin lote'}</small>
                    </span>
                    <span>{l.caducidad ? date(l.caducidad) : '—'}</span>
                    <b>{number.format(l.stock_kg)}</b>
                    <em data-tone={tone(l)}>{label(left(l))}</em>
                  </button>
                ))}
                {!visible.length && <p>Sin lotes para este filtro.</p>}
              </div>
              <footer>
                {visible.length ? start + 1 : 0}–{Math.min(start + size, visible.length)} de {visible.length} lotes
                <span>{kg(sum(visible))}</span>
              </footer>
            </article>
            <article aria-live="polite">
              <header>
                <Package />
                <h3>Detalle del lote</h3>
                <b title={current?.lote}>{current?.lote || '—'}</b>
              </header>
              {current ? (
                <div className="wh-detail">
                  <b title={current.nombre}>{current.nombre}</b>
                  <div className="wh-focus" data-tone={tone(current)}>
                    <b>{kg(current.stock_kg)}</b>
                    <span>
                      {left(current) < 0 ? 'Caducado · ' : ''}
                      {label(left(current))}
                    </span>
                  </div>
                  {[
                    ['Almacén', current.almacen_nombre],
                    ['Caducidad', current.caducidad ? date(current.caducidad) : 'Sin fecha'],
                    ['Lotes del artículo', same.length],
                    ['Stock del artículo', kg(sum(same))],
                    ['Sin caducar', kg(sum(same.filter((l) => l.caducidad && left(l) >= 0)))],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <span>{k}</span>
                      <b title={String(v)}>{v}</b>
                    </div>
                  ))}
                </div>
              ) : (
                <p>Sin lote seleccionado.</p>
              )}
            </article>
            <Bars title="Artículos con más stock" rows={top} />
            <Bars title="Caducidades a 90 días" rows={buckets} />
          </div>
        </>
      )}
    </section>
  )
}
