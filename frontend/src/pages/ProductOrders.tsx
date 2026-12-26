import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { Repeat2, List, ChartLine, CalendarDays, Package, History, ShoppingCart } from 'lucide-react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { Grid } from './productUi'
import { base, fmt, errorText } from './productData'
import { type OrderRow, months, localDay, forecast } from './productForecast'
import './ProductOrders.css'
import type { Product } from './productData'
type HistoryData = { orders: OrderRow[]; options: { label: string; value: string }[] }
export function ProductOrders({ p }: { p: Product }) {
  const { data, error, loading } = useAsyncResource(
    () => apiGet<HistoryData>(base + 'order-history/' + p.id),
    null,
    [p.id],
  )
  if (loading || error || !data)
    return <p role="status">{error ? errorText(Error(error)) : 'Cargando pedidos…'}</p>
  return <OrderViews data={data} />
}
function OrderViews({ data }: { data: HistoryData }) {
  const now = new Date(),
    current = now.getFullYear()
  const [monthly, toggle] = useState(false),
    [from, start] = useState(current + '-01-01'),
    [to, end] = useState(localDay(now))
  const [source, pick] = useState(
    () => data.options.find((o) => /^IGSA(?:\s*\(Distribuidor\))?$/i.test(o.label.trim()))?.value ?? '',
  )
  const [year, annual] = useState(current),
    [days, frequency] = useState(7)
  const labels = new Map(data.options.map((o) => [o.value, o.label.replace(/ \(Distribuidor\)$/i, '')]))
  const rows = data.orders.filter((r) => !source || r.warehouse === source)
  const filtered = rows.filter((r) => (!from || r.day >= from) && (!to || r.day <= to))
  const years = Array.from(
    new Set([
      current,
      current - 1,
      ...data.orders.map((r) => +r.day.slice(0, 4)).filter((y) => y > 1900 && y <= current),
    ]),
  ).sort((a, b) => b - a)
  return (
    <>
      <div className="po-tools">
        <button aria-pressed={!monthly} onClick={() => toggle(false)}>
          <List />
          Pedidos
        </button>
        <button aria-pressed={monthly} onClick={() => toggle(true)}>
          <ChartLine />
          Tendencia y previsión
        </button>
        {monthly ? (
          <>
            <span>{labels.get(source) || 'Todos'}</span>
            <label>
              Año
              <select value={year} onChange={(e) => annual(+e.target.value)}>
                {years.map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <>
            <label>
              Distribuidor
              <select value={source} onChange={(e) => pick(e.target.value)}>
                {data.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Desde
              <input type="date" value={from} onChange={(e) => start(e.target.value)} />
            </label>
            <label>
              Hasta
              <input type="date" value={to} onChange={(e) => end(e.target.value)} />
            </label>
            <ActionButton action="history"
              onClick={() => {
                start('')
                end('')
              }}
            >
              Todo el histórico
            </ActionButton>
          </>
        )}
      </div>
      {monthly ? (
        <Trend rows={rows} year={year} now={now} days={days} frequency={frequency} />
      ) : from && to && from > to ? (
        <p role="alert">La fecha inicial debe ser anterior o igual a la final.</p>
      ) : (
        <Grid
          heads={['Fecha', 'Pedido', 'Distribuidor', 'Albarán', 'Uds. pedidas']}
          dates={[0]}
          totals={[4]}
          rows={filtered.map((r) => [
            r.day,
            r.number,
            r.warehouse ? labels.get(r.warehouse) || 'Sin asignar' : 'Sin asignar',
            r.notes,
            r.units,
          ])}
        />
      )}
    </>
  )
}
function Trend({
  rows,
  year,
  now,
  days,
  frequency,
}: {
  rows: OrderRow[]
  year: number
  now: Date
  days: number
  frequency: (n: number) => void
}) {
  const [month, focus] = useState(now.getMonth())
  const f = forecast(rows, year, days, now)
  const max = 4 * Math.ceil(Math.max(1, ...f.values, ...f.previous) / 4)
  const rhythm = f.rhythm
  const cadence = !rhythm
    ? ''
    : rhythm.interval === 0
      ? 'el mismo día'
      : rhythm.interval === 1
        ? 'cada día'
        : 'cada ' + rhythm.interval + ' días'
  const cards = [
    [Package, 'Total ' + year, fmt(f.total), year === now.getFullYear() ? 'Uds. hasta hoy' : 'Uds. · Ene–Dic'],
    [History, 'Total ' + (year - 1), fmt(f.prior), 'Uds. · Ene–Dic'],
    [
      CalendarDays,
      'Media mensual',
      f.average === null ? '—' : fmt(f.average),
      'Uds. · ' + f.closed + ' meses cerrados',
    ],
    [
      Repeat2,
      'Ritmo habitual',
      rhythm ? fmt(rhythm.units) + ' uds. ' + cadence : 'Histórico insuficiente',
      rhythm ? 'Últimos ' + rhythm.count + ' pedidos' : 'Mínimo 2 pedidos',
    ],
    [ShoppingCart, 'Próximo pedido', fmt(f.estimate), 'Uds. para ' + days + ' días'],
  ] as const
  const x = (i: number) => ((i + 0.5) * 100) / 12 + '%',
    y = (v: number) => (1 - v / max) * 100 + '%'
  const amount = (v?: number) => (v == null ? '—' : fmt(v))
  return (
    <div className="po-trend">
      <div className="po-cards">
        {cards.map(([Icon, label, value, caption]) => (
          <div key={label}>
            <span>
              <Icon />
              {label}
            </span>
            <strong>{value}</strong>
            <small>{caption}</small>
          </div>
        ))}
      </div>
      <div className="po-legend" aria-live="polite">
        <strong>{rows.length ? 'Unidades pedidas · ' + months[month] : 'Sin pedidos para esta selección'}</strong>
        <b>
          {year} · {amount(f.values[month])}
        </b>
        <b>
          {year - 1} · {amount(f.previous[month])}
        </b>
      </div>
      <div
        className="po-plot"
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          focus(Math.min(11, Math.max(0, Math.floor((12 * (e.clientX - rect.left)) / rect.width))))
        }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={{ bottom: i * 25 + '%' }}>
            {fmt((max * i) / 4)}
          </span>
        ))}
        <svg aria-hidden="true">
          {[0, 25, 50, 75, 100].map((n) => (
            <line key={n} x2="100%" y1={n + '%'} y2={n + '%'} stroke="var(--line)" />
          ))}
          <line x1={x(month)} x2={x(month)} y2="100%" stroke="var(--blue)" strokeOpacity=".25" strokeWidth="2" />
          {[f.previous, f.values].map((series, k) => (
            <g key={k} stroke={k ? 'var(--blue)' : 'var(--purple)'} strokeWidth={k ? 2.6 : 2}>
              {series.slice(1).map((v, i) => (
                <line
                  key={i}
                  x1={x(i)}
                  x2={x(i + 1)}
                  y1={y(series[i])}
                  y2={y(v)}
                  strokeDasharray={k ? undefined : '5 4'}
                />
              ))}
              {series.map((v, i) => (
                <circle key={i} cx={x(i)} cy={y(v)} r={i === month ? 5 : 3} fill={k ? 'var(--blue)' : 'white'} />
              ))}
            </g>
          ))}
        </svg>
      </div>
      <div className="po-months">
        {months.map((name, i) => (
          <button
            key={name}
            onMouseEnter={() => focus(i)}
            onFocus={() => focus(i)}
            onClick={() => focus(i)}
            aria-pressed={i === month}
          >
            {name}
            <b>{amount(f.values[i])}</b>
            <b>{fmt(f.previous[i])}</b>
          </button>
        ))}
      </div>
      <div className="po-end">
        <label>
          Frecuencia
          <select value={days} onChange={(e) => frequency(+e.target.value)}>
            <option value={7}>Cada 7 días</option>
            <option value={14}>Cada 14 días</option>
          </select>
        </label>
        <span>
          {f.range} · {fmt(f.recent)} uds. en {f.span} días
        </span>
        <strong>Próximo pedido = cantidad recomendada · {fmt(f.estimate)} uds.</strong>
      </div>
    </div>
  )
}
