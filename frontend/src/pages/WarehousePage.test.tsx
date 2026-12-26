import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { apiGet, apiPost } from '../api/http'
import { WarehousePage } from './WarehousePage'
import { root } from './warehouseData'

vi.mock('../api/http', async (orig) => ({
  ...(await orig<typeof import('../api/http')>()),
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}))
const item = { article: 'A', id: 3, lot: 'L', expiry: '2026-10-01', day: '2026-02-02', units: 3, doc: '123' }
const data = {
  stock: [item],
  moves: [item],
  today: '2026-09-30',
  minimum: 1,
  options: [],
  products: { A: { ref: '123', name: 'Producto A', weight: 2 } },
}
function setup() {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path === root + 'locations'
      ? [
          { id: 'D', name: 'Otro' },
          { id: 'I', name: 'IGSA' },
        ]
      : data,
  )
  const open = vi.fn()
  render(<WarehousePage openProduct={open} />)
  return open
}
it('abre el artículo de IGSA y filtra caducidades por lote', async () => {
  const open = setup()
  fireEvent.doubleClick(await screen.findByRole('button', { name: 'Producto A' }))
  expect(open).toHaveBeenCalledWith({ article: 'A', code: '123', year: 2026 })
  expect(apiGet).toHaveBeenCalledWith(root + 'ledger', { scope: 'I' })
  fireEvent.click(screen.getByText('Caducidades'))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ZZZ' } })
  expect(screen.getByText(/Sin resultados/)).toBeInTheDocument()
})
it('incluye el cero explícito y exige confirmar los ajustes', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByText('Inventarios'))
  vi.mocked(apiPost).mockResolvedValue([{}])
  fireEvent.change(screen.getByLabelText('Conteo Producto A L'), { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preparar ajustes' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Aplicar ajustes' })).toBeDisabled())
  expect(apiPost).toHaveBeenCalledWith(
    root + 'prepare?scope=I',
    expect.objectContaining({
      rows: [{ article: 'A', lot: 'L', expiry: item.expiry, count: 0, expected: 3 }],
    }),
  )
  expect(apiPost).toHaveBeenCalledTimes(1)
})

it('comparte la fila de filtros y mantiene iconos y nombres en modo compacto', async () => {
  setup()
  await screen.findByRole('button', { name: 'Producto A' })
  fireEvent.click(screen.getByRole('button', { name: 'Entradas' }))
  const line = screen.getByRole('searchbox').parentElement
  for (const name of ['Filtros', 'Abrir producto', 'Nueva manual', 'Editar manual', 'Anular manual']) {
    const button = screen.getByRole('button', { name })
    expect(button.parentElement).toBe(line)
    expect(button.querySelector('svg')).toBeInTheDocument()
    expect(button).toHaveAttribute('title', name)
  }
})
