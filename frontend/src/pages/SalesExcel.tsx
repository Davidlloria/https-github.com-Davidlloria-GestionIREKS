import { ActionButton } from '../components/AppButton'
import { useState, useRef, useEffect } from 'react'
import { FileSpreadsheet, FolderOpen, Settings2, RefreshCw, Table2 } from 'lucide-react'
import type { SalesAnnualSummaryRow as Row } from '../types/api'
import { apiPost } from '../api/http'
import { errorText, fmt } from './productData'
import { base } from './salesReport'
import type { Filters } from './SalesPage'
import './SalesExcel.css'

type Entry = { kind: 'item' | 'group' | 'subtotal' | 'total'; level: number; cells: (string | number)[] }
type Preview = {
  token: string
  folder: string
  title: string
  subtitle: string
  headers: string[]
  name: string
  rows: Entry[]
}
type Saved = { exists?: boolean; path: string; warning?: string }
const url = base + 'excel/'
const levels = ['Mes', 'Cliente', 'Fabricante', 'Familia', 'Subfamilia']
const indices = [[0, 1, 2, 5, 8, 9], [0, 1, 4, 7, 10, 11], [0, 1, 3, 6], Array.from({ length: 12 }, (_, i) => i)]
function asRow(r: Row) {
  return [
    r.codigo,
    r.nombre,
    r.kilos_prev,
    r.sc_prev,
    r.ventas_prev,
    r.kilos_curr,
    r.sc_curr,
    r.ventas_curr,
    r.delta_kg,
    r.delta_kg_pct,
    r.delta_ventas,
    r.delta_ventas_pct,
  ]
}
export function Excel({ filters, rows, filterLabels, back }: { back?: () => void; filters: Filters; rows: Row[]; filterLabels: string }) {
  const [advanced, mode] = useState(true),
    [groups, group] = useState(['Mes']),
    [sub, subtotal] = useState(true)
  const [sort, order] = useState(7),
    [desc, direction] = useState(true),
    [view, show] = useState(1)
  const [preview, setPreview] = useState<Preview>(),
    [busy, lock] = useState(false),
    [message, say] = useState(''),
    [saved, done] = useState<Saved>()
  const [filename, rename] = useState<string>(),
    [auto, openAfter] = useState(true),
    [tick, refresh] = useState(0)
  const token = useRef('')
  const customers = filters.source === 'clientes',
    free = customers ? 'Uds.' : 'S/C'
  const columns = [
    'Código',
    'Producto',
    ...[filters.year - 1, filters.year].flatMap((y) => ['Kg ' + y, free + ' ' + y, 'Ventas € ' + y]),
    'Δ kg',
    'Δ kg %',
    'Δ €',
    'Δ € %',
  ]
  const raw = !!back
  const payload = JSON.stringify({
    ...filters,
    filter_labels: filterLabels,
    groups: advanced ? groups : [],
    subtotals: sub,
    sort,
    desc,
    screen: advanced ? null : rows.map(asRow),
  })
  useEffect(() => {
    let stopped = false
    const timer = setTimeout(() => {
      setPreview(undefined)
      say('')
      done(undefined)
      apiPost<Preview>(url + (raw ? 'tables' : 'preview'), raw ? {} : { ...JSON.parse(payload), previous: token.current })
        .then((p) => {
          if (!stopped) {
            token.current = p.token
            setPreview(p)
          }
        })
        .catch((e) => {
          if (!stopped) say(errorText(e))
        })
    }, 120)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [payload, tick, raw])
  function change(fn: () => void) {
    setPreview(undefined)
    say('')
    done(undefined)
    fn()
  }
  async function run(action: () => Promise<void>) {
    lock(true)
    say('')
    try {
      await action()
    } catch (e) {
      say(errorText(e))
    } finally {
      lock(false)
    }
  }
  const name = filename ?? preview?.name ?? ''
  const open = (what: string) => apiPost(url + 'open/' + preview?.token + '/' + what, {})
  async function save() {
    if (!preview) return
    const send = (replace: boolean) => apiPost<Saved>(url + 'save/' + preview.token, { name, replace })
    let result = await send(false)
    if (result.exists) {
      if (!confirm('Ya existe ' + result.path + '. ¿Quieres sobrescribirlo?')) return
      result = await send(true)
      if (result.exists) {
        say('El archivo ha cambiado. Revisa el destino antes de volver a exportar.')
        return
      }
    }
    done(result)
    if (auto) await open('file')
  }
  function line(r: Entry, i: number) {
    if (r.kind === 'group')
      return (
        <tr key={i} data-level={r.level}>
          <td colSpan={indices[view].length}>{r.cells[0]}</td>
        </tr>
      )
    return (
      <tr key={i} className={'sx-' + r.kind} data-level={r.kind === 'subtotal' ? r.level : undefined}>
        {indices[view].map((j) => {
          let value = r.cells[j]
          if (j === 1 && r.kind !== 'item')
            return (
              <td key={j} colSpan={2}>
                {value}
              </td>
            )
          if (j === 0 && r.kind !== 'item') return null
          if (view === 0 && advanced && !customers && (j === 2 || j === 5))
            value = Number(value) + Number(r.cells[j + 1])
          const suffix = [9, 11].includes(j) ? ' %' : [4, 7, 10].includes(j) ? ' €' : ''
          return (
            <td
              key={j}
              title={String(value)}
              className={j >= 8 && Number(value) > 0 ? 'plus' : Number(value) < 0 ? 'minus' : ''}
            >
              {typeof value === 'number' ? (j >= 8 && value > 0 ? '+' : '') + fmt(value) + suffix : value}
            </td>
          )
        })}
      </tr>
    )
  }
  return (
    <div className={raw ? 'sx sx-raw' : 'sx'}>
      {back ? (
        <section>
          <div className="sx-bar">
            <Table2 /> TABLAS IREKS
            <ActionButton action="back" disabled={busy} onClick={back}>Volver</ActionButton>
          </div>
          <p>Se exportarán todos los lotes de importación y las ventas mensuales originales en hojas separadas, sin aplicar los filtros de pantalla.</p>
        </section>
      ) : <>
      <section>
        <div className="sx-bar">
          <Settings2 /> CONFIGURACIÓN <span>{rows.length} productos</span>
          <ActionButton action="refresh" customIcon disabled={busy} onClick={() => change(() => refresh(tick + 1))}>
            <RefreshCw />
            Actualizar
          </ActionButton>
        </div>
        <fieldset disabled={busy}>
          <div>
            <ActionButton action="list"
              aria-pressed={!advanced}
              onClick={() => {
                if (advanced) change(() => mode(false))
              }}
            >
              Listado en pantalla
            </ActionButton>
            <ActionButton action="report"
              aria-pressed={advanced}
              onClick={() => {
                if (!advanced) change(() => mode(true))
              }}
            >
              Informe avanzado
            </ActionButton>
            {advanced && (
              <>
                <label>
                  Ordenar por
                  <select value={sort} onChange={(e) => change(() => order(+e.target.value))}>
                    {columns.map((c, i) => (
                      <option key={i} value={i}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <ActionButton action="sort" onClick={() => change(() => direction(!desc))}>
                  {desc ? '↓ Descendente' : '↑ Ascendente'}
                </ActionButton>
              </>
            )}
          </div>
          {advanced && (
            <div>
              <strong>Agrupar por</strong>
              {levels.map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={groups.includes(k)}
                    disabled={k === 'Cliente' && (filters.source !== 'ireks' || !!filters.cliente_id)}
                    onChange={(e) =>
                      change(() => group(e.target.checked ? [...groups, k] : groups.filter((v) => v !== k)))
                    }
                  />
                  {k}
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  disabled={!groups.length}
                  checked={sub}
                  onChange={(e) => change(() => subtotal(e.target.checked))}
                />
                Subtotales
              </label>
            </div>
          )}
        </fieldset>
      </section>
      <section className="sx-sheet">
        <div className="sx-bar">
          <Table2 /> VISTA PREVIA <span />
          {[advanced && !customers ? 'Kg + S/C' : 'Kg', 'Ventas €', free, '12 columnas'].map((c, i) => (
            <button key={c} aria-pressed={view === i} onClick={() => show(i)}>
              {c}
            </button>
          ))}
        </div>
        {preview ? (
          <>
            <div className="sx-title">
              <b>{preview.title}</b> · {preview.subtitle}
            </div>
            <div className="sx-list ui-grid" key={preview.token}>
              <table aria-label="Vista previa de ventas">
                <thead>
                  <tr>
                    {indices[view].map((j) => (
                      <th key={j} data-section={j < 2 ? 'product' : j < 5 ? 'prev' : j < 8 ? 'curr' : 'diff'}>
                        {view === 0 && advanced && !customers && [2, 5].includes(j)
                          ? 'Kg + S/C ' + (j === 2 ? filters.year - 1 : filters.year)
                          : preview.headers[j]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>{preview.rows.slice(0, -1).map(line)}</tbody>
                <tfoot>{line(preview.rows[preview.rows.length - 1], -1)}</tfoot>
              </table>
            </div>
          </>
        ) : (
          <div role="status">{message ? 'Vista previa no disponible' : 'Preparando la vista previa…'}</div>
        )}
      </section>
      </>}
      <section className="sx-target">
        <div className="sx-bar">
          <FolderOpen /> DESTINO <span>{raw ? 'Libro completo de IREKS' : 'Libro de Excel · 12 columnas'}</span>
        </div>
        <fieldset disabled={!preview || busy || !!saved}>
          <div>
            <label>
              Carpeta
              <input readOnly value={preview?.folder ?? ''} title={preview?.folder} />
            </label>
            <ActionButton action="open" customIcon
              onClick={() =>
                void run(async () => {
                  if (preview) {
                    const folder = await apiPost<string>(url + 'folder/' + preview.token, {})
                    setPreview({ ...preview, folder })
                  }
                })
              }
            >
              <FolderOpen />
              Elegir
            </ActionButton>
            <label>
              Archivo
              <input value={name} onChange={(e) => rename(e.target.value)} />
            </label>
          </div>
        </fieldset>
      </section>
      {message && <div role="alert">{message}</div>}
      <div className="sx-actions">
        {saved ? (
          <>
            <span role="status">
              Guardado en {saved.path} {saved.warning}
            </span>
            {['file', 'folder'].map((k, i) => (
              <ActionButton action={i?'open':'excel'}
                key={k}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await open(k)
                  })
                }
              >
                {i ? 'Abrir carpeta' : 'Abrir Excel'}
              </ActionButton>
            ))}
          </>
        ) : (
          <>
            <label>
              <input type="checkbox" checked={auto} onChange={(e) => openAfter(e.target.checked)} />
              Abrir al terminar
            </label>
            <ActionButton action="excel" customIcon disabled={!preview || busy || !name.trim()} className="sx-save" onClick={() => void run(save)}>
              <FileSpreadsheet />
              {busy ? 'Procesando…' : 'Exportar a Excel'}
            </ActionButton>
          </>
        )}
      </div>
    </div>
  )
}
