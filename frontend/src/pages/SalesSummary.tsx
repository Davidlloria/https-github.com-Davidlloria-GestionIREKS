import { ActionButton } from '../components/AppButton'
import { useEffect, useState } from 'react'
import { CalendarDays, ChartColumn, TrendingUp, TrendingDown, RefreshCw, ChartPie, Package } from 'lucide-react'
import { apiGet } from '../api/http'
import './OrdersSummary.css'
import './SalesSummary.css'

type Series = (number | null)[]
type Row = { name: string; kg: number; previous: number | null }
type Comparison = { year: number; current: Series; previous: Series; articles: Row[]; products: Row[] }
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

function rankProducts(products: Row[]) {
  const rows = products.filter((r) => r.kg > 0)
  const total = rows.reduce((s, r) => s + r.kg, 0)
  let sum = 0
  const ranked: (Row & { end: number })[] = []
  for (const row of rows) {
    sum += row.kg
    ranked.push({ ...row, end: sum / total })
  }
  const counts = [Math.ceil(rows.length / 5), ranked.findIndex((r) => r.end >= 0.8 - 1e-12) + 1]
  return { ranked, counts, total, positiveOnly: products.some((r) => r.kg < 0) }
}

function Pareto({ ranking }: { ranking: ReturnType<typeof rankProducts> }) {
  const { ranked, counts, total, positiveOnly } = ranking
  const rows = ranked
  const [hover, setHover] = useState<{ ring: number; index: number } | null>(null)
  const pct = (v: number) => fmt.format(100 * v) + ' %'
  return (
    <article className="pareto">
      <header>
        <ChartPie />
        <h3>Pareto de productos</h3>
        <small>{positiveOnly ? 'Solo kg positivos' : 'Por kg vendidos'}</small>
      </header>
      {!rows.length ? (
        <p>Sin productos con ventas positivas</p>
      ) : (
        <div className="rings">
          {counts.map((count, k) => {
            const share = ranked[count - 1].end
            const slices = ranked.slice(0, count)
            if (count < rows.length)
              slices.push({
                name: 'Resto · ' + (rows.length - count) + ' productos',
                kg: total * (1 - share),
                end: 1,
                previous: null,
              })
            const selected = hover?.ring === k ? slices[hover.index] : null
            return (
              <div className="ring" key={k} onMouseLeave={() => setHover(null)}>
                <b>{k ? 'Hasta el 80 % de kg' : 'Top 20 % de productos'}</b>
                <div className="wheel">
                  <svg
                    viewBox="0 0 100 100"
                    aria-label={k ? 'Productos que alcanzan el 80 %' : 'Ventas del top 20 %'}
                  >
                    {slices.map((r, i) => {
                      const start = i ? slices[i - 1].end : 0
                      const angle = (t: number) =>
                        [50 + 36 * Math.sin(t * 2 * Math.PI), 50 - 36 * Math.cos(t * 2 * Math.PI)].join(' ')
                      const path =
                        'M' +
                        angle(start) +
                        ' A36 36 0 0 1 ' +
                        angle((start + r.end) / 2) +
                        ' A36 36 0 0 1 ' +
                        angle(r.end)
                      const color =
                        i === count
                          ? '#d6e0ef'
                          : 'hsl(' + (k ? 168 : 218) + ' 72% ' + ((k ? 30 : 44) + ((i * 17) % 32)) + '%)'
                      const show = () => setHover({ ring: k, index: i })
                      return (
                        <path
                          key={i}
                          d={path}
                          fill="none"
                          stroke={color}
                          strokeWidth={selected === r ? 27 : 22}
                          aria-label={r.name + ' · ' + pct(r.kg / total)}
                          role="img"
                          tabIndex={0}
                          onMouseEnter={show}
                          onFocus={show}
                          onBlur={() => setHover(null)}
                          onClick={show}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setHover(null)
                          }}
                        />
                      )
                    })}
                  </svg>
                  <div>
                    <b>{pct(share)}</b>de los kg
                  </div>
                </div>
                <span>
                  {count} de {rows.length} · {pct(count / rows.length)}
                </span>
                {selected && (
                  <div role="tooltip">
                    <b>{selected.name}</b>
                    <div>
                      {kg(selected.kg)} · {pct(selected.kg / total)}
                    </div>
                    <div>Acumulado · {pct(selected.end)}</div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </article>
  )
}

function Breakdown({ rows }: { rows: Row[] }) {
  const max = Math.max(1, ...rows.map((r) => r.kg))
  return (
    <article>
      <header>
        <Package />
        <h3>Artículos más vendidos</h3>
        {rows.length > 0 && <small>Top {rows.length} · 80 %</small>}
      </header>
      <div className="sv-row os-cap">
        <span>Artículo</span>
        <span>Kg vendidos</span>
        <span>Δ kg</span>
      </div>
      <div className="sv-lines" role="region" aria-label="Productos hasta el 80 % de los kilos" tabIndex={0}>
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
                stroke={k ? 'var(--ui-current)' : 'var(--ui-previous)'}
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
  const ranking = rankProducts(data.products)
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
        <Breakdown rows={ranking.ranked.slice(0, ranking.counts[1])} />
        <Pareto ranking={ranking} />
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
        <ActionButton action="refresh" customIcon
          aria-label="Actualizar ventas"
          onClick={() => {
            setData(undefined)
            fail(false)
            setMonth(0)
            reload((v) => v + 1)
          }}
        >
          <RefreshCw />
        </ActionButton>
        <ActionButton action="report" className="db-primary" onClick={open}>
          Ver ventas
        </ActionButton>
      </div>
      {failed ? (
        <p>
          Error al cargar las ventas. <ActionButton action="refresh" onClick={() => change(source, month)}>Reintentar</ActionButton>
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
