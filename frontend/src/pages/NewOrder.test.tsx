import { it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import { NewOrder } from './NewOrder'
import type { Desk, Order } from './orderLedger'
import { createOrder, updateOrder } from '../api/orders'
import { apiPost } from '../api/http'
vi.mock('../api/orders', () => ({
  updateOrder: vi.fn(),
  createOrder: vi.fn(async () => ({ pedido_id: 'saved' })),
}))
vi.mock('../api/http', () => ({ apiPost: vi.fn() }))
function openForm(state = '', focusId?: string) {
  vi.clearAllMocks()
  const orders = ['a', 'b', 'c', 'd'].map((pedido_id, i) => ({
    pedido_id,
    pedido_fecha: '2020-01-0' + (4 - i),
    pedido_numero: pedido_id,
    almacen_id: 'x',
    almacen_nombre: 'IGSA',
    semana: 1,
    pedido_estado: ['E', 'M', 'E', 'P'][i],
  })) as Order[]
  const p = { code: 'long', short_code: '123', name: 'A', weight: 10, active: true }
  const d = {
    warehouses: [{ value: 'x', label: 'IGSA' }],
    products: { a: p, b: { ...p, name: 'B' }, c: { ...p, name: 'Extra' } },
    notes: [{ pedido_id: 'c' }],
    lines: state
      ? [
          { pedido_id: 'a', articulo_id: 'a', articulo_cantidad: 3 },
          { pedido_id: 'a', articulo_id: 'b', articulo_cantidad: 4 },
        ]
      : [],
    pending: { x: [{ id: 'a', origin: 'a', pending: 8 }] },
    receipts: orders.map((o, i) => ({ pedido_id: o.pedido_id, articulo_id: 'a', units: i + 1 })),
  } as unknown as Desk
  if (!state) d.lines.push({ pedido_id: 'a', articulo_id: 'a', articulo_cantidad: 2, item_id: 'a' })
  for (const [pedido_id, articulo_cantidad] of [['b', 1.25], ['c', 6], ['d', 7]] as const)
    d.lines.push({ pedido_id, articulo_id: 'a', articulo_cantidad, item_id: pedido_id })
  return render(
    <NewOrder
      order={state ? { ...orders[0], pedido_estado: state } : undefined}
      focusId={focusId}
      initial="x"
      orders={orders}
      d={d}
      close={vi.fn()}
      go={vi.fn()}
      run={async (fn) => {
        await fn()
      }}
      canExport={false}
      busy={false}
      msg=""
    />,
  )
}
it.each(['', 'E'])('En curso excluye el propio pedido, los pendientes y los que tienen albarán (%s)', (state) => {
  const { container } = openForm(state)
  expect(screen.getByRole('columnheader', { name: 'En curso' })).toBeTruthy()
  expect(container.querySelector('tbody tr')!.children[7].textContent).toBe(state ? '1,25' : '3,25')
})
it('suma albaranes seleccionados y limita a tres pedidos', () => {
  const { container } = openForm()
  const row = container.querySelector('tbody tr')!
  expect(row.children[0].textContent).toBe('123')
  expect(row.children[5].textContent).toBe('1,00')
  expect(row.children[6].textContent).toBe('8,00')
  fireEvent.click(container.querySelector('.np-picker button')!)
  const choices = container.querySelectorAll<HTMLInputElement>('.np-menu input')
  fireEvent.click(choices[1])
  fireEvent.click(choices[2])
  expect(choices[3].disabled).toBe(true)
  expect(row.children[5].textContent).toBe('6,00')
  fireEvent.click(choices[0])
  expect(row.children[5].textContent).toBe('5,00')
})
it.each(['Pendiente', 'Consignar'])('guarda sin número en modo %s', (action) => {
  openForm()
  fireEvent.change(screen.getByLabelText('Uds. A'), { target: { value: '2,50' } })
  fireEvent.click(screen.getByText('Revisar'))
  expect(createOrder).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: action }))
  expect(createOrder).toHaveBeenCalledWith(
    expect.objectContaining({
      pedido_numero: '',
      is_pending: action === 'Pendiente',
      lines: [{ articulo_id: 'a', uds: 2.5 }],
    }),
  )
})
it('navega por las unidades y solicita el teclado sin guardar', () => {
  openForm()
  const next = screen.getByLabelText('Fila siguiente')
  fireEvent.click(next)
  fireEvent.click(next)
  expect(document.activeElement).toBe(screen.getByLabelText('Uds. B'))
  fireEvent.click(screen.getByLabelText('Fila anterior'))
  expect(document.activeElement).toBe(screen.getByLabelText('Uds. A'))
  fireEvent.click(screen.getByLabelText('Teclado de Windows'))
  expect(apiPost).toHaveBeenCalledWith('/orders/desk/keyboard')
  fireEvent.click(screen.getByText('Cancelar'))
  expect(createOrder).not.toHaveBeenCalled()
})

