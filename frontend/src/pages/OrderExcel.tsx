import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { FileSpreadsheet, Archive, FolderOpen, Save, List, CheckCircle2 } from 'lucide-react'
import { useAsyncResource } from '../features/useAsyncResource'
import { apiPut } from '../api/http'
import { base, date, fmt, sum } from './orderLedger'
import { AppTableTotals } from '../components/AppTableTotals'
import './DeliveryImport.css'
import './OrderExcel.css'

type Plan = {
  name: string
  client: string
  day: string
  lines: [string, string, number, number, number][]
  folder: string
  token: string
}
type Saved = { file: string; history: string; marked: boolean; warning: string }
type Props = { pid: string; close: () => void; refresh: () => void }
const url = base + 'excel/'
function detail(message: string) {
  try {
    const text = JSON.parse(message).detail
    return typeof text === 'string' ? text : 'Comprueba el nombre y la carpeta de destino.'
  } catch {
    return message
  }
}
export function OrderExcel({ pid, close, refresh }: Props) {
  const plan = useAsyncResource<Plan | null>(
    () => apiPut<Plan>(url + 'prepare/' + encodeURIComponent(pid)),
    null,
    [pid],
  )
  const [name, rename] = useState<string>()
  const [folder, change] = useState('')
  const [saved, setSaved] = useState<Saved>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [review, toggle] = useState(false)
  const p = plan.data
  const stem = (name ?? p?.name ?? '').trim().replace(/[.]xlsx$/i, '')
  const kg = sum(p?.lines ?? [], (l) => l[4]),
    units = sum(p?.lines ?? [], (l) => l[3])
  async function act(kind: 'file' | 'folder' | 'choose' | 'save') {
    if (!p || busy) return
    setBusy(true)
    setError('')
    try {
      if (kind === 'choose') change(await apiPut<string>(url + 'folder/' + p.token))
      else if (kind === 'save') {
        const write = (replace: boolean) =>
          apiPut<Saved | { exists: true; file: string }>(url + 'save/' + p.token, { name: stem, replace })
        let result = await write(false)
        if ('exists' in result) {
          if (!window.confirm('Ya existe ' + result.file + '. ¿Quieres reemplazarlo?')) return
          result = await write(true)
          if ('exists' in result)
            throw new Error('El archivo ha cambiado. Revisa el destino y vuelve a intentarlo.')
        }
        setSaved(result)
        if (result.marked) refresh()
      } else await apiPut(url + 'open/' + p.token + '/' + kind)
    } catch (e) {
      setError(detail(e instanceof Error ? e.message : 'No se pudo completar la operación.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="od-mask">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Exportar pedido a Excel"
        className="di order-xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (stem && !saved && p?.lines.length) void act('save')
        }}
      >
        <h3>
          <FileSpreadsheet />
          Exportar pedido a Excel
        </h3>
        {plan.loading && <div className="di-info">Preparando la plantilla…</div>}
        {p && (
          <>
            <div className="di-info">
              <b>{p.client}</b>
              {date(p.day)}
            </div>
            <div className="di-tabs">
              {[
                ['Artículos', p.lines.length, 'all'],
                ['Unidades', fmt(units), 'split'],
                ['Peso total', fmt(kg) + ' kg', 'ok'],
              ].map(([label, value, tone]) => (
                <div data-kind={tone} key={label}>
                  {label}
                  <b>{value}</b>
                </div>
              ))}
            </div>
            {!saved ? (
              <>
                <div className="di-info">
                  <ActionButton action="review" customIcon type="button" aria-expanded={review} onClick={() => toggle(!review)}>
                    <List />
                    {review ? 'Ocultar artículos' : 'Revisar artículos del pedido'}
                  </ActionButton>
                </div>
                {review && <ExcelLines lines={p.lines} />}
                <div className="xl-dest">
                  <div>
                    <span>
                      Guardar en<b>{folder || p.folder}</b>
                    </span>
                    <ActionButton action="open" customIcon type="button" disabled={busy} onClick={() => act('choose')}>
                      <FolderOpen />
                      Cambiar carpeta
                    </ActionButton>
                  </div>
                  <label>
                    Nombre del archivo
                    <input
                      required
                      maxLength={230}
                      aria-label="Nombre del archivo"
                      disabled={busy}
                      value={name ?? p.name}
                      onChange={(e) => rename(e.target.value)}
                      onBlur={() => rename(stem)}
                    />
                    .xlsx
                  </label>
                  <div className="xl-history">
                    <Archive />
                    Copia automática en el histórico · Nueva versión
                  </div>
                </div>
                {!p.lines.length && (
                  <div role="alert" className="di-error">
                    El pedido no tiene artículos para exportar.
                  </div>
                )}
              </>
            ) : (
              <div className="xl-dest" role="status">
                <div>
                  <CheckCircle2 />
                  {saved.marked ? 'Pedido exportado' : 'Excel guardado · Estado sin actualizar'}
                </div>
                <span>
                  Archivo<b>{saved.file}</b>
                </span>
                {saved.history && (
                  <span>
                    Histórico<b>{saved.history}</b>
                  </span>
                )}
                {saved.warning && <div className="di-warning">{saved.warning}</div>}
              </div>
            )}
          </>
        )}
        {(error || plan.error) && (
          <div role="alert" className="di-error">
            {error || detail(plan.error)}
          </div>
        )}
        <footer>
          <ActionButton action="close" disabled={busy} type="button" onClick={close}>
            {saved ? 'Cerrar' : 'Cancelar'}
          </ActionButton>
          {saved ? (
            <>
              <ActionButton action="open" customIcon type="button" disabled={busy} onClick={() => act('folder')}>
                <FolderOpen />
                Abrir carpeta
              </ActionButton>
              <ActionButton action="excel" customIcon className="primary" type="button" disabled={busy} onClick={() => act('file')}>
                <FileSpreadsheet />
                Abrir Excel
              </ActionButton>
            </>
          ) : (
            <ActionButton action="excel" customIcon className="primary" disabled={busy || !stem || !p?.lines.length}>
              <Save />
              {busy ? 'Procesando…' : 'Exportar a Excel'}
            </ActionButton>
          )}
        </footer>
      </form>
    </div>
  )
}

export function ExcelLines({ lines }: { lines: Plan['lines'] }) {
  const units = sum(lines, (l) => l[3]),
    kg = sum(lines, (l) => l[4])
  return (
    <div className="od-scroll">
      <table aria-label="Líneas del Excel">
        <thead>
          <tr>
            <th>Ref.</th>
            <th>Producto</th>
            <th>Kg/env.</th>
            <th>Uds.</th>
            <th>Total kg</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([ref, label, w, n, total], i) => (
            <tr key={i}>
              <td>{ref}</td>
              <td>{label}</td>
              <td>{fmt(w)}</td>
              <td>{fmt(n)}</td>
              <td>{fmt(total)}</td>
            </tr>
          ))}
        </tbody>
        <AppTableTotals span={2} cells={[null, units, kg]} />
      </table>
    </div>
  )
}
