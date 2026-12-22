import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { IreksProductsPage } from './IreksProductsPage'
import { apiPatch } from '../api/http'
vi.mock('../session', () => ({ useCan: () => () => true }))
vi.mock('../api/http', () => ({
  apiGet: vi.fn(async (s: string) =>
    s.endsWith('references') || s.endsWith('tarifas')
      ? []
      : {
          rows: [],
          options: [
            { label: 'Central', value: 'c' },
            { label: 'Contado IGSA LPA', value: 'other' },
            { label: 'IGSA', value: 'i' },
          ],
        },
  ),
  apiPatch: vi.fn(async (_url: string, body: object) => body),
}))
vi.mock('../api/ingredients', () => ({
  listIreksIngredients: async () => ({
    items: ['Limón', 'Miel'].map((name, i) => ({
      id: i + 1,
      articulo_id: 'p' + i,
      articulo_descripcion: name,
      articulo_referencia: 'A' + i,
      articulo_status_activo: true,
      articulo_status_en_lista: false,
      articulo_envase_peso: 1,
      articulo_envase_cantidad: 2,
      transporte_capas_por_pallet: 2,
      transporte_cajas_por_capa: 3,
    })),
    total: 2,
    catalogs: { distribuidores: [], fabricantes: [], familias: [], subfamilias: [], envases: [] },
  }),
}))
afterEach(cleanup)
it('filtra y amplía el stock del producto', async () => {
  render(<IreksProductsPage />)
  fireEvent.change(await screen.findByLabelText('Buscar producto'), { target: { value: 'limon' } })
  expect(screen.queryByText('Miel')).toBeNull()
  fireEvent.click(screen.getByText('Stock'))
  fireEvent.click(screen.getByText('Ampliar'))
  expect(await screen.findByText('Caducidad')).toBeTruthy()
  const store = screen.getByLabelText('Almacén') as HTMLSelectElement
  expect(store.value).toBe('i')
  fireEvent.change(store, { target: { value: 'c' } })
  expect(store.value).toBe('c')
  fireEvent.click(screen.getByText('Restaurar'))
})
it('guarda en el producto editado aunque cambie la selección', async () => {
  render(<IreksProductsPage />)
  const input = await screen.findByLabelText('Descripción del producto')
  fireEvent.change(input, { target: { value: 'Lima' } })
  fireEvent.blur(input)
  fireEvent.click(screen.getByText('Miel'))
  await waitFor(() =>
    expect(apiPatch).toHaveBeenCalledWith(
      '/ingredients/ireks/1',
      expect.objectContaining({
        articulo_descripcion: 'Lima',
        articulo_envase_cantidad: 2,
        articulo_envase_peso: 1,
        transporte_capas_por_pallet: 2,
        transporte_cajas_por_capa: 3,
      }),
    ),
  )
})

it('usa IGSA en movimientos y agrupa las tarifas como en escritorio', async () => {
  render(<IreksProductsPage />)
  fireEvent.click(await screen.findByText('Movimientos'))
  await waitFor(() => expect((screen.getByLabelText('Almacén') as HTMLSelectElement).value).toBe('i'))
  fireEvent.click(screen.getByText('Tarifa'))
  expect((await screen.findByText('IREKS')).getAttribute('colspan')).toBe('3')
  expect(screen.getByText('DISTRIBUIDOR').getAttribute('colspan')).toBe('5')
})
it('alterna el estatus de pedidos y conserva el producto', async () => {
  render(<IreksProductsPage />)
  const toggle = await screen.findByRole('switch', { name: 'En lista de pedidos' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await waitFor(() =>
    expect(apiPatch).toHaveBeenCalledWith(
      '/ingredients/ireks/1',
      expect.objectContaining({ articulo_status_en_lista: true }),
    ),
  )
})

it('mantiene la ficha al desactivar y guarda los dos interruptores de forma independiente', async () => {
  render(<IreksProductsPage />)
  const active = await screen.findByRole('switch', { name: 'Estado del producto' })
  const orders = screen.getByRole('switch', { name: 'En lista de pedidos' })
  fireEvent.click(active)
  expect(screen.getByDisplayValue('Todos')).toBeTruthy()
  expect(screen.getByDisplayValue('Limón')).toBeTruthy()
  fireEvent.click(orders)
  await screen.findByText('✓ Autoguardado')
  expect(active.getAttribute('aria-checked')).toBe('false')
  expect(orders.getAttribute('aria-checked')).toBe('true')
  expect(apiPatch).toHaveBeenCalledWith(
    '/ingredients/ireks/1',
    expect.objectContaining({ articulo_status_activo: false }),
  )
  fireEvent.click(active)
  fireEvent.click(orders)
  await screen.findByText('✓ Autoguardado')
  expect(active.getAttribute('aria-checked')).toBe('true')
  expect(orders.getAttribute('aria-checked')).toBe('false')
})
it('revierte un cambio rechazado sin tocar otra ficha', async () => {
  render(<IreksProductsPage />)
  const active = await screen.findByRole('switch', { name: 'Estado del producto' })
  vi.mocked(apiPatch).mockRejectedValueOnce(new Error('Sin conexión'))
  fireEvent.click(active)
  await screen.findByRole('alert')
  expect(active.getAttribute('aria-checked')).toBe('true')
  expect(screen.queryByText('✓ Autoguardado')).toBeNull()
})