it('introduce decimales, calcula kg y avanza sin consignar', () => {
  openForm()
  const tap = (label: string) => fireEvent.click(screen.getByLabelText(label))
  tap('Teclado numérico')
  for (const digit of ['2', ',', '5', '6', '7']) tap(digit)
  const a = screen.getByLabelText('Uds. A') as HTMLInputElement
  expect(a.value).toBe('2,56')
  tap('Retroceso')
  expect(screen.getByText('25,00 kg')).toBeTruthy()
  fireEvent.click(screen.getByText('Aceptar'))
  expect(document.activeElement).toBe(screen.getByLabelText('Uds. B'))
  expect(a.value).toBe('2,50')
  tap('Subir artículo')
  tap('4')
  expect(a.value).toBe('4')
  fireEvent.click(screen.getByText('Borrar'))
  expect(a.value).toBe('')
  tap('Bajar artículo')
  tap('3')
  fireEvent.click(screen.getByText('Aceptar'))
  tap('Teclado numérico')
  expect(screen.queryByText('Aceptar')).toBeNull()
  expect((screen.getByLabelText('Uds. B') as HTMLInputElement).value).toBe('3,00')
  expect(apiPost).not.toHaveBeenCalled()
  expect(createOrder).not.toHaveBeenCalled()
})

it('edita con teclado y conserva las líneas ocultas sin crear otro pedido', () => {
  const { container } = openForm('E')
  expect(screen.getByRole('dialog', { name: 'Editar pedido' })).toBeTruthy()
  expect(container.querySelector('tbody tr')?.children[5].textContent).toBe('2,00')
  expect(screen.queryByRole('button', { name: 'Pendiente' })).toBeNull()
  fireEvent.click(screen.getByLabelText('Teclado numérico'))
  fireEvent.click(screen.getByLabelText('6'))
  fireEvent.click(screen.getByText('Aceptar'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'A' } })
  fireEvent.click(screen.getByText('Guardar'))
  expect(updateOrder).toHaveBeenCalledWith('a', {
    pedido_fecha: '2020-01-04',
    pedido_numero: 'a',
    submit_mode: 'consignar',
    lines: [
      { articulo_id: 'a', uds: 6 },
      { articulo_id: 'b', uds: 4 },
    ],
  })
  expect(createOrder).not.toHaveBeenCalled()
})
it('permite mantener un pedido pendiente', () => {
  openForm('P')
  fireEvent.click(screen.getByRole('button', { name: 'Pendiente' }))
  expect(updateOrder).toHaveBeenCalledWith('a', expect.objectContaining({ submit_mode: 'pendiente' }))
})

it('enfoca la línea, compara kilos y advierte al cancelar una baja', () => {
  const dialog = openForm('P', 'b')
  expect(document.activeElement).toBe(screen.getByLabelText('Uds. B'))
  expect((screen.getByLabelText('Solo con uds.') as HTMLInputElement).checked).toBe(true)
  fireEvent.change(screen.getByLabelText('Uds. B'), { target: { value: '0' } })
  expect(screen.getByText('Se eliminará')).toBeTruthy()
  expect(screen.getByText('-40,00 kg')).toBeTruthy()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.click(screen.getByText('Cancelar'))
  expect(confirm).toHaveBeenCalledOnce()
  confirm.mockRestore()
  expect(updateOrder).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Consignar'))
  expect(updateOrder).toHaveBeenCalledWith('a', expect.objectContaining({ lines: [{ articulo_id: 'a', uds: 3 }] }))
  dialog.unmount()
})

it('encuentra y añade un artículo fuera del filtro de unidades', () => {
  openForm('P')
  expect(screen.queryByLabelText('Uds. Extra')).toBeNull()
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'Extra' } })
  fireEvent.change(screen.getByLabelText('Uds. Extra'), { target: { value: '1,25' } })
  fireEvent.change(search, { target: { value: '' } })
  expect(screen.getByText('Añadido')).toBeTruthy()
  expect(screen.getByText('+12,50 kg')).toBeTruthy()
  fireEvent.click(screen.getByText('Consignar'))
  expect(updateOrder).toHaveBeenCalledWith(
    'a',
    expect.objectContaining({ lines: expect.arrayContaining([{ articulo_id: 'c', uds: 1.25 }]) }),
  )
})
