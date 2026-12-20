import { useState, type FormEvent } from 'react'
import { apiGet, apiPost, apiPut, apiPostForm, apiDelete } from '../api/http'
import {
  createOrder,
  updateOrder,
  createOrderItem,
  updateOrderItem,
  deleteOrderItem,
  importOrderAlbaranPdfUpload,
  importOrderFacturaPdfUpload,
} from '../api/orders'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import {
  base,
  visibleNumber,
  isCadelsa,
  date,
  fmt,
  today,
  sum,
  project,
  type Desk,
  type Order,
  type Note,
  type Receipt,
  type Line,
  type Billed,
  type Incident,
} from './orderLedger'
export type Task = {
  kind: string
  receiptId?: string
  pending?: Desk['pending'][string][number]
  note?: Note
  line?: Receipt
  item?: Line
  incident?: Incident
  bill?: Billed
}
type Review = {
  version: number
  fingerprint: string
  candidates: { pedido_id: string; numero: string; fecha: string; pendiente: number }[]
}
type Mail = { to_email: string; subject: string; body: string }
type Preview = {
  source_ref: string
  lines: { name: string; reference: string; issue: string; source: { units: number } }[]
}
type Props = {
  selectReceipt: (r: Receipt) => void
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
function Picture({ id }: { id: string }) {
  const q = useAsyncResource(() => apiGet<string>(base + 'image/' + id), '', [id])
  return q.data ? (
    <img alt="Incidencia" src={'data:image/jpeg;base64,' + q.data} />
  ) : (
    <small>{q.error || 'Cargando…'}</small>
  )
}
export function OrderDialog({ selectReceipt, task, o, d, orders, close, run, busy, msg, go }: Props) {
  const { kind: k, note, line, item, incident: x, bill: b } = task
  const can = useCan(),
    pid = o?.pedido_id || '',
    p = project(d, pid)
  const fresh = k === 'Nuevo pedido',
    full = fresh || k === 'Editar pedido',
    cad = k === 'Importar Cadelsa'
  const [warehouse, W] = useState(
    cad ? d.warehouses.find((a) => /cadelsa/i.test(a.label))?.value || '' : o?.almacen_id || '',
  )
  const hideNumber =
    isCadelsa(fresh ? undefined : o) || d.warehouses.some((w) => w.value === warehouse && /cadelsa/i.test(w.label))
  const [day, D] = useState(fresh || cad ? today() : o?.pedido_fecha || today())
  const [search, S] = useState(''),
    [filters, F] = useState(['', '', ''])
  const [counts, C] = useState<Record<string, number>>(() =>
    fresh ? {} : Object.fromEntries(p.items.map((a) => [a.id, a.qty])),
  )
  const [keys, K] = useState(() =>
    Array.from(
      new Set([
        ...(fresh ? [] : p.lines.map((l) => l.articulo_id)),
        ...Object.keys(d.products).filter((id) => d.products[id].active),
      ]),
    ),
  )
  const [prev, P] = useState(''),
    [selected, L] = useState(item?.item_id || '')
  const [preview, V] = useState(''),
    [token, setToken] = useState(''),
    [error, E] = useState('')
  const [reading, setReading] = useState(false)
  const [file, setFile] = useState<File>()
  const [allocation, A] = useState(line?.split || {})
  const [extra, X] = useState(
    line && !line.review ? Math.max(0, line.units - sum(Object.values(line.split), (n) => n)) : 0,
  )
  const assigned = sum(Object.values(allocation), (n) => n) + extra
  const [direct, M] = useState(false)
  const review = useAsyncResource(
    () => (line ? apiGet<Review>(base + 'review/' + line.item_id) : Promise.resolve(null)),
    null,
    [line],
  )
  const mail = useAsyncResource(
    () => (k === 'Enviar' ? apiGet<Mail>(base + 'mail/' + pid) : Promise.resolve(null)),
    null,
    [k, pid],
  )
  const pending = p.own.filter((r) => note && note.albaran_id === r.albaran_id && r.recepcion_fisica_pendiente)
  const product = (id: string) => d.products[id]?.name || 'Sin descripción'
  const previous = orders
    .filter((a) => a.almacen_id === warehouse && a.pedido_fecha <= day && (fresh || a.pedido_id !== pid))
    .sort((a, b) => b.pedido_fecha.localeCompare(a.pedido_fecha))
  const last = project(d, prev || previous[0]?.pedido_id || '')
  const dims = ['maker', 'family', 'sub'] as const
  const matches = keys.filter((id) => {
    const a = d.products[id]
    return (
      (!a || dims.every((key, i) => !filters[i] || a[key] === filters[i])) &&
      ((a?.code || '') + ' ' + product(id)).toLowerCase().includes(search.toLowerCase())
    )
  })
  const single = p.lines.find((l) => l.item_id === selected)
  const sumkg = sum(keys, (id) => (counts[id] || 0) * (d.products[id]?.weight || 0))
  const upload = k.startsWith('Importar')
  const inc = ['Registrar faltante', 'Editar incidencia', 'Nueva incidencia'].includes(k)
  const images = d.images.filter((i) => i.incident === x?.incidencia_id)
  function move(id: string, n: number) {
    const i = keys.indexOf(id)
    if (i + n < 0 || i + n >= keys.length) return
    const a = [...keys]
    a.splice(i, 1)
    a.splice(i + n, 0, id)
    K(a)
  }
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
      (direct ||
        k === 'Eliminar línea' ||
        k === 'Confirmar recepción' ||
        k === 'Repartir' ||
        upload ||
        k === 'Gestionar faltante') &&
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
      } else if (full) {
        const lines = keys.filter((id) => counts[id] > 0).map((id) => ({ articulo_id: id, uds: counts[id] }))
        if (!lines.length) throw new Error('Añade al menos una cantidad.')
        const payload = {
          lines,
          pedido_fecha: day,
          pedido_numero: hideNumber && !fresh ? o!.pedido_numero : str('number'),
        }
        const saved = fresh
          ? await createOrder({ ...payload, almacen_id: warehouse, is_pending: data.has('pending') })
          : await updateOrder(pid, { ...payload, submit_mode: data.has('pending') ? 'pendiente' : 'consignar' })
        if (fresh) go(saved.pedido_id)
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
      } else if (line && review.data) {
        const { version, fingerprint } = review.data
        await apiPut(base + 'review/' + line.item_id, {
          version,
          fingerprint,
          allocations: allocation,
          excess: extra,
        })
      } else if (k === 'Registrar faltante')
        await apiPost(base + 'shortage/' + pid + '/' + str('line'), {
          received: num('qty'),
          observations: str('text'),
          incident_date: str('date'),
        })
      else if (inc) {
        const body = { unidades_afectadas: num('qty'), observaciones: str('text'), fecha_incidencia: str('date') }
        if (x) await apiPut(base + 'incident/' + x.incidencia_id, body)
        else await apiPost(base + 'incident/' + pid + '/' + str('line'), body)
      } else if (k === 'Gestionar faltante' && x)
        await apiPut(base + 'shortage/' + x.incidencia_id, {
          action: str('action'),
          reference: str('ref'),
          replacement: str('replacement'),
        })
      else if (k === 'Imágenes' && x && file) {
        const form = new FormData()
        form.set('file', file)
        await apiPostForm(base + 'image/' + x.incidencia_id, form)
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
            : o && !fresh && !cad && !isCadelsa(o)
              ? ' · ' + visibleNumber(o)
              : ''}
        </h3>
        <fieldset disabled={busy || reading} className="od-dialog">
          {(full || cad) && (
            <div className="od-tools">
              <label>
                Cliente / distribuidor
                <select
                  required
                  disabled={(!fresh && !cad) || !!preview}
                  value={warehouse}
                  onChange={(e) => {
                    W(e.target.value)
                    P('')
                  }}
                >
                  <option value="">Selecciona…</option>
                  {d.warehouses
                    .filter((w) => w.value && (!cad || /cadelsa/i.test(w.label)))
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
              {full && (
                <>
                  {!hideNumber && (
                    <label>
                      Número
                      <input name="number" defaultValue={fresh ? '' : o?.pedido_numero} />
                    </label>
                  )}
                  <label>
                    Pedido anterior
                    <select value={prev} onChange={(e) => P(e.target.value)}>
                      <option value="">Último</option>
                      {previous.map((a) => (
                        <option key={a.pedido_id} value={a.pedido_id}>
                          {visibleNumber(a) && visibleNumber(a) + ' · '}
                          {date(a.pedido_fecha)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
          )}
          {full && (
            <>
              <div className="od-tools">
                <input
                  type="search"
                  placeholder="Referencia o producto"
                  value={search}
                  onChange={(e) => S(e.target.value)}
                />
                {dims.map((dim, i) => (
                  <select
                    key={dim}
                    value={filters[i]}
                    onChange={(e) => F(filters.map((a, j) => (j === i ? e.target.value : a)))}
                  >
                    <option value="">{['Fabricante', 'Familia', 'Subfamilia'][i]}</option>
                    {[
                      ...new Set(
                        Object.values(d.products)
                          .map((a) => a[dim])
                          .filter(Boolean),
                      ),
                    ]
                      .sort()
                      .map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                  </select>
                ))}
              </div>
              <div className="od-scroll">
                <table>
                  <thead>
                    <tr>
                      {['Ref.', 'Artículo', 'Peso', 'Uds.', 'Kg', 'Anterior', 'Pend.', 'Orden'].map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((id) => {
                      const a = d.products[id],
                        past = last.items.find((l) => l.id === id)
                      return (
                        <tr key={id}>
                          <td>{a?.code}</td>
                          <td>{product(id)}</td>
                          <td>{fmt(a?.weight || 0)}</td>
                          <td>
                            <input
                              aria-label={product(id)}
                              type="number"
                              min="0"
                              step=".01"
                              value={counts[id] ?? ''}
                              onChange={(e) => C({ ...counts, [id]: +e.target.value })}
                            />
                          </td>
                          <td>{fmt((counts[id] || 0) * (a?.weight || 0))}</td>
                          <td>{fmt(past?.qty || 0)}</td>
                          <td>{fmt(sum(d.pending?.[warehouse] ?? [], (a) => (a.id === id ? a.pending : 0)))}</td>
                          <td>
                            <button type="button" onClick={() => move(id, -1)}>
                              ↑
                            </button>
                            <button type="button" onClick={() => move(id, 1)}>
                              ↓
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <footer>
                {fmt(sum(keys, (id) => counts[id] || 0))} uds. · {fmt(sumkg)} kg
                <label>
                  <input type="checkbox" name="pending" defaultChecked={!fresh && o?.pedido_estado === 'P'} />{' '}
                  Pendiente
                </label>
              </footer>
            </>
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
          {line && (
            <>
              <label>
                Albarán · artículo · lote
                <select
                  disabled={busy}
                  value={line.item_id}
                  onChange={(e) => {
                    const r = p.own.find((a) => a.item_id === e.target.value)
                    if (!r) return
                    const dirty =
                      Object.keys({ ...line.split, ...allocation }).some(
                        (id) => (allocation[id] || 0) !== (line.split[id] || 0),
                      ) ||
                      extra !==
                        (line.review ? 0 : Math.max(0, line.units - sum(Object.values(line.split), (n) => n)))
                    if (!dirty || window.confirm('¿Descartar el reparto sin guardar y cambiar de línea?'))
                      selectReceipt(r)
                  }}
                >
                  {p.own.map((r) => (
                    <option key={r.item_id} value={r.item_id}>
                      {r.review ? 'Revisar · ' : ''}
                      {r.albaran_numero} · {product(r.articulo_id)} · {r.articulo_lote || 'Sin lote'} ·{' '}
                      {fmt(r.units)} uds.
                    </option>
                  ))}
                </select>
              </label>
              <b>
                {product(line.articulo_id)} · Lote {line.articulo_lote} · {fmt(line.units)} uds.
              </b>
              <div className="od-scroll">
                {review.error ||
                  review.data?.candidates.map((a) => (
                    <label key={a.pedido_id}>
                      Pedido {!hideNumber && a.numero} · {date(a.fecha)} · Disponible {fmt(a.pendiente)}
                      <input
                        type="number"
                        min="0"
                        max={a.pendiente}
                        step=".01"
                        value={allocation[a.pedido_id] ?? ''}
                        onChange={(e) => A({ ...allocation, [a.pedido_id]: +e.target.value })}
                      />
                    </label>
                  ))}
              </div>
              <label>
                Excedente sin asignar
                <input type="number" min="0" step=".01" value={extra} onChange={(e) => X(+e.target.value)} />
              </label>
              <b>Por repartir {fmt(line.units - assigned)} uds.</b>
            </>
          )}
          {inc && (
            <>
              {!x && (
                <label>
                  Artículo y lote
                  <select name="line" required defaultValue={task.receiptId}>
                    {p.own
                      .filter((r) => k !== 'Registrar faltante' || !r.recepcion_fisica_pendiente)
                      .map((r) => (
                        <option key={r.item_id} value={r.item_id}>
                          {product(r.articulo_id)} · {r.articulo_lote} · {r.albaran_numero}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Fecha
                <input type="date" name="date" required defaultValue={x?.fecha_incidencia || today()} />
              </label>
              <label>
                {k === 'Registrar faltante' ? 'Unidades recibidas' : 'Unidades afectadas'}
                <input
                  name="qty"
                  required
                  type="number"
                  step={k === 'Registrar faltante' ? '.01' : '1'}
                  min="0"
                  defaultValue={x?.unidades_afectadas}
                />
              </label>
              <label>
                Observaciones
                <textarea name="text" required defaultValue={x?.observaciones} />
              </label>
            </>
          )}
          {k === 'Gestionar faltante' && (
            <>
              <select name="action">
                <option value="confirm">Confirmar faltante</option>
                <option value="claim">Reclamar</option>
                <option value="abono">Abono</option>
                <option value="reposicion">Reposición</option>
                <option value="error_recuento">Error de recuento</option>
              </select>
              <label>
                Referencia
                <input name="ref" />
              </label>
              <label>
                Línea de reposición
                <select name="replacement">
                  <option value="">Sin reposición</option>
                  {d.receipts
                    .filter(
                      (r) => r.articulo_id === p.own.find((a) => a.item_id === x?.albaran_item_id)?.articulo_id,
                    )
                    .map((r) => (
                      <option key={r.item_id} value={r.item_id}>
                        {r.albaran_numero} · {r.articulo_lote} · {fmt(r.units)}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          {k === 'Imágenes' && (
            <div className="od-scroll">
              {images.map((a) => (
                <div key={a.id}>
                  <Picture id={a.id} />
                  {can('orders', 8) && (
                    <button
                      type="button"
                      onClick={() => confirm('¿Eliminar imagen?') && run(() => apiDelete(base + 'image/' + a.id))}
                    >
                      Eliminar imagen
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {(upload || (k === 'Imágenes' && can('orders', 2))) && (
            <input
              type="file"
              required
              disabled={!!preview}
              accept={upload ? (cad ? '.pdf,.xlsx' : '.pdf') : '.png,.jpg,.jpeg'}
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
          {k !== 'Ayuda' && (k !== 'Imágenes' || can('orders', 2)) && (
            <button
              className="primary"
              disabled={
                busy ||
                (!!line && (!review.data || Math.abs(line.units - assigned) > 0.000001)) ||
                (k === 'Enviar' && !mail.data)
              }
            >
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
