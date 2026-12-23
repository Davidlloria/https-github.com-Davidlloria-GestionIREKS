import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { IreksProductsPage } from './IreksProductsPage'
import { apiPatch, apiPut } from '../api/http'
vi.mock('../session', () => ({ useCan: () => () => true }))
vi.mock('../api/http', () => ({
  apiGet: vi.fn(async (s: string) =>
    s.endsWith('nutrition')
      ? null
      : s.endsWith('tarifas')
        ? [2026, 2025, 2024].map((y, i) => ({
            id: i + 1,
            articulo_id: 'p0',
            tarifa_ano: y,
            precio_fabricante: 12,
            precio_distribuidor: 18,
            descuento_pct: 0,
          }))
        : s.endsWith('references')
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
  apiPut: vi.fn(async () => undefined),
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
      articulo_envase_peso_total: 2,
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
  expect(screen.queryByLabelText('Importar productos')).toBeNull()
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

it('convierte ambas tarifas y guarda el precio de envase', async () => {
  render(<IreksProductsPage />)
  fireEvent.click(await screen.findByText('Tarifa'))
  await screen.findByText('2026', { selector: 'td' })
  fireEvent.click(screen.getByText('Editar'))
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
  fireEvent.change(field('IREKS (€/kg)'), { target: { value: '7.25' } })
  expect(field('IREKS (€/envase)').value).toBe('14.50')
  fireEvent.change(field('Distribuidor (€/envase)'), { target: { value: '22' } })
  expect(field('Distribuidor (€/kg)').value).toBe('11.00')
  fireEvent.click(screen.getByText('Guardar tarifa'))
  await waitFor(() =>
    expect(apiPatch).toHaveBeenCalledWith(
      '/ingredients/ireks/tarifas/1',
      expect.objectContaining({ precio_fabricante: 14.5, precio_distribuidor: 22 }),
    ),
  )
})
it('copia la selección en orden visual, por botón o Ctrl+C', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    render(<IreksProductsPage />)
    fireEvent.click(await screen.findByText('Tarifa'))
    const cell = (y: string) => screen.getByText(y, { selector: 'td' })
    fireEvent.click(await screen.findByText('Año', { selector: 'button' }))
    fireEvent.click(cell('2024'))
    fireEvent.click(cell('2026'), { ctrlKey: true })
    fireEvent.click(screen.getByText('Copiar filas (2)'))
    expect(writeText.mock.calls[0][0].split('\r\n').map((x) => x.slice(0, 4))).toEqual(['2024', '2026'])
    fireEvent.click(cell('2025'), { shiftKey: true })
    fireEvent.keyDown(cell('2025'), { ctrlKey: true, key: 'c' })
    expect(writeText.mock.calls[1][0].split('\r\n').map((x) => x.slice(0, 4))).toEqual(['2025', '2026'])
  } finally {
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})
it.each(['Entradas', 'Salidas', 'Movimientos'])('aplica año e histórico en %s', async (tab) => {
  render(<IreksProductsPage />)
  fireEvent.click(await screen.findByText(tab))
  const from = screen.getByLabelText('Desde') as HTMLInputElement,
    to = screen.getByLabelText('Hasta') as HTMLInputElement
  fireEvent.change(from, { target: { value: '2024-04-01' } })
  fireEvent.click(screen.getByText('Año completo'))
  expect([from.value, to.value]).toEqual(['2024-01-01', '2024-12-31'])
  fireEvent.click(screen.getByText('Todo el histórico'))
  expect([from.value, to.value]).toEqual(['', ''])
})
it('autoguarda nutrición solo al editar y mantiene el producto original', async () => {
  render(<IreksProductsPage />)
  fireEvent.click(await screen.findByText('Nutrición'))
  const field = await screen.findByLabelText('Grasas')
  fireEvent.focus(field)
  fireEvent.blur(field)
  expect(apiPut).not.toHaveBeenCalled()
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: '2.25' } })
  fireEvent.blur(field)
  fireEvent.click(screen.getByText('Miel'))
  await waitFor(() =>
    expect(apiPut).toHaveBeenCalledWith(
      '/ingredients/products/nutrition',
      expect.objectContaining({ articulo_id: 'p0', grasas_g: 2.25 }),
    ),
  )
})

it('muestra el error de nutrición si la API rechaza el guardado', async () => {
  vi.mocked(apiPut).mockRejectedValueOnce(new Error('Error de nutrición'))
  render(<IreksProductsPage />)
  fireEvent.click(await screen.findByText('Nutrición'))
  const field = await screen.findByLabelText('Sal')
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: '0.31' } })
  fireEvent.blur(field)
  expect(await screen.findByText('Error de guardado')).toBeTruthy()
})

it('opens the requested product and returns to sales', async () => {
  const back = vi.fn()
  render(<IreksProductsPage origin={{ article: 'p1', code: 'A1', year: 2026 }} back={back} />)
  await screen.findByText('Último mes')
  expect(screen.getAllByDisplayValue('Miel').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByText('← Volver a Ventas'))
  expect(back).toHaveBeenCalledOnce()
})
