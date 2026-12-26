import type { RecipeListItem as Recipe } from '../types/api'
export const url = '/recipes/workspace/'
export type Ingredient = {
  nombre: string
  codigo: string
  ingrediente_id: number
  precio_kg: number
  tipo_origen: string
  familia: string
  subfamilia: string
  es_harina: boolean
  es_liquido: boolean
}
export type Line = {
  es_harina?: boolean
  nombre_mostrado: string
  codigo_ingrediente: string
  ingrediente_id?: number
  tipo_origen: string
  proceso_nombre: string
  cantidad_base_g: number
  precio_kg_snapshot: number
  porcentaje_panadero?: number
  coste_linea?: number
  precio_kg_efectivo_snapshot?: number
  promocion_compra_snapshot?: number
  promocion_sin_cargo_snapshot?: number
  notas?: string
  es_subreceta?: boolean
  tipo_linea?: string
  proceso_origen_nombre?: string
  cantidad_origen_g?: number
}
export const reviewNote = 'Revisar asociación con el catálogo de ingredientes'
export function clearReview(notes = '') {
  return notes
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x && x !== reviewNote)
    .join('; ')
}
export type Draft = {
  documentSource?: { id: string; page: number }
  receta: Omit<Recipe, 'cliente_id'> & {
    cliente_id: string | null
    merma_pct: number
    masa_total_g?: number
    coste_total?: number
    coste_kg?: number
    coste_pieza?: number
    total_harinas_g?: number
    total_liquidos_g?: number
    hidratacion_pct?: number
  }
  lineas: Line[]
  order: string[]
  sourceStamp?: string | null
  operations?: { old: string; name?: string }[]
  source?: number
  sheets?: Record<string, Line[]>
  rich?: string
  primary?: string
  extras?: Record<string, string>
  automatic?: boolean
  nutrition?: Record<string, number>
  loss?: number
}
export const fmt = (v = 0) => v.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function ingredient(x: Ingredient, p: string, n: number): Line {
  return {
    ...x,
    nombre_mostrado: x.nombre,
    codigo_ingrediente: x.codigo,
    precio_kg_snapshot: x.precio_kg,
    proceso_nombre: p,
    cantidad_base_g: n,
  }
}
export function processLine(name: string, p: string, n: number): Line {
  return {
    tipo_linea: 'proceso',
    tipo_origen: 'process',
    proceso_nombre: p,
    proceso_origen_nombre: name,
    cantidad_origen_g: n,
    cantidad_base_g: n,
    nombre_mostrado: 'Proceso: ' + name,
    codigo_ingrediente: 'PROC:' + name,
    precio_kg_snapshot: 0,
  }
}
export function blank(): Draft {
  return {
    receta: {
      nombre: '',
      codigo_receta: '',
      id: null,
      version: '1.0',
      proceso: '',
      observaciones: '',
      estado: 'borrador',
      numero_piezas: 1,
      peso_pieza_g: 0,
      masa_final_deseada_g: 0,
      merma_pct: 0,
      cliente_id: null,
      es_base: true,
      receta_base_id: null,
      created_at: null,
      updated_at: null,
    },
    order: ['Masa final'],
    lineas: [],
  }
}

export function yeastType(name: string, line?: Line) {
  if (line?.es_subreceta || line?.tipo_linea === 'proceso') return null
  const words = new Set(
    name
      .toLowerCase()
      .normalize('NFC')
      .match(/[\p{L}\p{N}_]+/gu),
  )
  function any(...values: string[]) {
    return values.some((x) => words.has(x))
  }
  if (
    !words.has('levadura') ||
    any('química', 'quimica', 'cerveza', 'nutricional', 'inactiva', 'gasificante', 'royal', 'madre')
  )
    return null
  if (any('instantánea', 'instantanea', 'instant', 'liofilizada')) return 'instant'
  if (words.has('seca') && words.has('activa')) return null
  if (any('seca', 'activa')) return 'unknown'
  return any('fresca', 'prensada') ? 'fresh' : 'unknown'
}
