import { useState } from 'react'
import { apiGet } from '../api/http'
import { listContacts } from '../api/contacts'
import { useAsyncResource } from '../features/useAsyncResource'
import type { ContactListItem, PaginatedList, RecipeListItem, SalesYearOptionsResponse } from '../types/api'

type Purchase = {
  codigo: string
  nombre: string
  unidades_curr: number
  kg_prev: number
  kg_curr: number
  euros_curr: number
  euros_prev: number
}

const number = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

function Rows({
  headers,
  rows,
  total,
  offset,
  limit,
  move,
}: {
  headers: string[]
  rows: string[][]
  total: number
  offset: number
  limit: number
  move: (offset: number) => void
}) {
  return (
    <>
      {rows.length ? (
        <table>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((value, j) => (
                  <td key={j} title={value}>
                    {value || '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Sin registros asociados.</p>
      )}
      {total > limit && (
        <footer>
          <span>
            {offset + 1}–{offset + rows.length} de {total}
          </span>
          <button disabled={!offset} onClick={() => move(offset - limit)}>
            Anterior
          </button>
          <button disabled={offset + limit >= total} onClick={() => move(offset + limit)}>
            Siguiente
          </button>
        </footer>
      )}
    </>
  )
}

const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
const path = '/sales/annual-summary/clientes'
type Point = { year: number; month: number; kg: number }
const colors = ['#345edd', '#078265', '#9252bd', '#be630c']

function Trend({ id, year, open }: { id: string; year: number; open: (m: number) => void }) {
  const [hover, setHover] = useState<number | null>(null)
  const query = useAsyncResource(
    () => apiGet<Point[]>(path + '/monthly', { cliente_id: id, year }),
    [],
    [id, year],
  )
  if (query.loading) return <p>Cargando evolución…</p>
  if (query.error) return <p role="alert">{query.error}</p>
  const data = query.data
  if (!data.length) return <p>Sin compras en estos cuatro años.</p>
  const years = colors.map((_, i) => year - i)
  const max = Math.max(1, ...data.map((p) => p.kg))
  const min = Math.min(0, ...data.map((p) => p.kg))
  const last = Math.max(0, ...data.filter((p) => p.year === year).map((p) => p.month))
  const active = hover ?? (last || 12)
  const value = (y: number, m: number) => data.find((p) => p.year === y && p.month === m)?.kg ?? 0
  const x = (m: number) => ((m - 0.5) * 100) / 12
  const y = (kg: number) => 95 - (90 * (kg - min)) / (max - min)
  return (
    <div className="purchase-trend">
      <aside className="purchase-legend" aria-label="Compras del mes por año">
        <b>{months[active - 1]} · kg</b>
        {years.map((yr, i) => (
          <strong key={yr} style={{ color: colors[i] }}>
            ● {yr} · {active > last && i === 0 ? '—' : number.format(value(yr, active))}
          </strong>
        ))}
      </aside>
      <div className="purchase-plot">
        {[max, (max + min) / 2, min].map((k) => (
          <span key={k} style={{ top: y(k) + '%' }}>
            {number.format(k)}
          </span>
        ))}
        <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[5, 50, 95].map((h) => (
            <path key={h} d={'M0 ' + h + 'H100'} stroke="#dae4ef" vectorEffect="non-scaling-stroke" />
          ))}
          {years
            .map((yr, i) => (
              <polyline
                key={yr}
                points={months
                  .slice(0, i ? 12 : last)
                  .map((_, j) => x(j + 1) + ',' + y(value(yr, j + 1)))
                  .join(' ')}
                fill="none"
                stroke={colors[i]}
                strokeWidth={i ? 2 : 3}
                vectorEffect="non-scaling-stroke"
              />
            ))
            .reverse()}
        </svg>
        {months.map((m, j) => (
          <button
            key={m}
            aria-label={'Detalle de ' + m + ' ' + year}
            style={{ left: (j * 100) / 12 + '%' }}
            onMouseEnter={() => setHover(j + 1)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(j + 1)}
            onBlur={() => setHover(null)}
            onClick={() => open(j + 1)}
          >
            {years.map((yr, i) =>
              i || j < last ? (
                <i key={yr} style={{ background: colors[i], top: y(value(yr, j + 1)) + '%' }} />
              ) : null,
            )}
            <span>{m}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Comparison({ items, year, unit }: { items: Purchase[]; year: number; unit: string }) {
  const [sort, setSort] = useState({ key: 2, dir: -1 })
  const euros = unit === '€'
  const format = (n: number) => (euros ? money.format(n) : number.format(n) + ' kg')
  const rows = items.map((r) => {
    const prev = euros ? r.euros_prev : r.kg_prev
    const curr = euros ? r.euros_curr : r.kg_curr
    return { name: r.nombre, code: r.codigo, values: [prev, curr, Math.round((curr - prev) * 100) / 100] }
  })
  rows.sort(
    (a, b) =>
      sort.dir *
      (sort.key === 0 ? a.name.localeCompare(b.name, 'es') : a.values[sort.key - 1] - b.values[sort.key - 1]),
  )
  if (!rows.length) return <p>Sin registros asociados.</p>
  const totals = [0, 1].map((i) => rows.reduce((sum, row) => sum + row.values[i], 0))
  const delta = Math.round((totals[1] - totals[0]) * 100) / 100
  return (
    <>
      <div className="purchase-list purchase-compare" key={unit + sort.key + sort.dir}>
        <table>
          <thead>
            <tr>
              {['Descripción', String(year - 1), String(year), 'Diferencia'].map((label, key) => (
                <th
                  key={label}
                  aria-sort={sort.key !== key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending'}
                >
                  <button onClick={() => setSort({ key, dir: sort.key === key ? -sort.dir : key ? -1 : 1 })}>
                    {label}
                    {sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? ' ↑' : ' ↓'}</span>}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td title={row.code + ' · ' + row.name}>{row.name}</td>
                {row.values.map((n, j) => (
                  <td key={j} className={j === 2 && n < 0 ? 'purchase-loss' : ''}>
                    {format(n)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className="purchase-total">
        <b>Total</b>
        <b>
          {year - 1} · {format(totals[0])}
        </b>
        <b>
          {year} · {format(totals[1])}
        </b>
        <b className={delta < 0 ? 'purchase-loss' : ''}>Δ {format(delta)}</b>
      </footer>
    </>
  )
}

function Purchases({ id }: { id: string }) {
  const [year, setYear] = useState(0)
  const [month, setMonth] = useState(0)
  const [mode, setMode] = useState('Detalle')
  const [unit, setUnit] = useState('€')
  const [sort, order] = useState({ key: 3, dir: -1 })
  const years = useAsyncResource(() => apiGet<SalesYearOptionsResponse>(path + '/years'), { items: [] }, [])
  const selected = year || Math.max(0, ...years.data.items.map((item) => item.year))
  const compare = mode === 'Comparar'
  const period = compare ? 0 : month
  const sales = useAsyncResource(
    () =>
      selected
        ? apiGet<{ items: Purchase[] }>(path, { year: selected, cliente_id: id, month: period })
        : Promise.resolve({ items: [] }),
    { items: [] },
    [selected, id, period],
  )
  const items = sales.data.items.filter((row) => compare || row.unidades_curr || row.kg_curr || row.euros_curr)
  const totals = items.reduce((a, r) => [a[0] + r.unidades_curr, a[1] + r.kg_curr, a[2] + r.euros_curr], [0, 0, 0])
  const field = (r: Purchase) =>
    [r.codigo, r.nombre, r.unidades_curr, r.kg_curr, r.kg_curr, r.euros_curr][sort.key]
  if (!compare)
    items.sort(
      (a, b) =>
        sort.dir *
        (sort.key < 2
          ? String(field(a)).localeCompare(String(field(b)), 'es', { numeric: true })
          : Number(field(a)) - Number(field(b))),
    )
  const error = years.error || sales.error
  const chart = mode === 'Gráfico'
  return (
    <>
      <div className="crm-period">
        {['Detalle', 'Gráfico', 'Comparar'].map((label) => (
          <button
            key={label}
            aria-pressed={label === mode}
            onClick={() => {
              setMode(label)
            }}
          >
            {label}
          </button>
        ))}
        <select
          aria-label="Año de compras"
          value={selected}
          onChange={(e) => {
            setYear(+e.target.value)
          }}
        >
          {years.data.items.map((item) => (
            <option key={item.year} value={item.year}>
              {item.year}
            </option>
          ))}
        </select>
        {!chart && !compare && (
          <select aria-label="Mes de compras" value={month} onChange={(e) => setMonth(+e.target.value)}>
            {['Todo el año', ...months].map((m, i) => (
              <option key={m} value={i}>
                {m}
              </option>
            ))}
          </select>
        )}
        {compare &&
          ['€', 'kg'].map((u) => (
            <button key={u} aria-pressed={unit === u} onClick={() => setUnit(u)}>
              {u}
            </button>
          ))}
      </div>
      {years.loading ? (
        <p>Cargando compras…</p>
      ) : years.error ? (
        <p role="alert">{years.error}</p>
      ) : !selected ? (
        <p>No hay años de compras disponibles.</p>
      ) : chart ? (
        <Trend
          key={selected}
          id={id}
          year={selected}
          open={(m) => {
            setMonth(m)
            setMode('Detalle')
          }}
        />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : sales.loading ? (
        <p>Cargando compras…</p>
      ) : compare ? (
        <Comparison items={items} year={selected} unit={unit} />
      ) : !items.length ? (
        <p>Sin compras en este periodo.</p>
      ) : (
        <>
          <div className="purchase-list" key={period + '-' + sort.key + '-' + sort.dir}>
            <table>
              <thead>
                <tr>
                  {['Referencia', 'Descripción', 'Unid.', 'Kg', '% kg', 'Importe'].map((label, key) => (
                    <th
                      key={key}
                      aria-sort={key !== sort.key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending'}
                    >
                      <button onClick={() => order({ key, dir: key === sort.key ? -sort.dir : key < 2 ? 1 : -1 })}>
                        {label}
                        {sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((r, i) => {
                  const pct = totals[1] ? (100 * r.kg_curr) / totals[1] : 0
                  return (
                    <tr key={i}>
                      <td title={r.codigo}>{r.codigo}</td>
                      <td title={r.nombre}>
                        {r.nombre}
                        <div>
                          <i style={{ width: Math.min(100, Math.max(0, pct)) + '%' }} />
                        </div>
                      </td>
                      <td>{number.format(r.unidades_curr)}</td>
                      <td>{number.format(r.kg_curr)}</td>
                      <td>{totals[1] ? number.format(pct) + ' %' : '—'}</td>
                      <td>{money.format(r.euros_curr)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <footer className="purchase-total">
            <b>{items.length} productos</b>
            <b>{number.format(totals[0])} uds.</b>
            <b>{number.format(totals[1])} kg</b>
            <b>{money.format(totals[2])}</b>
          </footer>
        </>
      )}
    </>
  )
}

function RelatedList({ id, limit, contacts }: { id: string; limit: number; contacts: boolean }) {
  const [offset, move] = useState(0)
  const query = useAsyncResource<PaginatedList<ContactListItem> | PaginatedList<RecipeListItem>>(
    () =>
      contacts
        ? listContacts('', id, limit, offset)
        : apiGet<PaginatedList<RecipeListItem>>('/recipes', { cliente_id: id, limit, offset }),
    { items: [], total: 0, limit, offset },
    [contacts, id, limit, offset],
  )
  if (query.error) return <p role="alert">{query.error}</p>
  if (query.loading) return <p>Cargando…</p>
  return (
    <Rows
      headers={contacts ? ['Nombre', 'Empresa', 'Cargo', 'Teléfono', 'Email'] : ['Código', 'Receta', 'Versión']}
      rows={query.data.items.map((row) =>
        'contacto_id' in row
          ? [
              [row.nombre, row.apellidos].filter(Boolean).join(' '),
              row.cliente_nombre || '',
              row.cargo || '',
              row.telefono || '',
              row.email || '',
            ]
          : [row.codigo_receta, row.nombre, row.version],
      )}
      total={query.data.total}
      offset={offset}
      limit={limit}
      move={move}
    />
  )
}

export function CustomerRelations({ tab, id, limit }: { tab: string; id: string; limit: number }) {
  if (!id) return <p>Selecciona un cliente.</p>
  if (tab === 'sales') return <Purchases id={id} />
  if (tab === 'contacts' || tab === 'recipes')
    return <RelatedList id={id} limit={limit} contacts={tab === 'contacts'} />
  return (
    <p>
      {tab === 'agenda' ? 'La agenda' : 'El historial de previsiones y pedidos'} solo está disponible en la
      aplicación de escritorio PySide6.
    </p>
  )
}
