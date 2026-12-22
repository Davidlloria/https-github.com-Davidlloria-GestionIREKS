import { useCan } from '../session'
import { apiGet } from '../api/http'
import { listIreksIngredients } from '../api/ingredients'
import type { IngredientIreksRead, IngredientIreksListPayload } from '../types/ingredients'
export type Product = IngredientIreksRead
export type Option = { id: string; name: string; parent_id?: string; code?: string }
export type Catalogs = Record<keyof IngredientIreksListPayload['catalogs'], Option[]>
export type Ref = {
  articulo_id: string
  distribuidor_id: string
  articulo_referencia_distribuidor: string
  articulo_descripcion_distribuidor: string
  articulo_referencia_fabricante?: string
  articulo_descripcion_fabricante?: string
}
export type Cell = number | string | null
export const base = '/ingredients/products/',
  ireks = '/ingredients/ireks'
export const fmt = (n: number) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
export const date = (s: string) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—')
export const year = new Date().getFullYear()
export const errorText = (e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e)
  try {
    const d = JSON.parse(msg).detail
    return typeof d === 'string' ? d : 'Revisa los campos del formulario.'
  } catch {
    return msg
  }
}
export function useRights() {
  const can = useCan()
  return { add: can('ingredients', 2), edit: can('ingredients', 4), del: can('ingredients', 8) }
}
export async function loadProducts() {
  const first = await listIreksIngredients('', 1000, 0)
  while (first.items.length < first.total) {
    const next = await listIreksIngredients('', 1000, first.items.length)
    if (!next.items.length) throw Error('Catálogo incompleto. Actualiza la lista.')
    first.items.push(...next.items)
  }
  const refs = await apiGet<Ref[]>(base + 'references')
  return { items: first.items, catalogs: first.catalogs as Catalogs, refs }
}
