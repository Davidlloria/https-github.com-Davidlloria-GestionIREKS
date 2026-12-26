import { expect, it, vi } from 'vitest'
import { catalog, groupRecipes } from './recipeCatalog'
vi.mock('../api/customers', () => ({
  listCustomers: async () => ({
    total: 1,
    items: [{ cliente_id: 'c', cliente_nombre_comercial: 'Panadería Norte' }],
  }),
}))
vi.mock('../api/recipes', () => ({
  listRecipes: async (_q: string, _n: number, start: number) => ({
    total: 3,
    items: [
      [
        { id: 2, nombre: 'Adaptada', cliente_id: 'c', receta_base_id: 1 },
        { id: 1, nombre: 'Brioche', es_base: true },
        { id: 3, nombre: 'Propia', cliente_id: 'c' },
      ][start],
    ],
  }),
}))
it('agrupa variantes entre páginas sin perder la base al buscar por cliente', async () => {
  const { rows, names } = await catalog()
  expect(groupRecipes(rows, names, false, 'panaderia', 'linked')[0].items.map((r) => r.id)).toEqual([1, 2])
  expect(groupRecipes(rows, names, false, '', 'own')[0].items.map((r) => r.id)).toEqual([3])
})
it('permite buscar por base en la vista de clientes y detectar vínculos rotos', async () => {
  const { rows, names } = await catalog()
  expect(groupRecipes(rows, names, true, 'brioche', '')[0].items.map((r) => r.id)).toEqual([2])
  expect(groupRecipes(rows.slice(0, 1), names, false, '', '')[0].key).toBe('missing')
})
