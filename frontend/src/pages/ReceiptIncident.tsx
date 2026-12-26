import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Eye, PackageMinus, TriangleAlert, X } from 'lucide-react'
import { apiPost, apiPostForm } from '../api/http'
import { base, fmt, today, type Desk, type Receipt } from './orderLedger'

function AttachmentPreview({ file, close }: { file: File; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const viewer = useRef<HTMLImageElement | HTMLIFrameElement>(null)
  const pdf = /\.pdf$/i.test(file.name)
  useEffect(() => {
    const modal = dialog.current!
    const url = URL.createObjectURL(pdf ? file.slice(0, file.size, 'application/pdf') : file)
    viewer.current!.src = url
    modal.showModal()
    return () => {
      modal.close()
      URL.revokeObjectURL(url)
    }
  }, [file, pdf])
  return (
    <dialog ref={dialog} className="od-attachment-preview" aria-label="Vista previa del adjunto" onCancel={close}>
      <header>
        <strong title={file.name}>{file.name}</strong>
        <ActionButton action="close" customIcon type="button" onClick={close}>Cerrar <X /></ActionButton>
      </header>
      {pdf ? (
        <iframe ref={(node) => { viewer.current = node }} title={file.name} />
      ) : (
        <img ref={(node) => { viewer.current = node }} alt={file.name} />
      )}
    </dialog>
  )
}

type Props = {
  shortage: boolean
  initial?: string
  rows: Receipt[]
  products: Desk['products']
  busy: boolean
  msg: string
  run: (fn: () => Promise<unknown>) => Promise<void>
  close: (saved?: string) => void
  onCreated: (id: string) => void
}

export function ReceiptIncident({ shortage, initial, rows, products, busy, msg, run, close, onCreated }: Props) {
  const options = rows.filter((r) => !shortage || !r.recepcion_fisica_pendiente)
  const first = options.find((r) => r.item_id === initial) ?? options[0]
  const [id, setId] = useState(first?.item_id)
  const [qty, setQty] = useState(shortage ? (first?.articulo_cantidad ?? 0).toFixed(2) : '1.00')
  const [day, setDay] = useState(today)
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<File>()
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const r = options.find((a) => a.item_id === id)
  const allowed = '.jpg,.jpeg,.png,.webp' + (shortage ? ',.pdf' : '')
  const title = shortage ? 'Faltante de recepción' : 'Nueva incidencia'
  const documented = r?.articulo_cantidad ?? 0
  const n = Number(qty)
  const missing = Number((documented - n).toFixed(6))
  const valid =
    !!r &&
    qty !== '' &&
    n >= 0 &&
    n <= documented &&
    (shortage ? missing > 0 && Number.isInteger(missing) : n > 0 && Number.isInteger(n))
  const kg = r ? products[r.articulo_id]?.weight : 0
  function attach(list: FileList | null) {
    const next = [...files]
    for (const file of Array.from(list ?? [])) {
      if (
        !allowed.split(',').some((ext) => file.name.toLowerCase().endsWith(ext)) ||
        !file.size ||
        file.size > 10485760
      ) {
        setError('Comprueba el formato y el tamaño de ' + file.name + ' (máximo 10 MB).')
        return
      }
      if (!next.some((a) => a.name === file.name && a.size === file.size && a.lastModified === file.lastModified))
        next.push(file)
    }
    setError('')
    setFiles(next)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid || !text.trim() || busy || !r || error) return
    void run(async () => {
      const url = base + (shortage ? 'shortage/' : 'incident/') + r.pedido_id + '/' + r.item_id
      const uid =
        saved ||
        (await apiPost<string>(
          url,
          shortage
            ? { received: n, observations: text.trim(), incident_date: day }
            : { unidades_afectadas: n, observaciones: text.trim(), fecha_incidencia: day },
        ))
      setSaved(uid)
      for (const f of files) {
        const data = new FormData()
        data.set('file', f)
        await apiPostForm(base + 'image/' + uid, data)
        setFiles((old) => old.filter((a) => a !== f))
      }
      onCreated(uid)
    })
  }
  return (
    <div className="od-mask">
      <form className="od-registration" role="dialog" aria-modal="true" aria-label={title} onSubmit={submit}>
        <h3>
          {shortage ? <PackageMinus /> : <TriangleAlert />}
          {title}
          <small>
            Albarán {r?.albaran_numero} · {r?.recepcion_fisica_pendiente ? 'En tránsito' : 'Recibido'}
          </small>
        </h3>
        <fieldset disabled={busy || !!saved} className="od-reg-fields">
          <div className="od-reg-pair">
            <label>
              Artículo y lote
              <select
                required
                value={id}
                onChange={(e) => {
                  const a = options.find((a) => a.item_id === e.target.value)
                  if (!a) return
                  setId(a.item_id)
                  setQty(shortage ? a.articulo_cantidad.toFixed(2) : '1.00')
                }}
              >
                {options.map((a) => (
                  <option key={a.item_id} value={a.item_id}>
                    {products[a.articulo_id]?.name || a.articulo_codigo} · {a.articulo_lote || 'Sin lote'} ·{' '}
                    {a.albaran_numero}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {shortage ? 'Fecha del recuento' : 'Fecha de incidencia'}
              <input
                type="date"
                required
                value={day}
                min={shortage ? r?.fecha_recepcion_fisica || r?.albaran_fecha : undefined}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
          </div>
          <div className="od-reg-numbers">
            <div>
              En albarán<b>{fmt(documented)} uds.</b>
            </div>
            <label>
              {shortage ? 'Recuento' : 'Uds. afectadas'}
              <input
                required
                type="number"
                min={shortage ? 0 : 1}
                max={documented}
                step={shortage ? '.001' : 1}
                value={qty}
                onBlur={() => {
                  if (qty && n === Number(n.toFixed(2))) setQty(n.toFixed(2))
                }}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <div>
              {shortage ? 'Faltante' : 'Kg afectados'}
              <b aria-live="polite">
                {!qty || n < 0 || n > documented
                  ? '—'
                  : shortage
                    ? fmt(missing) + ' uds.'
                    : kg
                      ? fmt(n * kg) + ' kg'
                      : '—'}
              </b>
            </div>
          </div>
          <label>
            Observaciones
            <textarea
              required
              rows={2}
              placeholder={
                shortage ? 'Describe la diferencia y cómo la has comprobado.' : 'Describe la incidencia observada.'
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        </fieldset>
        <div className="od-reg-evidence">
          <FileField
            label={shortage ? 'Adjuntar justificante' : 'Añadir imágenes'}
            placeholder={files.length ? 'Añadir más archivos' : 'Sin archivos seleccionados'}
            multiple
            disabled={busy}
            accept={allowed}
            onChange={(e) => {
              attach(e.target.files)
              e.target.value = ''
            }}
          />
          <small>{shortage ? 'PDF o imagen' : 'JPG, PNG o WEBP'} · Máx. 10 MB por archivo</small>
        </div>
        {!!files.length && (
          <div className="od-reg-files">
            {files.map((f, i) => (
              <span key={i}>
                <button type="button" disabled={busy} title={f.name} onClick={() => setPreview(f)}>
                  <Eye /> <span>{f.name}</span>
                </button>
                <ActionButton action="delete" customIcon type="button" aria-label={'Quitar ' + f.name} disabled={busy} onClick={() => setFiles(files.filter((a) => a !== f))}>
                  <X />
                </ActionButton>
              </span>
            ))}
          </div>
        )}
        <div className="od-reg-hint">
          {saved
            ? 'Registro guardado. Solo quedan los adjuntos pendientes.'
            : shortage
              ? !valid
                ? 'El faltante debe ser un número entero mayor que cero.'
                : 'Pendiente de comprobar. El stock solo se ajusta al confirmar el faltante.'
              : 'Quedará vinculada al albarán y al lote. El stock no cambia.'}
        </div>
        {(error || msg) && (
          <div className="od-msg" role="alert">
            {error || msg}
            {error && (
              <button type="button" onClick={() => setError('')}>
                ×
              </button>
            )}
          </div>
        )}
        <footer>
          <ActionButton action="close" type="button" disabled={busy} onClick={() => close(saved)}>
            {saved ? 'Cerrar' : 'Cancelar'}
          </ActionButton>
          <ActionButton action="save" className="primary" disabled={busy || !valid || !text.trim() || !!error}>
            {busy
              ? 'Guardando…'
              : saved
                ? 'Reintentar adjuntos'
                : shortage
                  ? 'Guardar faltante'
                  : 'Guardar incidencia'}
          </ActionButton>
        </footer>
      </form>
      {preview && <AttachmentPreview file={preview} close={() => setPreview(undefined)} />}
    </div>
  )
}
