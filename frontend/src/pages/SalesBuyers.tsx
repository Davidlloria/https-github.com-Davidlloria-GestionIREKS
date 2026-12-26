import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { FileSpreadsheet, CalendarDays } from 'lucide-react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import type { SalesYearOptionsResponse, SalesAnnualSummaryRow } from '../types/api'
import { base, report } from './salesReport'
import { fmt, errorText } from './productData'
import type { RecordRow } from './SalesRecords'

const fields = [
  'cliente_nombre',
  'cliente_isla',
  'ultimo_periodo',
  'kg_prev',
  'kg_curr',
  'delta_kg',
  'euros_prev',
  'euros_curr',
  'delta_euros',
]
export function SalesBuyers({ initialYear, row }: { initialYear: number; row?: SalesAnnualSummaryRow }) {
  const can = useCan()
  const [year, setYear] = useState(initialYear)
  const [query, search] = useState('')
  const [selected, pick] = useState<RecordRow>()
  const [sort, order] = useState<{ key: string; asc: boolean }>()
  const [message, say] = useState('')
  const years = useAsyncResource(
    () => apiGet<SalesYearOptionsResponse>('/sales/annual-summary/clientes/years'),
    { items: [] },
    [],
  )
  const options = [...new Set([initialYear, ...years.data.items.map((v) => v.year)])]
    .filter((y) => y > 0)
    .sort((a, b) => b - a)
  const result = useAsyncResource(
    () =>
      apiGet<RecordRow[]>(base + 'buyers', {
        year,
        article: row?.articulo_id,
        code: row?.codigo,
        name: row?.nombre,
      }),
    [],
    [year, row?.articulo_id, row?.codigo, row?.nombre],
  )
  const labels = [
    'Cliente',
    'Isla',
    'Último periodo',
    'Kg ' + (year - 1),
    'Kg ' + year,
    'Δ kg',
    '€ ' + (year - 1),
    '€ ' + year,
    'Δ €',
  ]
  const rows = result.data.filter((r) => !query || JSON.stringify(r).toLowerCase().includes(query.toLowerCase()))
  if (sort) {
    const { key, asc } = sort
    const numeric = fields.indexOf(key) >= 3
    rows.sort(
      (a, b) =>
        (asc ? 1 : -1) *
        (numeric
          ? Number(a[key] ?? 0) - Number(b[key] ?? 0)
          : String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'es', {
              numeric: true,
              sensitivity: 'base',
            })),
    )
  }
  const error = years.error || result.error || message
  return (
    <>
      <div className="sd-line">
        <strong title={row?.nombre}>
          {row?.codigo} · {row?.nombre}
        </strong>
        <label>
          <CalendarDays />
          Año
          <select aria-label="Año de compradores"
            value={year}
            onChange={(e) => {
              setYear(Number(e.target.value))
              pick(undefined)
              say('')
            }}
          >
            {options.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
        </label>
        <input
          type="search"
          aria-label="Buscar comprador"
          placeholder="Buscar comprador…"
          onChange={(e) => {
            search(e.target.value)
            pick(undefined)
          }}
        />
        <ActionButton action="excel" customIcon
          disabled={result.loading || !!result.error || !rows.length || !can('sales', 2)}
          onClick={() => {
            const keys = Object.keys(rows[0])
            void report(
              'excel',
              'Clientes compradores ' + year,
              keys.map((k) => labels[fields.indexOf(k)] ?? k),
              rows.map((r) => keys.map((k) => r[k])),
            ).catch((e) => say(errorText(e)))
          }}
        >
          <FileSpreadsheet />
          Excel
        </ActionButton>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="sd-scroll ui-grid">
        <table aria-label="Clientes compradores">
          <thead>
            <tr>
              {fields.map((k, i) => (
                <th
                  key={k}
                  scope="col"
                  aria-sort={sort?.key === k ? (sort.asc ? 'ascending' : 'descending') : 'none'}
                >
                  <button onClick={() => order({ key: k, asc: sort?.key !== k || !sort.asc })}>
                    {labels[i]}
                    <span aria-hidden="true">{sort?.key === k ? (sort.asc ? '▲' : '▼') : '↕'}</span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!result.loading &&
              !result.error &&
              rows.map((r, i) => (
                <tr
                  key={i}
                  tabIndex={0}
                  aria-selected={(selected ?? rows[0]) === r}
                  onClick={() => pick(r)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') pick(r)
                  }}
                >
                  {fields.map((k, j) => (
                    <td key={k} title={String(r[k] ?? '')} className={Number(r[k]) < 0 ? 'minus' : ''}>
                      {r[k] == null ? '—' : j >= 3 ? fmt(Number(r[k])) : String(r[k])}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
        {result.loading ? <p>Cargando…</p> : !result.error && !rows.length && <p>Sin registros.</p>}
      </div>
    </>
  )
}
