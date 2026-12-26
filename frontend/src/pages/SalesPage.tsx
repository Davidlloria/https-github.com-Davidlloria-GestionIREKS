import { ActionButton } from '../components/AppButton'
import { useIgsaFlags, flagCell, productKey } from './useIgsaFlags'
import { AppTableTotals } from '../components/AppTableTotals'
import { useLayoutEffect, useEffect, useState, useRef } from 'react'
import { FileSpreadsheet, Wrench, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import {
  getSalesAnnualSummary,
  listSalesAnnualClients,
  listSalesAnnualFamilies,
  listSalesAnnualManufacturers,
  listSalesAnnualSubfamilies,
  listSalesAnnualYears,
} from '../api/sales'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { fmt, errorText } from './productData'
import type {
  SalesAnnualSummaryRow as Row,
  SalesFilterOptionsResponse,
  SalesYearOptionsResponse,
} from '../types/api'
import { SalesExtra, type Monthly } from './SalesExtra'
import './SalesDesk.css'

export type Source = 'ireks' | 'igsa' | 'clientes'
export type Target = { article: string; code: string; year: number }
export type Filters = {
  source: Source
  year: number
  month: number
  acumulado: boolean
  cliente_id: string
  producto_texto: string
  fabricante_id: string
  familia_id: string
  subfamilia_id: string
}
const months = 'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ')
const names = { ireks: 'IREKS', igsa: 'IGSA', clientes: 'Clientes' }
const prefix = '/sales/annual-summary/clientes'
type Consumer = Row &
  Record<
    | 'kg_prev'
    | 'kg_curr'
    | 'unidades_prev'
    | 'unidades_curr'
    | 'euros_prev'
    | 'euros_curr'
    | 'delta_euros'
    | 'delta_euros_pct',
    number
  >
