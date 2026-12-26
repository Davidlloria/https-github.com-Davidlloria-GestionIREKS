import { ActionButton } from '../components/AppButton'
import { type FormEvent } from 'react'
import { apiPut } from '../api/http'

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
} from './orderLedger'
export type Task = {
  kind: string
  receiptId?: string
  pending?: Desk['pending'][string][number]
  note?: Note
  line?: Receipt
  all?: boolean
  focusId?: string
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
}
export function OrderDialog({ task, o, d, orders, close, run, busy, msg }: Props) {
  const { kind: k, note } = task
  const pid = o?.pedido_id || '',
    p = project(d, pid)
  const pending = p.own.filter((r) => note && note.albaran_id === r.albaran_id && r.recepcion_fisica_pendiente)
  const product = (id: string) => d.products[id]?.name || 'Sin descripción'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget),
      str = (key: string) => String(data.get(key) || ''),
      num = (key: string) => Number(str(key))
    if (k === 'Confirmar recepción' && !confirm('¿Confirmar la operación «' + k + '»?')) return
    void run(async () => {
      if (task.pending) {
        const a = task.pending
        await apiPut(base + 'pending/' + encodeURIComponent(a.origin) + '/' + encodeURIComponent(a.id), {
          expected: a.pending,
          quantity: num('qty'),
        })
      } else if (note) {
        const result = await apiPut(base + 'delivery/' + pid + '/' + note.albaran_id, {
          received_on: str('date'),
          corrections: Object.fromEntries(
            pending.filter((r) => num(r.item_id) !== r.articulo_cantidad).map((r) => [r.item_id, num(r.item_id)]),
          ),
        })
        if (!result) throw new Error('No se ha confirmado ninguna línea. Actualiza el pedido.')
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
            : o && !isCadelsa(o)
              ? ' · ' + visibleNumber(o)
              : ''}
        </h3>
        <fieldset disabled={busy} className="od-dialog">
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
        </fieldset>
        {msg && (
          <div role="alert" className="od-msg">
            {msg}
          </div>
        )}
        <footer>
          <ActionButton action="close" type="button" disabled={busy} onClick={close}>
            Cerrar
          </ActionButton>
          {k !== 'Ayuda' && (
            <ActionButton action="save" className="primary" disabled={busy}>
              {busy ? 'Procesando…' : 'Guardar'}
            </ActionButton>
          )}
        </footer>
      </form>
    </div>
  )
}
