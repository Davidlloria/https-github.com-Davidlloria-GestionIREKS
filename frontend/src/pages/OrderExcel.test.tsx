import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, afterEach } from 'vitest'
import { OrderExcel } from './OrderExcel'
import { apiPut } from '../api/http'
vi.mock('../api/http', () => ({ apiPut: vi.fn() }))
const put = vi.mocked(apiPut)
const plan = {
  name: 'LPA',
  client: 'IGSA',
  folder: 'Docs',
  token: 'demo',
  day: '2026-12-17',
  lines: [['123', 'Muffin', 25, 2, 50]],
}
afterEach(() => {
  put.mockReset()
  vi.restoreAllMocks()
})
async function setup() {
  const refresh = vi.fn()
  put.mockResolvedValueOnce(plan)
  render(<OrderExcel pid="p" close={vi.fn()} refresh={refresh} />)
  await screen.findByText('IGSA')
  return refresh
}
it('revisa artículos, elige carpeta y conserva el nombre al confirmar reemplazo', async () => {
  const refresh = await setup()
  fireEvent.click(screen.getByText('Revisar artículos del pedido'))
  expect(screen.getByText('Muffin')).toBeVisible()
  put
    .mockResolvedValueOnce('Destino')
    .mockResolvedValueOnce({ exists: true, file: 'Nuevo.xlsx' })
    .mockResolvedValueOnce({ file: 'Nuevo.xlsx', history: 'LPA_v1.xlsx', marked: true })
  fireEvent.click(screen.getByText('Cambiar carpeta'))
  await screen.findByText('Destino')
  fireEvent.change(screen.getByLabelText('Nombre del archivo'), { target: { value: 'Nuevo.xlsx' } })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await screen.findByText('LPA_v1.xlsx')
  expect(put).toHaveBeenCalledWith(expect.stringContaining('/save/demo'), { name: 'Nuevo', replace: true })
  expect(refresh).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Abrir Excel'))
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.stringContaining('/open/demo/file')))
})
it('respeta cancelar sustitución y distingue un fallo parcial', async () => {
  const refresh = await setup()
  put
    .mockResolvedValueOnce({ exists: true, file: 'LPA.xlsx' })
    .mockResolvedValueOnce({ file: 'LPA.xlsx', marked: false, warning: 'Falló el histórico' })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await waitFor(() => expect(confirm).toHaveBeenCalled())
  expect(put).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText('Exportar a Excel'))
  await screen.findByText('Falló el histórico')
  expect(refresh).not.toHaveBeenCalled()
})
