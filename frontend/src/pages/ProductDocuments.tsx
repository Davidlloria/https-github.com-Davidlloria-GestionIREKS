import { ActionButton } from '../components/AppButton'
import { FileText, FolderOpen, Mail, MessageCircle, Link2, X } from 'lucide-react'
import { useState } from 'react'
import { apiGet, apiPut } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { Grid, Modal, Select } from './productUi'
import { base, useRights, errorText, type Product, type Option } from './productData'
type Doc = { document_id: string; name: string; category: string; modified_at: string; origin: string }
type Review = {
  status: string
  product_code: string
  document_code: string
  product_manufacturer: string
  document_manufacturer: string
}
export function Documents({
  p,
  attachments,
  attach,
}: {
  p: Product
  attachments: Record<string, string>
  attach: (x: Record<string, string>) => void
}) {
  const { edit } = useRights(),
    ids = Object.keys(attachments),
    [modal, open] = useState(''),
    [busy, set] = useState(false),
    [msg, say] = useState('')
  const aid = encodeURIComponent(p.articulo_id)
  const docs = useAsyncResource(() => apiGet<Doc[]>(base + 'documents/' + aid), [], [aid])
  const sheets = useAsyncResource(
    () => (modal === 'Vincular' ? apiGet<Option[]>(base + 'library') : Promise.resolve([])),
    [],
    [modal],
  )
  const contacts = useAsyncResource(
    () =>
      modal === 'WhatsApp' ? apiGet<{ phone: string; label: string }[]>(base + 'recipients') : Promise.resolve([]),
    [],
    [modal],
  )
  const [doc, choose] = useState(''),
    [phone, number] = useState(''),
    [to, sendTo] = useState(''),
    [subject, title] = useState('Ficha técnica · ' + p.articulo_descripcion),
    [body, write] = useState(''),
    [signature, sign] = useState(true)
  async function act(cmd: string) {
    set(true)
    say('')
    try {
      if (cmd === 'Vincular') {
        const path = aid + '/' + encodeURIComponent(doc)
        const check = await apiGet<Review>(base + 'check/' + path)
        if (check.status === 'conflict') throw Error('La referencia o el fabricante no coinciden.')
        if (
          check.status === 'review' &&
          !confirm(
            'Revisa producto y documento antes de vincular. ' +
              [
                check.product_manufacturer,
                check.product_code,
                ' / ',
                check.document_manufacturer,
                check.document_code,
              ].join(' '),
          )
        )
          return
        await apiPut(base + 'link/' + path + '?reviewed=' + (check.status === 'review'), {})
        docs.reload()
      } else
        await apiPut(base + 'documents/' + cmd, {
          ids,
          phone,
          recipients: to
            .split(/[;,]/)
            .map((x) => x.trim())
            .filter(Boolean),
          subject,
          body,
          signature,
        })
      open('')
    } catch (e) {
      say(errorText(e))
    } finally {
      set(false)
    }
  }
  const notice = msg || docs.error || contacts.error || sheets.error
  return (
    <>
      {notice && !modal && <div role="alert">{notice}</div>}
      <Grid
        heads={['Ficha técnica', 'Categoría', 'Fecha', 'Origen']}
        rows={docs.data.map((d) => [
          (ids.includes(d.document_id) ? '✓  ' : '') + d.name,
          d.category,
          d.modified_at,
          d.origin,
        ])}
        dates={[2]}
        choose={(i) => {
          const id = docs.data[i].document_id
          const next = { ...attachments }
          if (ids.includes(id)) delete next[id]
          else next[id] = docs.data[i].name
          attach(next)
        }}
      />
      <div className="pr-tools">
        <ActionButton action="attach" customIcon
          disabled={!edit || busy}
          onClick={() => {
            choose('')
            open('Vincular')
          }}
        >
          <Link2 />
          Vincular ficha
        </ActionButton>
        {['open', 'folder', 'mail', 'chat'].map((cmd, i) => (
          <ActionButton action={cmd==='mail'?'mail':cmd==='folder'?'open':cmd==='chat'?'chat':'pdf'} customIcon
            key={cmd}
            data-action={cmd}
            disabled={!edit || busy || !ids.length || (cmd !== 'mail' && ids.length !== 1)}
            onClick={() => (i < 2 ? act(cmd) : open(i === 2 ? 'Correo' : 'WhatsApp'))}
          >
            {
              [
                <FileText key="pdf" />,
                <FolderOpen key="folder" />,
                <Mail key="mail" />,
                <MessageCircle key="chat" />,
              ][i]
            }
            {['Abrir PDF', 'Carpeta', 'Correo', 'WhatsApp'][i]}
          </ActionButton>
        ))}
        {ids.length} seleccionadas{' '}
        {ids.length > 0 && (
          <ActionButton action="reset" customIcon onClick={() => attach({})}>
            <X />
            Limpiar
          </ActionButton>
        )}
      </div>
      {modal && (
        <Modal title={modal} close={() => open('')}>
          {notice && <div role="alert">{notice}</div>}
          {modal === 'Vincular' ? (
            <Select
              label="Biblioteca"
              options={sheets.data}
              empty="Selecciona una ficha técnica"
              value={doc}
              onChange={choose}
            />
          ) : (
            <>
              {modal === 'Correo' ? (
                <>
                  <div className="pr-list">
                    {Object.entries(attachments).map(([key, name]) => (
                      <div key={key}>{name}</div>
                    ))}
                  </div>
                  <input
                    placeholder="Destinatarios separados por punto y coma"
                    value={to}
                    onChange={(e) => sendTo(e.target.value)}
                  />
                  <input placeholder="Asunto" value={subject} onChange={(e) => title(e.target.value)} />
                  <label>
                    <input type="checkbox" checked={signature} onChange={(e) => sign(e.target.checked)} /> Incluir
                    firma
                  </label>
                </>
              ) : (
                <>
                  <Select
                    label="Contacto"
                    value={phone}
                    options={contacts.data.map((x) => ({ name: x.label, id: x.phone }))}
                    empty="Selecciona contacto"
                    onChange={number}
                  />
                  <input placeholder="Teléfono" value={phone} onChange={(e) => number(e.target.value)} />
                  Adjunta manualmente el PDF desde la carpeta que se abrirá.
                </>
              )}
              <textarea placeholder="Mensaje" value={body} onChange={(e) => write(e.target.value)} />
            </>
          )}
          <ActionButton action="mail"
            className="primary"
            disabled={busy || (modal === 'Vincular' && !doc)}
            onClick={() => act(modal === 'Correo' ? 'mail' : modal === 'WhatsApp' ? 'chat' : modal)}
          >
            {modal === 'Correo' ? 'Abrir borrador' : modal === 'WhatsApp' ? 'Abrir WhatsApp' : 'Vincular'}
          </ActionButton>
        </Modal>
      )}
    </>
  )
}
