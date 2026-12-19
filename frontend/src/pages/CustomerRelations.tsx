import { useState } from 'react'
import { apiGet } from '../api/http'
import { listContacts } from '../api/contacts'
import { useAsyncResource } from '../features/useAsyncResource'
import type { ContactListItem, PaginatedList, RecipeListItem, SalesYearOptionsResponse } from '../types/api'

type Purchase = {
  codigo: string
  nombre: string
  unidades_curr: number
  kg_curr: number
  euros_curr: number
  euros_prev: number
}

const number = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' })

function Rows({ headers, rows, total, offset, limit, move }: {
  headers: string[]
  rows: string[][]
  total: number
  offset: number
  limit: number
  move: (offset: number) => void
}) {
  return <>
    {rows.length ? <table>
      <thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((value, j) =>
        <td key={j} title={value}>{value || '—'}</td>)}</tr>)}</tbody>
    </table> : <p>Sin registros asociados.</p>}
    {total > limit && <footer>
      <span>{offset + 1}–{offset + rows.length} de {total}</span>
      <button disabled={!offset} onClick={() => move(offset - limit)}>Anterior</button>
      <button disabled={offset + limit >= total} onClick={() => move(offset + limit)}>Siguiente</button>
    </footer>}
  </>
}

function Purchases({ id, limit }: { id: string; limit: number }) {
  const [year, setYear] = useState(0)
  const [mode, setMode] = useState('Detalle')
  const [offset, setOffset] = useState(0)
  const years = useAsyncResource(() => apiGet<SalesYearOptionsResponse>('/sales/annual-summary/clientes/years'), { items: [] }, [])
  const selected = year || Math.max(0, ...years.data.items.map(item => item.year))
  const sales = useAsyncResource(() => selected
    ? apiGet<{ items: Purchase[] }>('/sales/annual-summary/clientes', { year: selected, cliente_id: id })
    : Promise.resolve({ items: [] }), { items: [] }, [selected, id])
  const compare = mode === 'Comparar'
  const chart = mode === 'Gráfico'
  const items = sales.data.items.filter(row => compare || row.unidades_curr || row.kg_curr || row.euros_curr)
  const max = Math.max(1, ...items.map(row => Math.abs(row.euros_curr)))
  const total = items.reduce((acc, row) => acc + row.euros_curr, 0)
  const error = years.error || sales.error
  return <>
    <div className="crm-period">
      <select aria-label="Año de compras" value={selected} onChange={e => { setYear(Number(e.target.value)); setOffset(0) }}>
        {years.data.items.map(item => <option key={item.year} value={item.year}>{item.year}</option>)}
      </select>
      {['Gráfico', 'Detalle', 'Comparar'].map(label => <button key={label} aria-pressed={label === mode}
        onClick={() => { setMode(label); setOffset(0) }}>{label}</button>)}
      {!error && !sales.loading && !!selected && <strong>{money.format(total)}</strong>}
    </div>
    {error ? <p role="alert">{error}</p> : years.loading || sales.loading ? <p>Cargando compras…</p> :
      !selected ? <p>No hay años de compras disponibles.</p> : <>
        {chart && items.length > 0 && <div className="crm-bars">
          {items.slice(offset, offset + limit).map((row, i) => <div key={i}>
            <span title={row.nombre}>{row.nombre}</span><meter min="0" max={max} value={Math.abs(row.euros_curr)} />
            <b>{money.format(row.euros_curr)}</b>
          </div>)}
        </div>}
        {(!chart || !items.length) && <Rows headers={compare ? ['Descripción', String(selected - 1), String(selected), 'Diferencia'] :
          ['Referencia', 'Descripción', 'Unid.', 'Kg', 'Importe']}
          rows={items.slice(offset, offset + limit).map(row => compare ?
            [row.nombre, money.format(row.euros_prev), money.format(row.euros_curr), money.format(row.euros_curr - row.euros_prev)] :
            [row.codigo, row.nombre, number.format(row.unidades_curr), number.format(row.kg_curr), money.format(row.euros_curr)])}
          total={items.length} offset={offset} limit={limit} move={setOffset} />}
        {chart && items.length > limit && <footer>
          <span>{offset + 1}–{Math.min(items.length, offset + limit)} de {items.length}</span>
          <button disabled={!offset} onClick={() => setOffset(offset - limit)}>Anterior</button>
          <button disabled={offset + limit >= items.length} onClick={() => setOffset(offset + limit)}>Siguiente</button>
        </footer>}
      </>}
  </>
}

function RelatedList({ id, limit, contacts }: { id: string; limit: number; contacts: boolean }) {
  const [offset, move] = useState(0)
  const query = useAsyncResource<PaginatedList<ContactListItem> | PaginatedList<RecipeListItem>>(
    () => contacts ? listContacts('', id, limit, offset) :
      apiGet<PaginatedList<RecipeListItem>>('/recipes', { cliente_id: id, limit, offset }),
    { items: [], total: 0, limit, offset }, [contacts, id, limit, offset])
  if (query.error) return <p role="alert">{query.error}</p>
  if (query.loading) return <p>Cargando…</p>
  return <Rows headers={contacts ? ['Nombre', 'Empresa', 'Cargo', 'Teléfono', 'Email'] : ['Código', 'Receta', 'Versión']}
    rows={query.data.items.map(row => 'contacto_id' in row ?
      [[row.nombre, row.apellidos].filter(Boolean).join(' '), row.cliente_nombre || '', row.cargo || '', row.telefono || '', row.email || ''] :
      [row.codigo_receta, row.nombre, row.version])}
    total={query.data.total} offset={offset} limit={limit} move={move} />
}

export function CustomerRelations({ tab, id, limit }: { tab: string; id: string; limit: number }) {
  if (!id) return <p>Selecciona un cliente.</p>
  if (tab === 'sales') return <Purchases id={id} limit={limit} />
  if (tab === 'contacts' || tab === 'recipes') return <RelatedList id={id} limit={limit} contacts={tab === 'contacts'} />
  return <p>{tab === 'agenda' ? 'La agenda' : 'El historial de previsiones y pedidos'} solo está disponible en la aplicación de escritorio PySide6.</p>
}
