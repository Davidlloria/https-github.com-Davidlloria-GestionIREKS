import { ActionButton } from '../components/AppButton'
import { Comparison, History, LineHistory, Quantities } from './SalesIgsa'
import { useState } from 'react'
import { ChartLine, ChartColumn, Box, Sigma, Euro, Weight, X } from 'lucide-react'
import { useAsyncResource } from '../features/useAsyncResource'
import { apiGet, apiPatch, apiPost } from '../api/http'
import { useCan } from '../session'
import type { SalesAnnualSummaryRow as Row } from '../types/api'
import { fmt, errorText } from './productData'
import type { Filters } from './SalesPage'
import { Excel } from './SalesExcel'
import { Tools } from './SalesOperations'

import { SalesBuyers } from './SalesBuyers'
import { base, report } from './salesReport'
export type Monthly = { article: string; code: string; name: string; month: number; values: number[] }
import { Records, type RecordRow } from './SalesRecords'
type Props = {
  graphMode: (mode: 'item' | 'total') => void
  mode: string
  filterLabels: string
  filters: Filters
  row?: Row
  rows: Row[]
  series: { data: Monthly[]; loading: boolean; error: string }
  close: () => void
  refresh: () => void
}
const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
const titles: Record<string, string> = {
  tools: 'Herramientas',
  compare: 'Comparativa · IGSA con IREKS',
  history: 'Historial de correcciones · IGSA',
  detail: 'Detalle de ventas',
  issues: 'Incidencias IGSA',
  analysis: 'Asistente de análisis',
  excel: 'Exportar a Excel',
  buyers: 'Clientes compradores',
}
export function SalesExtra(p: Props) {
  const { mode, filters, row, close } = p
  if (mode === 'item' || mode === 'total') return <Graph {...p} />
  return (
    <div
      className="sd-mask"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <article
        className={
          mode === 'buyers'
            ? 'sd-dialog sd-buyers'
            : ['issues', 'detail', 'compare', 'history'].includes(mode)
              ? 'sd-dialog sd-igsa'
              : 'sd-dialog'
        }
        role="dialog"
        aria-modal="true"
        aria-label={titles[mode]}
      >
        <header>
          {titles[mode]}
          {titles[mode].includes('IGSA') ? '' : ' · ' + filters.source.toUpperCase()}{' '}
          {mode !== 'buyers' && mode !== 'history' && filters.year}
          <div className="spacer" />
          <ActionButton action="close" customIcon autoFocus onClick={close}>
            <X />
            Cerrar
          </ActionButton>
        </header>
        {mode === 'buyers' ? (
          <SalesBuyers initialYear={filters.year} row={row} />
        ) : mode === 'tools' ? (
          <Tools {...p} />
        ) : mode === 'excel' ? (
          <Excel {...p} />
        ) : mode === 'analysis' ? (
          <Analysis {...p} />
        ) : (
          <Browse {...p} row={row} />
        )}
      </article>
    </div>
  )
}
function Graph({ series, filters, row, mode, graphMode }: Props) {
  const [bar, B] = useState(false),
    [money, U] = useState(false),
    [idx, I] = useState(filters.month ? filters.month - 1 : Math.min(11, new Date().getMonth()))
  const data = months.map(() => [0, 0])
  for (const p of series.data) {
    if (
      mode === 'item' &&
      (!row ||
        (row.articulo_id
          ? p.article !== row.articulo_id
          : row.codigo
            ? p.code !== row.codigo
            : p.name !== row.nombre))
    )
      continue
    for (let j = 0; j < 2; j++) data[p.month - 1][j] += p.values[j + (money ? 2 : 0)]
  }
  const [previous, current] = data[idx]
  const delta = current - previous
  const floor = Math.min(0, previous, current)
  const range = Math.max(0, previous, current) - floor || 1
  const unit = money ? '€' : 'kg'
  const signed = (v: number) => (v > 0 ? '+' : '') + fmt(v)
  const max = Math.max(1, ...data.flat().map(Math.abs)),
    lo = Math.min(0, ...data.flat()),
    x = (i: number) => ((i + 0.5) * 100) / 12 + '%',
    y = (n: number) => 5 + (88 * (max - n)) / (max - lo) + '%'
  return (
    <article className="sd-chart">
      <div className="sd-controls" role="group" aria-label="Controles del gráfico">
        <ActionButton action="product" customIcon
          data-action="product"
          disabled={!row}
          aria-pressed={mode === 'item'}
          onClick={() => graphMode('item')}
        >
          <Box />
          Gráfico del producto
        </ActionButton>
        <ActionButton action="report" customIcon
          data-action="total"
          disabled={!row}
          aria-pressed={mode === 'total'}
          onClick={() => graphMode('total')}
        >
          <Sigma />
          Gráfico total
        </ActionButton>
        <ActionButton action="chart" customIcon data-action="chart" onClick={() => B(!bar)}>
          {bar ? <ChartLine /> : <ChartColumn />}
          {bar ? 'Líneas' : 'Barras'}
        </ActionButton>
        <ActionButton action="unit" customIcon data-action="unit" onClick={() => U(!money)}>
          {money ? <Weight /> : <Euro />}Ver {money ? 'kg' : '€'}
        </ActionButton>
      </div>
      <header>
        <ChartLine />
        <b>{mode === 'total' ? 'Total filtrado' : row?.nombre || 'Evolución mensual'}</b> · {money ? '€' : 'kg'}
      </header>
      {series.loading ? (
        <p>Cargando evolución…</p>
      ) : series.error ? (
        <p role="alert">{errorText(Error(series.error))}</p>
      ) : !row ? (
        <p>Sin datos</p>
      ) : (
        <div className="sd-graph">
          <div>
            <svg
              aria-label="Evolución mensual"
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                I(Math.min(11, Math.max(0, Math.floor(((e.clientX - r.left) * 12) / r.width))))
              }}
            >
              {[0, 0.5, 1].map((n) => (
                <line key={n} y1={y(max * n)} y2={y(max * n)} x1="0" x2="100%" stroke="#dce4ef" />
              ))}
              <line
                x1={x(idx)}
                x2={x(idx)}
                y1={0}
                y2="100%"
                stroke="var(--ui-current)"
                strokeOpacity=".12"
                strokeWidth="24"
              />
              {[0, 1].map((j) =>
                data.map((v, i) => {
                  const c = j ? 'var(--ui-current)' : 'var(--ui-previous)'
                  return bar ? (
                    <rect
                      key={j + '-' + i}
                      x={x(i)}
                      transform={'translate(' + (j ? 1 : -8) + ' 0)'}
                      y={y(Math.max(v[j], 0))}
                      width="7"
                      height={(88 * Math.abs(v[j])) / (max - lo) + '%'}
                      fill={c}
                    />
                  ) : (
                    <g key={j + '-' + i}>
                      {i > 0 && (
                        <line
                          x1={x(i - 1)}
                          x2={x(i)}
                          y1={y(data[i - 1][j])}
                          y2={y(v[j])}
                          stroke={c}
                          strokeWidth="2"
                          strokeDasharray={j ? '' : '5 3'}
                        />
                      )}
                      <circle cx={x(i)} cy={y(v[j])} r="3" fill={c} />
                    </g>
                  )
                }),
              )}
            </svg>
            <div>
              {months.map((m, i) => (
                <button key={m} aria-pressed={i === idx} onClick={() => I(i)} onFocus={() => I(i)}>
                  {m}
                </button>
              ))}
            </div>
          </div>
          <section aria-label="Comparación mensual">
            <b>
              {new Intl.DateTimeFormat('es-ES', { month: 'long' }).format(new Date(2020, idx, 1))}
              <span>{unit}</span>
            </b>
            {[current, previous].map((value, index) => (
              <div className="sd-year" key={index}>
                <span>
                  {filters.year - index}
                  <strong>{fmt(value)}</strong>
                </span>
                <div className="sd-track" aria-hidden="true">
                  <i
                    style={{
                      marginLeft: ((Math.min(0, value) - floor) / range) * 100 + '%',
                      width: (Math.abs(value) / range) * 100 + '%',
                    }}
                  />
                </div>
              </div>
            ))}
            <span className={'sd-delta ' + (delta > 0 ? 'plus' : delta < 0 ? 'minus' : '')}>
              Δ {signed(delta)} {unit}
              <strong>{previous ? signed((100 * delta) / Math.abs(previous)) + ' %' : '—'}</strong>
            </span>
          </section>
        </div>
      )}
    </article>
  )
}
function Browse({ mode, filters, row, refresh }: Props) {
  const can = useCan(),
    edit = can('sales', 4)
  const [history, toggleHistory] = useState(false)
  const [index, pick] = useState(0),
    [busy, lock] = useState(false),
    [msg, say] = useState(''),
    [correct, set] = useState(false),
    [query, search] = useState('')
  const params = {
    ...filters,
    acumulado: String(filters.acumulado),
    article: row?.articulo_id,
    code: row?.codigo,
    name: row?.nombre,
  }
  const igsa = base + 'igsa/',
    lines = mode === 'issues' || mode === 'detail'
  const result = useAsyncResource(() => apiGet<RecordRow[]>(igsa + (lines ? 'detail' : mode), params), [], [])
  const comparison = useAsyncResource(
    () => (mode === 'issues' ? apiGet<RecordRow[]>(igsa + 'compare', params) : Promise.resolve([] as RecordRow[])),
    [],
    [],
  )
  const products = useAsyncResource(
    () => (correct ? apiGet<{ id: string; label: string }[]>(igsa + 'products', params) : Promise.resolve([])),
    [],
    [correct],
  )
  const diffs = comparison.data.filter(
    (d) =>
      d.estado !== 'Coincide' && (row?.articulo_id ? d.articulo_id === row.articulo_id : d.codigo === row?.codigo),
  )
  const rows = result.data.filter(
    (r) =>
      (mode !== 'issues' || (r.incidencias as string[]).length || diffs.some((d) => d.periodo === r.periodo)) &&
      (!query || JSON.stringify(r).toLowerCase().includes(query.toLowerCase())),
  )
  const current = rows[index]
  const error = result.error || products.error || comparison.error
  return (
    <>
      <div className="sd-line">
        {lines && (
          <strong>
            {row?.codigo} · {row?.nombre}
          </strong>
        )}
        <input
          type="search"
          placeholder="Buscar…"
          onChange={(e) => {
            toggleHistory(false)
            set(false)
            pick(0)
            search(e.target.value)
          }}
        />
        {lines && current && (
          <ActionButton action="history" aria-pressed={history} onClick={() => toggleHistory(!history)}>
            {history ? 'Volver al detalle' : 'Historial de la línea'}
          </ActionButton>
        )}
      </div>
      {error && <p role="alert">{errorText(Error(error))}</p>}
      {history && current && <LineHistory filters={filters} line={current} />}
      <div className="igsa-content" hidden={history && !!current}>
        {comparison.loading ? (
          <p>Comparando…</p>
        ) : (
          !!diffs.length && (
            <Comparison
              rows={comparison.data.filter(
                (d) =>
                  diffs.some((x) => x.periodo === d.periodo) &&
                  (row?.articulo_id ? d.articulo_id === row.articulo_id : d.codigo === row?.codigo),
              )}
            />
          )
        )}
        {result.loading ? (
          <p>Cargando…</p>
        ) : mode === 'compare' ? (
          <Comparison rows={rows} />
        ) : mode === 'history' ? (
          <History rows={rows} />
        ) : (
          <Records
            rows={rows.map((r) => ({
              Periodo: r.periodo,
              Tipo: r.tipo,
              Lote: r.lote,
              Envases: r.cantidad,
              'Kg/envase': r.peso,
              Kg: r.kilos,
              '€/kg': r.precio,
              'Importe €': r.euros,
              Caducidad: r.caducidad,
              Resuelta: r.resuelta,
              Origen: r.fuente,
            }))}
            index={index}
            choose={(i) => {
              pick(i)
              set(false)
            }}
          />
        )}
        {lines && current && (
          <p className="igsa-notes">
            {(current.incidencias as string[]).join(' · ') ||
              String(current.observaciones || 'Sin incidencias documentales.')}
          </p>
        )}
        {lines && current && edit && (
          <form
            key={String(current.raw_id)}
            onSubmit={async (e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              if (!confirm('¿Registrar esta revisión de IGSA? Se conservará el historial.')) return
              lock(true)
              try {
                await apiPatch(igsa + encodeURIComponent(String(current.raw_id)), {
                  expected: current.snapshot,
                  reason: f.get('motivo'),
                  resolved: f.has('resolved'),
                  values: correct
                    ? Object.fromEntries(
                        ['articulo_id', 'tipo', 'cantidad', 'peso', 'euros'].map((k) => [k, f.get(k)]),
                      )
                    : null,
                })
                refresh()
              } catch (err) {
                say(errorText(err))
              } finally {
                lock(false)
              }
            }}
          >
            <div className="sd-line">
              <label>
                <input type="checkbox" checked={correct} onChange={(e) => set(e.target.checked)} /> Corregir línea
              </label>
              <label>
                <input name="resolved" type="checkbox" defaultChecked={!!current.resuelta} /> Resuelta
              </label>
              <input required name="motivo" placeholder="Motivo de la revisión" />
              <ActionButton action="save" disabled={busy || products.loading}>Guardar revisión</ActionButton>
            </div>
            {correct && (
              <div className="sd-line">
                <select
                  required
                  name="articulo_id"
                  key={products.data.length}
                  defaultValue={String(current.articulo_id)}
                >
                  <option value="">Selecciona producto</option>
                  {products.data.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <select name="tipo" defaultValue={String(current.tipo).toLowerCase().replace('ó', 'o')}>
                  {['venta', 'muestra', 'promocion', 's/c'].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <Quantities line={current} />
              </div>
            )}
            {correct && (
              <p>
                La corrección no modifica el Excel ni el almacén. Una reimportación puede sustituirla. El historial
                se conserva.
              </p>
            )}
          </form>
        )}
      </div>
      {msg && <p role="alert">{msg}</p>}
    </>
  )
}
function Analysis({ filters, row }: Props) {
  const [answer, set] = useState(''),
    [msg, say] = useState(''),
    [busy, lock] = useState(false)
  const can = useCan()
  return (
    <>
      <form
        className="sd-line"
        onSubmit={async (e) => {
          e.preventDefault()
          const question = new FormData(e.currentTarget).get('question')
          lock(true)
          say('')
          set('')
          try {
            set(await apiPost<string>(base + 'analysis', { ...filters, question, articulo_id: row?.articulo_id }))
          } catch (err) {
            say(errorText(err))
          } finally {
            lock(false)
          }
        }}
      >
        <input name="question" required placeholder="Consulta sobre las ventas seleccionadas" />
        <ActionButton action="search" disabled={busy || !can('sales', 2)}>Consultar</ActionButton>
      </form>
      <p>Se utiliza el proveedor de análisis configurado. {busy ? 'Consultando…' : msg}</p>
      <div className="sd-scroll">
        <pre>{answer}</pre>
      </div>
      <footer>
        {['excel', 'pdf', 'print'].map((a, i) => (
          <ActionButton action={i===0?'excel':i===1?'pdf':'print'}
            key={a}
            disabled={!answer || busy}
            onClick={() => {
              if (i !== 2 || confirm('¿Imprimir el análisis?'))
                void report(
                  a,
                  'Análisis de ventas',
                  ['Respuesta'],
                  answer.split('\n').map((t) => [t]),
                ).catch((err) => say(errorText(err)))
            }}
          >
            {['Excel', 'PDF', 'Imprimir'][i]}
          </ActionButton>
        ))}
      </footer>
    </>
  )
}
