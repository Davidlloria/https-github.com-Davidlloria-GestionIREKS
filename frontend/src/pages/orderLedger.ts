import { apiGet } from '../api/http'
import { listOrders } from '../api/orders'
import type { OrderListItem } from '../types/api'

export type Order = OrderListItem
export type Line = { item_id: string; pedido_id: string; articulo_id: string; articulo_cantidad: number }
export type Note = { pedido_id: string; albaran_id: string; albaran_numero: string; albaran_fecha: string }
export type Receipt = Line &
  Note & {
    articulo_codigo: string
    articulo_lote: string
    articulo_caducidad: string
    recepcion_fisica_pendiente: boolean
    fecha_recepcion_fisica: string
    units: number
    review: boolean
    split: Record<string, number>
  }
export type Invoice = {
  pedido_id: string
  factura_id: string
  factura_numero: string
  factura_fecha: string
  albaran_numero: string
  total_factura: number
}
export type Billed = Line &
  Invoice & {
    articulo_descripcion: string
    articulo_codigo: string
    articulo_kilos: number
    precio_unitario: number
    total_linea: number
  }
export type Incident = {
  pedido_id: string
  albaran_item_id: string
  incidencia_id: string
  fecha_incidencia: string
  unidades_afectadas: number
  observaciones: string
  shortage?: string
  tracking?: {
    documented: number
    counted: number
    confirmed: boolean
    resolution: string
    reference: string
    replacement: string
    choices: { id: string; available: number }[]
    history: { fecha: string; accion: string; detalle: string }[]
  }
}
export type Product = {
  short_code?: string
  mapping_pending?: boolean
  name: string
  code: string
  weight: number
  maker: string
  family: string
  sub: string
  active: boolean
}
export type Desk = {
  pending: Record<string, { origin: string; id: string; qty: number; documented: number; pending: number }[]>
  products: Record<string, Product>
  warehouses: { label: string; value: string }[]
  lines: Line[]
  receipts: Receipt[]
  notes: Note[]
  incidents: Incident[]
  images: { incident: string; id: string; name: string; mime: string; size: number }[]
  invoices: Invoice[]
  billed: Billed[]
  cancelled: Record<string, Record<string, number>>
}
export const base = '/orders/desk/'
export const fmt = (n: number) =>
  n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true })
export const date = (v: string) => (v ? v.split('-').reverse().join('/') : '—')
export function today() {
  const d = new Date()
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export const sum = <T>(list: T[], field: (r: T) => number) => list.reduce((s, r) => s + field(r), 0)
export async function loadDesk() {
  const orders: Order[] = []
  while (true) {
    const page = await listOrders({ limit: 500, offset: orders.length })
    orders.push(...page.items)
    if (!page.items.length || orders.length >= page.total) break
  }
  const data = await apiGet<Desk>(base + 'data')
  return { orders, data }
}
export function project(d: Desk, pid: string) {
  const lines = d.lines.filter((l) => l.pedido_id === pid)
  const notes = d.notes.filter((l) => l.pedido_id === pid)
  const own = d.receipts.filter((r) => r.pedido_id === pid)
  const links = d.receipts.flatMap((r) =>
    Object.entries(r.split)
      .filter(([id]) => id !== r.pedido_id && (id === pid || r.pedido_id === pid))
      .map(([id, qty]) => ({ r, qty, out: id !== pid, other: id === pid ? r.pedido_id : id })),
  )
  const incidents = d.incidents.filter((l) => l.pedido_id === pid)
  const items = Array.from(new Set(lines.map((l) => l.articulo_id))).map((id) => {
    const linesFor = lines.filter((l) => l.articulo_id === id)
    const qty = sum(linesFor, (l) => l.articulo_cantidad)
    const splits = d.receipts.filter((r) => r.articulo_id === id && r.split[pid] > 0)
    const received = sum(splits, (r) => (r.recepcion_fisica_pendiente ? 0 : r.split[pid]))
    const documented = sum(splits, (r) => r.split[pid])
    const credit = d.cancelled[pid]?.[id] || 0
    const pending = Math.max(0, qty - credit - documented)
    return {
      id,
      qty,
      received,
      documented,
      credit,
      pending,
      outstanding: Math.max(0, qty - credit - received),
      shared: links.some((link) => link.r.articulo_id === id && link.qty > 0),
      incident: incidents.some((incident) =>
        own.some((r) => r.articulo_id === id && r.item_id === incident.albaran_item_id),
      ),
      splits,
      lines: linesFor,
      w: d.products[id]?.weight || 0,
    }
  })
  const complete = items.length && items.every((i) => i.received + i.credit >= i.qty)
  const status = incidents.some((i) => i.shortage && i.shortage !== 'resuelta')
    ? 'Incidencia'
    : own.some((r) => r.review)
      ? 'Revisar'
      : complete
        ? 'Recibido'
        : own.some((r) => r.recepcion_fisica_pendiente)
          ? 'En tránsito'
          : items.some((i) => i.received > 0)
            ? 'Parcial'
            : ''
  return { lines, items, notes, own, links, incidents, status }
}

export function isCadelsa(o?: Order) {
  return /cadelsa/i.test(o?.almacen_nombre ?? '')
}
export function visibleNumber(o: Order) {
  return isCadelsa(o) ? '' : o.pedido_numero
}

export function groupCases(items: Incident[]) {
  const map = new Map<string, Incident[]>()
  for (const item of items) {
    const id = item.albaran_item_id
    const list = map.get(id) ?? []
    list.push(item)
    map.set(id, list)
  }
  return map
}
