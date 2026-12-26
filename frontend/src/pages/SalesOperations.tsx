import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { Excel } from './SalesExcel'
import { SalesWarnings } from './SalesWarnings'
import { SalesReview } from './SalesReview'
import { useState } from 'react'
import { apiGet, apiDelete, apiPostForm } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import type { Filters } from './SalesPage'
import { base, warningsOf } from './salesReport'
import { Records, type RecordRow } from './SalesRecords'
import { errorText } from './productData'
type Preview = { rows: RecordRow[]; valid: number; total: number; issues: string[]; duplicates?: number }
type Op = { ok: boolean; message: string; warnings?: string[] }
export function Tools({ filters, refresh }: { filters: Filters; refresh: () => void }) {
  const { source, year, month } = filters
  const [action, setAction] = useState('all')
  const [tables, showTables] = useState(false)
  const [warnings, showWarnings] = useState<string[]>([])
  const [review, showReview] = useState(false)
  const can = useCan(),
    write = can('sales', 2) && can('sales', 4)
  const [tab, T] = useState(write ? 'Importar' : 'Historial'),
    [file, F] = useState<File>(),
    [preview, P] = useState<Preview>(),
    [msg, S] = useState(''),
    [busy, B] = useState(false),
    [idx, I] = useState(0),
    [filter, Q] = useState('')
  const history = useAsyncResource(
    () =>
      ['Historial', 'Lotes'].includes(tab)
        ? apiGet<RecordRow[]>(base + (tab === 'Lotes' ? 'lots' : 'history?action=' + action))
        : Promise.resolve([]),
    [],
    [tab, action, tables],
  )
  const records =
    history.loading || history.error
      ? []
      : history.data.filter((r) => !filter || JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()))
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
  const warningCount = warningsOf(lot?.warnings_json).length
  if (tables) return <Excel filters={filters} rows={[]} filterLabels="" back={() => showTables(false)} />
  if (warnings.length) return <SalesWarnings warnings={warnings} back={() => showWarnings([])} />
  const openWarnings = (i: number) => {
    I(i)
    showWarnings(warningsOf(records[i]?.warnings_json))
  }
  return (
    <>
      <div className="sd-line">
        {source === 'ireks' && can('sales', 2) && (
          <ActionButton action="excel" disabled={busy} onClick={() => showTables(true)}>
            Exportar tablas
          </ActionButton>
        )}
        {[
          ...(write ? ['Importar'] : []),
          'Historial',
          ...(source === 'clientes' ? ['Lotes'] : []),
          ...(source === 'igsa' && can('sales', 2) ? ['Revisión mensual'] : []),
        ].map((k) => (
          <ActionButton
            action={k === 'Importar' ? 'import' : k === 'Historial' ? 'history' : k === 'Lotes' ? 'list' : 'review'}
            key={k}
            disabled={busy}
            aria-pressed={k === tab}
            onClick={() => {
              if (k === 'Revisión mensual') {
                showReview(true)
                return
              }
              I(0)
              Q('')
              T(k)
              S('')
            }}
          >
            {k}
          </ActionButton>
        ))}
      </div>
      {review && <SalesReview year={year} month={month} back={() => showReview(false)} />}
      {(msg || history.error || busy) && <p role="status">{busy ? 'Procesando…' : msg || history.error}</p>}
      {tab === 'Importar' ? (
        <>
          <div className="sd-line">
            <FileField
              label={source === 'ireks' ? 'JSON de IREKS' : 'Excel de ' + source.toUpperCase()}
              name={file?.name}
              onClear={() => {
                F(undefined)
                P(undefined)
                S('')
              }}
              disabled={busy}
              accept={source === 'ireks' ? '.json' : '.xlsx,.xlsm'}
              onChange={(e) => {
                const f = e.target.files?.[0]
                P(undefined)
                F(f)
                if (f) void transfer(f)
              }}
            />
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
                  <ActionButton action="save"
                    onClick={() => {
                      const a = document.createElement('a')
                      a.href = URL.createObjectURL(
                        new Blob([preview.issues.join('\n')], { type: 'text/plain' }),
                      )
                      a.download = 'incidencias-ventas.txt'
                      a.click()
                      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                    }}
                  >
                    Guardar errores
                  </ActionButton>
                </>
              )}
              <footer>
                <ActionButton action="import" disabled={busy || !preview.valid} onClick={() => transfer(file, true)}>
                  Confirmar importación
                </ActionButton>
                {source === 'clientes' && (
                  <ActionButton action="import" disabled={busy || !preview.valid} onClick={() => transfer(file, true, true)}>
                    Importar corrección
                  </ActionButton>
                )}
              </footer>
            </>
          )}
        </>
      ) : (
        <>
          <div className="sd-line">
            {tab === 'Historial' && (
              <select
                aria-label="Tipo de operación"
                value={action}
                onChange={(e) => {
                  I(0)
                  setAction(e.target.value)
                }}
              >
                <option value="all">Todas las operaciones</option>
                <option value="export">Exportaciones</option>
                <option value="import">Importaciones</option>
                <option value="revert">Reversiones</option>
              </select>
            )}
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
            activate={tab === 'Historial' ? openWarnings : undefined}
            index={idx}
            choose={I}
            cols={tab === 'Historial' ? ['created_at', 'action', 'detail', 'status', 'message'] : undefined}
          />
          {tab === 'Historial' && !history.loading && !history.error && (
            <footer>
              <ActionButton action="alert" disabled={!warningCount} onClick={() => openWarnings(idx)}>
                Ver avisos ({warningCount})
              </ActionButton>
            </footer>
          )}
          {tab === 'Lotes' && can('sales', 8) && (
            <footer>
              <ActionButton action="reverse" disabled={busy || !lot} onClick={() => remove(false)}>
                Deshacer lote
              </ActionButton>
              <ActionButton action="delete" className="minus" disabled={busy || !lot} onClick={() => remove(true)}>
                Vaciar todos los lotes de clientes
              </ActionButton>
            </footer>
          )}
        </>
      )}
    </>
  )
}
