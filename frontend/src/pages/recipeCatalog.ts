import { listRecipes } from '../api/recipes'
import { listCustomers } from '../api/customers'
import type { RecipeListItem as R } from '../types/api'

async function collect<T>(
  fetchPage: (q: string, n: number, start: number) => Promise<{ items: T[]; total: number }>,
) {
  const rows: T[] = []
  for (;;) {
    const p = await fetchPage('', 100, rows.length)
    rows.push(...p.items)
    if (rows.length >= p.total || !p.items.length) return rows
  }
}
export async function ingredientMatches(term: string) {
  if (!term.trim()) return new Set<number | null>()
  const matches = await collect<R>((_, limit, offset) => listRecipes(term.trim(), limit, offset))
  return new Set(matches.map((x) => x.id))
}
export async function catalog() {
  const [rows, customers] = await Promise.all([collect(listRecipes), collect(listCustomers).catch(() => [])])
  return { rows, names: new Map(customers.map((c) => [c.cliente_id, c.cliente_nombre_comercial || c.cliente_id])) }
}
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export function groupRecipes(
  rows: R[],
  names: Map<string, string>,
  clients: boolean,
  q: string,
  filter: string,
  matches?: Set<number | null>,
) {
  const bases = new Map(rows.filter((r) => r.es_base).map((r) => [r.id, r]))
  const groups = new Map<string, R[]>()
  const owner = (r: R) => names.get(r.cliente_id) || r.cliente_id || 'Sin cliente'
  const parent = (r: R) => (r.receta_base_id ? bases.get(r.receta_base_id) : undefined)
  const match = (r: R) =>
    matches?.has(r.id) || fold([r.nombre, r.codigo_receta, r.proceso, owner(r)].join(' ')).includes(fold(q.trim()))
  for (const r of rows) {
    if (clients && !r.cliente_id) continue
    const base = parent(r)
    const key = clients
      ? r.cliente_id
      : r.es_base
        ? 'b' + r.id
        : base
          ? 'b' + base.id
          : r.receta_base_id
            ? 'missing'
            : 'own'
    if (!groups.has(key)) groups.set(key, [])
    if (r.es_base && !clients) groups.get(key)!.unshift(r)
    else groups.get(key)!.push(r)
  }
  return [...groups]
    .flatMap(([key, items]) => {
      const base = !clients && items[0].es_base ? items[0] : null
      if (
        (filter === 'linked' && (!base || items.length < 2)) ||
        (filter === 'single' && (!base || items.length > 1)) ||
        (filter === 'own' && key !== 'own')
      )
        return []
      const visible = items.filter(
        (r) => match(r) || (base && match(base)) || (clients && parent(r) && match(parent(r)!)),
      )
      if (!visible.length) return []
      if (base && visible[0] !== base) visible.unshift(base)
      return [
        {
          key,
          title: clients
            ? owner(items[0])
            : base?.nombre || (key === 'missing' ? 'Vínculo por revisar' : 'Propias de clientes'),
          items: visible,
        },
      ]
    })
    .sort((a, b) => a.title.localeCompare(b.title, 'es'))
}
