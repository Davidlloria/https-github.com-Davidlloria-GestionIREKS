import { useState } from 'react'
import type { SalesAnnualSummaryRow as Row } from '../types/api'
import { apiGet, apiPost, apiDelete, apiPostForm } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import type { Filters } from './SalesPage'
import { base, report } from './salesReport'
import { Records, type RecordRow } from './SalesRecords'
import { errorText } from './productData'
type Preview = { rows: RecordRow[]; valid: number; total: number; issues: string[]; duplicates?: number }
type Op = { ok: boolean; message: string; warnings?: string[] }
export function Tools({ filters, refresh }: { filters: Filters; refresh: () => void }) {
  const { source, year, month } = filters
  const can = useCan(),
    write = can('sales', 2) && can('sales', 4)
  const [tab, T] = useState(write ? 'Importar' : 'Historial'),
    [file, F] = useState<File>(),
    [preview, P] = useState<Preview>(),
    [msg, S] = useState(''),
    [busy, B] = useState(false),
    [idx, I] = useState(0),
    [review, R] = useState<Record<string, RecordRow[]>>(),
    [view, V] = useState('products'),
    [filter, Q] = useState('')
  const history = useAsyncResource(
    () =>
      ['Historial', 'Lotes'].includes(tab)
        ? apiGet<RecordRow[]>(base + (tab === 'Lotes' ? 'lots' : 'history'))
        : Promise.resolve([]),
    [],
    [tab],
  )
  const records = history.data.filter(
    (r) => !filter || JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()),
  )
  const lot = records[idx]
  async function run(fn: () => Promise<void>) {
    B(true)
    S('')
    try {
      await fn()
    } catch (e) {
      S(errorText(e))
    } finally {
      B(false)
    }
  }
  async function transfer(input: File, commit = false, replace = false) {
    if (
      commit &&
      !confirm(
        (replace
          ? 'Sustituir las ventas coincidentes'
          : source === 'igsa'
            ? 'Reemplazar los meses de IGSA con las ventas'
            : 'Importar ventas') +
          ' de ' +
          input.name +
          ' en ' +
          source.toUpperCase() +
          '?',
      )
    )
      return
    const form = new FormData()
    form.set('file', input)
    const url = base + 'import/' + source
    await run(async () => {
      if (!commit) {
        P(await apiPostForm<Preview>(url, form))
        return
      }
      const result = await apiPostForm<Op>(url + '?commit=true&replace=' + replace, form)
      if (result.ok) {
        alert(result.message)
        refresh()
      } else S(result.message)
    })
  }
  function remove(all: boolean) {
    const id = all ? 'ALL' : String(lot.lote_id)
    if (
      all
        ? prompt('Se eliminarán todas las ventas importadas de clientes. Escribe VACIAR para continuar.') !==
          'VACIAR'
        : !confirm('¿Deshacer el lote ' + lot.archivo_nombre + ' de ' + lot.creado_en + '?')
    )
      return
    void run(async () => {
      await apiDelete(base + 'lots/' + encodeURIComponent(id) + '?confirmation=' + encodeURIComponent(id))
      refresh()
    })
  }
  return (
    <>
      <div className="sd-line">
        {source === 'ireks' && can('sales', 2) && (
          <button
            disabled={busy}
            onClick={() => {
              if (confirm('¿Exportar las tablas completas de lotes y ventas mensuales a Excel?'))
                void run(async () => S((await apiPost<{ path: string }>(base + 'raw')).path))
            }}
          >
            Exportar tablas
          </button>
        )}
        {[
          ...(write ? ['Importar'] : []),
          'Historial',
          ...(source === 'clientes' ? ['Lotes'] : []),
          ...(source === 'igsa' && can('sales', 2) ? ['Revisión mensual'] : []),
        ].map((k) => (
          <button
            key={k}
            disabled={busy}
            aria-pressed={k === tab}
            onClick={() => {
              I(0)
              Q('')
              T(k)
              S('')
            }}
          >
            {k}
          </button>
        ))}
      </div>
      {(msg || history.error || busy) && <p role="status">{busy ? 'Procesando…' : msg || history.error}</p>}
      {tab === 'Importar' ? (
        <>
          <div className="sd-line">
            <label>
              {source === 'ireks' ? 'JSON de IREKS' : 'Excel de ' + source.toUpperCase()}{' '}
              <input
                type="file"
                disabled={busy}
                accept={source === 'ireks' ? '.json' : '.xlsx,.xlsm'}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  P(undefined)
                  F(f)
                  if (f) void transfer(f)
                }}
              />
            </label>
            {preview && (
              <b>
                {preview.valid} de {preview.total} filas · {preview.issues.length} avisos{' '}
                {preview.duplicates ? ' · ' + preview.duplicates + ' duplicadas' : ''}
              </b>
            )}
          </div>
          {preview && file && (
            <>
              <p>
                {file.name} ·{' '}
                {source === 'ireks'
                  ? 'Vista previa del JSON (hasta 300 filas). La validación final se realiza al importar.'
                  : 'Vista previa'}
              </p>
              <Records rows={preview.rows} />
              {!!preview.issues.length && (
                <>
                  <Records rows={preview.issues.map((aviso) => ({ aviso }))} />
                  <button
                    onClick={() => {
                      const a = document.createElement('a')
                      a.href = URL.createObjectURL(new Blob([preview.issues.join('\n')], { type: 'text/plain' }))
                      a.download = 'incidencias-ventas.txt'
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                    }}
                  >
                    Guardar errores
                  </button>
                </>
              )}
              <footer>
                <button disabled={busy || !preview.valid} onClick={() => transfer(file, true)}>
                  Confirmar importación
                </button>
                {source === 'clientes' && (
                  <button disabled={busy || !preview.valid} onClick={() => transfer(file, true, true)}>
                    Importar corrección
                  </button>
                )}
              </footer>
            </>
          )}
        </>
      ) : tab === 'Revisión mensual' ? (
        <>
          <form
            className="sd-line"
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const m = form.get('month')
              for (const k of ['venta', 'muestra', 'promocion']) if (!(form.get(k) as File)?.size) form.delete(k)
              void run(async () => {
                R(undefined)
                R(await apiPostForm(base + 'review?year=' + year + '&month=' + m, form))
              })
            }}
          >
            <label>
              Mes <input type="number" min={1} max={12} name="month" defaultValue={month || 1} required />
            </label>
            {['workbook', 'venta', 'muestra', 'promocion'].map((k, i) => (
              <label key={k}>
                {['Excel IGSA', 'PDF de ventas', 'PDF de muestras', 'PDF de promociones'][i]}
                <input type="file" required={!i} name={k} accept={i ? '.pdf' : '.xlsx,.xlsm'} />
              </label>
            ))}
            <button disabled={busy}>Comparar</button>
          </form>
          {review && (
            <>
              <div className="sd-line">
                {['products', 'lots', 'issues', 'lines'].map((k, i) => (
                  <button aria-pressed={k === view} key={k} onClick={() => V(k)}>
                    {['Productos', 'Lotes', 'Incidencias', 'Líneas'][i]}
                  </button>
                ))}
              </div>
              <Records rows={review[view]} />
            </>
          )}
        </>
      ) : (
        <>
          <div className="sd-line">
            <input
              placeholder="Buscar en el historial"
              type="search"
              value={filter}
              onChange={(e) => {
                I(0)
                Q(e.target.value)
              }}
            />
            {tab === 'Lotes' ? 'Últimos 500 lotes de clientes' : 'Últimas 200 operaciones de ventas'}
          </div>
          <Records
            rows={records}
            index={idx}
            choose={I}
            cols={tab === 'Historial' ? ['created_at', 'action', 'detail', 'status', 'message'] : undefined}
          />
          {tab === 'Historial' && lot && lot.warnings_json !== '[]' && (
            <div className="sd-scroll">
              <pre>{String(lot.warnings_json)}</pre>
              <button onClick={() => navigator.clipboard.writeText(String(lot.warnings_json))}>
                Copiar avisos
              </button>
            </div>
          )}
          {tab === 'Lotes' && can('sales', 8) && (
            <footer>
              <button disabled={busy || !lot} onClick={() => remove(false)}>
                Deshacer lote
              </button>
              <button className="minus" disabled={busy || !lot} onClick={() => remove(true)}>
                Vaciar todos los lotes de clientes
              </button>
            </footer>
          )}
        </>
      )}
    </>
  )
}
export function Excel({ filters, rows }: { filters: Filters; rows: Row[] }) {
  const [groups, G] = useState<string[]>([]),
    [sub, S] = useState(true),
    [msg, M] = useState(''),
    [busy, B] = useState(false)
  const can = useCan(),
    y = filters.year,
    u = filters.source === 'clientes' ? 'Uds.' : 'S/C'
  async function save() {
    B(true)
    M('')
    try {
      const title =
        'Ventas ' +
        filters.source.toUpperCase() +
        ' ' +
        y +
        (filters.month ? (filters.acumulado ? ' · Acumulado hasta mes ' : ' · Mes ') + filters.month : '')
      const result = groups.length
        ? await apiPost<{ path: string }>(base + 'grouped', { ...filters, groups, subtotals: sub })
        : await report(
            'excel',
            title,
            [
              'Código',
              'Producto',
              ...[y - 1, y].flatMap((a) => ['Kg ' + a, u + ' ' + a, '€ ' + a]),
              'Δ kg',
              'Δ kg %',
              'Δ €',
              'Δ € %',
            ],
            rows.map((r) => [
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
            ]),
          )
      M('Guardado en ' + result.path)
    } catch (e) {
      M(errorText(e))
    } finally {
      B(false)
    }
  }
  return (
    <>
      <p>Listado filtrado · {rows.length} productos. Sin agrupación se respeta el orden de la tabla.</p>
      <div className="sd-line">
        {[
          'Mes',
          ...(filters.source === 'ireks' && !filters.cliente_id ? ['Cliente'] : []),
          'Fabricante',
          'Familia',
          'Subfamilia',
        ].map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={groups.includes(k)}
              onChange={(e) => G(e.target.checked ? [...groups, k] : groups.filter((x) => x !== k))}
            />
            {k}
          </label>
        ))}
      </div>
      {!!groups.length && (
        <label>
          <input type="checkbox" checked={sub} onChange={(e) => S(e.target.checked)} /> Incluir subtotales por
          grupo
        </label>
      )}
      <footer>
        <button disabled={busy || !can('sales', 2)} onClick={save}>
          Guardar y abrir Excel
        </button>
      </footer>
      <p role="status">{busy ? 'Generando…' : msg}</p>
    </>
  )
}
