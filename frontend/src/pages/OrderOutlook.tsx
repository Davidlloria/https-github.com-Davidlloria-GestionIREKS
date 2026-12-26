import { ActionButton } from '../components/AppButton'
import { useRef, useState } from 'react'
import { Mail, FileSpreadsheet, Maximize2, Minimize2, ExternalLink, Send, FilePenLine } from 'lucide-react'
import { apiPut } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { base, date, fmt, sum } from './orderLedger'
import { ExcelLines } from './OrderExcel'
import './OrderOutlook.css'

type Preview = {
  token: string
  file: string
  day: string
  week: number
  client: string
  lines: [string, string, number, number, number][]
  to_email: string
  subject: string
  body: string
}
type Props = { pid: string; close: () => void; done: (status: 'sent' | 'drafted') => void }
const url = base + 'outlook/'
function detail(text: string) {
  try {
    const d = JSON.parse(text).detail
    return typeof d === 'string' ? d : 'Revisa los campos del correo.'
  } catch {
    return text
  }
}
export function OrderOutlook({ pid, close, done }: Props) {
  const pending = useRef<Promise<Preview> | null>(null)
  const preview = useAsyncResource<Preview | null>(
    () => (pending.current ??= apiPut<Preview>(url + 'prepare/' + encodeURIComponent(pid))),
    null,
    [pid],
  )
  const p = preview.data
  const [direct, mode] = useState(false),
    [wide, expand] = useState(false),
    [confirming, review] = useState(false)
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [used, consume] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const [address, setAddress] = useState('')
  const kg = fmt(sum(p?.lines ?? [], (l) => l[4]))
  async function act(open: boolean) {
    if (!p || busy || (!open && used) || !form.current) return
    fail('')
    const data = new FormData(form.current)
    const value = (k: string) => String(data.get(k) || '').trim()
    if (!open) {
      expand(false)
      if (!value('to_email') || !value('subject') || !value('body')) {
        fail('Completa el destinatario, el asunto y el mensaje.')
        return
      }
      if (direct && !confirming) {
        setAddress(value('to_email'))
        review(true)
        return
      }
      consume(true)
    }
    review(false)
    lock(true)
    try {
      if (open) await apiPut(url + 'open/' + p.token)
      else
        done(
          await apiPut<'sent' | 'drafted'>(url + 'send/' + p.token, {
            to_email: value('to_email'),
            subject: value('subject'),
            body: value('body'),
            direct,
            confirmed: direct && confirming,
          }),
        )
    } catch (e) {
      fail(detail(e instanceof Error ? e.message : 'Comprueba Outlook antes de reintentar.'))
    } finally {
      lock(false)
    }
  }
  function select(isDirect: boolean) {
    mode(isDirect)
    review(false)
  }
  return (
    <div className="od-mask">
      <form
        ref={form}
        className="di om-mail"
        role="dialog"
        aria-modal="true"
        aria-label="Enviar pedido por Outlook"
        onSubmit={(e) => e.preventDefault()}
        onChange={() => review(false)}
      >
        <h3>
          <Mail />
          Enviar pedido por Outlook{' '}
          {p && (
            <small>
              {p.client} · Semana {p.week} · {date(p.day)}
            </small>
          )}
        </h3>
        {preview.loading && <div className="di-info">Preparando el Excel del histórico…</div>}
        {p && (
          <>
            <fieldset hidden={wide} disabled={busy || used} className="om-fields">
              <label>
                Para
                <input name="to_email" defaultValue={p.to_email} required />
              </label>
              <label>
                Asunto
                <input name="subject" defaultValue={p.subject} required />
              </label>
              <label>
                Mensaje
                <textarea name="body" rows={5} defaultValue={p.body} required />
              </label>
            </fieldset>
            <div className="om-file">
              <FileSpreadsheet />
              <div>
                <b>Excel adjunto · Hoja PEDIDO</b>
                <small>Histórico · {p.file}</small>
              </div>
              <ActionButton action="expand" aria-pressed={wide} customIcon type="button" onClick={() => expand(!wide)}>
                {wide ? (
                  <>
                    <Minimize2 />
                    Volver al correo
                  </>
                ) : (
                  <>
                    <Maximize2 />
                    Ampliar
                  </>
                )}
              </ActionButton>
              <ActionButton action="excel" customIcon type="button" disabled={busy || used} onClick={() => act(true)}>
                <ExternalLink />
                Abrir en Excel
              </ActionButton>
            </div>
            <ExcelLines lines={p.lines} />
          </>
        )}
        {error || preview.error ? (
          <div role="alert" className="di-error">
            {error || detail(preview.error)}
          </div>
        ) : (
          p && (
            <div role="status" className={direct ? 'di-warning' : 'di-detail'} data-kind="all">
              {confirming
                ? '¿Enviar a ' + address + ' el pedido de ' + kg + ' kg con ' + p.file + '?'
                : direct
                  ? 'El envío directo requiere confirmación.'
                  : 'Se abrirá un borrador en Outlook para revisarlo antes de enviar.'}
            </div>
          )
        )}
        <footer>
          {p && (
            <div className="om-mode">
              {[false, true].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  disabled={busy || used}
                  aria-pressed={direct === v}
                  onClick={() => select(v)}
                >
                  {v ? (
                    <>
                      <Send />
                      Envío directo
                    </>
                  ) : (
                    <>
                      <FilePenLine />
                      Borrador
                    </>
                  )}
                </button>
              ))}
            </div>
          )}
          <ActionButton action="close"
            type="button"
            disabled={busy}
            onClick={() => {
              if (confirming) review(false)
              else close()
            }}
          >
            {confirming ? 'Volver' : used ? 'Cerrar' : 'Cancelar'}
          </ActionButton>
          {p && (
            <ActionButton action="mail"
              type="button"
              disabled={busy || used}
              className={direct ? 'om-direct' : 'primary'}
              onClick={() => act(false)}
            >
              {busy
                ? 'Procesando…'
                : direct
                  ? confirming
                    ? 'Confirmar envío'
                    : 'Revisar envío'
                  : 'Abrir borrador en Outlook'}
            </ActionButton>
          )}
        </footer>
      </form>
    </div>
  )
}
