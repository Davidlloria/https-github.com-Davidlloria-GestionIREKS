export const root = '/warehouse/workspace/'
export type Location = { id: string; name: string }
export type Move = {
  id: number
  warehouse_id?: string
  article: string
  units: number
  day: string
  lot: string
  expiry: string | null
  order: string
  doc: string
  manual: boolean
  reversed: boolean
}
export type Product = {
  name: string
  ref: string
  weight: number
  maker: string
  family: string
  sub: string
}
export type Ledger = {
  stock: Move[]
  moves: Move[]
  today: string
  minimum: number
  options: [string, string, string][]
  products: Record<string, Product>
}
export type Row = Move & Product & { days: number | null; kg: number; status: string; concept: string }
export const fmt = (v: number) =>
  v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const date = (s: string | null) => (s ? s.split('-').reverse().join('/') : '—')
export const match = (s: string, q: string) =>
  q
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((x) => s.toLowerCase().includes(x))
export const states = ['Caducado', 'Próximo', 'Bajo stock', 'Correcto']
export const meta = (doc: string) =>
  Object.fromEntries(
    doc
      .split('|')
      .slice(1)
      .map((s) => [s.split(':')[0], s.slice(s.indexOf(':') + 1)]),
  )
export function describe(m: Move, d: Ledger, min: number): Row {
  const p = d.products[m.article] ?? {
    name: 'Sin ficha',
    ref: '—',
    weight: 0,
    maker: '',
    family: '',
    sub: '',
  }
  const days = m.expiry ? Math.round((Date.parse(m.expiry) - Date.parse(d.today)) / 86400000) : null
  const status =
    states[days !== null && days < 0 ? 0 : days !== null && days <= 30 ? 1 : m.units < min ? 2 : 3]
  const concept = m.reversed
    ? 'Anulado'
    : m.doc.startsWith('MANUAL-REV')
      ? 'Anulación'
      : meta(m.doc).MOT || m.doc.replace(/^IGSA[ _:-]*/i, '')
  return { ...m, ...p, status, days, concept, kg: Math.abs(m.units) * p.weight, units: Math.abs(m.units) }
}
export const keyOf = (r: { article: string; lot: string; expiry: string | null }) =>
  JSON.stringify([r.article, r.lot, r.expiry || ''])
export type Origin = { article: string; code: string; year: number; stockLocation?: string }
