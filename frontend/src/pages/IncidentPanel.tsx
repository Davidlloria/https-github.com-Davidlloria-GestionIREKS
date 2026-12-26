import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { useEffect, useState, type FormEvent } from 'react'
import { History, Paperclip, ListChecks, Eye, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPut, apiPostForm } from '../api/http'
import { useCan } from '../session'
import { base, date, fmt, type Incident, type Desk, type Receipt } from './orderLedger'

const states: Record<string, string> = {
  pendiente: 'Por comprobar',
  confirmado: 'Confirmada',
  reclamada: 'Reclamada',
  resuelta: 'Resuelta',
}
const actions: Record<string, string> = {
  confirm: 'Confirmar recepción',
  correct: 'Corregir recuento',
  claim: 'Registrar reclamación',
  reposicion: 'Reposición recibida',
  abono: 'Abono y cancelación',
  error_recuento: 'Error de recuento',
}
export function CaseStatus({ item }: { item: Incident }) {
  return (
    <span className={'ic-status ' + (item.shortage || '')}>
      {states[item.shortage || ''] || 'Otra incidencia'}
    </span>
  )
}
type Props = {
  item: Incident
  d: Desk
  line?: Receipt
  view: string
  change: (v: string) => void
  run: (fn: () => Promise<unknown>) => Promise<void>
}
function fileLabel(r?: Receipt) {
  return r ? 'Alb. ' + r.albaran_numero + ' · ' + date(r.albaran_fecha) + ' · Lote ' + r.articulo_lote : ''
}
export function IncidentPanel({ item: x, d, line, view, change, run }: Props) {
  const can = useCan(),
    edit = can('orders', 4),
    add = can('orders', 2),
    del = can('orders', 8)
  const t = x.tracking,
    uid = x.incidencia_id,
    files = d.images.filter((a) => a.incident === uid)
  const doc = t?.documented ?? line?.articulo_cantidad ?? 0,
    count = t?.counted ?? x.unidades_afectadas,
    diff = doc - count
  const [choice, setChoice] = useState(''),
    [error, warn] = useState(''),
    [opening, setOpening] = useState(false)
  const closed = x.shortage === 'resuelta'
  const available =
    x.shortage === 'pendiente'
      ? ['confirm', 'correct', 'error_recuento']
      : [...(x.shortage === 'confirmado' ? ['claim'] : []), 'reposicion', 'abono', 'error_recuento']
  const act = available.includes(choice) ? choice : available[0]
  const needProof = act === 'confirm' && !files.length
  const candidates = t?.choices ?? []
  const effects: Record<string, string> = {
    confirm:
      'Recepción de ' +
      fmt(doc) +
      ' a ' +
      fmt(count) +
      ' uds. · Stock −' +
      fmt(diff) +
      ' uds. Se recalcularán los pendientes y se conservará el albarán.',
    correct: 'El recuento quedará en el historial. El stock no cambiará hasta confirmar.',
    claim: 'Se registrará la reclamación sin enviar correo.',
    reposicion: 'Se vinculará la recepción asignada sin volver a sumar existencias.',
    abono: 'Se cancelarán ' + fmt(diff) + ' uds. pendientes. Se conservan la recepción y el stock.',
    error_recuento: t?.confirmed
      ? 'Se restablecerán las ' + fmt(doc) + ' uds. recibidas y se devolverán ' + fmt(diff) + ' uds. al stock.'
      : 'Se cerrará sin modificar el stock.',
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const str = (k: string) => String(data.get(k) || '').trim()
    if (!edit || closed) return
    if (!t) {
      if (!x.shortage)
        void run(() =>
          apiPut(base + 'incident/' + uid, {
            fecha_incidencia: str('day'),
            observaciones: str('notes'),
            unidades_afectadas: Number(str('units')),
          }),
        )
      return
    }
    if (needProof || (!str('ref') && act !== 'confirm')) {
      warn('Indica el motivo o referencia.')
      return
    }
    if (
      !['correct', 'claim'].includes(act) &&
      !window.confirm(actions[act] + ' · ' + fileLabel(line) + '\n' + effects[act] + '\n¿Continuar?')
    )
      return
    void run(() =>
      apiPut(base + 'shortage/' + uid, {
        action: act,
        reference: str('ref'),
        replacement: str('replacement'),
        count: act === 'correct' ? Number(str('newCount')) : count,
      }),
    )
  }
  const [preview, setPreview] = useState<{ url: string; name: string; pdf: boolean } | null>(null)
  useEffect(() => {
    if (!preview) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null)
    }
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('keydown', escape)
      URL.revokeObjectURL(preview.url)
    }
  }, [preview])
  async function inspect(a: Desk['images'][number]) {
    setOpening(true)
    warn('')
    try {
      const bytes = atob(await apiGet<string>(base + 'image/' + a.id))
      const pdf = a.mime === 'application/pdf' || bytes.startsWith('%PDF-')
      const type = pdf ? 'application/pdf' : ['image/png', 'image/webp'].includes(a.mime) ? a.mime : 'image/jpeg'
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type }))
      setPreview({ url, name: a.name, pdf })
    } catch {
      warn('No se pudo recuperar el archivo.')
    } finally {
      setOpening(false)
    }
  }
  const accept = '.jpg,.jpeg,.png,.webp' + (t ? ',.pdf' : '')
  function attach(files: File[]) {
    if (!files.length) return
    if (
      files.some(
        (f) =>
          !f.size || f.size > 10485760 || !accept.split(',').some((ext) => f.name.toLowerCase().endsWith(ext)),
      )
    ) {
      warn('Comprueba el formato y el límite de 10 MB por archivo.')
      return
    }
    warn('')
    void run(async () => {
      for (const [i, f] of files.entries()) {
        const form = new FormData()
        form.append('file', f)
        try {
          await apiPostForm(base + 'image/' + uid, form)
        } catch {
          return 'Se adjuntaron ' + i + ' archivos. Revisa ' + f.name + ' y los siguientes.'
        }
      }
    })
  }
  const product = line ? d.products[line.articulo_id] : null
  return (
    <div className="ic-panel">
      <div className="ic-head">
        <strong>{product?.name || line?.articulo_codigo || 'Incidencia'}</strong>
        <span>{fileLabel(line)}</span>
        <CaseStatus item={x} />
      </div>
      <div className="ic-stats">
        {[
          ['Albarán', doc],
          [t ? 'Recuento' : 'Afectadas', count],
          [t ? 'Faltante registrado' : 'Sin afectar', diff],
        ].map(([k, v]) => (
          <div key={k}>
            {k}
            <b>{fmt(Number(v))} uds.</b>
          </div>
        ))}
      </div>
      {t && (
        <details className="ic-note">
          <summary>{x.observaciones}</summary>
          <div>{x.observaciones}</div>
        </details>
      )}
      <div className="ic-nav">
        {[
          ['main', t ? 'Seguimiento' : edit ? 'Editar' : 'Detalle', ListChecks],
          ['history', 'Historial', History],
          ['files', 'Adjuntos · ' + files.length, Paperclip],
        ].map(([v, label, Icon]) =>
          v === 'history' && !t ? null : (
            <button
              key={String(v)}
              aria-pressed={view === v}
              onClick={() => {
                warn('')
                change(String(v))
              }}
            >
              <Icon />
              {String(label)}
            </button>
          ),
        )}
      </div>
      {view === 'files' ? (
        <>
          <div className="od-scroll">
            {preview && (
              <div className="od-mask">
                <div className="ic-preview" role="dialog" aria-label="Justificante" aria-modal="true">
                  <div className="ic-head">
                    <strong>{preview.name}</strong>
                    <a href={preview.url} download={preview.name}>
                      Descargar
                    </a>
                    <ActionButton action="close" onClick={() => setPreview(null)}>Cerrar</ActionButton>
                  </div>
                  {preview.pdf ? (
                    <iframe title="Documento PDF" src={preview.url} />
                  ) : (
                    <img src={preview.url} alt={preview.name} />
                  )}
                </div>
              </div>
            )}
            {!files.length && <p>Sin adjuntos.</p>}
            {files.map((a) => (
              <div className="ic-file" key={a.id}>
                <button disabled={opening} onClick={() => inspect(a)}>
                  <Eye />
                  {a.name}
                </button>
                <small>{fmt(a.size / 1024)} KB</small>
                {!x.shortage && del && (
                  <ActionButton action="delete" customIcon
                    aria-label={'Eliminar ' + a.name}
                    className="danger"
                    onClick={() =>
                      confirm('¿Eliminar ' + a.name + '?') && run(() => apiDelete(base + 'image/' + a.id))
                    }
                  >
                    <Trash2 />
                  </ActionButton>
                )}
              </div>
            ))}
          </div>
          {add && (
            <FileField
              label={(t ? 'Adjuntar PDF o imagen' : 'Añadir imágenes') + ' · 10 MB máx.'}
              placeholder="Seleccionar adjuntos"
              multiple
              accept={accept}
              onChange={(e) => {
                attach(Array.from(e.target.files ?? []))
                e.target.value = ''
              }}
            />
          )}
        </>
      ) : view === 'history' && t ? (
        <div className="od-scroll">
          {[...t.history].reverse().map((h, i) => (
            <div className="ic-event" key={i}>
              <strong>{h.accion}</strong> · {date(h.fecha.slice(0, 10))} {h.fecha.slice(11, 16)}
              <div>{h.detalle}</div>
            </div>
          ))}
        </div>
      ) : x.shortage && !t ? (
        <p>Actualiza la API para consultar el seguimiento.</p>
      ) : t && closed ? (
        <div className="ic-effect">
          <b>{actions[t.resolution]}</b> · {t.reference}{' '}
          {t.resolution === 'error_recuento'
            ? ' · Recepción final ' + fmt(doc) + ' uds.'
            : fileLabel(d.receipts.find((r) => r.item_id === t.replacement))}
        </div>
      ) : t && !edit ? (
        <p>Consulta el historial y los justificantes.</p>
      ) : (
        <form className="ic-form" key={act} onSubmit={submit}>
          {t ? (
            <>
              <div className="ic-fields">
                <label>
                  Acción
                  <select
                    value={act}
                    onChange={(e) => {
                      warn('')
                      setChoice(e.target.value)
                    }}
                  >
                    {available.map((a) => (
                      <option value={a} key={a}>
                        {actions[a]}
                      </option>
                    ))}
                  </select>
                </label>
                {act === 'confirm' ? (
                  <b className="loss">Ajuste de stock · −{fmt(diff)} uds.</b>
                ) : (
                  <label>
                    {act === 'correct' ? 'Motivo' : 'Referencia o justificante'}
                    <input required name="ref" onChange={() => warn('')} />
                  </label>
                )}
                {act === 'correct' && (
                  <label>
                    Nuevo recuento
                    <input
                      name="newCount"
                      type="number"
                      defaultValue={count}
                      min={0}
                      max={doc - 1}
                      step=".001"
                      required
                    />
                  </label>
                )}
              </div>
              {act === 'reposicion' && (
                <select required aria-label="Recepción de reposición" name="replacement" defaultValue="">
                  <option value="">
                    {candidates.length
                      ? 'Selecciona una recepción asignada'
                      : 'Sin recepciones asignadas con unidades suficientes'}
                  </option>
                  {candidates.map((a) => (
                    <option key={a.id} value={a.id}>
                      {fileLabel(d.receipts.find((r) => r.item_id === a.id))} · {fmt(a.available)} uds. disponibles
                    </option>
                  ))}
                </select>
              )}
              <div className="ic-bottom">
                <span>{needProof ? 'Adjunta un justificante antes de confirmar.' : effects[act]}</span>
                <ActionButton action="review" className="primary" disabled={needProof || (act === 'reposicion' && !candidates.length)}>
                  {act === 'confirm'
                    ? 'Confirmar y ajustar stock'
                    : act === 'correct'
                      ? 'Guardar recuento'
                      : act === 'claim'
                        ? 'Marcar como reclamada'
                        : 'Resolver incidencia'}
                </ActionButton>
              </div>
            </>
          ) : (
            <>
              <div className="ic-fields">
                <label>
                  Unidades afectadas
                  <input
                    name="units"
                    type="number"
                    min={1}
                    max={doc}
                    required
                    defaultValue={count}
                    disabled={!edit}
                  />
                </label>
                <label>
                  Fecha
                  <input type="date" name="day" defaultValue={x.fecha_incidencia} required disabled={!edit} />
                </label>
              </div>
              <div className="ic-bottom">
                <textarea
                  name="notes"
                  aria-label="Observaciones"
                  disabled={!edit}
                  rows={2}
                  defaultValue={x.observaciones}
                />
                {edit && <ActionButton action="save" className="primary">Guardar cambios</ActionButton>}
              </div>
            </>
          )}
        </form>
      )}
      {error && (
        <div role="alert" className="od-msg">
          {error}
        </div>
      )}
    </div>
  )
}
