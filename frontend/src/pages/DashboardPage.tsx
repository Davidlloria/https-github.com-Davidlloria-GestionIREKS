import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  LayoutDashboard,
  CalendarDays,
  ShoppingCart,
  Warehouse,
  ChartColumn,
  Goal,
  FolderOpen,
  Settings,
  Brain,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Plus,
  ClipboardList,
  Clock3,
  CircleCheck,
  Package,
  TriangleAlert,
  ArrowDownToLine,
  ArrowUpFromLine,
  Scale,
  TrendingUp,
  Briefcase,
  Map as MapIcon,
  type LucideIcon,
} from 'lucide-react'
import { apiGet } from '../api/http'
import type { ViewKey } from '../components/SidebarNav'
import { ConfigurationPage } from './ConfigurationPage'
import { ActivityEditor, AgendaList, type Activity } from './AgendaDialog'
import './DashboardPage.css'
import './AgendaPlanner.css'
import { WorkPage } from './WorkPage'

import { HomeSummary } from './HomeSummary'
const sections = [
  ['summary', 'Resumen', LayoutDashboard],
  ['agenda', 'Agenda', CalendarDays],
  ['orders', 'Pedidos', ShoppingCart],
  ['warehouse', 'Almacén', Warehouse],
  ['sales', 'Ventas', ChartColumn],
  ['objectives', 'Objetivos', Goal],
  ['work', 'Trabajo', FolderOpen],
  ['settings', 'Configuración', Settings],
  ['queries', 'Consultas', Brain],
] as const
type Mode = Exclude<(typeof sections)[number][0], 'summary' | 'work' | 'queries' | 'settings'>
type Cell = string | number | null
type Row = Record<string, Cell>
type Summary = {
  generated_at?: string
  year?: number
  years?: number[]
  month?: number
  provisional?: boolean
  activities?: Activity[]
  [key: string]: Cell | Row[] | Activity[] | boolean | number[] | undefined
}
type Metric = [string, string, LucideIcon, string]
type Panel = [string, string, string[], string[]]
const metrics: Record<Mode, Metric[]> = {
  agenda: [
    ['pending_today', 'Pendientes hoy', ClipboardList, 'blue'],
    ['overdue', 'Vencidas', Clock3, 'red'],
    ['completed_today', 'Completadas hoy', CircleCheck, 'green'],
  ],
  orders: [
    ['total_orders', 'Pedidos', ShoppingCart, 'blue'],
    ['received_kg', 'Kg recibidos', CircleCheck, 'green'],
    ['pending_kg', 'Kg pendientes', ClipboardList, 'orange'],
    ['incident_orders', 'Incidencias', Clock3, 'red'],
  ],
  warehouse: [
    ['total_stock_kg', 'Stock total (kg)', Package, 'blue'],
    ['risk_items', 'Riesgos', TriangleAlert, 'red'],
    ['entries_month_kg', 'Entradas mes (kg)', ArrowDownToLine, 'green'],
    ['outputs_month_kg', 'Salidas mes (kg)', ArrowUpFromLine, 'orange'],
  ],
  sales: [
    ['total_kg', 'Kg vendidos', Scale, 'blue'],
    ['delta_kg', 'Variación kg', TrendingUp, 'blue'],
    ['active_customers', 'Clientes activos', Briefcase, 'green'],
    ['active_islands', 'Islas activas', MapIcon, 'orange'],
  ],
  objectives: [
    ['base', 'Puntos base', Goal, 'blue'],
    ['base_max', 'Máximo base', Scale, 'orange'],
    ['extra', 'Puntos extra', TrendingUp, 'green'],
    ['total', 'Puntos totales', CircleCheck, 'blue'],
  ],
}
const panels: Record<Mode, Panel[]> = {
  agenda: [],
  orders: [
    [
      'recent_orders',
      'Pedidos recientes',
      ['Pedido', 'Almacén', 'Sem.', 'Fecha', 'Kg pedido', 'Recibidos', 'Pend.'],
      ['pedido_numero', 'almacen_nombre', 'semana', 'pedido_fecha', 'ordered_kg', 'received_kg', 'pending_kg'],
    ],
    [
      'pending_orders',
      'Artículos pendientes',
      ['Fecha', 'Pedido', 'Artículo', 'Kg pend.'],
      ['pedido_fecha', 'pedido_numero', 'articulo_label', 'pending_kg'],
    ],
    ['top_articles', 'Top artículos pedidos', ['Artículo', 'Kg'], ['article_name', 'ordered_kg']],
    [
      'warehouse_rows',
      'Más pendiente por almacén',
      ['Almacén', 'Abiertos', 'Kg pend.', 'Últ. recepción'],
      ['almacen_nombre', 'open_orders', 'pending_kg', 'last_receipt'],
    ],
    ['state_rows', 'Resumen por estado', ['Estado', 'Pedidos', 'Kg'], ['status', 'count', 'kg']],
  ],
  warehouse: [
    [
      'risk_rows',
      'Riesgos de stock y caducidad',
      ['Almacén', 'Ref.', 'Producto', 'Lote', 'Caduca', 'Kg', 'Estado'],
      ['almacen_nombre', 'referencia', 'nombre', 'lote', 'caducidad', 'stock_kg', 'state'],
    ],
    [
      'warehouse_rows',
      'Stock por almacén',
      ['Almacén', 'Artículos', 'Stock kg'],
      ['almacen_nombre', 'article_count', 'stock_kg'],
    ],
    [
      'entry_rows',
      'Entradas del mes',
      ['Fecha', 'Almacén', 'Ref.', 'Producto', 'Kg'],
      ['fecha', 'almacen_nombre', 'referencia', 'nombre', 'kg'],
    ],
    [
      'output_rows',
      'Salidas del mes',
      ['Fecha', 'Almacén', 'Ref.', 'Producto', 'Kg'],
      ['fecha', 'almacen_nombre', 'referencia', 'nombre', 'kg'],
    ],
  ],
  sales: [
    [
      'customer_drop_rows',
      'Mayores bajadas por cliente',
      ['Cliente', 'Isla', 'Kg ant.', 'Kg act.', 'Δ kg'],
      ['cliente_nombre', 'isla', 'kg_prev', 'kg_curr', 'delta_kg'],
    ],
    [
      'island_rows',
      'Ventas por isla',
      ['Isla', 'Clientes', 'Kg act.', 'Δ kg', '%'],
      ['isla', 'customers', 'kg_curr', 'delta_kg', 'share_pct'],
    ],
    [
      'type_rows',
      'Ventas por tipo de cliente',
      ['Tipo', 'Clientes', 'Kg act.', 'Δ kg', '%'],
      ['cliente_tipo', 'customers', 'kg_curr', 'delta_kg', 'share_pct'],
    ],
    [
      'zero_consumption_rows',
      'Clientes sin consumo actual',
      ['Cliente', 'Isla', 'Tipo', 'Kg ant.'],
      ['cliente_nombre', 'isla', 'cliente_tipo', 'kg_prev'],
    ],
  ],
  objectives: [
    [
      'rows',
      'Seguimiento anual',
      ['Objetivo', 'Unidad', 'Anterior', 'Actual', 'Meta anual', 'Puntos', 'Máximo', 'Estado'],
      ['name', 'unit', 'previous', 'current', 'annual_target', 'points', 'maximum', 'status'],
    ],
  ],
}
const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const dayKey = (d: Date) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
const shortDate = (s: string) => s.split('-').reverse().join('/')
function display(value: Cell) {
  if (typeof value === 'number') return number.format(value)
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return shortDate(value)
  return value || '—'
}

