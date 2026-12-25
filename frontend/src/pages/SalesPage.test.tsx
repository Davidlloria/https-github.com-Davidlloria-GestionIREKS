import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiGet } from '../api/http'
import { SalesPage } from './SalesPage'
import { getSalesAnnualSummary } from '../api/sales'

vi.mock('../api/sales', () => ({
  listSalesAnnualYears: vi.fn(async () => ({ items: [{ year: 2026, label: '2026' }] })),
  listSalesAnnualClients: vi.fn(async () => ({ items: [{ id: 'IGSA-CLIENTE-HISTORICO', name: 'IGSA', code: '690' }] })),
  listSalesAnnualManufacturers: vi.fn(async () => ({ items: [] })),
  listSalesAnnualFamilies: vi.fn(async () => ({ items: [] })),
  listSalesAnnualSubfamilies: vi.fn(async () => ({ items: [] })),
  getSalesAnnualSummary: vi.fn(async () => ({ source: 'ireks', year: 2026, month: 0, acumulado: false, total: 0, items: [] })),
}))

it('keeps the existing IGSA historical customer ID available in IREKS sales', async () => {
  render(<SalesPage />)
  const selector = await screen.findByLabelText('Cliente/Distribuidor')
  await waitFor(() => expect(selector).toBeEnabled())
  expect(screen.getByRole('option', { name: 'IGSA' })).toHaveValue('IGSA-CLIENTE-HISTORICO')
  fireEvent.change(selector, { target: { value: 'IGSA-CLIENTE-HISTORICO' } })
  await waitFor(() => expect(getSalesAnnualSummary).toHaveBeenCalledWith(expect.objectContaining({
    source: 'ireks', year: 2026, clienteId: 'IGSA-CLIENTE-HISTORICO',
  })))
})

afterEach(cleanup)
vi.mock('../api/http', () => ({ apiGet: vi.fn(async (path:string) =>
  path.endsWith('/igsa/compare') ? ['Kg vendidos','Kg sin cargo'].map((dato,i)=>({articulo_id:'p1',codigo:'A1',nombre:'Miel',periodo:'2026-01',dato,igsa:12,ireks:i?12:10,diferencia:i?0:2,estado:i?'Coincide':'Diferencia'})) :
  path.endsWith('/igsa/history') ? ['l1','l2'].map((raw_id,i)=>({raw_id,id:i,motivo:i?'Otro motivo':'Recuento',fecha:'2025-02-20',anterior:'{}',posterior:'{}'})) :
  path.endsWith('/igsa/products') ? [] :
  path.endsWith('/igsa/detail') ? [{raw_id:'l1',articulo_id:'p1',periodo:'2025-01',incidencias:['Diferencia entre documentos'],cantidad:2,peso:5,tipo:'Venta'}] :
  path.endsWith('/clientes/filters/clients') ? {items:[{id:'abc',name:'Panadería Sol',code:'12345'},{id:'def',name:'Casa',code:'900'}]} :
  path.endsWith('/workspace/clientes') ? {items:[]} :
  path.endsWith('/clientes/years') ? {items:[{year:2025},{year:2026}]} :
  path.endsWith('/buyers') ? [{cliente_nombre:'Casa',kg_curr:100},{cliente_nombre:'Pan',kg_curr:12}] : [
  { article: 'p1', code: 'A1', name: 'Miel', month: 11, values: [10, 12, 40, 30] },
]) }))

