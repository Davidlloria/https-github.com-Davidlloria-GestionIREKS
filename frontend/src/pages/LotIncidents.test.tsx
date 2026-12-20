import { fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { groupCases } from './orderLedger'
import { LotBadge, LotSummary } from './LotIncidents'
const sample = {
  pedido_id: 'p',
  albaran_item_id: 'a',
  incidencia_id: '1',
  fecha_incidencia: '2026-12-17',
  unidades_afectadas: 2,
  observaciones: 'Daño',
}
it('marca solo la línea afectada y da prioridad a faltantes pendientes', () => {
  const cases = groupCases([sample, { ...sample, incidencia_id: '2', shortage: 'pendiente' }])
  const select = vi.fn(),
    visit = vi.fn()
  render(
    <>
      <LotBadge product="Muffin" lot="L1" cases={cases.get('a')} select={select} />
      <LotBadge product="Muffin" lot="L2" cases={cases.get('b')} select={select} />
      <LotSummary lot="L1" cases={cases.get('a')!} visit={visit} />
    </>,
  )
  const badge = screen.getByRole('button', { name: /2 incidencias.*L1/ })
  expect(badge).toHaveClass('pending')
  expect(badge.title).toContain('Daño')
  expect(screen.queryByRole('button', { name: /L2/ })).toBeNull()
  fireEvent.click(badge)
  expect(select).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByText('Ver en Incidencias'))
  expect(visit).toHaveBeenCalledWith('2')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
  fireEvent.click(screen.getByText('Ver en Incidencias'))
  expect(visit).toHaveBeenLastCalledWith('1')
})
it('reserva el verde para líneas con todos los faltantes resueltos', () => {
  const closed = { ...sample, shortage: 'resuelta' }
  const { rerender } = render(<LotBadge product="A" lot="L" cases={[closed]} select={vi.fn()} />)
  expect(screen.getByRole('button')).toHaveClass('closed')
  rerender(<LotBadge product="A" lot="L" cases={[closed, sample]} select={vi.fn()} />)
  expect(screen.getByRole('button')).toHaveClass('other')
})
