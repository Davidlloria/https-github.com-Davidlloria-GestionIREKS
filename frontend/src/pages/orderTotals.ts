import { sum, type Receipt } from './orderLedger'

export function orderTotals(items: { qty: number; received: number; w: number; documented: number }[]) {
  const units = sum(items, (a) => a.qty),
    kg = sum(items, (a) => a.qty * a.w)
  const received = sum(items, (a) => a.received),
    weight = sum(items, (a) => a.received * a.w)
  return {
    units,
    kg,
    received,
    weight,
    delta: received - units,
    deltaKg: weight - kg,
    documented: sum(items, (a) => a.documented * a.w),
  }
}

export function receiptTotals(lines: Receipt[], pid: string, weight: (r: Receipt) => number) {
  const arrived = lines.filter((r) => !r.recepcion_fisica_pendiente)
  const own = (r: Receipt) => r.split[pid] ?? 0
  const other = (r: Receipt) => sum(Object.entries(r.split), ([id, n]) => (id === pid ? 0 : n))
  return {
    units: sum(lines, (r) => r.articulo_cantidad),
    kg: sum(lines, (r) => r.articulo_cantidad * weight(r)),
    received: sum(arrived, (r) => r.units),
    receivedKg: sum(arrived, (r) => r.units * weight(r)),
    own: sum(arrived, own),
    ownKg: sum(arrived, (r) => own(r) * weight(r)),
    other: sum(arrived, other),
    otherKg: sum(arrived, (r) => other(r) * weight(r)),
  }
}