it('opens the selected product with its sales year', async () => {
  const openProduct = vi.fn()
  vi.mocked(getSalesAnnualSummary).mockResolvedValue({
    source: 'ireks', year: 2026, month: 0, acumulado: false, total: 1,
    items: [{ articulo_id: 'p1', codigo: 'A1', nombre: 'Miel', fabricante_id: '', familia_id: '', subfamilia_id: '',
      kilos_prev: 10, sc_prev: 0, ventas_prev: 20, kilos_curr: 12, sc_curr: 0, ventas_curr: 24,
      delta_kg: 2, delta_kg_pct: 20, delta_ventas: 4, delta_ventas_pct: 20 }],
  })
  render(<SalesPage openProduct={openProduct} />)
  const cell = await screen.findByRole('cell', { name: 'Miel' })
  fireEvent.click(await screen.findByRole('button', { name: 'Nov' }))
  const comparison = screen.getByLabelText('Comparación mensual')
  const bars = comparison.querySelectorAll<HTMLElement>('.sd-track i')
  expect(bars).toHaveLength(2)
  expect(bars[0].style.width).toBe('100%')
  expect(parseFloat(bars[1].style.width)).toBeCloseTo(83.33)
  expect(comparison).toHaveTextContent('Δ +2,00 kg')
  expect(comparison).toHaveTextContent('+20,00 %')
  fireEvent.click(screen.getByText('Ver €'))
  expect(bars[0].style.width).toBe('75%')
  expect(bars[1].style.width).toBe('100%')
  expect(comparison).toHaveTextContent('Δ -10,00 €')
  expect(comparison).toHaveTextContent('-25,00 %')
  expect(screen.queryByRole('button', {name:'Clientes compradores'})).toBeNull()
  expect(screen.getByText('TOTAL').closest('tr')?.querySelectorAll('td')).toHaveLength(10)
  fireEvent.click(screen.getByText('Barras'))
  fireEvent.click(screen.getByText('Gráfico total'))
  expect(screen.getByText('Líneas')).toBeInTheDocument()
  expect(screen.getByText('Ver kg')).toBeInTheDocument()
  expect(comparison).toHaveTextContent('Δ -10,00 €')
  fireEvent.click(screen.getByText('Gráfico del producto'))
  fireEvent.contextMenu(cell, {clientX: 120, clientY: 100})
  const popup = screen.getByLabelText('Acciones del producto')
  expect(popup).toHaveTextContent('Ver clientes compradores')
  expect(popup).toHaveStyle({ left: '120px', top: '100px' })
  fireEvent.keyDown(popup, {key:'Escape'})
  expect(screen.queryByLabelText('Acciones del producto')).toBeNull()
  fireEvent.contextMenu(cell)
  fireEvent.click(screen.getByText('Ver clientes compradores'))
  await screen.findByText('Casa')
  const header = screen.getByRole('button',{name:'Kg 2026'})
  fireEvent.click(header)
  expect(screen.getByText('Pan').closest('tr')?.rowIndex).toBe(1)
  fireEvent.click(header)
  expect(screen.getByText('Casa').closest('tr')?.rowIndex).toBe(1)
  fireEvent.change(screen.getByLabelText('Año de compradores'),{target:{value:'2025'}})
  expect(screen.getByRole('button',{name:'€ 2024'})).toBeInTheDocument()
  await waitFor(()=>expect(vi.mocked(apiGet)).toHaveBeenCalledWith('/sales/workspace/buyers',expect.objectContaining({year:2025,article:'p1'})))
  fireEvent.click(screen.getByText('Cerrar'))
  fireEvent.doubleClick(cell)
  expect(openProduct).toHaveBeenCalledWith({ article: 'p1', code: 'A1', year: 2026 })
})

it('matches fragments of customer names and codes in Clientes', async ()=>{
  render(<SalesPage/>)
  fireEvent.click(screen.getByText('Clientes'))
  const input=screen.getByRole('combobox',{name:'Cliente'})
  fireEvent.change(input,{target:{value:'DERI'}})
  await screen.findByText('Panadería Sol')
  expect(screen.queryByText('Casa')).toBeNull()
  fireEvent.keyDown(input,{key:'Enter'})
  await waitFor(()=>expect(apiGet).toHaveBeenCalledWith('/sales/workspace/clientes',expect.objectContaining({cliente_id:'abc'})))
  fireEvent.change(input,{target:{value:'234'}})
  fireEvent.click(screen.getByText('Panadería Sol'))
  expect(input).toHaveValue('Panadería Sol')
  fireEvent.change(input,{target:{value:''}})
  expect(screen.getByText('Casa')).toBeInTheDocument()
})

it('marks IGSA periods, groups both concepts and scopes history to one line',async()=>{
  vi.mocked(getSalesAnnualSummary).mockResolvedValue({
    source: 'igsa', year: 2026, month: 0, acumulado: false, total: 1,
    items: [{ articulo_id: 'p1', codigo: 'A1', nombre: 'Miel', fabricante_id: '', familia_id: '', subfamilia_id: '',
      kilos_prev: 10, sc_prev: 0, ventas_prev: 20, kilos_curr: 12, sc_curr: 0, ventas_curr: 24,
      delta_kg: 2, delta_kg_pct: 20, delta_ventas: 4, delta_ventas_pct: 20 }],
  })

  render(<SalesPage/>)
  fireEvent.click(screen.getByText('IGSA'))
  const product=await screen.findByText('Miel',{selector:'td'})
  await waitFor(()=>expect(product).toHaveAttribute('data-issue','both'))
  const cells=product.closest('tr')!.cells
  expect(cells[4]).toHaveAttribute('data-issue','document')
  expect(cells[5]).toHaveAttribute('data-issue','comparison')
  expect(cells[6]).not.toHaveAttribute('data-issue')
  fireEvent.click(screen.getByRole('button',{name:'Comparativa'}))
  const comparison=await screen.findByRole('table',{name:'Comparativa por producto y periodo'})
  expect(comparison.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(comparison).toHaveTextContent('Kg sin cargo')
  fireEvent.click(screen.getByText('Cerrar'))
  fireEvent.contextMenu(product)
  fireEvent.click(screen.getByText('Ver incidencia'))
  fireEvent.click(await screen.findByText('Historial de la línea'))
  await screen.findByText(/Recuento/)
  expect(screen.queryByText(/Otro motivo/)).toBeNull()
  fireEvent.click(screen.getByText('Volver al detalle'))
  fireEvent.click(screen.getByLabelText('Corregir línea'))
  fireEvent.change(screen.getByLabelText('Envases'),{target:{value:'3'}})
  expect(screen.getByText(/Kg resultantes/)).toHaveTextContent('15,00')
})
