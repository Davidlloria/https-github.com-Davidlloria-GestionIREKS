import { expect, it } from 'vitest'
import { project, type Desk } from './orderLedger'
it('counts one arrival once across two orders, separating transit and stock', () => {
  const d = {
    cancelled: {},
    notes: [],
    incidents: [],
    products: { x: { weight: 25 } },
    lines: ['a', 'b'].map((pedido_id) => ({ pedido_id, articulo_id: 'x', articulo_cantidad: 10 })),
    receipts: [
      { pedido_id: 'a', articulo_id: 'x', split: { a: 6 }, units: 6 },
      { pedido_id: 'b', articulo_id: 'x', split: { a: 4, b: 10 }, units: 14, recepcion_fisica_pendiente: true },
    ],
  } as unknown as Desk
  expect(project(d, 'a').items[0]).toMatchObject({ received: 6, documented: 10, pending: 0 })
  expect(project(d, 'b').links[0]).toMatchObject({ qty: 4, out: true, other: 'a' })
  d.incidents.push({ pedido_id: 'b', albaran_item_id: 'note' } as Desk['incidents'][number])
  d.receipts[1].item_id = 'note'
  expect(project(d, 'b').items[0]).toMatchObject({ shared: true, incident: true, outstanding: 10 })
  expect(project(d, 'a').items[0]).toMatchObject({ shared: true, incident: false, outstanding: 4 })
  d.receipts[1].recepcion_fisica_pendiente = false
  expect(project(d, 'a').links[0]).toMatchObject({ qty: 4, out: false, other: 'b' })
  for (const id of ['a', 'b']) expect(project(d, id).items[0].received).toBe(10)
})
