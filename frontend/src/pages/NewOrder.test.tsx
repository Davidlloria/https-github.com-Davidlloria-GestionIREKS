import { it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import { NewOrder } from './NewOrder'
import type { Desk, Order } from './orderLedger'
import { createOrder } from '../api/orders'
import { apiPost } from '../api/http'
vi.mock('../api/orders', () => ({ createOrder: vi.fn(async () => ({ pedido_id: 'saved' })) }))
vi.mock('../api/http', () => ({ apiPost: vi.fn() }))
function openForm() {
  vi.clearAllMocks()
  const orders = ['a', 'b', 'c', 'd'].map((pedido_id, i) => ({
    pedido_id,
    pedido_fecha: '2020-01-0' + (4 - i),
    pedido_numero: pedido_id,
    almacen_id: 'x',
    almacen_nombre: 'IGSA',
    semana: 1,
  })) as Order[]
  const p = { code: 'long', short_code: '123', name: 'A', weight: 10, active: true }
  const d = {
    warehouses: [{ value: 'x', label: 'IGSA' }],
    products: { a: p, b: { ...p, name: 'B' } },
    lines: [],
    pending: { x: [{ id: 'a', origin: 'a', pending: 8 }] },
    receipts: orders.map((o, i) => ({ pedido_id: o.pedido_id, articulo_id: 'a', units: i + 1 })),
  } as unknown as Desk
  return render(
    <NewOrder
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
