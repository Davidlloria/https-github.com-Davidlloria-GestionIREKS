import { ActionButton } from '../components/AppButton'
import { useEffect, useState, type CSSProperties } from 'react'
import {
  CalendarDays,
  GraduationCap,
  TrendingUp,
  PackageOpen,
  RefreshCw,
  ArrowRight,
  Users,
  Clock3,
} from 'lucide-react'
import { apiGet } from '../api/http'
import type { ViewKey } from '../components/SidebarNav'
import './HomeSummary.css'

type Point = { period: string; source: string; kg: number; euros: number }
type Data = {
  today: string
  today_count: number
  courses: number
  next_course: string | null
  expired: number
  expiring: number
  sales: Point[]
  purchase_month: string | null
  islands: { name: string; total: number; new: number }[]
  activities: { day: string; customer: string; kind: string; status: string }[]
}
const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
const num = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 1, useGrouping: true })
const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })
const kg = (n?: number) => (n === undefined ? '—' : num(n) + ' kg')
const monthName = (s: string) => months[Number(s.slice(5, 7)) - 1] + ' ' + s.slice(0, 4)
const color = (c: string) => ({ '--tone': c }) as CSSProperties
const palette = ['#3880ec', '#17ac92', '#e4a134', '#9673ee', '#4ba7ce', '#ed849d', '#687db0', '#709e99', '#97a4bd']
function Trend({ sales, source, year, tone }: { sales: Point[]; source: string; year: number; tone: string }) {
  const [hover, setHover] = useState<number>()
  const series = sales.filter((s) => s.source === source)
  const values = (y: number) =>
    months.map((_, m) => series.find((p) => p.period === y + '-' + String(m + 1).padStart(2, '0'))?.kg)
  const current = values(year),
    previous = values(year - 1)
  const both = current.map((n, i) => n !== undefined && previous[i] !== undefined)
  const sum = (a: (number | undefined)[]) => a.reduce<number>((s, v, i) => s + (both[i] ? (v ?? 0) : 0), 0)
  const base = sum(previous),
    change = base ? ((sum(current) - base) * 100) / base : null
  const max = Math.max(1, ...series.map((s) => s.kg)),
    min = Math.min(0, ...series.map((s) => s.kg))
  const step = Math.pow(10, Math.floor(Math.log10(max - min)) - 1)
  const top = Math.ceil(max / step / 4) * step * 4
  const x = (i: number) => 10 + (88 * i) / 11
  const y = (v: number) => 94 - ((v - min) * 88) / (top - min)
  const last = Math.max(...current.map((v, i) => (v === undefined ? -1 : i)))
  const index = hover ?? (last >= 0 ? last : Math.max(0, ...previous.map((v, i) => (v === undefined ? -1 : i))))
  const a = current[index],
    b = previous[index]
  function lines(list: (number | undefined)[], old: boolean) {
    const d = list
      .map((v, i) => (v === undefined ? '' : (i && list[i - 1] !== undefined ? 'L' : 'M') + x(i) + ' ' + y(v)))
      .join(' ')
    return (
      <svg className="hs-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {!old &&
          list.map((v, i) =>
            v !== undefined && i > 0 && list[i - 1] !== undefined ? (
              <path
                key={i}
                d={`M${x(i - 1)} 94 V${y(list[i - 1]!)} L${x(i)} ${y(v)} V94Z`}
                fill={tone}
                opacity=".09"
              />
            ) : null,
          )}
        <path
          d={d}
          fill="none"
          stroke={old ? 'var(--ui-previous)' : tone}
          strokeWidth={old ? 2 : 2.6}
          strokeDasharray={old ? '5 4' : undefined}
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <article className="hs-trend" style={color(tone)}>
      <div className="hs-flex">
        <h3>Evolución de ventas · {source} (kg)</h3>
        {change !== null && (
          <strong
            className={change < 0 ? 'hs-red' : 'hs-green'}
            title={'Comparación de ' + both.filter(Boolean).length + ' meses con datos en ambos años'}
          >
            {change >= 0 ? '+' : ''}
            {num(change)} %
          </strong>
        )}
      </div>
      <div className="hs-key">
        <i />
        {year}
        <i />
        {year - 1}
        <small>{both.filter(Boolean).length} meses comparables</small>
      </div>
      {series.length ? (
        <>
          <div className="hs-chart" onMouseLeave={() => setHover(undefined)}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div className="hs-rule" key={i} style={{ top: 6 + i * 22 + '%' }}>
                <span>{num(top - ((top - min) * i) / 4)}</span>
              </div>
            ))}
            {lines(previous, true)}
            {lines(current, false)}
            {[previous, current].map((arr, j) =>
              arr.map((v, i) =>
                v !== undefined ? (
                  <i key={i} style={{ left: x(i) + '%', top: y(v) + '%', background: j ? tone : 'var(--ui-previous)' }} />
                ) : null,
              ),
            )}
            {months.map((m, i) => (
              <button
                key={m}
                aria-label={m + ' ' + year + ' ' + kg(current[i]) + ' · ' + (year - 1) + ' ' + kg(previous[i])}
                style={{ left: x(i) + '%' }}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onClick={() => setHover(i)}
                onBlur={() => setHover(undefined)}
              >
                <span>{m}</span>
              </button>
            ))}
          </div>
          <div className="hs-read">
            <b>{months[index]}</b>
            <strong>
              {year} · {kg(a)}
            </strong>
            <span>
              {year - 1} · {kg(b)}
            </span>
            {a !== undefined && b !== undefined && (
              <b className={a < b ? 'hs-red' : 'hs-green'}>
                {a >= b ? '+' : ''}
                {kg(a - b)}
              </b>
            )}
          </div>
        </>
      ) : (
        <p>Sin ventas registradas en estos años.</p>
      )}
    </article>
  )
}
export function HomeSummary({ agenda, open }: { agenda: () => void; open: (v: ViewKey) => void }) {
  const [data, setData] = useState<Data>()
  const [error, setError] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    apiGet<Data>('/dashboard/summary')
      .then((d) => {
        if (live) {
          setData(d)
          setError(false)
        }
      })
      .catch(() => {
        if (live) setError(true)
      })
    return () => {
      live = false
    }
  }, [version])
  const refresh = () => setVersion((n) => n + 1)
  if (error || !data)
    return (
      <div className="hs-wait">
        {error ? (
          <>
            <p>No se pudo cargar el resumen.</p>
            <ActionButton action="refresh" onClick={refresh}>Reintentar</ActionButton>
          </>
        ) : (
          'Cargando resumen…'
        )}
      </div>
    )
  const year = Number(data.today.slice(0, 4))
  const total = data.islands.reduce((n, r) => n + r.total, 0),
    added = data.islands.reduce((n, r) => n + r.new, 0)
  const peak = Math.max(1, ...data.islands.map((r) => r.total))
  const last = (name: string) => data.sales.filter((p) => p.source === name).at(-1)
  const latest = last('IREKS'),
    igsa = last('IGSA')
  return (
    <section className="hs" aria-label="Resumen de Inicio">
      <div className="hs-flex hs-heading">
        <h1>Resumen</h1>
        <span>
          <CalendarDays />
          {new Date(data.today + 'T12:00:00').toLocaleDateString('es-ES', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
          <ActionButton action="refresh" customIcon aria-label="Actualizar resumen" onClick={refresh}>
            <RefreshCw />
          </ActionButton>
        </span>
      </div>
      <div className="hs-stats">
        <button onClick={agenda} style={color('#246bec')}>
          <span>
            <CalendarDays />
            Agenda de hoy
          </span>
          <strong>
            {data.today_count} {data.today_count === 1 ? 'actividad' : 'actividades'}
          </strong>
          <small>Ver agenda →</small>
        </button>
        <button onClick={() => open('courses')} style={color('#8355cb')}>
          <span>
            <GraduationCap />
            Próximos cursos
          </span>
          <strong>
            {data.courses} {data.courses === 1 ? 'curso' : 'cursos'}
          </strong>
          <small>
            {data.next_course
              ? 'Próximo · ' + data.next_course.split('-').reverse().join('/')
              : 'Próximos 30 días'}
          </small>
        </button>
        <button onClick={() => open('sales')} style={color('#078769')}>
          <span>
            <TrendingUp />
            Ventas mensuales
          </span>
          <strong>{latest ? euros.format(latest.euros) : '—'}</strong>
          <small>{latest ? 'IREKS · ' + monthName(latest.period) : 'Sin datos IREKS'}</small>
          {igsa && (
            <small>
              IGSA · {monthName(igsa.period)} · {euros.format(igsa.euros)}
            </small>
          )}
        </button>
        <button onClick={() => open('warehouse')} style={color('#c77d06')}>
          <span>
            <PackageOpen />
            Almacén
          </span>
          <strong>{data.expired + data.expiring} productos</strong>
          <small className="hs-red">{data.expired} caducados</small>
          <small style={{ color: '#995900' }}>{data.expiring} caducan en 30 días</small>
        </button>
      </div>
      <div className="hs-pair">
        <Trend sales={data.sales} year={year} source="IGSA" tone="var(--ui-current)" />
        <Trend sales={data.sales} year={year} source="IREKS" tone="var(--ui-current)" />
      </div>
      <div className="hs-pair hs-bottom">
        <article className="hs-activities">
          <div className="hs-flex">
            <h3>Hoy y pendientes</h3>
            <ActionButton action="calendar" customIcon onClick={agenda}>
              Ver agenda <ArrowRight />
            </ActionButton>
          </div>
          {data.activities.length ? (
            data.activities.map((r, i) => (
              <button key={i} onClick={agenda} className="hs-event">
                <Clock3 />
                <span>
                  <b>{r.customer}</b>
                  <small>
                    {r.kind} · {r.status}
                  </small>
                </span>
                <time className={r.day < data.today ? 'hs-red' : ''}>
                  {r.day === data.today ? 'Hoy' : r.day.split('-').reverse().join('/')}
                </time>
              </button>
            ))
          ) : (
            <p>Sin actividades para hoy ni pendientes.</p>
          )}
        </article>
        <article className="hs-islands">
          <div className="hs-flex">
            <h3>
              <Users /> Clientes por isla
            </h3>
            <b>{total} clientes</b>
            <strong className="hs-green">{data.purchase_month ? '+' + added + ' nuevos' : 'Sin compras'}</strong>
          </div>
          <small>
            {data.purchase_month
              ? 'Nuevos por primera compra registrada · ' + monthName(data.purchase_month)
              : 'Sin mes de referencia'}
          </small>
          <div className="hs-isle">
            <span>Isla</span>
            <span />
            <span>Total</span>
            <span title="Porcentaje del total de clientes">%</span>
            <span>Nuevos</span>
          </div>
          {data.islands.map((r, i) => (
            <div className="hs-isle" key={r.name}>
              <span>{r.name}</span>
              <div>
                <div style={{ background: palette[i % palette.length], width: (100 * r.total) / peak + '%' }} />
              </div>
              <b>{r.total}</b>
              <span>
                {(total ? r.total / total : 0).toLocaleString('es-ES', {
                  style: 'percent',
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
              </span>
              <b className={r.new ? 'hs-green' : ''}>{data.purchase_month ? r.new : '—'}</b>
            </div>
          ))}
        </article>
      </div>
    </section>
  )
}
