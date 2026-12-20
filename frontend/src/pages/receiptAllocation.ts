import { sum } from './orderLedger'
export type Candidate = { pedido_id: string; numero: string; fecha: string; pendiente: number }
export const round = (v: number) => Math.round(v * 1e6) / 1e6
export function oldestFirst(candidates: Candidate[], total: number, reserved: Record<string, number>) {
  const result = { ...reserved }
  let remaining = round(total - sum(Object.values(reserved), (n) => n))
  for (const c of [...candidates].sort(
    (a, b) => a.fecha.localeCompare(b.fecha) || a.numero.localeCompare(b.numero, 'es', { numeric: true }),
  )) {
    const min = reserved[c.pedido_id] ?? 0
    const n = Math.max(0, Math.min(remaining, round(c.pendiente - min)))
    result[c.pedido_id] = round(min + n)
    remaining = round(remaining - n)
  }
  return result
}
