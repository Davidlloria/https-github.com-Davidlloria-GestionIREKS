import { useState, useMemo, useRef, useLayoutEffect } from 'react'
import { Files, FileSpreadsheet, FileText, X, GitCompare, ScanSearch, AlertTriangle } from 'lucide-react'
import { apiPostForm } from '../api/http'
import { base } from './salesReport'
import { errorText, fmt } from './productData'
import './SalesReview.css'

type Location = { file: string; sheet?: string; row?: number; page?: number; item?: number }
type Qty = number | string | null
type Line = {
  source: string
  kind: string
  reference: string
  product: string
  description: string
  quantity: Qty
  lot: string
  location: Location
  issue_codes: string[]
}
type Balance = {
  kind: string
  product: string
  lot: string | null
  igsa: Qty
  ireks: Qty
  difference: Qty
  status: string
  locations: Location[]
}
type Review = {
  products: Balance[]
  lots: Balance[]
  issues: { code: string; message: string; location?: Location }[]
  lines: Line[]
  references: Record<string, string>
  product_names: Record<string, string>
}
const fields = ['workbook', 'venta', 'muestra', 'promocion']
const titles = ['Excel IGSA *', 'PDF ventas', 'PDF muestras', 'PDF promociones / S/C']
const months = 'Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre'.split(
  ' ',
)
const tabs = ['Productos', 'Lotes', 'Incidencias', 'Líneas']
const kinds: Record<string, string> = { venta: 'Venta', muestra: 'Muestra', promocion: 'S/C' }
const states: Record<string, string> = {
  correcto: '✓ Correcto',
  diferencia: 'Δ Diferencia',
  sin_correspondencia: 'Sin correspondencia',
  revisar_reparto: 'Revisar reparto',
  posible_duplicado: 'Posible duplicado',
  fuente_incompleta: 'Fuente incompleta',
  referencia_ambigua: 'Referencia ambigua',
}
const label = (s: string) => states[s] || s.replaceAll('_', ' ')
const quantity = (v: Qty) => (v == null ? '—' : fmt(Number(v)))
const unique = (values: string[]) => [...new Set(values.filter(Boolean))].join(', ') || '—'
const key = (r: Balance | Line, lot: boolean) => JSON.stringify([r.product, r.kind, lot ? r.lot : ''])
type Item = {
  cells: (string | number | null)[]
  status: string
  name: string
  detail: string[]
  balance?: Balance
  lines?: Line[]
}
function prepare(data: Review, files: Record<string, File>) {
  const names: Record<string, string> = {},
    fileNames = new Map<string, string>(),
    groups = new Map<string, Line[]>()
  for (const l of data.lines) {
    if (!names[l.product] || l.source === 'igsa') names[l.product] = l.description
    fileNames.set(l.location.file, files[l.source === 'igsa' ? 'workbook' : l.kind]?.name)
    for (const lot of [false, true]) {
      const k = key(l, lot),
        group = groups.get(k) ?? []
      group.push(l)
      groups.set(k, group)
    }
  }
  const name = (r: Line | Balance) => data.product_names[r.product] || names[r.product] || r.product
  const origin = (loc?: Location) =>
    loc
      ? [
          fileNames.get(loc.file) || (loc.sheet ? files.workbook.name : 'PDF'),
          loc.sheet,
          loc.row != null && 'fila ' + loc.row,
          loc.page != null && 'pág. ' + loc.page,
          loc.item != null && 'art. ' + loc.item,
        ]
          .filter(Boolean)
          .join(' · ')
      : '—'
  const lineInfo = (l: Line) =>
    [
      l.source.toUpperCase(),
      l.reference,
      l.lot && 'Lote ' + l.lot,
      quantity(l.quantity) + ' uds.',
      origin(l.location),
      l.issue_codes.map(label).join(', '),
    ]
      .filter(Boolean)
      .join(' · ')
  const balances = (rows: Balance[], lot: boolean): Item[] =>
    [...rows]
      .sort(
        (a, b) =>
          fields.indexOf(a.kind) - fields.indexOf(b.kind) ||
          name(a).localeCompare(name(b), 'es') ||
          a.product.localeCompare(b.product) ||
          String(a.lot).localeCompare(String(b.lot)),
      )
      .map((r) => {
        const lines = groups.get(key(r, lot)) ?? []
        const refs = (source: string) => unique(lines.filter((l) => l.source === source).map((l) => l.reference))
        const from = r.locations.map(origin)
        return {
          cells: [
            kinds[r.kind],
            name(r),
            refs('igsa'),
            ...(lot ? [r.lot || '—'] : []),
            r.igsa,
            r.ireks,
            r.difference,
            label(r.status),
            unique(from),
          ],
          status: r.status,
          name: name(r),
          balance: r,
          lines,
          detail: [
            [
              kinds[r.kind],
              name(r),
              r.lot && 'Lote ' + r.lot,
              label(r.status),
              'IGSA ' + quantity(r.igsa),
              'IREKS ' + quantity(r.ireks),
              'Δ ' + quantity(r.difference) + ' uds.',
            ]
              .filter(Boolean)
              .join(' · '),
            'Ref. IGSA ' +
              refs('igsa') +
              ' · Ref. catálogo IREKS ' +
              (data.references[r.product] || '—') +
              ' · Ref. PDF ' +
              refs('ireks'),
            ...new Set(from),
            ...lines.map(lineInfo),
          ],
        }
      })
  const issues: Item[] = data.issues.map((i) => ({
    cells: [label(i.code), i.message, origin(i.location)],
    status: i.code,
    name: label(i.code),
    detail: [i.message, origin(i.location)],
  }))
  const lines: Item[] = data.lines.map((l) => ({
    cells: [
      l.source.toUpperCase(),
      kinds[l.kind],
      name(l),
      l.reference,
      l.lot || '—',
      l.quantity,
      origin(l.location),
      l.issue_codes.map(label).join(', ') || '—',
    ],
    name: name(l),
    status: l.issue_codes[0] || '',
    detail: [lineInfo(l), l.description, 'Ref. catálogo IREKS · ' + (data.references[l.product] || '—')],
  }))
  return { sets: [balances(data.products, false), balances(data.lots, true), issues, lines], origin }
}
export function SalesReview({ year, month, back }: { year: number; month: number; back: () => void }) {
  const [y, Y] = useState(String(year || new Date().getFullYear())),
    [m, M] = useState(month || new Date().getMonth() + 1)
  const [files, F] = useState<Record<string, File>>({})
  const [data, D] = useState<Review>(),
    [busy, B] = useState(false),
    [error, E] = useState('')
  const [tab, T] = useState(0),
    [only, O] = useState(false),
    [picked, P] = useState<Item>(),
    [full, H] = useState(false)
  const [sort, S] = useState({ index: -1, dir: 1 })
  const [menu, U] = useState<{ x: number; y: number }>()
  const box = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = box.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const prepared = useMemo(() => data && prepare(data, files), [data, files])
  function reset() {
    D(undefined)
    P(undefined)
    H(false)
    E('')
    U(undefined)
  }
  function switchTab(i: number) {
    T(i)
    P(undefined)
    H(false)
    S({ index: -1, dir: 1 })
  }
  async function compare() {
    reset()
    B(true)
    const form = new FormData()
    for (const field of fields) if (files[field]) form.append(field, files[field])
    try {
      const result = await apiPostForm<Review>(base + 'review?year=' + y + '&month=' + m, form)
      D(result)
      switchTab(0)
    } catch (e) {
      E(errorText(e))
    } finally {
      B(false)
    }
  }
  const headers =
    tab === 2
      ? ['Incidencia', 'Detalle', 'Origen']
      : tab === 3
        ? ['Origen', 'Tipo', 'Producto', 'Ref.', 'Lote', 'Uds.', 'Ubicación', 'Avisos']
        : [
            'Tipo',
            'Producto',
            'Ref. IGSA',
            ...(tab === 1 ? ['Lote'] : []),
            'IGSA',
            'IREKS',
            'Δ uds.',
            'Estado',
            'Origen',
          ]
  const numeric = (i: number) => (tab < 2 ? i >= 3 + tab && i <= 5 + tab : tab === 3 && i === 5)
  const rows = (prepared?.sets[tab] ?? []).filter((r) => tab > 1 || !only || r.status !== 'correcto')
  if (sort.index >= 0)
    rows.sort((a, b) => {
      const x = a.cells[sort.index],
        z = b.cells[sort.index]
      if (x == null || z == null) return Number(x == null) - Number(z == null)
      return (
        sort.dir *
        (numeric(sort.index) ? Number(x) - Number(z) : String(x).localeCompare(String(z), 'es', { numeric: true }))
      )
    })
  const current = picked && rows.includes(picked) ? picked : rows[0]
  const warning = data?.issues.filter((i) => i.code.startsWith('periodo')) ?? []
  function side(source: string) {
    const lines = current.lines?.filter((l) => l.source === source) ?? []
    const r = current.balance!,
      excel = source === 'igsa'
    const locations = unique(lines.map((l) => prepared!.origin(l.location)))
    return (
      <div>
        <strong>
          {source.toUpperCase()} · {quantity(excel ? r.igsa : r.ireks)} uds.
        </strong>
        <span>
          {excel ? 'Ref. IGSA ' : 'Ref. PDF '}
          {unique(lines.map((l) => l.reference))}
          {!excel && ' · Catálogo ' + (data?.references[r.product] || '—')} · Lote{' '}
          {unique(lines.map((l) => l.lot))}
        </span>
        <span title={locations}>
          {lines.length
            ? locations
            : !excel && !files[r.kind]
              ? 'PDF sin seleccionar'
              : 'Sin línea de lote asociada'}
        </span>
      </div>
    )
  }
  return (
    <dialog
      ref={box}
      className="ig-review"
      aria-label="Revisión mensual de IGSA"
      onCancel={(e) => {
        e.preventDefault()
        if (menu) U(undefined)
        else if (full) H(false)
        else back()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={() => U(undefined)}
    >
      <div className="ir-title">
        <Files /> Revisión mensual · IGSA <small>Solo lectura</small>
        <button onClick={back}>
          <X />
          Cerrar
        </button>
      </div>
      <section>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void compare()
          }}
        >
          <div className="ir-bar">
            <strong>DOCUMENTOS</strong>
            <label>
              Año{' '}
              <input
                type="number"
                min="1900"
                max="9999"
                required
                value={y}
                disabled={busy}
                onChange={(e) => {
                  reset()
                  Y(e.target.value)
                }}
              />
            </label>
            <label>
              Mes{' '}
              <select
                value={m}
                disabled={busy}
                onChange={(e) => {
                  reset()
                  M(+e.target.value)
                }}
              >
                {months.map((v, i) => (
                  <option key={v} value={i + 1}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <button className="ir-main" disabled={!files.workbook || busy}>
              <GitCompare />
              {busy ? 'Comparando…' : 'Comparar documentos'}
            </button>
          </div>
          <div className="ir-files">
            {fields.map((field, i) => (
              <div key={field}>
                <label>
                  {i ? <FileText /> : <FileSpreadsheet />}
                  <span>
                    {titles[i]}
                    <b title={files[field]?.name}>
                      {files[field]?.name || (i ? 'Añadir PDF' : 'Seleccionar Excel')}
                    </b>
                  </span>
                  <input
                    type="file"
                    aria-label={titles[i]}
                    disabled={busy}
                    accept={i ? '.pdf' : '.xlsx,.xlsm'}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) {
                        reset()
                        F({ ...files, [field]: file })
                      }
                      e.target.value = ''
                    }}
                  />
                </label>
                {files[field] && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={'Quitar ' + titles[i]}
                    onClick={() => {
                      const next = { ...files }
                      delete next[field]
                      reset()
                      F(next)
                    }}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
          </div>
        </form>
        {error && <div role="alert">{error}</div>}
        {!!warning.length && (
          <div role="alert">
            <AlertTriangle />
            {warning[0].message} <button onClick={() => switchTab(2)}>Revisar periodo ({warning.length})</button>
          </div>
        )}
      </section>
      {!prepared ? (
        <div className="ir-empty" role="status">
          {busy
            ? 'Cotejando los documentos…'
            : 'Selecciona el Excel de IGSA y los PDF disponibles. Los PDF ausentes se indicarán en Incidencias.'}
        </div>
      ) : (
        <>
          <section className="ir-results">
            <div className="ir-tabs">
              {tabs.map((t, i) => (
                <button key={t} aria-pressed={tab === i} onClick={() => switchTab(i)}>
                  {t} · {prepared.sets[i].length}
                </button>
              ))}
              {tab < 2 && (
                <label>
                  <input
                    type="checkbox"
                    checked={only}
                    onChange={(e) => {
                      O(e.target.checked)
                      P(undefined)
                      H(false)
                    }}
                  />
                  Solo diferencias
                </label>
              )}
            </div>
            <div className="ir-list ui-grid" key={tab + String(only)}>
              <table aria-label={tabs[tab]}>
                <thead>
                  <tr>
                    {headers.map((h, i) => (
                      <th
                        key={h}
                        aria-sort={sort.index !== i ? 'none' : sort.dir === 1 ? 'ascending' : 'descending'}
                      >
                        <button onClick={() => S({ index: i, dir: sort.index === i ? -sort.dir : 1 })}>
                          {h}
                          {sort.index === i ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, j) => (
                    <tr
                      key={j}
                      tabIndex={0}
                      aria-selected={current === r}
                      onClick={() => {
                        P(r)
                        H(false)
                      }}
                      onDoubleClick={() => H(true)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          P(r)
                          H(true)
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        P(r)
                        U({
                          x: Math.max(4, Math.min(innerWidth - 211, e.clientX)),
                          y: Math.max(4, Math.min(innerHeight - 54, e.clientY)),
                        })
                      }}
                    >
                      {r.cells.map((v, i) => (
                        <td
                          key={i}
                          title={String(v ?? '—')}
                          data-state={
                            headers[i] === 'Estado' || headers[i] === 'Incidencia' || headers[i] === 'Avisos'
                              ? r.status
                              : undefined
                          }
                          className={numeric(i) ? 'ir-num' : ''}
                        >
                          {numeric(i) ? (headers[i] === 'Δ uds.' && Number(v) > 0 ? '+' : '') + quantity(v) : v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <div className="ir-empty">Sin registros para esta selección.</div>}
            </div>
            <div className="ir-count" role="status">
              {rows.length} registros · {months[m - 1]} {y}
              {tab < 2 && ' · ' + rows.filter((r) => r.status !== 'correcto').length + ' por revisar'}
            </div>
          </section>
          {current && (
            <section className="ir-source">
              <div className="ir-bar">
                <strong>ORIGEN · {current.name}</strong>
                <button onClick={() => H(!full)}>
                  <ScanSearch />
                  {full ? 'Reducir detalle' : 'Información completa'}
                </button>
              </div>
              {full || !current.balance ? (
                <div className="ir-info">
                  {(full ? current.detail : current.detail.slice(0, 1)).map((text, i) => (
                    <div key={i}>{text}</div>
                  ))}
                </div>
              ) : (
                <div className="ir-sides">
                  {side('igsa')}
                  {side('ireks')}
                </div>
              )}
            </section>
          )}
          {menu && (
            <button
              autoFocus
              className="ir-menu"
              style={{ left: menu.x, top: menu.y }}
              onBlur={() => U(undefined)}
              onClick={() => H(true)}
            >
              Información completa
            </button>
          )}
        </>
      )}
    </dialog>
  )
}
