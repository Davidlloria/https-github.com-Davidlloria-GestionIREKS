import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AppDataTable } from '../components/AppDataTable'
import { orderTotals, receiptTotals } from './orderTotals'
import type { Receipt } from './orderLedger'

it('separa mercancía documentada y física con pesos distintos', () => {
  expect(
    orderTotals([
      { qty: 4, w: 25, received: 3, documented: 4 },
      { qty: 1, w: 12.5, received: 1, documented: 1 },
    ]),
  ).toEqual({ units: 5, kg: 112.5, received: 4, weight: 87.5, delta: -1, deltaKg: -25, documented: 112.5 })
})
it('excluye tránsito y excedente sin asignar del reparto confirmado', () => {
  const r = {
    articulo_cantidad: 10,
    units: 9,
    split: { a: 5, b: 2, c: 1 },
    recepcion_fisica_pendiente: false,
  } as unknown as Receipt
  expect(receiptTotals([r, { ...r, recepcion_fisica_pendiente: true }], 'a', () => 25)).toEqual({
    units: 20,
    kg: 500,
    received: 9,
    receivedKg: 225,
    own: 5,
    ownKg: 125,
    other: 3,
    otherKg: 75,
  })
  expect(receiptTotals([], 'a', () => 25).received).toBe(0)
})
it('alinea el subtotal, omite precios y diferencia signos y repartos', () => {
  render(
    <AppDataTable
      columns={['Nombre', 'Precio', 'Delta', 'Kg', 'Otros', 'Neto'].map((key) => ({
        key,
        header: key,
        render: () => null,
      }))}
      rows={[]}
      totals={{
        label: 'SUBTOTAL',
        cells: [
          null,
          { value: -1, kind: 'delta' },
          { value: 2, kind: 'delta' },
          { value: 3, kind: 'shared' },
          { value: 25, unit: '€' },
        ],
      }}
    />,
  )
  expect(screen.getByText('SUBTOTAL').parentElement?.children).toHaveLength(6)
  expect(screen.getByText('-1,00').dataset.mark).toBe('negative')
  expect(screen.getByText('+2,00').dataset.mark).toBe('positive')
  expect(screen.getByText('3,00').dataset.mark).toBe('shared')
  expect(screen.getByText('25,00 €')).toBeTruthy()
})
