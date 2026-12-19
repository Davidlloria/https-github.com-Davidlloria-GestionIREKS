import { useEffect, useState } from 'react'
import { CalendarDays, ChartColumn, TrendingUp, TrendingDown, RefreshCw, MapPin, Package } from 'lucide-react'
import { apiGet } from '../api/http'
import './OrdersSummary.css'
import './SalesSummary.css'

type Series = (number | null)[]
type Row = { name: string; kg: number; previous: number | null }
type Comparison = { year: number; current: Series; previous: Series; articles: Row[]; islands: Row[] }
const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
const fmt = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
})
const kg = (n: number | null) => (n === null ? 'Sin datos' : fmt.format(n) + ' kg')
const signed = (n: number) => (n > 0 ? '+' : '') + fmt.format(n)
function total(values: Series, month: number) {
  if (month) return values[month - 1] ?? null
  return values.includes(null) ? null : values.reduce<number>((a, b) => a + (b ?? 0), 0)
}

function Breakdown({ rows, islands = false }: { rows: Row[]; islands?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.kg))
  return (
    <article>
      <header>
        {islands ? <MapPin /> : <Package />}
        <h3>{islands ? 'Ventas por isla' : 'Artículos más vendidos'}</h3>
        {!islands && 'Top 8'}
      </header>
      <div className="sv-row os-cap">
        <span>{islands ? 'Isla' : 'Artículo'}</span>
        <span>Kg vendidos</span>
        <span>Δ kg</span>
      </div>
      <div className="sv-lines" style={{ gridTemplateRows: 'repeat(' + Math.max(8, rows.length) + ',1fr)' }}>
        {rows.map((r, i) => {
          const delta = r.previous === null ? null : r.kg - r.previous
          return (
            <div className="sv-row" key={i}>
              <span title={r.name}>
                {r.name}
                <i style={{ width: Math.max(0, (100 * r.kg) / max) + '%' }} />
              </span>
              <b>{fmt.format(r.kg)}</b>
              <b className={delta === null || delta === 0 ? '' : delta < 0 ? 'sv-down' : 'sv-up'}>
                {delta === null ? '—' : signed(delta)}
              </b>
            </div>
          )
        })}
        {!rows.length && <p>Sin ventas registradas</p>}
      </div>
    </article>
  )
}

function Trend({
  data,
  month,
  choose,
  source,
}: {
  data: Comparison
  month: number
  choose: (i: number) => void
  source: string
}) {
  const { current, previous, year } = data
  const all = [...current, ...previous].map((n) => n ?? 0)
  const min = Math.min(0, ...all),
    max = Math.max(1, ...all)
  const x = (i: number) => (100 * (i + 0.5)) / current.length
  const y = (n: number) => 92 - (84 * (n - min)) / (max - min)
  const i = month ? month - 1 : current.length - 1
  return (
    <article className="sv-chart">
      <header>
        <ChartColumn />
        <h3>Evolución mensual · {source}</h3>
        <i />
        {year}
        <i />
        {year - 1}
      </header>
      <div className="sv-plot">
        <div className="sv-axis">
          {[max, (max + min) / 2, min].map((v) => (
            <span key={v}>{Math.round(v).toLocaleString('es-ES')}</span>
          ))}
        </div>
        <div className="sv-data">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="sv-fill" x2="0" y2="1">
                <stop stopColor="#3479ee" stopOpacity=".19" />
                <stop offset="1" stopColor="#3479ee" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[8, 50, 92].map((v) => (
              <path key={v} d={'M0 ' + v + 'H100'} stroke="#e0e9f4" vectorEffect="non-scaling-stroke" />
            ))}
            {!current.includes(null) && (
              <polygon
                points={
                  x(0) +
                  ',92 ' +
                  current.map((n, j) => x(j) + ',' + y(n ?? 0)).join(' ') +
                  ' ' +
                  x(current.length - 1) +
                  ',92'
                }
                fill="url(#sv-fill)"
              />
            )}
            {[previous, current].map((series, k) => (
              <path
                key={k}
                d={series
                  .map((n, j) => (n === null ? '' : (j && series[j - 1] !== null ? 'L' : 'M') + x(j) + ' ' + y(n)))
                  .join(' ')}
                stroke={k ? '#286bea' : '#8396b2'}
                strokeDasharray={k ? undefined : '5 4'}
                strokeWidth="2.2"
                vectorEffect="non-scaling-stroke"
                fill="none"
              />
            ))}
          </svg>
          {current.map((v, j) => (
            <button
              key={j}
              aria-pressed={month === j + 1}
              aria-label={'Ventas de ' + months[j]}
              title={months[j] + ' · ' + year + ' ' + kg(v) + ' · ' + (year - 1) + ' ' + kg(previous[j])}
              onClick={() => choose(month === j + 1 ? 0 : j + 1)}
            >
              {previous[j] !== null && <i style={{ top: y(previous[j]) + '%' }} />}
              {v !== null && <i className="sv-now" style={{ top: y(v) + '%' }} />}
              <span>{months[j]}</span>
            </button>
          ))}
        </div>
      </div>
      <footer>
        {months[i]} {year} · {kg(current[i])}
        <span>
          {months[i]} {year - 1} · {kg(previous[i])}
        </span>
      </footer>
    </article>
  )
}

