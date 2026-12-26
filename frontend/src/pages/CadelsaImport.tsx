import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { useState, type FormEvent } from 'react'
import { Sheet, Upload, Check, X, ArrowLeft } from 'lucide-react'
import { apiPostForm } from '../api/http'
import { AppTableTotals } from '../components/AppTableTotals'
import { base, fmt, today, sum, type Desk } from './orderLedger'
import './DeliveryImport.css'
import './CadelsaImport.css'

type Preview = {
  client_id: string
  source_ref: string
  lines: {
    source: { code: string; description: string; units: number; weight_kg: number | null }
    article_id: string
    reference: string
    name: string
    issue: string
    catalog_weight_kg: number | null
  }[]
}
type Props = { warehouses: Desk['warehouses']; close: () => void; done: (id: string, client: string) => void }

export function CadelsaImport({ warehouses, close, done }: Props) {
  const clients = warehouses.filter((w) => w.value && /cadelsa/i.test(w.label))
  const [client, setClient] = useState(
    () => clients.find((w) => /cadelsa lza/i.test(w.label))?.value || clients[0]?.value || '',
  )
  const [day, setDay] = useState(today)
  const [file, setFile] = useState<File>()
  const [preview, setPreview] = useState<Preview>()
  const [only, setOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lines = (preview?.lines ?? []).map((l) => {
    const weight = l.source.weight_kg ?? l.catalog_weight_kg
    const kg = weight && weight > 0 ? weight * l.source.units : null
    return { ...l, weight, kg, issue: l.issue || (!l.article_id ? 'Sin vincular' : '') }
  })
  const issues = lines.filter((l) => l.issue)
  const rows = only ? issues : lines
  const verified = sum(lines, (l) => (l.issue ? 0 : (l.kg ?? 0)))
  const complete = lines.every((l) => !l.issue && l.kg !== null)
  const blocked = busy || !file || !client || !day || !!(preview && (error || issues.length || !lines.length))
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (blocked || !file) return
    if (preview && !window.confirm('¿Importar un único pedido de Cadelsa con ' + lines.length + ' líneas?')) return
    setBusy(true)
    setError('')
    const data = new FormData()
    data.set('client', client)
    data.set('day', day)
    data.set('file', file)
    const url = base + 'import/cadelsa'
    try {
      if (!preview) {
        const result = await apiPostForm<Preview>(url, data)
        if (!result.source_ref || result.client_id !== client || !result.lines?.length)
          throw new Error('No hay líneas válidas para este cliente.')
        setPreview(result)
      } else {
        data.set('confirm', preview.source_ref)
        const id = await apiPostForm<string>(url, data)
        done(id, client)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al procesar el pedido.'
      try {
        const detail = JSON.parse(message).detail
        setError(typeof detail === 'string' ? detail : message)
      } catch {
        setError(message)
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="od-mask">
      <form
        className="di cad-import"
        role="dialog"
        aria-modal="true"
        aria-label="Importar Cadelsa"
        onSubmit={submit}
      >
        <h3>
          <Sheet /> Importar pedido de Cadelsa <small>Cliente directo</small>
        </h3>
        <div className="di-info">
          <label>
            Cliente{' '}
            <select
              required
              disabled={busy || !!preview}
              value={client}
              onChange={(e) => setClient(e.target.value)}
            >
              {clients.map((c) => (
                <option value={c.value} key={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Fecha del pedido{' '}
            <input type="date" required disabled={busy} value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
        </div>
        {!clients.length && (
          <div role="alert" className="di-error">
            No hay un cliente Cadelsa disponible.
          </div>
        )}
        {!preview ? (
          <div className="di-file">
            <FileField
              caption="Documento PDF o Excel (.xlsx)"
              name={file?.name}
              onClear={() => {
                setFile(undefined)
                setError('')
              }}
              label="Documento"
              required
              disabled={busy}
              accept=".pdf,.xlsx"
              onChange={(e) => {
                setFile(e.target.files?.[0])
                setError('')
              }}
            />
          </div>
        ) : (
          <>
            <div className="di-info">
              <b>{file?.name}</b>
              <ActionButton action="open" customIcon
                type="button"
                disabled={busy}
                onClick={() => {
                  setFile(undefined)
                  setPreview(undefined)
                  setOnly(false)
                  setError('')
                }}
              >
                <ArrowLeft /> Cambiar archivo
              </ActionButton>
            </div>
            <div className="di-tabs">
              {[
                ['Líneas', lines.length, 'all'],
                ['Validadas', lines.length - issues.length, 'ok'],
                ['Incidencias', issues.length, issues.length ? 'check' : 'ok'],
                [complete ? 'Kg totales' : 'Kg verificados', fmt(verified), 'all'],
              ].map(([title, value, kind]) => (
                <div key={title} data-kind={kind}>
                  {title}
                  <b>{value}</b>
                </div>
              ))}
            </div>
            <div className="di-info">
              <b>Artículos del pedido</b>
              <ActionButton action="filter"
                type="button"
                aria-pressed={only}
                disabled={!issues.length || busy}
                onClick={() => setOnly(!only)}
              >
                {only ? 'Ver todas las líneas' : 'Solo incidencias'}
              </ActionButton>
            </div>
            <div className="od-scroll">
              <table aria-label="Artículos de Cadelsa">
                <thead>
                  <tr>
                    {['Ref. IGSA', 'Ref. producto', 'Producto', 'Uds.', 'Kg/envase', 'Total kg', 'Validación'].map(
                      (h) => (
                        <th key={h}>{h}</th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((l, i) => (
                    <tr key={i} className={l.issue ? 'cad-issue' : ''}>
                      <td>{l.source.code}</td>
                      <td>{l.reference || '—'}</td>
                      <td>{l.name || l.source.description || '—'}</td>
                      <td>{fmt(l.source.units)}</td>
                      <td>{l.weight ? fmt(l.weight) : '—'}</td>
                      <td>{l.kg === null ? '—' : fmt(l.kg)}</td>
                      <td>{l.issue || (l.kg === null ? 'Peso pendiente' : '✓ Correcta')}</td>
                    </tr>
                  ))}
                </tbody>
                <AppTableTotals
                  label={only ? 'SUBTOTAL' : 'TOTAL'}
                  span={3}
                  count={rows.length}
                  cells={[sum(rows, (l) => l.source.units), null, complete ? verified : null, null]}
                />
              </table>
            </div>
            {!error && (
              <div role="status" className={complete ? 'di-detail' : 'di-warning'} data-kind="ok">
                {issues.length
                  ? 'Revisa las incidencias y vuelve a cargar el archivo. Total de kg pendiente de verificar.'
                  : complete
                    ? 'Todas las referencias están vinculadas. Se creará un único pedido.'
                    : 'Hay artículos sin peso. El total de kg queda pendiente de verificar.'}
              </div>
            )}
          </>
        )}
        {error && (
          <div role="alert" className="di-error">
            {error}
          </div>
        )}
        <footer>
          <ActionButton action="close" customIcon type="button" disabled={busy} onClick={close}>
            <X />
            Cancelar
          </ActionButton>
          <ActionButton action={preview?'import':'review'} customIcon className="primary" disabled={blocked}>
            {preview ? <Check /> : <Upload />}
            {busy ? 'Procesando…' : preview ? 'Importar pedido' : 'Vista previa'}
          </ActionButton>
        </footer>
      </form>
    </div>
  )
}
