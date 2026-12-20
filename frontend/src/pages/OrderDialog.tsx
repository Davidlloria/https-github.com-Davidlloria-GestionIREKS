import { useState, type FormEvent } from 'react'
import { apiGet, apiPut, apiPostForm } from '../api/http'
import {
  createOrderItem,
  updateOrderItem,
  deleteOrderItem,
  importOrderAlbaranPdfUpload,
  importOrderFacturaPdfUpload,
} from '../api/orders'
import { useAsyncResource } from '../features/useAsyncResource'

import {
  base,
  visibleNumber,
  isCadelsa,
  date,
  fmt,
  today,
  project,
  type Desk,
  type Order,
  type Note,
  type Receipt,
  type Line,
  type Billed,
} from './orderLedger'
export type Task = {
  kind: string
  receiptId?: string
  pending?: Desk['pending'][string][number]
  note?: Note
  line?: Receipt
  all?: boolean
  item?: Line

  bill?: Billed
}
type Mail = { to_email: string; subject: string; body: string }
type Preview = {
  source_ref: string
  lines: { name: string; reference: string; issue: string; source: { units: number } }[]
}
type Props = {
  task: Task
  o?: Order
  d: Desk
  orders: Order[]
  close: () => void
  run: (fn: () => Promise<unknown>) => Promise<void>
  busy: boolean
  msg: string
  go: (k: string) => void
}
export function OrderDialog({ task, o, d, orders, close, run, busy, msg, go }: Props) {
  const { kind: k, note, item, bill: b } = task
  const pid = o?.pedido_id || '',
    p = project(d, pid)
  const cad = k === 'Importar Cadelsa'
  const [warehouse, W] = useState(
    cad ? d.warehouses.find((a) => /cadelsa/i.test(a.label))?.value || '' : o?.almacen_id || '',
  )
  const [day, D] = useState(cad ? today() : o?.pedido_fecha || today())
  const [selected, L] = useState(item?.item_id || '')
  const [preview, V] = useState(''),
    [token, setToken] = useState(''),
    [error, E] = useState('')
  const [reading, setReading] = useState(false)
  const [file, setFile] = useState<File>()
  const [direct, M] = useState(false)
  const mail = useAsyncResource(
    () => (k === 'Enviar' ? apiGet<Mail>(base + 'mail/' + pid) : Promise.resolve(null)),
    null,
    [k, pid],
  )
  const pending = p.own.filter((r) => note && note.albaran_id === r.albaran_id && r.recepcion_fisica_pendiente)
  const product = (id: string) => d.products[id]?.name || 'Sin descripción'
  const single = p.lines.find((l) => l.item_id === selected)
  const upload = k.startsWith('Importar')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget),
      str = (key: string) => String(data.get(key) || ''),
      num = (key: string) => Number(str(key))
    E('')
    if (upload && !preview) {
      if (!file || reading) return
      setReading(true)
      const form = new FormData()
      form.set('file', file)
      form.set('client', warehouse)
      form.set('day', day)
      if (cad)
        apiPostForm<Preview>(base + 'import/cadelsa', form)
          .then((res) => {
            setToken(res.source_ref)
            V(res.lines.map((a) => [a.reference, a.name, fmt(a.source.units), a.issue].join(' · ')).join('\n'))
          })
          .catch((e) => E(e.message))
          .finally(() => setReading(false))
      else
        apiPostForm<[Record<string, unknown>, Record<string, unknown>[]]>(
          base + 'import/preview/' + (k === 'Importar factura' ? 'invoice' : 'note'),
          form,
        )
          .then(([h, rows]) =>
            V(
              [h, ...rows]
                .map((row) =>
                  Object.entries(row)
                    .filter(([key]) => !key.startsWith('_'))
                    .map(([key, v]) => key + ': ' + v)
                    .join(' · '),
                )
                .join('\n'),
            ),
          )
          .catch((e) => E(e.message))
          .finally(() => setReading(false))
      return
    }
    if (
      (direct || k === 'Eliminar línea' || k === 'Confirmar recepción' || upload) &&
      !confirm(direct ? '¿Enviar ahora a ' + str('to_email') + '?' : '¿Confirmar la operación «' + k + '»?')
    )
      return
    void run(async () => {
      if (task.pending) {
        const a = task.pending
        await apiPut(base + 'pending/' + encodeURIComponent(a.origin) + '/' + encodeURIComponent(a.id), {
          expected: a.pending,
          quantity: num('qty'),
        })
      } else if (k === 'Añadir línea' || k === 'Editar línea') {
        const body = { articulo_id: str('product'), articulo_cantidad: num('qty') }
        if (single) await updateOrderItem(single.item_id, body)
        else await createOrderItem(pid, body)
      } else if (k === 'Eliminar línea' && single) await deleteOrderItem(single.item_id)
      else if (note) {
        const result = await apiPut(base + 'delivery/' + pid + '/' + note.albaran_id, {
          received_on: str('date'),
          corrections: Object.fromEntries(
            pending.filter((r) => num(r.item_id) !== r.articulo_cantidad).map((r) => [r.item_id, num(r.item_id)]),
          ),
        })
        if (!result) throw new Error('No se ha confirmado ninguna línea. Actualiza el pedido.')
      } else if (b) await apiPut(base + 'invoice/' + b.item_id, Object.fromEntries(data))
      else if (k === 'Enviar') return apiPut(base + 'mail/' + pid, { ...Object.fromEntries(data), direct })
      else if (upload && file) {
        if (cad) {
          const form = new FormData()
          form.set('file', file)
          form.set('client', warehouse)
          form.set('day', day)
          form.set('confirm', token)
          go(await apiPostForm<string>(base + 'import/cadelsa', form))
        } else {
          const res = await (k === 'Importar factura' ? importOrderFacturaPdfUpload : importOrderAlbaranPdfUpload)(
            pid,
            { file },
          )
          return [res.message, ...res.errors].join(' · ') || res.imported + ' líneas importadas'
        }
      }
    })
  }
  return (
    <div className="od-mask">
      <form role="dialog" aria-modal="true" aria-label={k} onSubmit={submit}>
        <h3>
          {k}{' '}
          {task.pending
            ? ' · ' +
              (orders.find((a) => a.pedido_id === task.pending?.origin && !isCadelsa(a))?.pedido_numero ||
                'Pedido de origen')
            : o && !cad && !isCadelsa(o)
              ? ' · ' + visibleNumber(o)
              : ''}
        </h3>
        <fieldset disabled={busy || reading} className="od-dialog">
          {cad && (
            <div className="od-tools">
              <label>
                Cliente / distribuidor
                <select
                  required
                  disabled={!!preview}
                  value={warehouse}
                  onChange={(e) => {
                    W(e.target.value)
                  }}
                >
                  <option value="">Selecciona…</option>
                  {d.warehouses
                    .filter((w) => w.value && /cadelsa/i.test(w.label))
                    .map((w) => (
                      <option key={w.value} value={w.value}>
                        {w.label}
                      </option>
                    ))}
                  {warehouse && !d.warehouses.some((w) => w.value === warehouse) && (
                    <option value={warehouse}>{o?.almacen_nombre}</option>
                  )}
                </select>
              </label>
              <label>
                Fecha
                <input required type="date" value={day} onChange={(e) => D(e.target.value)} />
              </label>
            </div>
          )}
          {k === 'Ayuda' && (
            <p>
              Selecciona un pedido para ver sus documentos. El violeta indica mercancía asignada a otro pedido. En
              Albarán selecciona una línea y pulsa Repartir. Confirma la recepción física solo al llegar al
              almacén. En Pendientes puedes seguir las asignaciones entre pedidos.
            </p>
          )}
          {task.pending && (
            <>
              <b>{product(task.pending.id)}</b>
              <span>Recibidas · {fmt(task.pending.documented)} uds.</span>
              <label>
                Cantidad pendiente
                <input
                  type="number"
                  step=".01"
                  min=".01"
                  max="1000000"
                  name="qty"
                  defaultValue={task.pending.pending}
                  required
                />
              </label>
              <small>Para dejar el pendiente a cero, usa Eliminar en el menú del pedido de origen.</small>
            </>
          )}
          {item && (
            <label>
              Línea
              <select value={selected} onChange={(e) => L(e.target.value)}>
                {p.lines.map((l) => (
                  <option key={l.item_id} value={l.item_id}>
                    {product(l.articulo_id)} · {fmt(l.articulo_cantidad)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {['Añadir línea', 'Editar línea'].includes(k) && (
            <div key={selected}>
              <label>
                Producto
                <select name="product" required defaultValue={single?.articulo_id}>
                  <option value="">Selecciona…</option>
                  {Object.entries(d.products).map(([id, a]) => (
                    <option value={id} key={id}>
                      {a.code} · {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Unidades
                <input
                  type="number"
                  name="qty"
                  min=".01"
                  step=".01"
                  required
                  defaultValue={single?.articulo_cantidad}
                />
              </label>
            </div>
          )}
          {note && (
            <>
              <label>
                Fecha de llegada
                <input type="date" name="date" required defaultValue={today()} />
              </label>
              <div className="od-scroll">
                {pending.map((r) => (
                  <label key={r.item_id}>
                    {product(r.articulo_id)} · Lote {r.articulo_lote} · {date(r.articulo_caducidad)} · Documento{' '}
                    {fmt(r.articulo_cantidad)} uds.
                    <input
                      type="number"
                      min="0"

                      required
                      step=".01"
                      name={r.item_id}
                      defaultValue={r.articulo_cantidad}
                    />
                  </label>
                ))}
              </div>
            </>
          )}
          {upload && (
            <input
              type="file"
              required
              disabled={!!preview}
              accept={cad ? '.pdf,.xlsx' : '.pdf'}
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          )}
          {preview && <pre className="od-scroll">{preview}</pre>}
          {b && (
            <div className="od-tools">
              {(
                [
                  'factura_numero',
                  'factura_fecha',
                  'albaran_numero',
                  'articulo_cantidad',
                  'articulo_kilos',
                  'precio_unitario',
                  'total_linea',
                ] as const
              ).map((key, i) => (
                <label key={key}>
                  {['Factura', 'Fecha', 'Albarán', 'Cantidad', 'Kg', 'Precio', 'Total'][i]}
                  <input
                    type={i === 1 ? 'date' : i < 3 ? 'text' : 'number'}
                    step="any"
                    name={key}
                    required={i !== 2}
                    defaultValue={b[key]}
                  />
                </label>
              ))}
            </div>
          )}
          {k === 'Enviar' &&
            (mail.error ||
              (mail.data && (
                <>
                  <label>
                    Destinatario
                    <input required name="to_email" defaultValue={mail.data.to_email} />
                  </label>
                  <label>
                    Asunto
                    <input name="subject" required defaultValue={mail.data.subject} />
                  </label>
                  <textarea name="body" rows={6} defaultValue={mail.data.body} />
                  <label>
                    <input type="checkbox" checked={direct} onChange={(e) => M(e.target.checked)} /> Enviar
                    directamente con Outlook
                  </label>
                </>
              )))}
        </fieldset>
        {(error || msg) && (
          <div role="alert" className="od-msg">
            {error || msg}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cerrar
          </button>
          {k !== 'Ayuda' && (
            <button className="primary" disabled={busy || (k === 'Enviar' && !mail.data)}>
              {busy
                ? 'Procesando…'
                : upload
                  ? preview
                    ? 'Confirmar importación'
                    : 'Vista previa'
                  : k === 'Enviar'
                    ? direct
                      ? 'Enviar'
                      : 'Abrir borrador en Outlook'
                    : k === 'Eliminar línea'
                      ? 'Eliminar'
                      : 'Guardar'}
            </button>
          )}
        </footer>
      </form>
    </div>
  )
}