function Card({
  title,
  count,
  control,
  height,
  children,
}: {
  title: string
  count: number
  control?: ReactNode
  height: number
  children: (start: number, end: number) => ReactNode
}) {
  const body = useRef<HTMLDivElement>(null)
  const [limit, setLimit] = useState(1)
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (!body.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const available = entry.contentRect.height - (height === 28 ? 28 : 0)
      setLimit(Math.max(1, Math.floor(available / height)))
    })
    observer.observe(body.current)
    return () => observer.disconnect()
  }, [height])
  const start = Math.min(Math.floor(index / limit), Math.max(0, Math.ceil(count / limit) - 1)) * limit
  const end = Math.min(start + limit, count)
  return (
    <article className="db-card">
      <header>
        <h3>{title}</h3>
        {control}
        {count > limit && (
          <div className="db-pager">
            <button aria-label={title + ' anterior'} disabled={!start} onClick={() => setIndex(start - limit)}>
              <ChevronLeft />
            </button>
            {start + 1}–{end} / {count}
            <button aria-label={title + ' siguiente'} disabled={end === count} onClick={() => setIndex(end)}>
              <ChevronRight />
            </button>
          </div>
        )}
      </header>
      <div className="db-body" ref={body}>
        {children(start, end)}
      </div>
    </article>
  )
}