function normalize(r: Consumer): Row {
  return {
    ...r,
    kilos_prev: r.kg_prev,
    kilos_curr: r.kg_curr,
    sc_prev: r.unidades_prev,
    sc_curr: r.unidades_curr,
    ventas_prev: r.euros_prev,
    ventas_curr: r.euros_curr,
    delta_ventas: r.delta_euros,
    delta_ventas_pct: r.delta_euros_pct,
  }
}
const keys = [
  'codigo',
  'nombre',
  'kilos_prev',
  'sc_prev',
  'ventas_prev',
  'kilos_curr',
  'sc_curr',
  'ventas_curr',
  'delta_kg',
  'delta_kg_pct',
  'delta_ventas',
  'delta_ventas_pct',
] as const
const idOf = (r: Row) => JSON.stringify([r.articulo_id, r.codigo, r.nombre])
const tone = (n: number) => (n < 0 ? 'minus' : n > 0 ? 'plus' : '')
const sign = (n: number) => (n > 0 ? '+' : '') + fmt(n)
function totals(rows: Row[]) {
  const sum = (key: keyof Row) => rows.reduce((n, r) => n + Number(r[key]), 0)
  const a = sum('kilos_prev'),
    b = sum('kilos_curr'),
    c = sum('ventas_prev'),
    d = sum('ventas_curr')
  return [
    a,
    sum('sc_prev'),
    c,
    b,
    sum('sc_curr'),
    d,
    b - a,
    a ? ((b - a) * 100) / a : 0,
    d - c,
    c ? ((d - c) * 100) / c : 0,
  ]
}
export function SalesPage({ openProduct }: { openProduct?: (target: Target) => void }) {
  const [source, setSource] = useState<Source>('ireks')
  return <Desk key={source} source={source} change={setSource} openProduct={openProduct} />
}
function Desk({
  source,
  change,
  openProduct,
}: {
  source: Source
  change: (key: Source) => void
  openProduct?: (target: Target) => void
}) {
  const [year, Y] = useState(0),
    [month, M] = useState(0),
    [acc, A] = useState(true),
    [client, C] = useState(''),
    [maker, F] = useState(''),
    [family, G] = useState(''),
    [sub, H] = useState(''),
    [text, T] = useState(''),
    [q, Q] = useState(''),
    [tick, refresh] = useState(0),
    [expanded, expand] = useState(false),
    [active, pick] = useState(''),
    [mode, show] = useState('item'),
    [sort, S] = useState({ i: 5, d: -1 }),
    [menu, setMenu] = useState<{ x: number; y: number; id: string }>()
  const popup = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!menu) return
    const dismiss = () => setMenu(undefined)
    const outside = (event: Event) => {
      if (!popup.current?.contains(event.target as Node)) dismiss()
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [menu])
  const table = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const handle = setTimeout(() => Q(text.trim()), 250)
    return () => clearTimeout(handle)
  }, [text])
  const customer = source === 'clientes',
    igsa = source === 'igsa',
    catalog = igsa ? 'igsa' : 'ireks'
  const years = useAsyncResource(
    () => (customer ? apiGet<SalesYearOptionsResponse>(prefix + '/years') : listSalesAnnualYears(catalog)),
    { items: [] },
    [tick],
  )
  const clients = useAsyncResource(
    () =>
      customer
        ? apiGet<SalesFilterOptionsResponse>(prefix + '/filters/clients')
        : igsa
          ? Promise.resolve({ items: [] })
          : listSalesAnnualClients(),
    { items: [] },
    [tick],
  )
  const makers = useAsyncResource(() => listSalesAnnualManufacturers(catalog), { items: [] }, [tick])
  const families = useAsyncResource(() => listSalesAnnualFamilies(catalog, maker), { items: [] }, [maker, tick])
  const subs = useAsyncResource(() => listSalesAnnualSubfamilies(catalog, family), { items: [] }, [family, tick])
  const y = year || years.data.items[0]?.year || 0
  const filters: Filters = {
    source,
    year: y,
    month,
    acumulado: !!month && acc,
    cliente_id: client,
    producto_texto: q,
    fabricante_id: maker,
    familia_id: family,
    subfamilia_id: sub,
  }
  const result = useAsyncResource(
    async () => {
      if (!y) return []
      if (customer) {
        const { items } = await apiGet<{ items: Consumer[] }>('/sales/workspace/clientes', {
          source,
          year: y,
          month,
          acumulado: acc ? 'true' : undefined,
          cliente_id: client,
          producto_texto: q,
          fabricante_id: maker,
          familia_id: family,
          subfamilia_id: sub,
        })
        return items.map(normalize)
      }
      return (
        await getSalesAnnualSummary({
          source: catalog,
          year: y,
          month,
          acumulado: !!month && acc,
          clienteId: client,
          productoTexto: q,
          fabricanteId: maker,
          familiaId: family,
          subfamiliaId: sub,
        })
      ).items
    },
    [] as Row[],
    [y, month, acc, client, q, maker, family, sub, tick],
  )
  const series = useAsyncResource(
    () =>
      !y || !result.data.length
        ? Promise.resolve([])
        : apiGet<Monthly[]>('/sales/workspace/monthly', {
            year: y,
            source,
            cliente_id: client,
            producto_texto: q,
            fabricante_id: maker,
            familia_id: family,
            subfamilia_id: sub,
          }),
    [] as Monthly[],
    [y, source, client, q, maker, family, sub, tick, !!result.data.length],
  )
  const error = [years, clients, makers, families, subs, result].find((r) => r.error)?.error
  const busy = result.loading || years.loading
  const rows =
    busy || error
      ? []
      : [...result.data].sort((a, b) => {
          const k = keys[sort.i],
            x = a[k],
            z = b[k]
          return (
            sort.d *
            (typeof x === 'number' && typeof z === 'number'
              ? x - z
              : String(x).localeCompare(String(z), 'es', { numeric: true }))
          )
        })
  const selected = rows.find((r) => idOf(r) === active) ?? rows[0],
    tot = totals(rows)
  const flags = useIgsaFlags(filters, tick, result.data, table)
  const selectedFlags = selected && flags.get(selected)
  const noIssues = !selectedFlags && !flags.error
  const headings = [
    'Cód.',
    'Producto',
    'Kg',
    customer ? 'Uds.' : 'S/C',
    'Ventas €',
    'Kg',
    customer ? 'Uds.' : 'S/C',
    'Ventas €',
    'Δ kg',
    'Δ kg %',
    'Δ €',
    'Δ € %',
  ]
  function open(r: Row) {
    if (r && (r.articulo_id || r.codigo)) openProduct?.({ article: r.articulo_id, code: r.codigo, year: y })
  }
  function choose(r: Row) {
    pick(idOf(r))
    show('item')
  }
  function opt(label: string, list: SalesFilterOptionsResponse, value: string, set: (v: string) => void) {
    return (
      <label>
        {label}
        <select value={value} onChange={(e) => set(e.target.value)}>
          <option value="">Todos</option>
          {list.items.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    )
  }
  function action(key: string, label: string, disabled = false) {
    return (
      <ActionButton action={key==='history'?'history':key==='issues'?'alert':key==='buyers'?'users':key==='item'?'report':key==='compare'?'compare':'search'}
        disabled={disabled}
        aria-pressed={mode === key}
        onClick={() => {
          show(key)
          setMenu(undefined)
        }}
      >
        {label}
      </ActionButton>
    )
  }
  function cell(n: number, i: number, r: Row) {
    return (
      <td key={i} {...flagCell(flags.get(r), i)} className={i >= 6 ? tone(n) : ''}>
        {i >= 6 ? sign(n) : fmt(n)}
        {i === 7 || i === 9 ? ' %' : ''}
      </td>
    )
  }
  useLayoutEffect(() => {
    const box = popup.current
    if (!box || !menu) return
    box.style.left = Math.max(6, Math.min(menu.x, window.innerWidth - box.offsetWidth - 6)) + 'px'
    box.style.top = Math.max(6, Math.min(menu.y, window.innerHeight - box.offsetHeight - 6)) + 'px'
    box.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [menu])
  const key = JSON.stringify([filters, tick])
  return (
    <section
      className="salesdesk"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setMenu(undefined)
      }}
      onClick={() => menu && setMenu(undefined)}
    >
      <nav className="ui-toolbar">
        <h2 className="sd-heading">Ventas</h2>
        {(Object.keys(names) as Source[]).map((k) => (
          <button key={k} aria-pressed={k === source} onClick={() => change(k)}>
            {names[k]}
          </button>
        ))}
        <small>{rows.length} productos</small>
        {igsa && (
          <>
            {action('compare', 'Comparativa')}
            {action('history', 'Historial')}
          </>
        )}
        <div className="spacer" />
        {source === 'ireks' && (
          <ActionButton action="analysis" customIcon data-action="analysis" disabled={!rows.length} onClick={() => show('analysis')}>
            <Sparkles />
            Análisis
          </ActionButton>
        )}
        <ActionButton action="excel" customIcon className="plus" disabled={!rows.length} onClick={() => show('excel')}>
          <FileSpreadsheet />
          Excel
        </ActionButton>
        <ActionButton action="tools" customIcon onClick={() => show('tools')}>
          <Wrench />
          Herramientas
        </ActionButton>
        <ActionButton action="refresh" customIcon data-action="refresh" aria-label="Actualizar ventas" onClick={() => refresh(tick + 1)}>
          <RefreshCw />
        </ActionButton>
      </nav>
      <div className="sd-fields">
        <label>
          Año
          <select value={y} onChange={(e) => Y(+e.target.value)}>
            {years.data.items.map((v) => (
              <option key={v.year}>{v.year}</option>
            ))}
          </select>
        </label>
        <label>
          Mes
          <select value={month} onChange={(e) => M(+e.target.value)}>
            <option value={0}>Todo el año</option>
            {months.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label>
          Periodo
          <select disabled={!month} value={+acc} onChange={(e) => A(!!+e.target.value)}>
            <option value={1}>Acumulado</option>
            <option value={0}>Mensual</option>
          </select>
        </label>
        {customer ? (
          <ClientFilter items={clients.data.items} value={client} select={C} />
        ) : (
          !igsa && opt('Cliente/Distribuidor', clients.data, client, C)
        )}
        <label>
          Producto
          <input
            type="search"
            placeholder="Código o descripción"
            value={text}
            onChange={(e) => T(e.target.value)}
          />
        </label>
        <ActionButton action="filter" customIcon aria-pressed={expanded} onClick={() => expand(!expanded)}>
          <SlidersHorizontal />
          Filtros{maker || family || sub ? ' •' : ''}
        </ActionButton>
      </div>
      {expanded && (
        <div className="sd-fields">
          {opt('Fabricante', makers.data, maker, (v) => {
            F(v)
            G('')
            H('')
          })}
          {opt('Familia', families.data, family, (v) => {
            G(v)
            H('')
          })}
          {opt('Subfamilia', subs.data, sub, H)}
          <ActionButton action="reset"
            onClick={() => {
              F('')
              G('')
              H('')
              T('')
              C('')
              M(0)
              Y(0)
              A(true)
            }}
          >
            Limpiar filtros
          </ActionButton>
        </div>
      )}
      <article className="sd-report ui-grid">
        <div className="sd-scroll" ref={table} onScroll={() => menu && setMenu(undefined)}>
          <table>
            <thead>
              <tr>
                <th colSpan={2}>Artículo</th>
                <th colSpan={3}>{y ? y - 1 : '—'}</th>
                <th colSpan={3}>{y || '—'}</th>
                <th colSpan={4}>Diferencias</th>
              </tr>
              <tr>
                {headings.map((h, i) => (
                  <th key={i} aria-sort={sort.i === i ? (sort.d === 1 ? 'ascending' : 'descending') : 'none'}>
                    <button onClick={() => S({ i, d: i === sort.i ? -sort.d : i < 2 ? 1 : -1 })}>
                      {h}
                      {i === sort.i ? (sort.d > 0 ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={idOf(r)}
                  data-product={igsa ? productKey(r) : undefined}
                  aria-selected={selected === r}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') open(r)
                    if (e.key === ' ') {
                      e.preventDefault()
                      choose(r)
                    }
                  }}
                  onClick={() => choose(r)}
                  onDoubleClick={() => open(r)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    choose(r)
                    setMenu({ x: e.clientX, y: e.clientY, id: idOf(r) })
                  }}
                >
                  <td {...flagCell(flags.get(r), -1)}>{r.codigo}</td>
                  <td title={r.nombre} {...flagCell(flags.get(r), -1, r.nombre)}>
                    {r.nombre}
                  </td>
                  {keys.slice(2).map((k, i) => cell(Number(r[k]), i, r))}
                </tr>
              ))}
            </tbody>
            {!!rows.length && (
              <AppTableTotals
                span={2}
                cells={tot.map((value, i) =>
                  i < 6 ? value : { value, kind: 'delta', unit: i === 7 || i === 9 ? '%' : '' },
                )}
              />
            )}
          </table>
          {!rows.length && (
            <p role="status">
              {error ? errorText(Error(error)) : busy ? 'Cargando ventas…' : 'Sin ventas para estos filtros.'}
            </p>
          )}
        </div>
        {igsa && (
          <footer>
            <span data-issue="document">Documento</span>
            <span data-issue="comparison">Comparativa</span>
            {flags.loading && <small role="status">Revisando…</small>}
            {flags.error && (
              <small className="minus" role="alert" title={flags.error}>
                Revisión incompleta · {flags.error}
              </small>
            )}
            <div className="spacer" />
            {action('detail', 'Detalle', !selected)}
            {action('issues', 'Incidencias', noIssues)}
          </footer>
        )}
        {menu && selected && menu.id === idOf(selected) && (
          <aside
            ref={popup}
            aria-label="Acciones del producto"
            style={{ left: menu.x, top: menu.y }}
            onBlur={(e) => {
              if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenu(undefined)
            }}
          >
            <strong>{selected.nombre}</strong>
            <ActionButton action="product" disabled={!openProduct} onClick={() => open(selected)}>
              Abrir ficha del producto
            </ActionButton>
            {action('buyers', 'Ver clientes compradores')}
            {action('item', 'Ver gráfico')}
            {igsa && (
              <>
                {action('issues', 'Ver incidencia', noIssues)}
                {action('detail', 'Detalle de ventas')}
              </>
            )}
          </aside>
        )}
      </article>
      <SalesExtra
        series={series}
        graphMode={show}
        key={
          key +
          (['item', 'total'].includes(mode) ? 'graph' : mode) +
          (['item', 'total'].includes(mode) ? '' : selected ? idOf(selected) : '')
        }
        mode={mode}
        filterLabels={[
          client && 'Cliente: ' + (clients.data.items.find((o) => o.id === client)?.name || client),
          q && 'Producto: ' + q,
          maker && 'Fabricante: ' + (makers.data.items.find((o) => o.id === maker)?.name || maker),
          family && 'Familia: ' + (families.data.items.find((o) => o.id === family)?.name || family),
          sub && 'Subfamilia: ' + (subs.data.items.find((o) => o.id === sub)?.name || sub),
        ]
          .filter(Boolean)
          .join(' · ')}
        filters={filters}
        row={selected}
        rows={rows}
        close={() => show('item')}
        refresh={() => refresh(tick + 1)}
      />
    </section>
  )
}

