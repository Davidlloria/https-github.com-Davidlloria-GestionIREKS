import { useEffect, useState, useRef } from 'react'
import {
  ClipboardList,
  Truck,
  Warehouse,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  ChartBar,
  Package,
  FileText,
  History,
} from 'lucide-react'
import { apiGet } from '../api/http'
import './OrdersSummary.css'

type Amounts = { ordered: number; documented: number; received: number; pending: number }
type Line = Amounts & { code: string; name: string }
type Shipment = { key: string; number: string; day: string; lines: Line[] }
type Snapshot = { start: string; end: string; orders: Shipment[]; missing_weights: number }
const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' })
const decimals = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
})
const kg = (n: number) => number.format(n) + ' kg'
const date = (s: string) => s.split('-').reverse().join('/')
function sum(lines: Amounts[]) {
  const totals = { ordered: 0, documented: 0, received: 0, pending: 0 }
  for (const line of lines) {
    totals.ordered += line.ordered
    totals.documented += line.documented
    totals.received += line.received
    totals.pending += line.pending
  }
  return totals
}
function rank(orders: Shipment[]) {
  const articles = new Map<string, { name: string; code: string; count: number; weight: number }>()
  for (const order of orders)
    for (const line of order.lines) {
      const a = articles.get(line.code) ?? { name: line.name, code: line.code, count: 0, weight: 0 }
      a.count++
      a.weight += line.ordered
      articles.set(line.code, a)
    }
  return [...articles.values()]
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.name.localeCompare(b.name, 'es'))
    .slice(0, 10)
}
function Pager({
  page,
  pages,
  go,
  label,
}: {
  page: number
  pages: number
  go: (n: number) => void
  label: string
}) {
  if (pages <= 1) return null
  return (
    <div className="os-pages">
      <button aria-label={label + ' anterior'} disabled={!page} onClick={() => go(page - 1)}>
        <ChevronLeft />
      </button>
      {page + 1}/{pages}
      <button aria-label={label + ' siguiente'} disabled={page + 1 >= pages} onClick={() => go(page + 1)}>
        <ChevronRight />
      </button>
    </div>
  )
}
function Cards({ data }: { data: Snapshot }) {
  const [filter, setFilter] = useState<'ordered' | 'pending' | 'received'>('ordered')
  const [index, select] = useState(0)
  const [detail, setDetail] = useState(0)
  const [size, setSize] = useState(5)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize(Math.max(1, Math.floor(entry.contentRect.height / 31))),
    )
    observer.observe(body.current!)
    return () => observer.disconnect()
  }, [])
  const orders = data.orders.map((o) => ({ ...o, ...sum(o.lines) }))
  const totals = sum(orders)
  const visible = orders.filter((o) => filter === 'ordered' || o[filter] > 0)
  const current = visible[index]
  const page = Math.floor(index / size)
  const start = page * size
  const linePage = Math.floor(detail / size)
  const top = rank(data.orders)
  const percent = (n: number) => (totals.ordered ? decimals.format((100 * n) / totals.ordered) + ' %' : '—')
  const share = top.reduce((n, a) => n + a.weight, 0)
  function choose(n: number) {
    select(n)
    setDetail(0)
  }
  const metrics = [
    ['ordered', ClipboardList, 'Pedidos enviados', orders.length, kg(totals.ordered) + ' pedidos'],
    ['pending', Truck, 'Mercancía por recibir', kg(totals.pending), 'Con albarán · pendiente en almacén'],
    ['received', Warehouse, 'Mercancía recibida', kg(totals.received), 'Recepción física en almacén'],
  ] as const
  return (
    <>
      <div className="os-metrics">
        {metrics.map(([id, Icon, title, value, hint]) => (
          <button
            key={id}
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(filter === id ? 'ordered' : id)
              choose(0)
            }}
          >
            <Icon />
            <span>
              {title}
              <strong>{value}</strong>
              <small title={hint}>{hint}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="os-grid">
        <article>
          <header>
            <History />
            <h3>Pedidos recientes</h3>
            <Pager
              label="Pedidos"
              page={page}
              pages={Math.ceil(visible.length / size)}
              go={(n) => choose(n * size)}
            />
          </header>
          <div className="os-row os-cap">
            <span>Pedido</span>
            <span>Fecha</span>
            <span>Estado</span>
            <span>Pedido (kg)</span>
          </div>
          <div className="os-list" ref={body}>
            {visible.slice(start, start + size).map((o, i) => (
              <button
                className="os-row"
                aria-pressed={o === current}
                key={o.key}
                onClick={() => choose(start + i)}
              >
                <b title={o.number}>{o.number || 'Sin número'}</b>
                <span>{date(o.day)}</span>
                <em data-state={o.pending ? 'pending' : o.received ? 'received' : ''}>
                  {o.pending
                    ? 'Por recibir'
                    : o.received >= o.ordered && o.ordered
                      ? 'Recibido'
                      : o.received
                        ? 'Parcial'
                        : 'Sin albarán'}
                </em>
                <b>{number.format(o.ordered)}</b>
              </button>
            ))}
            {!visible.length && <p>Sin pedidos para este filtro.</p>}
          </div>
          <footer>
            {visible.length ? start + 1 : 0}–{Math.min(start + size, visible.length)} de {visible.length}
            <span>
              {date(data.start)} – {date(data.end)}
            </span>
          </footer>
        </article>
        <article>
          <header>
            <FileText />
            <h3>Detalle del pedido</h3>
            <b title={current?.number}>{current?.number}</b>
            {current && (
              <Pager
                label="Detalle"
                page={linePage}
                pages={Math.ceil(current.lines.length / size)}
                go={(n) => setDetail(n * size)}
              />
            )}
          </header>
          {current ? (
            <>
              <div className="os-line os-cap">
                <span>Artículo · kg</span>
                <span>Pedido</span>
                <span>Albarán</span>
                <span>Recibido</span>
              </div>
              <div className="os-list">
                {current.lines.slice(linePage * size, (linePage + 1) * size).map((l) => (
                  <div className="os-line" key={l.code}>
                    <span title={l.name}>{l.name}</span>
                    <span>{number.format(l.ordered)}</span>
                    <span>{number.format(l.documented)}</span>
                    <span>{number.format(l.received)}</span>
                  </div>
                ))}
              </div>
              <footer className="os-line">
                <b>Total kg</b>
                <b>{number.format(current.ordered)}</b>
                <b>{number.format(current.documented)}</b>
                <b>{number.format(current.received)}</b>
              </footer>
            </>
          ) : (
            <p>Sin pedido seleccionado.</p>
          )}
        </article>
        <article>
          <header>
            <Package />
            <h3>Artículos más pedidos</h3>
          </header>
          <div className="os-rank os-cap">
            <span>#</span>
            <span>Artículo</span>
            <span>Pedidos</span>
            <span>Kg pedidos</span>
          </div>
          <div className="os-ten">
            {top.map((a, i) => (
              <div className="os-rank" key={a.code}>
                <b>{i + 1}</b>
                <span title={a.name}>{a.name}</span>
                <span>
                  {a.count} / {orders.length}
                </span>
                <b>{decimals.format(a.weight)}</b>
              </div>
            ))}
            {!top.length && <p>Sin artículos en el periodo.</p>}
          </div>
        </article>
        <article>
          <header>
            <ChartBar />
            <h3>% del total de kg pedidos</h3>
          </header>
          <div className="os-ten">
            {top.map((a) => (
              <div className="os-bar" key={a.code}>
                <span title={a.name}>{a.name}</span>
                <div>
                  <i style={{ width: (totals.ordered ? (a.weight / totals.ordered) * 100 : 0) + '%' }} />
                </div>
                <b>{percent(a.weight)}</b>
              </div>
            ))}
            {!top.length && <p>Sin kilos pedidos.</p>}
          </div>
          <footer>
            Top {top.length} · {percent(share)}
            <span>Resto · {percent(Math.max(0, totals.ordered - share))}</span>
          </footer>
        </article>
      </div>
    </>
  )
}
export function OrdersSummary({ open }: { open: () => void }) {
  const [period, setPeriod] = useState('12m')
  const [refresh, reload] = useState(0)
  const [data, setData] = useState<Snapshot>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    let active = true
    apiGet<Snapshot>('/dashboard/orders', { period })
      .then((d) => {
        if (active) setData(d)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [period, refresh])
  function reset() {
    setData(undefined)
    fail(false)
    reload((n) => n + 1)
  }
  return (
    <section className="db-main os">
      <div className="db-title">
        <div>
          <h1>Pedidos a central</h1>
          <span>
            {data?.missing_weights
              ? data.missing_weights + ' artículos sin peso · kg incompletos'
              : 'Barcelona · Seguimiento de mercancía'}
          </span>
        </div>
        <select
          aria-label="Periodo de pedidos"
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value)
            reset()
          }}
        >
          <option value="12m">Últimos 12 meses</option>
          <option value="30d">Últimos 30 días</option>
        </select>
        <button aria-label="Actualizar pedidos" onClick={reset}>
          <RefreshCw />
        </button>
        <button className="db-primary" onClick={open}>
          Ver pedidos
        </button>
      </div>
      {failed ? (
        <p>
          No se pudieron cargar los pedidos. <button onClick={reset}>Reintentar</button>
        </p>
      ) : data ? (
        <Cards data={data} />
      ) : (
        <p>Cargando pedidos…</p>
      )}
    </section>
  )
}