function TablePanel({ panel, data }: { panel: Panel; data: Summary }) {
  const [key, title, labels, fields] = panel
  const rows = (data[key] as Row[]) ?? []
  return (
    <Card title={title} count={rows.length} height={28}>
      {(start, end) => (
        <table aria-label={title}>
          <thead>
            <tr>
              {labels.map((label) => (
                <th title={label} key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, end).map((row, i) => (
              <tr key={i}>
                {fields.map((field) => (
                  <td key={field} title={display(row[field])}>
                    {display(row[field])}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={fields.length}>Sin registros para este periodo</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function weekNumber(d: Date) {
  const thursday = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7))
  return Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)
}

function tone(row: Activity, today: string) {
  if (['hecho', 'completada', 'completado'].includes(row.estado.toLowerCase())) return 'green'
  if (['cancelado', 'cancelada'].includes(row.estado.toLowerCase())) return 'muted'
  return row.fecha_actividad < today ? 'red' : 'blue'
}

type Island = { isla_nombre: string; pending: number; postponed: number; completed: number; total: number }
function IslandPanel({ rows, upcoming }: { rows: Activity[]; upcoming: Island[] }) {
  const [history, setHistory] = useState(upcoming.length === 0)
  const groups = new Map<string, Island>()
  if (history)
    for (const row of rows) {
      const state = row.estado.toLowerCase()
      if (['cancelada', 'cancelado'].includes(state)) continue
      const name = row.isla_nombre?.trim() || 'Sin isla'
      const group = groups.get(name) ?? { isla_nombre: name, pending: 0, postponed: 0, completed: 0, total: 0 }
      group.total++
      if (['hecho', 'completada', 'completado'].includes(state)) group.completed++
      else if (['aplazada', 'aplazado'].includes(state)) group.postponed++
      else group.pending++
      groups.set(name, group)
    }
  const islands = history ? [...groups.values()].sort((a, b) => b.total - a.total) : upcoming
  const total = islands.reduce((s, r) => s + r.total, 0)
  return (
    <Card
      key={String(history)}
      title="Agenda por isla"
      count={islands.length}
      height={28}
      control={
        <select
          aria-label="Periodo por isla"
          value={history ? 'all' : 'next'}
          onChange={(e) => setHistory(e.target.value === 'all')}
        >
          <option value="next">Hoy + 7 días</option>
          <option value="all">Historial</option>
        </select>
      }
    >
      {(start, end) => (
        <table className="ag-islands" aria-label="Agenda por isla">
          <thead>
            <tr>
              <th>Isla</th>
              <th>Pend.</th>
              <th>Aplaz.</th>
              <th>Hechas</th>
              <th>Total</th>
              <th title="Porcentaje de actividades del periodo">%</th>
            </tr>
          </thead>
          <tbody>
            {islands.slice(start, end).map((i) => (
              <tr key={i.isla_nombre}>
                <td title={i.isla_nombre}>{i.isla_nombre}</td>
                <td>{i.pending}</td>
                <td>{i.postponed}</td>
                <td>{i.completed}</td>
                <td>
                  <b>{i.total}</b>
                </td>
                <td>{number.format(total ? (100 * i.total) / total : 0)} %</td>
              </tr>
            ))}
            {!islands.length && (
              <tr>
                <td colSpan={6}>Sin actividades en este periodo</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function Agenda({
  rows,
  today,
  edit,
  selected,
  setSelected,
  upcoming,
}: {
  rows: Activity[]
  today: string
  edit: (row: Activity) => void
  selected: string
  setSelected: (s: string) => void
  upcoming: Island[]
}) {
  const [week, setWeek] = useState(false)
  const [picked, setPicked] = useState('')
  const date = new Date(selected + 'T12:00:00')
  const year = date.getFullYear(),
    month = date.getMonth()
  const first = (new Date(year, month, 1).getDay() + 6) % 7
  const offset = (n: number) => dayKey(new Date(year, month, date.getDate() + n))
  const monday = (date.getDay() + 6) % 7
  const days = Array.from({ length: 7 }, (_, i) => offset(i - monday))
  const visible = rows.filter((r) => (week ? days.includes(r.fecha_actividad) : r.fecha_actividad === selected))
  const detail =
    visible.find((r) => r.agenda_id === picked) ??
    visible.find((r) => r.fecha_actividad === selected) ??
    visible[0]
  const dayTones = new Map<string, Set<string>>()
  for (const row of rows) {
    const tones = dayTones.get(row.fecha_actividad) ?? new Set<string>()
    tones.add(tone(row, today))
    dayTones.set(row.fecha_actividad, tones)
  }
  const monthRows = rows.filter((r) => r.fecha_actividad.startsWith(selected.slice(0, 7)))
  function select(key: string) {
    setSelected(key)
    setPicked('')
  }
  const shift = (delta: number) => select(dayKey(new Date(year, month + delta, 1)))
  const title = selected === today ? 'Agenda de hoy' : 'Agenda del ' + shortDate(selected)
  function event(row: Activity) {
    return (
      <button
        key={row.agenda_id}
        className="ag-event"
        data-tone={tone(row, today)}
        aria-pressed={detail === row}
        title={[row.cliente_nombre, row.tipo, row.resumen].filter(Boolean).join(' · ')}
        onClick={() => {
          setSelected(row.fecha_actividad)
          setPicked(row.agenda_id)
        }}
        onDoubleClick={() => edit(row)}
      >
        <b>{row.cliente_nombre || row.tipo}</b>
        <span>{row.estado}</span>
        <small>{[row.tipo?.replaceAll('_', ' '), row.isla_nombre, row.resumen].filter(Boolean).join(' · ')}</small>
      </button>
    )
  }
  return (
    <>
      <div className="ag-tools">
        <div className="ag-switch">
          <button aria-pressed={!week} onClick={() => setWeek(false)}>
            Día
          </button>
          <button aria-pressed={week} onClick={() => setWeek(true)}>
            Semana
          </button>
        </div>
        <button
          aria-label={week ? 'Semana anterior' : 'Día anterior'}
          onClick={() => select(offset(week ? -7 : -1))}
        >
          <ChevronLeft />
        </button>
        <b>
          {week
            ? shortDate(days[0]) + ' – ' + shortDate(days[6])
            : date.toLocaleDateString('es-ES', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
        </b>
        <button
          aria-label={week ? 'Semana siguiente' : 'Día siguiente'}
          onClick={() => select(offset(week ? 7 : 1))}
        >
          <ChevronRight />
        </button>
        <button onClick={() => select(today)}>Hoy</button>
        <span>
          {visible.length} {visible.length === 1 ? 'actividad' : 'actividades'}
        </span>
      </div>
      <div className="ag-grid">
        {week ? (
          <div className="ag-week">
            {days.map((key, i) => {
              const events = visible.filter((r) => r.fecha_actividad === key)
              return (
                <article key={key} data-current={key === today}>
                  <button
                    className="ag-day"
                    aria-label={'Abrir día ' + shortDate(key)}
                    aria-pressed={key === selected}
                    onClick={() => {
                      select(key)
                      setWeek(false)
                    }}
                  >
                    {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'][i]} {Number(key.slice(-2))}
                  </button>
                  {events.slice(0, 2).map(event)}
                  {events.length > 2 ? (
                    <button
                      className="ag-more"
                      onClick={() => {
                        select(key)
                        setWeek(false)
                      }}
                    >
                      +{events.length - 2} más
                    </button>
                  ) : !events.length ? (
                    <small>Sin citas</small>
                  ) : null}
                </article>
              )
            })}
          </div>
        ) : (
          <>
            <article className="db-card db-calendar">
              <header>
                <h3>Agenda del mes</h3>
                <button aria-label="Mes anterior" onClick={() => shift(-1)}>
                  <ChevronLeft />
                </button>
                <button
                  className="db-month"
                  title="Volver a hoy"
                  onClick={() => {
                    select(today)
                    setWeek(false)
                  }}
                >
                  {date.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' })}
                </button>
                <button aria-label="Mes siguiente" onClick={() => shift(1)}>
                  <ChevronRight />
                </button>
              </header>
              <div className="db-days">
                {['Sem', 'L', 'M', 'X', 'J', 'V', 'S', 'D'].map((day) => (
                  <b key={day}>{day}</b>
                ))}
                {Array.from({ length: 48 }, (_, i) => {
                  const col = i % 8,
                    offset = Math.floor(i / 8) * 7 + Math.max(col - 1, 0) + 1 - first
                  const d = new Date(year, month, offset),
                    key = dayKey(d)
                  if (!col)
                    return (
                      <button
                        key={i}
                        className="db-week"
                        aria-label={'Semana del ' + shortDate(key)}
                        onClick={() => {
                          select(key)
                          setWeek(true)
                        }}
                      >
                        {weekNumber(d)}
                      </button>
                    )
                  const tones = dayTones.get(key)
                  return (
                    <button
                      key={i}
                      aria-label={shortDate(key)}
                      aria-pressed={selected === key}
                      className={d.getMonth() !== month ? 'db-other' : ''}
                      data-tone={
                        tones?.has('green')
                          ? 'green'
                          : tones?.has('red')
                            ? 'red'
                            : tones?.has('blue')
                              ? 'blue'
                              : undefined
                      }
                      onClick={() => {
                        select(key)
                        setWeek(false)
                      }}
                    >
                      {d.getDate()}
                    </button>
                  )
                })}
              </div>
              <div className="db-counts">
                {[
                  ['blue', 'Pendientes'],
                  ['green', 'Hechas'],
                  ['red', 'Vencidas'],
                ].map(([color, label]) => (
                  <span key={color} data-tone={color}>
                    {label} <b>{monthRows.filter((r) => tone(r, today) === color).length}</b>
                  </span>
                ))}
              </div>
            </article>
            <Card key={selected} title={title} count={visible.length} height={54}>
              {(start, end) =>
                visible.length ? (
                  visible.slice(start, end).map(event)
                ) : (
                  <div className="db-empty">
                    <CalendarDays />
                    Sin actividades para este día.
                  </div>
                )
              }
            </Card>
          </>
        )}
        <article className="db-card ag-detail">
          <header>
            <h3>Detalle de actividad</h3>
            {detail && (
              <button className="ag-edit" onClick={() => edit(detail)}>
                Editar actividad
              </button>
            )}
          </header>
          {detail ? (
            <div className="ag-info" data-tone={tone(detail, today)}>
              <strong title={detail.cliente_nombre}>
                {detail.tipo?.replaceAll('_', ' ')} · {detail.cliente_nombre}
              </strong>
              <span>
                {[shortDate(detail.fecha_actividad), detail.isla_nombre, detail.estado, detail.prioridad]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <p title={detail.resumen}>{detail.resumen || 'Sin resumen'}</p>
              {detail.fecha_seguimiento && <small>Seguimiento · {shortDate(detail.fecha_seguimiento)}</small>}
            </div>
          ) : (
            <div className="db-empty">Selecciona una actividad del calendario.</div>
          )}
        </article>
        <IslandPanel rows={rows} upcoming={upcoming} />
      </div>
    </>
  )
}

function Overview({ mode, open }: { mode: Mode; open: (view: ViewKey) => void }) {
  const [data, setData] = useState<Summary>()
  const [error, setError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [year, setYear] = useState<number>()
  const [month, setMonth] = useState<number>()
  const [full, setFull] = useState(false)
  const [editor, setEditor] = useState<Activity | 'new' | null>(null)
  const [selected, setSelected] = useState(() => dayKey(new Date()))
  const [panel, setPanel] = useState(0)
  useEffect(() => {
    let active = true
    apiGet<Summary>('/dashboard/' + mode, { year, month })
      .then((result) => {
        if (active) {
          setData(result)
          setError(false)
        }
      })
      .catch(() => {
        if (active) {
          setError(true)
          setData(undefined)
        }
      })
    return () => {
      active = false
    }
  }, [mode, refresh, year, month])
  const today = new Date()
  const title = sections.find(([key]) => key === mode)?.[1]
  const subtitle =
    mode === 'agenda'
      ? today.toLocaleDateString('es-ES', { dateStyle: 'full' })
      : mode === 'objectives'
        ? data?.month
          ? `Canarias · Mes ${data.month} de ${data.year}${data.provisional ? ' · Provisional' : ''}`
          : data
            ? 'Sin ventas para la campaña seleccionada'
            : 'Canarias · Seguimiento anual'
        : mode === 'warehouse' && data
          ? new Date(Number(data.year), Number(data.month) - 1).toLocaleDateString('es-ES', {
              month: 'long',
              year: 'numeric',
            })
          : data?.year
  const retry = () => {
    setError(false)
    setData(undefined)
    setRefresh((v) => v + 1)
  }
  const titles = panels[mode].map((p) => p[1])
  return (
    <section className={mode === 'agenda' ? 'db-main ag-main' : 'db-main'}>
      {full && data && <AgendaList rows={data.activities ?? []} open={setEditor} close={() => setFull(false)} />}
      {editor && (
        <ActivityEditor
          row={editor === 'new' ? null : editor}
          today={editor === 'new' ? selected : dayKey(today)}
          close={() => setEditor(null)}
          changed={() => {
            setEditor(null)
            setRefresh((v) => v + 1)
          }}
        />
      )}
      <header className="db-title">
        <div>
          <h1>{title}</h1>
          <span>{subtitle}</span>
        </div>
        {mode === 'agenda' ? (
          <>
            <button className="db-primary" onClick={() => setEditor('new')}>
              <Plus />
              Nueva actividad
            </button>
            <button disabled={!data} onClick={() => setFull(true)}>
              <CalendarDays />
              Ver agenda completa
            </button>
          </>
        ) : mode === 'objectives' ? (
          <>
            <select
              aria-label="Campaña"
              value={data?.year ?? year ?? ''}
              onChange={(e) => {
                setYear(+e.target.value)
                setMonth(undefined)
                setData(undefined)
              }}
            >
              {data?.years?.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
            <select
              aria-label="Mes de objetivos"
              value={month ?? 0}
              onChange={(e) => {
                setMonth(+e.target.value || undefined)
                setData(undefined)
              }}
            >
              <option value={0}>Último mes con ventas</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {new Date(2000, i).toLocaleDateString('es-ES', { month: 'long' })}
                </option>
              ))}
            </select>
          </>
        ) : (
          <button className="db-primary" onClick={() => open(mode)}>
            Ver {title?.toLowerCase()}
          </button>
        )}
        <button aria-label="Actualizar resumen" title="Actualizar" onClick={retry}>
          <RefreshCw />
        </button>
      </header>
      {error ? (
        <div className="db-empty" role="alert">
          No se pudo cargar el resumen de {title}.<button onClick={retry}>Reintentar</button>
        </div>
      ) : !data ? (
        <div className="db-empty" role="status">
          Cargando {title}…
        </div>
      ) : (
        <>
          <div className="db-metrics">
            {metrics[mode].map(([key, label, Icon, color]) => (
              <article key={key} data-tone={color}>
                <Icon />
                <div>
                  <span>{label}</span>
                  <strong>{display(data[key] as Cell)}</strong>
                </div>
              </article>
            ))}
          </div>
          {mode === 'agenda' ? (
            <Agenda
              rows={data.activities ?? []}
              today={dayKey(today)}
              edit={setEditor}
              selected={selected}
              setSelected={setSelected}
              upcoming={(data.island_rows ?? []) as Island[]}
            />
          ) : (
            <>
              {titles.length > 1 && (
                <select
                  className="db-picker"
                  aria-label="Panel del resumen"
                  value={panel}
                  onChange={(e) => setPanel(+e.target.value)}
                >
                  {titles.map((name, i) => (
                    <option key={name} value={i}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
              <div className={'db-panels db-' + mode} data-panel={panel}>
                {panels[mode].map((item) => (
                  <TablePanel key={item[0]} panel={item} data={data} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

export function DashboardPage({ onChangeView }: { onChangeView: (view: ViewKey) => void }) {
  const [mode, setMode] = useState<Mode | 'settings' | 'work' | 'summary'>('summary')
  const [visitedWork, setVisitedWork] = useState(false)
  return (
    <div className="db-shell">
      <aside aria-label="Paneles de Inicio">
        {sections.map(([key, label, Icon]) => {
          const pending = key === 'queries'
          return (
            <button
              key={key}
              aria-pressed={key === mode}
              disabled={pending}
              title={pending ? 'Disponible en PySide6' : label}
              onClick={() => {
                if (key === 'work') setVisitedWork(true)
                if (!pending) setMode(key)
              }}
            >
              <Icon />
              {label}
            </button>
          )
        })}
      </aside>
      {visitedWork && (
        <div className="wk-host" hidden={mode !== 'work'}>
          <WorkPage active={mode === 'work'} />
        </div>
      )}
      {mode === 'summary' ? (
        <HomeSummary agenda={() => setMode('agenda')} open={onChangeView} />
      ) : mode === 'work' ? null : mode === 'settings' ? (
        <ConfigurationPage onBack={() => setMode('summary')} />
      ) : (
        <Overview key={mode} mode={mode} open={onChangeView} />
      )}
    </div>
  )
}