const foldClient = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
function ClientFilter({
  items,
  value,
  select,
}: SalesFilterOptionsResponse & { value: string; select: (id: string) => void }) {
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const current = items.find((item) => item.id === value)
  const term = foldClient(query ?? '')
  const matches = term
    ? items.filter((item) => foldClient(item.name).includes(term) || foldClient(item.code ?? '').includes(term))
    : [{ id: '', name: 'Todos', code: '' }, ...items]
  const open = query !== null
  function search(text: string) {
    setQuery(text)
    setActive(0)
  }
  function choose(id: string) {
    select(id)
    setQuery(null)
  }
  return (
    <div className="sd-client-filter">
      <label>
        Cliente
        <input
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="sd-client-options"
          aria-activedescendant={open && matches[active] ? 'sd-client-' + active : undefined}
          placeholder="Nombre o código"
          value={query ?? current?.name ?? ''}
          onFocus={(e) => e.target.select()}
          onClick={() => {
            if (!open) search('')
          }}
          onBlur={() => setQuery(null)}
          onChange={(e) => {
            search(e.target.value)
            if (!e.target.value) select('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              setQuery(null)
            }
            if (e.key === 'Enter' && open && matches[active]) {
              e.preventDefault()
              choose(matches[active].id)
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!open) {
                search('')
                return
              }
              const next = Math.max(0, Math.min(matches.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)))
              setActive(next)
              document.getElementById('sd-client-' + next)?.scrollIntoView?.({ block: 'nearest' })
            }
          }}
        />
      </label>
      {open && (
        <div role="listbox" id="sd-client-options" aria-label="Clientes">
          {matches.map((item, i) => (
            <div
              role="option"
              id={'sd-client-' + i}
              key={item.id}
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(item.id)}
            >
              {item.name} {item.code && <small>{item.code}</small>}
            </div>
          ))}
          {!matches.length && <div role="status">Sin coincidencias</div>}
        </div>
      )}
    </div>
  )
}