function Results({
  data,
  month,
  source,
  choose,
}: {
  data: Comparison
  month: number
  source: string
  choose: (n: number) => void
}) {
  const a = total(data.current, month),
    b = total(data.previous, month)
  const delta = a === null || b === null ? null : a - b
  const period = month ? months[month - 1] : 'Ene – ' + months[data.current.length - 1]
  const cards = [
    [ChartColumn, 'Ventas ' + data.year, kg(a), period],
    [
      CalendarDays,
      'Ventas ' + (data.year - 1),
      kg(b),
      b === null && !month
        ? 'Serie incompleta · ' +
          data.previous.filter((v) => v !== null).length +
          '/' +
          data.current.length +
          ' meses'
        : period,
    ],
    [
      delta !== null && delta < 0 ? TrendingDown : TrendingUp,
      'Variación',
      delta === null || !b ? '—' : signed((delta / Math.abs(b)) * 100) + ' %',
      delta === null ? 'Sin periodo comparable' : signed(delta) + ' kg',
    ],
  ] as const
  return (
    <>
      <div className="os-metrics">
        {cards.map(([Icon, title, value, hint], i) => (
          <div
            key={title}
            className={'sv-stat sv-stat-' + i + (i === 2 && delta !== null && delta < 0 ? ' sv-negative' : '')}
          >
            <Icon />
            <span>
              {title}
              <strong>{value}</strong>
              <small>{hint}</small>
            </span>
          </div>
        ))}
      </div>
      <div className="os-grid">
        <Trend data={data} month={month} source={source} choose={choose} />
        <Breakdown rows={data.articles} />
        <Breakdown rows={data.islands} islands />
      </div>
    </>
  )
}

export function SalesSummary({ open }: { open: () => void }) {
  const [source, setSource] = useState('IREKS')
  const [month, setMonth] = useState(0)
  const [refresh, reload] = useState(0)
  const [data, setData] = useState<Comparison>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    let active = true
    apiGet<Comparison>('/dashboard/sales', { source: source.toLowerCase(), month })
      .then((d) => {
        if (active) setData(d)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [source, month, refresh])
  function change(name: string, n: number) {
    if (name !== source || month !== n || failed) {
      setData(undefined)
      fail(false)
      setSource(name)
      setMonth(n)
      reload((v) => v + 1)
    }
  }
  function choose(n: number) {
    change(source, n)
  }
  return (
    <section className="db-main os sv">
      <div className="db-title">
        <div>
          <h1>Ventas</h1>
          <span>Comparativa en kilogramos</span>
        </div>
        {['IREKS', 'IGSA'].map((s) => (
          <button
            key={s}
            className={s === source ? 'db-primary' : ''}
            aria-pressed={s === source}
            onClick={() => change(s, 0)}
          >
            {s}
          </button>
        ))}
        <select aria-label="Periodo de ventas" value={month} onChange={(e) => choose(+e.target.value)}>
          <option value={0}>Acumulado anual</option>
          {months.slice(0, data?.current.length).map((s, i) => (
            <option value={i + 1} key={s}>
              {s}
            </option>
          ))}
        </select>
        <button
          aria-label="Actualizar ventas"
          onClick={() => {
            setData(undefined)
            fail(false)
            setMonth(0)
            reload((v) => v + 1)
          }}
        >
          <RefreshCw />
        </button>
        <button className="db-primary" onClick={open}>
          Ver ventas
        </button>
      </div>
      {failed ? (
        <p>
          Error al cargar las ventas. <button onClick={() => change(source, month)}>Reintentar</button>
        </p>
      ) : !data ? (
        <p>Cargando ventas…</p>
      ) : !data.current.length ? (
        <p>Sin ventas registradas para {source}.</p>
      ) : (
        <Results data={data} month={month} source={source} choose={choose} />
      )}
    </section>
  )
}
