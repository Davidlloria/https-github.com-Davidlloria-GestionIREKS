import { AppButton } from '../components/AppButton'
import { useState, useMemo, useEffect } from 'react'
import {
  Warehouse,
  Boxes,
  ArrowDownToLine,
  ArrowUpFromLine,
  ClipboardCheck,
  CalendarClock,
} from 'lucide-react'
import { apiGet, apiPut, apiDelete } from '../api/http'
import { useCan } from '../session'
import { useAsyncResource } from '../features/useAsyncResource'
import { AppTableTotals } from '../components/AppTableTotals'
import { errorText } from './productData'
import {
  root,
  states,
  describe,
  date,
  fmt,
  match,
  type Origin,
  type Location,
  type Ledger,
  type Row,
} from './warehouseData'
import { Manual, Inventory, Monthly } from './WarehouseTools'
import './WarehousePage.css'

const tabs = ['Stock', 'Entradas', 'Salidas', 'Inventarios', 'Caducidades']
const icons = [Boxes, ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, CalendarClock]
const labels = {
  ref: 'Ref.',
  name: 'Producto',
  lot: 'Lote',
  expiry: 'Caduca',
  days: 'Días',
  units: 'Uds.',
  kg: 'Kg',
  day: 'Fecha',
  status: 'Estado',
  doc: 'Albarán',
  order: 'Pedido',
  concept: 'Concepto',
}
type Col = keyof typeof labels
const columns: Col[][] = [
  ['ref', 'name', 'lot', 'expiry', 'days', 'units', 'kg', 'day', 'status'],
  ['day', 'ref', 'name', 'units', 'kg', 'lot', 'expiry', 'doc'],
  ['day', 'ref', 'name', 'units', 'kg', 'lot', 'concept'],
  [],
  ['order', 'doc', 'day', 'ref', 'name', 'units', 'kg', 'lot', 'expiry'],
]
type Props = { onDirty?: (dirty: boolean) => void; openProduct?: (item: Origin) => void }
function Select({
  title,
  items,
  value,
  set,
}: {
  title: string
  items: string[]
  value: string
  set: (x: string) => void
}) {
  return (
    <select aria-label={title} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">{title}</option>
      {items.map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  )
}
export function WarehousePage({ openProduct, onDirty }: Props) {
  const [version, refresh] = useState(0)
  const locations = useAsyncResource(() => apiGet<Location[]>(root + 'locations'), [], [version])
  const [chosen, pick] = useState<string>()
  const scope = chosen ?? locations.data.find((w) => w.name.trim().toUpperCase() === 'IGSA')?.id ?? ''
  const [tab, change] = useState(0),
    [dirty, setDirty] = useState(false)
  function mark(value: boolean) {
    setDirty(value)
    onDirty?.(value)
  }
  const locationName = locations.data.find((x) => x.id === scope)?.name || 'Todos'
  const [report, setReport] = useState(false)
  const [tick, reload] = useState(0)
  const request = useAsyncResource(
    async () =>
      locations.data.length ? { scope, data: await apiGet<Ledger>(root + 'ledger', { scope }) } : null,
    null,
    [locations.data, scope, tick],
  )
  const d = request.data?.scope === scope ? request.data.data : null
  const ok = () => !dirty || confirm('Se perderán los conteos sin aplicar. ¿Continuar?')
  return (
    <section className="wh ui-grid">
      <div className="ui-toolbar">
        <h2>
          <Warehouse />
          Almacén
        </h2>
        <select
          aria-label="Almacén"
          value={scope}
          onChange={(e) => {
            if (ok()) {
              mark(false)
              pick(e.target.value)
            }
          }}
        >
          <option value="">Todos</option>
          {locations.data.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <AppButton action="report" onClick={() => setReport(true)} disabled={!d}>
          Informes
        </AppButton>
        <AppButton
          action="refresh"

          onClick={() => {
            if (ok()) {
              mark(false)
              refresh(version + 1)
              reload(tick + 1)
            }
          }}
        >
          Refrescar
        </AppButton>
        {(request.loading || locations.loading) && <span>Actualizando…</span>}
      </div>
      <div className="wh-body">
        <div className="ui-tabs">
          {tabs.map((t, i) => {
            const Icon = icons[i]
            return (
              <button
                key={t}
                aria-pressed={tab === i}
                onClick={() => {
                  if (i !== tab && ok()) {
                    mark(false)
                    change(i)
                  }
                }}
              >
                <Icon />
                {t}
              </button>
            )
          })}
        </div>
        {(request.error || locations.error) && <p role="alert">{request.error || locations.error}</p>}
        {!locations.loading && !locations.error && !locations.data.length && (
          <p>Sin almacenes disponibles.</p>
        )}
        {d &&
          (tab === 3 ? (
            <Inventory
              key={scope + ':' + tick}
              d={d}
              scope={scope}
              mark={mark}
              refresh={() => {
                mark(false)
                reload(tick + 1)
              }}
            />
          ) : (
            <List
              key={scope + ':' + tab}
              d={d}
              scope={scope}
              tab={tab}
              refresh={() => reload(tick + 1)}
              openProduct={openProduct}
            />
          ))}
        {report && d && (
          <Monthly locationName={locationName} scope={scope} d={d} close={() => setReport(false)} />
        )}
      </div>
    </section>
  )
}
function List({
  d,
  scope,
  tab,
  refresh,
  openProduct,
}: Props & { d: Ledger; scope: string; tab: number; refresh: () => void }) {
  const can = useCan(),
    moves = tab === 1 || tab === 2,
    expiry = tab === 4
  const [q, search] = useState(''),
    [risk, status] = useState(''),
    [minimum, min] = useState(String(d.minimum)),
    [days, near] = useState(30)
  const [year, setYear] = useState(moves ? d.today.slice(0, 4) : ''),
    [first, setFirst] = useState(1),
    [last, setLast] = useState(12)
  const [saved, setSaved] = useState(d.minimum)
  const [from, start] = useState(''),
    [to, end] = useState(''),
    [more, expand] = useState(false)
  const [maker, M] = useState(''),
    [family, F] = useState(''),
    [sub, S] = useState('')
  const [id, pick] = useState<number>(),
    [sort, order] = useState<{ col: Col; sign: number }>()
  const [modal, show] = useState<'new' | Row>(),
    [error, warn] = useState(''),
    [busy, lock] = useState(false)
  const [menu, position] = useState<{ x: number; y: number }>()
  useEffect(() => {
    if (!menu) return
    const close = () => position(undefined)
    window.addEventListener('click', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', close)
    }
  }, [menu])
  const options = (k: 'maker' | 'family' | 'sub') =>
    [
      ...new Set(
        Object.values(d.products)
          .map((p) => p[k])
          .filter(Boolean),
      ),
    ].sort()
  const rows = useMemo(() => {
    const list = (moves ? d.moves : d.stock)
      .filter((m) => !moves || (tab === 1 ? m.units > 0 : m.units < 0))
      .map((m) => describe(m, d, +minimum))
      .filter((r) => {
        const day = expiry ? r.expiry : r.day
        return (
          match([r.ref, r.name, r.lot, r.article, r.doc, r.order].join(' '), q) &&
          (!maker || r.maker === maker) &&
          (!family || r.family === family) &&
          (!sub || r.sub === sub) &&
          (!year || day?.slice(0, 4) === year) &&
          (!moves ||
            (Number(day?.slice(5, 7)) >= Math.min(first, last) &&
              Number(day?.slice(5, 7)) <= Math.max(first, last))) &&
          (!from || (day && day >= from)) &&
          (!to || (day && day <= to)) &&
          (expiry
            ? r.days !== null &&
              (risk === 'Todas' ||
                (r.days <= days &&
                  (!risk || (risk === 'Caducados' && r.days < 0) || (risk === 'Próximos' && r.days >= 0))))
            : !risk || risk === r.status)
        )
      })
    if (sort) {
      const { col, sign } = sort
      list.sort((a, b) => {
        const x = a[col],
          y = b[col]
        return (
          sign *
          (typeof x === 'number' && typeof y === 'number'
            ? x - y
            : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true }))
        )
      })
    } else if (!moves)
      list.sort(
        (a, b) =>
          (expiry ? 0 : states.indexOf(a.status) - states.indexOf(b.status)) ||
          (a.days ?? Infinity) - (b.days ?? Infinity) ||
          a.name.localeCompare(b.name),
      )
    return list
  }, [d, moves, tab, minimum, expiry, q, maker, family, sub, year, first, last, from, to, days, risk, sort])
  const r = rows.find((x) => x.id === id) ?? rows[0]
  const open = (x: Row) =>
    openProduct?.({
      article: x.article,
      code: x.ref,
      stockLocation: x.warehouse_id || scope || undefined,
      year: Number(d.today.slice(0, 4)),
    })
  async function run(fn: () => Promise<void>) {
    lock(true)
    warn('')
    try {
      await fn()
    } catch (e) {
      warn(errorText(e))
    } finally {
      lock(false)
    }
  }
  function reverse() {
    if (
      r?.manual &&
      confirm(
        '¿Anular el movimiento manual de ' +
          r.name +
          ' · ' +
          fmt(r.units) +
          ' uds.? Se registrará el movimiento inverso.',
      )
    )
      void run(async () => {
        await apiDelete(root + 'manual/' + r.id + '?scope=' + encodeURIComponent(scope))
        refresh()
      })
  }
  const actions = (
    <>
      <AppButton action="product" disabled={!r || !openProduct} onClick={() => open(r)}>
        Abrir producto
      </AppButton>
      {moves && (
        <>
          <AppButton
            action="create"
            disabled={!scope || !can('warehouse', 2) || busy}
            onClick={() => show('new')}
          >
            Nueva manual
          </AppButton>
          <AppButton
            action="edit"
            disabled={!scope || !r?.manual || !can('warehouse', 4) || busy}
            onClick={() => show(r)}
          >
            Editar manual
          </AppButton>
          <AppButton
            action="reverse"
            disabled={!scope || !r?.manual || !can('warehouse', 8) || busy}
            onClick={reverse}
          >
            Anular manual
          </AppButton>
        </>
      )}
    </>
  )
  const cols = columns[tab]
  return (
    <>
      <div className="wh-line wh-filters">
        <input
          type="search"
          placeholder="Referencia, producto o lote"
          aria-label="Buscar producto"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        {moves && (
          <>
            <Select
              title="Todos los años"
              value={year}
              set={setYear}
              items={[
                ...new Set([d.today.slice(0, 4), ...d.moves.map((x) => x.day?.slice(0, 4)).filter(Boolean)]),
              ]
                .sort()
                .reverse()}
            />
            {['Desde', 'Hasta'].map((label, i) => (
              <select
                key={label}
                aria-label={'Mes ' + label.toLowerCase()}
                value={i ? last : first}
                onChange={(e) => (i ? setLast : setFirst)(+e.target.value)}
              >
                {'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' ').map((v, j) => (
                  <option key={v} value={j + 1}>
                    {label} · {v}
                  </option>
                ))}
              </select>
            ))}
          </>
        )}
        {!moves && (
          <Select
            title={expiry ? 'Caducados y próximos' : 'Todos los estados'}
            items={expiry ? ['Caducados', 'Próximos', 'Todas'] : states}
            value={risk}
            set={status}
          />
        )}
        {!tab && (
          <label>
            Mínimo uds.{' '}
            <input
              type="number"
              min={0}
              max={999999}
              step={0.01}
              value={minimum}
              disabled={!can('warehouse', 4)}
              onChange={(e) => min(e.target.value)}
              onBlur={(e) => {
                if (!minimum || !e.target.validity.valid) {
                  min(String(saved))
                  return
                }
                if (+minimum === saved) return
                void run(async () => {
                  try {
                    await apiPut(root + 'minimum', { units: +minimum })
                    setSaved(+minimum)
                    refresh()
                  } catch (e) {
                    min(String(saved))
                    throw e
                  }
                })
              }}
            />
          </label>
        )}
        {expiry && (
          <select aria-label="Aviso de caducidad" value={days} onChange={(e) => near(+e.target.value)}>
            {[7, 15, 30, 45, 60, 90, 120].map((v) => (
              <option key={v} value={v}>
                {v} días
              </option>
            ))}
          </select>
        )}
        <AppButton action="filter" onClick={() => expand(!more)} aria-pressed={more}>
          Filtros
        </AppButton>
        {actions}
      </div>

      {more && (
        <div className="wh-line">
          <Select title="Fabricante" items={options('maker')} value={maker} set={M} />
          <Select title="Familia" items={options('family')} value={family} set={F} />
          <Select title="Subfamilia" items={options('sub')} value={sub} set={S} />
          {tab !== 0 && (
            <>
              <label>
                Desde
                <input type="date" value={from} onChange={(e) => start(e.target.value)} />
              </label>
              <label>
                Hasta
                <input type="date" value={to} onChange={(e) => end(e.target.value)} />
              </label>
            </>
          )}
          <AppButton
            action="reset"
            onClick={() => {
              M('')
              F('')
              S('')
              setYear(moves ? d.today.slice(0, 4) : '')
              setFirst(1)
              setLast(12)
              start('')
              end('')
              search('')
              status('')
              near(30)
              order(undefined)
            }}
          >
            Restablecer
          </AppButton>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <article className="ui-list">
        <h3 className="ui-head ui-list-title" data-section={tab}>
          {tabs[tab]}
          <small>
            {rows.length} {moves ? 'líneas' : 'lotes'}
            {!moves && <> · {fmt(rows.reduce((n, x) => n + x.kg, 0))} kg</>}
            {tab === 0 && <> · {rows.filter((x) => x.status !== states[3]).length} en riesgo</>}
            {expiry && (
              <>
                {' '}
                · {rows.filter((x) => x.days !== null && x.days < 0).length} caducados ·{' '}
                {rows.filter((x) => x.days !== null && x.days >= 0 && x.days <= days).length} próximos
              </>
            )}
          </small>
        </h3>
        <div className="wh-scroll" onScroll={() => position(undefined)}>
          <table>
            <thead>
              <tr>
                {cols.map((k) => (
                  <th key={k}>
                    <button onClick={() => order({ col: k, sign: sort?.col === k ? -sort.sign : 1 })}>
                      {k === 'day' && !tab ? 'Últ. mov.' : labels[k]}
                      {sort?.col === k ? (sort.sign === 1 ? ' ▲' : ' ▼') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr
                  key={x.id}
                  aria-selected={r === x}
                  onClick={() => pick(x.id)}
                  onDoubleClick={() => open(x)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    pick(x.id)
                    position({
                      x: Math.min(e.clientX, innerWidth - 205),
                      y: Math.min(e.clientY, innerHeight - 190),
                    })
                  }}
                >
                  {cols.map((k) => (
                    <td
                      key={k}
                      data-state={k === 'status' ? x.status : undefined}
                      className={typeof x[k] === 'number' ? 'num' : ''}
                    >
                      {k === 'name' ? (
                        <button onClick={() => pick(x.id)}>{x.name}</button>
                      ) : k === 'units' || k === 'kg' ? (
                        fmt(tab === 2 ? -x[k] : x[k])
                      ) : k === 'day' || k === 'expiry' ? (
                        date(x[k])
                      ) : k === 'doc' && x.doc.startsWith('MANUAL-') ? (
                        x.concept
                      ) : (
                        (x[k] ?? '—')
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <AppTableTotals
              span={2}
              cells={cols
                .slice(2)
                .map((k) => (k === 'units' || k === 'kg' ? rows.reduce((n, x) => n + x[k], 0) : null))}
            />
          </table>
          {!rows.length && <p>Sin resultados para estos filtros.</p>}
        </div>
      </article>
      {r && (
        <footer className="wh-line">
          <strong>{r.name}</strong>
          <span>Lote {r.lot || '—'}</span>
          <span>Caduca {date(r.expiry)}</span>
          <b>{fmt(r.units)} uds.</b>
          <b>{fmt(r.kg)} kg</b>
          {!moves && <b data-state={r.status}>{r.status}</b>}
          {moves && (
            <span>
              {r.reversed ? 'Anulado' : r.manual ? 'Manual' : 'Documento'} · {r.concept}
            </span>
          )}
        </footer>
      )}
      {menu && (
        <div className="ui-menu wh-menu" style={{ left: menu.x, top: menu.y }}>
          {actions}
        </div>
      )}
      {modal && (
        <Manual
          d={d}
          scope={scope}
          mode={tab === 1 ? 'in' : 'out'}
          row={modal === 'new' ? undefined : modal}
          close={() => show(undefined)}
          refresh={refresh}
        />
      )}
    </>
  )
}
