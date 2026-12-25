import { useState } from 'react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { base } from './salesReport'
import { fmt } from './productData'
import type { RecordRow } from './SalesRecords'
import type { Filters } from './SalesPage'

import { productKey } from './useIgsaFlags'
const concepts = ['Kg vendidos', 'Kg sin cargo']
const kg = (v: unknown) =>
  v == null ? '—' : Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 3 })
export function Comparison({ rows }: { rows: RecordRow[] }) {
  const grouped = new Map<string, RecordRow[]>()
  for (const r of rows) {
    const key = JSON.stringify([r.periodo, productKey(r)])
    const list = grouped.get(key) ?? []
    list.push(r)
    grouped.set(key, list)
  }
  return (
    <>
      <p>
        IGSA − IREKS · Tolerancia de 0,001 kg · Naranja: diferencia o comparación incompleta. El guion indica un
        dato ausente.
      </p>
      <div className="sd-scroll ui-grid">
        <table aria-label="Comparativa por producto y periodo">
          <thead>
            <tr>
              <th rowSpan={2}>Periodo</th>
              <th rowSpan={2}>Producto</th>
              {concepts.map((c) => (
                <th key={c} colSpan={3}>
                  {c}
                </th>
              ))}
              <th rowSpan={2}>Estado</th>
            </tr>
            <tr>{concepts.flatMap((c) => ['IGSA', 'IREKS', 'Δ kg'].map((h) => <th key={c + h}>{h}</th>))}</tr>
          </thead>
          <tbody>
            {Array.from(grouped, ([key, list]) => {
              const r = list[0]
              const parts = concepts.map((c) => list.find((x) => x.dato === c))
              const states = [
                ...new Set(
                  parts.map((x) => String(x?.estado ?? 'Sin datos para comparar')).filter((x) => x !== 'Coincide'),
                ),
              ]
              return (
                <tr key={key}>
                  <td>{String(r.periodo)}</td>
                  <td title={String(r.nombre)}>
                    {String(r.codigo)} · {String(r.nombre)}
                  </td>
                  {parts.flatMap((x, i) =>
                    ['igsa', 'ireks', 'diferencia'].map((k) => (
                      <td key={i + k} data-issue={x?.estado !== 'Coincide' ? 'comparison' : undefined}>
                        {kg(x?.[k])}
                      </td>
                    )),
                  )}
                  <td>{states.join(' · ') || 'Coincide'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {!rows.length && <p>Sin registros.</p>}
      </div>
    </>
  )
}

function parse(value: unknown): RecordRow {
  try {
    return JSON.parse(String(value || '{}')) ?? {}
  } catch {
    return {}
  }
}
function snapshot(value: unknown) {
  const r = parse(value),
    p = parse(r.payload_json)
  return { ...r, ...p }
}
const historyFields = [
  ['articulo_codigo_origen', 'Producto'],
  ['tipo', 'Tipo'],
  ['cantidad', 'Envases'],
  ['envase_peso', 'Kg/envase'],
  ['venta_kilos', 'Kg vendidos'],
  ['venta_kilos_sc', 'Kg sin cargo'],
  ['venta_euros', 'Importe €'],
]
export function History({ rows }: { rows: RecordRow[] }) {
  return (
    <div className="sd-scroll ui-grid">
      {!rows.length && <p>Sin correcciones registradas.</p>}
      {rows.map((r, i) => {
        const before = snapshot(r.anterior),
          after = snapshot(r.posterior)
        return (
          <details key={String(r.id)} open={i === 0}>
            <summary>
              {String(r.fecha)} · {String(before.periodo)} · {String(before.articulo_codigo_origen)} ·{' '}
              {String(r.motivo)}
            </summary>
            <table>
              <thead>
                <tr>
                  <th>Versión</th>
                  {historyFields.map(([k, label]) => (
                    <th key={k}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[before, after].map((s, j) => (
                  <tr key={j}>
                    <td>{j ? 'Después' : 'Antes'}</td>
                    {historyFields.map(([k], n) => (
                      <td key={k}>{s[k] == null ? '—' : n < 2 ? String(s[k]) : fmt(Number(s[k]))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Documento · {after.incidencia_resuelta ? 'Resuelto' : 'Pendiente de revisión'} · Observación original
              · {String(before.observaciones || '—')}
            </p>
          </details>
        )
      })}
    </div>
  )
}
export function LineHistory({ filters, line }: { filters: Filters; line: RecordRow }) {
  const history = useAsyncResource(
    () => apiGet<RecordRow[]>(base + 'igsa/history', { ...filters, acumulado: String(filters.acumulado) }),
    [],
    [],
  )
  return history.loading ? (
    <p>Cargando historial…</p>
  ) : history.error ? (
    <p role="alert">{history.error}</p>
  ) : (
    <History rows={history.data.filter((r) => r.raw_id === line.raw_id)} />
  )
}
export function Quantities({ line }: { line: RecordRow }) {
  const [qty, setQty] = useState(String(line.cantidad ?? '')),
    [weight, setWeight] = useState(String(line.peso ?? ''))
  return (
    <>
      <label>
        Envases{' '}
        <input
          name="cantidad"
          type="number"
          step="any"
          required
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
      </label>
      <label>
        Kg/envase{' '}
        <input
          name="peso"
          type="number"
          min={0}
          step="any"
          required
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
        />
      </label>
      <label>
        Importe € <input name="euros" type="number" step="any" required defaultValue={String(line.euros ?? '')} />
      </label>
      <output>Kg resultantes · {qty && weight ? fmt(Number(qty) * Number(weight)) : '—'}</output>
    </>
  )
}
