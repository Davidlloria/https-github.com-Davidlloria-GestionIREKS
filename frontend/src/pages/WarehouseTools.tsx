import { AppButton } from '../components/AppButton'
import { useState, type ReactNode } from 'react'
import { apiGet, apiPost, apiPostForm, apiPatch } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan, useSession } from '../session'
import { FileField } from '../components/FileField'
import { AppTableTotals } from '../components/AppTableTotals'
import { root, match, keyOf, date, fmt, meta, type Ledger, type Row } from './warehouseData'
import { errorText } from './productData'

type Context = { scope: string; d: Ledger }
const query = (scope: string) => '?scope=' + encodeURIComponent(scope)
function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <div className="wh-overlay">
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close()
        }}
      >
        <h3 className="ui-head">
          {title}
          <AppButton action="close" onClick={close}>
            Cerrar
          </AppButton>
        </h3>
        {children}
      </section>
    </div>
  )
}
export function Manual({
  scope,
  d,
  mode,
  row,
  close,
  refresh,
}: Context & { mode: 'in' | 'out'; row?: Row; close: () => void; refresh: () => void }) {
  const m = meta(row?.doc || '')
  const [q, search] = useState(''),
    [article, pick] = useState(row?.article || ''),
    [lot, L] = useState(row?.lot || ''),
    [expiry, E] = useState(row?.expiry || ''),
    [units, U] = useState(String(row?.units ?? '')),
    [busy, B] = useState(false),
    [error, W] = useState('')
  const user = useSession()?.account.name
  const lots = d.stock.filter((x) => x.article === article)
  return (
    <Dialog
      title={(row ? 'Editar · ' : 'Nueva · ') + (mode === 'in' ? 'Entrada manual' : 'Salida manual')}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const values = Object.fromEntries(new FormData(e.currentTarget))
          const cantidad = Number(units.replace(',', '.'))
          if (!(cantidad > 0)) return W('Introduce una cantidad positiva.')
          if (!confirm('¿Guardar el movimiento de ' + fmt(cantidad) + ' uds.?')) return
          B(true)
          try {
            await (row ? apiPatch : apiPost)(root + 'manual' + (row ? '/' + row.id : '') + query(scope), {
              ...values,
              mode,
              cantidad,
              articulo_id: article,
              articulo_lote: lot,
              articulo_caducidad: expiry || null,
            })
            refresh()
            close()
          } catch (e) {
            W(errorText(e))
          } finally {
            B(false)
          }
        }}
      >
        <div className="wh-fields">
          <label>
            Buscar
            <input type="search" value={q} onChange={(e) => search(e.target.value)} />
          </label>
          <label>
            Producto
            <select
              required
              value={article}
              onChange={(e) => {
                pick(e.target.value)
                L('')
                E('')
              }}
            >
              <option value="">Selecciona…</option>
              {d.options
                .filter((x) => x[0] === article || match(x.join(' '), q))
                .map(([id, ref, name]) => (
                  <option key={id} value={id}>
                    {ref} · {name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Fecha
            <input type="date" required name="fecha_pedido" defaultValue={row?.day || d.today} />
          </label>
          <label>
            Existencias
            <select
              value=""
              onChange={(e) => {
                const x = lots[+e.target.value]
                L(x.lot)
                E(x.expiry || '')
              }}
            >
              <option value="" disabled>
                Seleccionar lote…
              </option>
              {lots.map((x, i) => (
                <option key={x.id} value={i}>
                  {x.lot || 'Sin lote'} · {date(x.expiry)} · {fmt(x.units)} uds.
                </option>
              ))}
            </select>
          </label>
          <label>
            Lote
            <input value={lot} onChange={(e) => L(e.target.value)} />
          </label>
          <label>
            Caducidad
            <input type="date" value={expiry} onChange={(e) => E(e.target.value)} />
          </label>
          <label>
            Motivo
            <input required name="motivo" defaultValue={m.MOT} />
          </label>
          <label>
            Usuario
            <input required name="usuario" defaultValue={m.USR || user} />
          </label>
          <label>
            Observaciones
            <input name="observacion" defaultValue={m.OBS} />
          </label>
          <label>
            Unidades
            <input inputMode="decimal" required value={units} onChange={(e) => U(e.target.value)} />
          </label>
        </div>
        <div className="wh-pad">
          {Array.from('789456123,0⌫').map((k) => (
            <button type="button" key={k} onClick={() => U(k === '⌫' ? units.slice(0, -1) : units + k)}>
              {k}
            </button>
          ))}
          <button type="button" onClick={() => U('')}>
            Borrar
          </button>
        </div>
        <footer className="wh-line">
          {error && <span role="alert">{error}</span>}
          <AppButton action="close" type="button" onClick={close} disabled={busy}>
            Cancelar
          </AppButton>
          <AppButton action="save" variant="primary" type="submit" disabled={busy}>
            Guardar
          </AppButton>
        </footer>
      </form>
    </Dialog>
  )
}
function Table({
  sortable,
  review,
  annual,
  headers,
  rows,
  select,
  index,
  totals,
}: {
  sortable?: boolean
  review?: boolean
  annual?: boolean
  headers: string[]
  rows: ReactNode[][]
  select?: (i: number) => void
  index?: number
  totals?: ReactNode
}) {
  const [sort, order] = useState<{ col: number; dir: number }>()
  const indexed = rows.map((line, i) => ({ line, i }))
  if (sort) {
    const value = (v: ReactNode) =>
      typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(v) ? v.split('/').reverse().join('-') : v
    indexed.sort((a, b) => {
      const x = value(a.line[sort.col]),
        y = value(b.line[sort.col])
      return (
        sort.dir *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true }))
      )
    })
  }
  return (
    <article className={annual ? 'ui-list wh-annual' : 'ui-list'}>
      <div className="wh-scroll">
        <table>
          <thead>
            <tr>
              {headers.map((h, col) => (
                <th
                  key={h}
                  aria-sort={sort?.col === col ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}
                >
                  {sortable ? (
                    <button onClick={() => order({ col, dir: sort?.col === col ? -sort.dir : 1 })}>
                      {h}
                      {sort?.col === col ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}
                    </button>
                  ) : (
                    h
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {indexed.map(({ line, i }) => (
              <tr
                data-pending={(review && line[7] === null) || undefined}
                key={i}
                aria-selected={i === index}
                onClick={() => select?.(i)}
              >
                {line.map((v, j) => (
                  <td
                    title={typeof v === 'string' ? v : undefined}
                    key={j}
                    className={typeof v === 'number' ? (review && v < 0 ? 'num negative' : 'num') : ''}
                  >
                    {typeof v === 'number' ? fmt(v) : (v ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {totals}
        </table>
        {!rows.length && <p>Sin registros.</p>}
      </div>
    </article>
  )
}
type RecordRow = Record<string, string | number | null>
function History({
  scope,
  save,
  busy,
}: {
  scope: string
  busy: boolean
  save: (id: string, filename: string) => void
}) {
  const [mode, choose] = useState('selected')
  const [filename, name] = useState('')
  const can = useCan()
  const history = useAsyncResource(() => apiGet<RecordRow[]>(root + 'history', { scope }), [], [scope])
  const [idx, set] = useState(0)
  const selected = String(history.data[idx]?.inventario_id || '')
  const detail = useAsyncResource(
    async () => (selected ? apiGet<RecordRow[]>(root + 'history', { scope, selected }) : []),
    [],
    [scope, selected],
  )
  return (
    <>
      {(history.error || detail.error) && <p role="alert">{history.error || detail.error}</p>}
      <Table
        headers={['Inventario', 'Fecha', 'Contador', 'Aprobador', 'Líneas', 'Ajustes', 'Estado']}
        rows={history.data.map((h) => [
          h.inventario_id,
          h.fecha_text,
          h.contador,
          h.aprobador,
          h.lineas,
          h.ajustes,
          h.estado,
        ])}
        index={idx}
        select={set}
      />
      <div className="wh-line">
        <b>Detalle de inventario</b>
        <select aria-label="Alcance de exportación" value={mode} onChange={(e) => choose(e.target.value)}>
          <option value="selected">Inventario seleccionado</option>
          <option value="all">Historial completo</option>
        </select>
        <input
          aria-label="Nombre del archivo Excel"
          placeholder="Nombre automático"
          value={filename}
          onChange={(e) => name(e.target.value)}
        />
        <AppButton
          action="excel"
          disabled={busy || !selected || !can('warehouse', 2)}
          onClick={() => save(mode === 'selected' ? selected : '', filename.trim())}
        >
          Exportar a Excel
        </AppButton>
      </div>
      <Table
        headers={['Ref.', 'Producto', 'Lote', 'Caduca', 'Teórico', 'Conteo', 'Δ uds.', 'Δ kg']}
        rows={detail.data
          .filter((h) => h.inventario_id === selected)
          .map((h) => [
            h.ref,
            h.nombre,
            h.lote,
            h.caduca_text,
            h.teorico_text,
            h.conteo_text,
            h.diferencia_text,
            h.kg_ajuste_text,
          ])}
      />
    </>
  )
}
type Imported = { article: string; lot: string; expiry: string; count: number }
export function Inventory({
  scope,
  d,
  mark,
  refresh,
}: Context & { mark: (v: boolean) => void; refresh: () => void }) {
  const can = useCan(),
    edit = !!scope && can('warehouse', 2),
    user = useSession()?.account.name
  const [page, P] = useState(0),
    [q, Q] = useState(''),
    [cutoff, C] = useState(d.today),
    [review, R] = useState<RecordRow[]>([])
  const [counts, set] = useState<Record<string, string>>({}),
    [ready, A] = useState(false),
    [counter, B] = useState(user || ''),
    [approver, H] = useState('')
  const [message, W] = useState(''),
    [busy, L] = useState(false)
  function update(next: typeof counts) {
    set(next)
    mark(Object.values(next).some((v) => v !== ''))
    A(false)
    W('')
  }
  async function run(fn: () => Promise<void>) {
    L(true)
    W('')
    try {
      await fn()
    } catch (e) {
      W(errorText(e))
    } finally {
      L(false)
    }
  }
  const save = (id: string, filename?: string) =>
    run(async () =>
      W(
        (await apiPost<string>(
          root +
            'excel' +
            query(scope) +
            '&selected=' +
            encodeURIComponent(id) +
            (filename === undefined ? '' : '&history=true&filename=' + encodeURIComponent(filename)),
        )) || 'Exportación cancelada',
      ),
    )
  const lines = d.stock.map((x) => ({ ...x, key: keyOf(x), p: d.products[x.article] }))
  const entered = lines.filter((x) => counts[x.key])
  const rows = entered.map((x) => ({
    article: x.article,
    lot: x.lot,
    expiry: x.expiry,
    expected: x.units,
    count: Number(counts[x.key].replace(',', '.')),
  }))
  function submit() {
    if (ready && !confirm('¿Registrar los ajustes del inventario? Se modificará el stock.')) return
    void run(async () => {
      if (rows.some((x) => !Number.isFinite(x.count) || x.count < 0)) throw Error('Comprueba las cantidades.')
      const body = { rows, counter, approver }
      if (ready) {
        const result = await apiPost<string>(root + 'adjustments' + query(scope), body)
        refresh()
        alert(result)
      } else {
        const result = await apiPost<unknown[]>(root + 'prepare' + query(scope), body)
        A(true)
        Q('')
        W(result.length + ' ajustes por confirmar.')
      }
    })
  }
  function read(file: File) {
    const form = new FormData()
    form.set('file', file)
    void run(async () => {
      if (page === 2) {
        R([])
        R(await apiPostForm<RecordRow[]>(root + 'read' + query(scope) + '&cutoff=' + cutoff, form))
        return
      }
      const imported = await apiPostForm<Imported[]>(root + 'read' + query(scope), form)
      const next: typeof counts = {}
      for (const v of imported) {
        const found = lines.filter(
          (x) =>
            x.article === v.article &&
            x.lot === v.lot &&
            (!v.expiry || x.expiry === v.expiry || date(x.expiry) === v.expiry),
        )
        if (found.length !== 1 || found[0].key in next)
          throw Error('Lote desconocido o repetido · ' + v.article + ' · ' + v.lot)
        next[found[0].key] = String(v.count)
      }
      if (!entered.length || confirm('¿Sustituir los conteos actuales?')) {
        update(next)
        W(imported.length + ' conteos cargados.')
      }
    })
  }
  return (
    <>
      <div className="wh-line wh-inventory">
        {['Conteo', 'Historial', 'Revisión histórica'].map((title, i) => (
          <AppButton
            action={(['count', 'history', 'review'] as const)[i]}
            key={title}
            disabled={busy}
            aria-pressed={i === page}
            onClick={() => {
              P(i)
              Q('')
              W('')
            }}
          >
            {title}
          </AppButton>
        ))}
        {page !== 1 && (
          <input
            type="search"
            placeholder="Buscar en inventario"
            disabled={ready && page === 0}
            value={q}
            onChange={(e) => Q(e.target.value)}
          />
        )}
        {page === 0 && (
          <AppButton action="excel" disabled={!edit || busy} onClick={() => save('')}>
            Plantilla Excel
          </AppButton>
        )}
        {page === 2 && (
          <label>
            Fecha de corte
            <input
              type="date"
              value={cutoff}
              disabled={busy}
              onChange={(e) => {
                C(e.target.value)
                R([])
              }}
            />
          </label>
        )}
        {page !== 1 && (
          <FileField
            label={page ? 'Revisar inventario' : 'Importar conteo'}
            accept=".xlsx,.xlsm"
            disabled={!edit || busy || (page === 2 && !cutoff)}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) read(file)
            }}
          />
        )}
      </div>
      {!scope && <p>Selecciona un almacén para trabajar con un inventario.</p>}
      {(message || busy) && <p role="status">{busy ? 'Procesando…' : message}</p>}
      {page === 1 ? (
        <History scope={scope} save={save} busy={busy} />
      ) : page === 2 ? (
        <>
          <div className="wh-line wh-review" role="status">
            <b>Cierre {date(cutoff)}</b>
            <span>{review.length} líneas</span>
            <span>
              {review.filter((x) => x.delta !== null && Math.abs(Number(x.delta)) > 1e-6).length} diferencias
            </span>
            <span>{review.filter((x) => x.delta === null).length} pendientes o excluidas</span>
            <span>Solo lectura · Δ = físico − teórico</span>
          </div>
          <Table
            review
            headers={[
              'Fila',
              'Ref.',
              'Producto',
              'Lote',
              'Caduca',
              'Teórico',
              'Físico',
              'Δ uds.',
              'Δ kg',
              'Revisión',
              'Notas',
              'Origen',
            ]}
            rows={review
              .filter((x) => match(Object.values(x).join(' '), q))
              .map((x) => [
                String(x.row ?? '—'),
                x.code,
                x.name,
                x.lot,
                x.expiry,
                x.theoretical,
                x.count,
                x.delta,
                x.kg,
                x.status,
                x.notes,
                x.row == null ? 'Almacén' : 'INVENTARIO',
              ])}
          />
        </>
      ) : (
        <>
          <Table
            headers={['Ref.', 'Producto', 'Lote', 'Caduca', 'Teórico', 'Conteo', 'Δ uds.', 'Δ kg']}
            rows={lines
              .filter((x) =>
                ready
                  ? counts[x.key] && Number(counts[x.key].replace(',', '.')) !== x.units
                  : match([x.p?.ref, x.p?.name, x.lot].join(' '), q),
              )
              .map((x) => {
                const delta = counts[x.key] ? Number(counts[x.key].replace(',', '.')) - x.units : null
                return [
                  x.p?.ref,
                  x.p?.name,
                  x.lot,
                  date(x.expiry),
                  x.units,
                  <input
                    key={x.key}
                    disabled={!edit || ready || busy}
                    inputMode="decimal"
                    aria-label={'Conteo ' + x.p?.name + ' ' + x.lot}
                    value={counts[x.key] || ''}
                    onChange={(e) => {
                      if (/^\d*([.,]\d{0,2})?$/.test(e.target.value))
                        update({ ...counts, [x.key]: e.target.value })
                    }}
                  />,
                  ...[1, x.p?.weight || 0].map((w) =>
                    delta === null ? (
                      '—'
                    ) : (
                      <b className={delta < 0 ? 'negative' : 'positive'}>{fmt(delta * w)}</b>
                    ),
                  ),
                ]
              })}
          />
          <footer className="wh-line">
            <strong>{entered.length} recuentos</strong>
            <label>
              Contador
              <input value={counter} onChange={(e) => B(e.target.value)} />
            </label>
            <label>
              Aprobador
              <input value={approver} onChange={(e) => H(e.target.value)} />
            </label>
            {ready && (
              <AppButton
                action="review"
                disabled={busy}
                onClick={() => {
                  A(false)
                  W('')
                }}
              >
                Revisar conteo
              </AppButton>
            )}
            <AppButton
              action="save"
              variant="primary"

              disabled={
                !edit ||
                !entered.length ||
                busy ||
                (ready && (!can('warehouse', 4) || !counter.trim() || !approver.trim()))
              }
              onClick={submit}
            >
              {ready ? 'Aplicar ajustes' : 'Preparar ajustes'}
            </AppButton>
          </footer>
        </>
      )}
    </>
  )
}
type Annual = {
  articulo_id: string
  referencia: string
  descripcion: string
  monthly_quantities: number[]
  total_quantity: number
  total_kg: number
  order_count: number
  last_order_date: string | null
}
export function Monthly({
  scope,
  d,
  close,
  locationName,
}: Context & { locationName: string; close: () => void }) {
  const [year, Y] = useState(0),
    [q, Q] = useState(''),
    [article, S] = useState(''),
    [filters, F] = useState<Record<string, string>>({})
  const report = useAsyncResource(
    () => apiGet<{ year: number; years: number[]; rows: Annual[] }>(root + 'monthly', { scope, year }),
    { year: 0, years: [], rows: [] },
    [scope, year],
  )
  const details = useAsyncResource(
    async () => (article ? apiGet<RecordRow[]>(root + 'monthly', { scope, article }) : []),
    [],
    [scope, article],
  )
  const list = report.data.rows.filter(
    (r) =>
      match(r.referencia + ' ' + r.descripcion, q) &&
      Object.entries(filters).every(
        ([k, v]) => !v || d.products[r.articulo_id]?.[k as 'maker' | 'family' | 'sub'] === v,
      ),
  )
  const values = list.map((x) => [...x.monthly_quantities, x.total_quantity, x.total_kg])
  return (
    <Dialog title={'Resumen mensual de recepciones · ' + locationName + ' · Unidades'} close={close}>
      <div className="wh-line">
        <select aria-label="Año" value={year || report.data.year} onChange={(e) => Y(+e.target.value)}>
          {report.data.years.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <input placeholder="Referencia o producto" value={q} onChange={(e) => Q(e.target.value)} />
        {(['maker', 'family', 'sub'] as const).map((k, i) => (
          <select key={k} onChange={(e) => F({ ...filters, [k]: e.target.value })}>
            <option value="">{['Fabricante', 'Familia', 'Subfamilia'][i]}</option>
            {[
              ...new Set(
                Object.values(d.products)
                  .map((x) => x[k])
                  .filter(Boolean),
              ),
            ]
              .sort()
              .map((v) => (
                <option key={v}>{v}</option>
              ))}
          </select>
        ))}
      </div>
      {(report.error || details.error) && <p role="alert">{report.error || details.error}</p>}
      <Table
        annual
        sortable
        headers={[
          'Ref.',
          'Producto',
          ...'Ene Feb Mar Abr May Jun Jul Ago Sep Oct Nov Dic'.split(' '),
          'Total',
          'Kg',
          'Ped.',
          'Último',
        ]}
        rows={list.map((x, i) => [
          x.referencia,
          x.descripcion,
          ...values[i],
          String(x.order_count),
          date(x.last_order_date),
        ])}
        index={list.findIndex((x) => x.articulo_id === article)}
        select={(i) => S(list[i].articulo_id)}
        totals={
          <AppTableTotals
            span={2}
            label={'TOTAL · ' + list.length + ' productos'}
            cells={[
              ...Array.from({ length: 14 }, (_, j) => values.reduce((acc, x) => acc + x[j], 0)),
              list.reduce((sum, r) => sum + r.order_count, 0),
              null,
            ]}
          />
        }
      />
      {list.some((x) => x.articulo_id === article) && (
        <>
          <div className="wh-line">
            <b>Histórico completo · {list.find((x) => x.articulo_id === article)?.descripcion}</b>
            <AppButton action="hide" onClick={() => S('')}>
              Ocultar detalle
            </AppButton>
          </div>
          <Table
            sortable
            headers={['Pedido', 'Albarán', 'Fecha', 'Uds.', 'Kg']}
            rows={
              details.loading
                ? []
                : details.data.map((x) => [
                    x.pedido_numero,
                    x.pedido_albaran_numero,
                    date(String(x.fecha || '')),
                    x.quantity,
                    x.kg,
                  ])
            }
          />
        </>
      )}
    </Dialog>
  )
}
