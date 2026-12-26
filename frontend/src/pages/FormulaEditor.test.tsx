import { Import } from './FormulaImport'
import { expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FormulaEditor } from './FormulaEditor'
import { apiGet, apiPost, apiPut } from '../api/http'
import { Yeast } from './Yeast'
import { blank, yeastType } from './formulaDraft'
vi.mock('../api/http', () => ({ apiGet: vi.fn(), apiPut: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }))
async function open(menu = false, customer = '') {
  const draft = blank()
  if (menu) {
    const item = {
      nombre_mostrado: 'Harina',
      tipo_origen: 'std',
      codigo_ingrediente: 'H',
      cantidad_base_g: 100,
      precio_kg_snapshot: 1,
      proceso_nombre: 'Masa final',
    }
    draft.lineas = [{ ...item, proceso_nombre: 'Crema' }, item, { ...item }]
    draft.sheets = { 'Masa final': [item, item] }
  }
  Object.assign(draft.receta, { id: 5, nombre: 'Brioche', codigo_receta: 'B', estado: 'publicada' })
  if (customer) Object.assign(draft.receta, { cliente_id: customer, es_base: false })
  vi.mocked(apiGet).mockResolvedValue(draft)
  vi.mocked(apiPut).mockResolvedValue(draft)
  vi.mocked(apiPost).mockResolvedValue({ ...draft, receta: { ...draft.receta, id: 9 } })
  render(
    <FormulaEditor
      id={5}
      rows={[]}
      names={new Map([['c', 'Demo']])}
      navigate={vi.fn()}
      refresh={vi.fn()}
      block={vi.fn()}
      wide={false}
      expand={vi.fn()}
    />,
  )
  await screen.findByDisplayValue('Brioche')
}
it('crea una adaptación sin sobrescribir el origen', async () => {
  await open()
  fireEvent.click(screen.getByText('Adaptar a cliente'))
  fireEvent.change(screen.getByLabelText('Cliente'), { target: { value: 'c' } })
  fireEvent.click(screen.getByText('Guardar'))
  await waitFor(() =>
    expect(apiPost).toHaveBeenCalledWith(
      '/recipes/workspace/record',
      expect.objectContaining({
        receta: expect.objectContaining({
          estado: 'borrador',
          id: null,
          cliente_id: 'c',
          receta_base_id: 5,
          es_base: false,
        }),
      }),
    ),
  )
})
it('autoguarda la ficha abierta', async () => {
  await open()
  fireEvent.change(screen.getByDisplayValue('Brioche'), { target: { value: 'Pan' } })
  await waitFor(
    () =>
      expect(apiPut).toHaveBeenCalledWith(
        '/recipes/workspace/record/5',
        expect.objectContaining({ receta: expect.objectContaining({ nombre: 'Pan' }) }),
      ),
    { timeout: 3200 },
  )
})

it('permite introducir peso con el teclado de la ficha', async () => {
  await open()
  fireEvent.click(screen.getByText('Teclado numérico'))
  const peso = screen.getByLabelText(/Peso por pieza/)
  fireEvent.focus(peso)
  fireEvent.click(screen.getByText('5'))
  fireEvent.click(screen.getByText('Aceptar'))
  expect(peso).toHaveValue('5,00')
})

it('traspasa desde la fila pulsada', async () => {
  await open(true)
  fireEvent.contextMenu(screen.getAllByRole('cell', { name: 'Harina' })[0])
  fireEvent.click(screen.getByText('Traspasar ingrediente a proceso'))
  fireEvent.click(screen.getByText('Crema', { selector: 'button' }))
  expect(screen.getAllByRole('cell', { name: 'Harina' })).toHaveLength(1)
})
it('aplica el histórico solo a la segunda aparición', async () => {
  await open(true)
  fireEvent.click(screen.getByText('Escandallo'))
  vi.mocked(apiGet).mockResolvedValueOnce({
    catalog: [],
    clients: [{ price_per_kg: 2.5, customer_name: 'Demo', recipe_name: 'Pan' }],
  })
  fireEvent.contextMenu(screen.getAllByLabelText('Precio Harina')[1])
  fireEvent.click(await screen.findByText(/Demo · Pan/))
  const cells = screen.getAllByLabelText('Precio Harina')
  expect(cells[0]).toHaveValue('1,00')
  expect(cells[1]).toHaveValue('2,50')
})

it('identifica levaduras de panadero y excluye otras familias', () => {
  for (const x of [
    'química',
    'de cerveza',
    'nutricional',
    'inactiva',
    'seca activa',
    'madre',
    'royal',
    'gasificante',
  ])
    expect(yeastType('Levadura ' + x)).toBeNull()
  expect(yeastType('Levadura prensada')).toBe('fresh')
  expect(yeastType('Levadura liofilizada')).toBe('instant')
  expect(yeastType('Levadura seca')).toBe('unknown')
})
it('convierte varios procesos con identificación manual y conserva notas y agua', async () => {
  vi.mocked(apiGet).mockResolvedValueOnce([])
  const apply = vi.fn()
  const item = {
    nombre_mostrado: 'Levadura fresca',
    cantidad_base_g: 30,
    proceso_nombre: 'Masa final',
    codigo_ingrediente: 'F',
    precio_kg_snapshot: 2,
    tipo_origen: 'std',
    notas: 'fría',
  }
  const water = { ...item, nombre_mostrado: 'Agua' }
  render(
    <Yeast
      apply={apply}
      lines={[item, { ...item, nombre_mostrado: 'Levadura seca', proceso_nombre: 'Prefermento' }, water]}
    />,
  )
  await screen.findByText(/Sin precio de destino/)
  expect(screen.getByText('Aplicar dosis')).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Identificar Levadura seca'), { target: { value: 'fresh' } })
  expect(screen.getByText('20,00 g')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Fresca' }))
  expect(screen.getAllByText('Sin cambio')).toHaveLength(2)
  expect(screen.getByText('Aplicar dosis')).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Seca instantánea' }))
  fireEvent.click(screen.getByText('Aplicar dosis'))
  expect(apply).toHaveBeenCalledWith([
    expect.objectContaining({ cantidad_base_g: 10, notas: 'fría' }),
    expect.objectContaining({ cantidad_base_g: 10, proceso_nombre: 'Prefermento' }),
    water,
  ])
})
it('reordena y protege la masa principal', async () => {
  await open(true)
  expect(screen.getByText('Quitar')).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Retrasar proceso'))
  expect(screen.getByLabelText('Adelantar proceso')).toBeEnabled()
})

it('revisa el PDF y carga sin guardar, conservando página, proceso y notas', async () => {
  const start = vi.fn()
  vi.mocked(apiPost).mockClear().mockResolvedValue('')
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.endsWith('/library')
      ? [{ id: 'pdf', page: 2, name: 'Pan.pdf', folder: 'Pan' }]
      : path.endsWith('/page')
        ? {
            pages: 2,
            marks: [],
            image: 'abc',
            draft: {
              recipe_name: 'Pan',
              primary_process: 'Masa',
              relative_path: 'Pan/Pan.pdf',
              number_of_pieces: 4,
              process_text: 'Amasar',
              warnings: [],
              lines: [
                {
                  source_name: 'Agua',
                  quantity_g: 350,
                  process_name: 'Masa',
                  notes: 'Fría; Revisar asociación con el catálogo de ingredientes',
                },
              ],
            },
          }
        : [{ tipo_origen: 'std', nombre: 'Agua mineral', codigo: 'A', precio_kg: 1 }],
  )
  render(<Import start={start} />)
  fireEvent.click(screen.getByText('Explorar carpetas'))
  fireEvent.click(await screen.findByText(/Pan.pdf/))
  fireEvent.click(await screen.findByText('Agua'))
  await screen.findByText(/Agua mineral/)
  fireEvent.change(screen.getByLabelText('Asignar materia prima'), { target: { value: '0' } })
  fireEvent.click(screen.getByText('Cargar como borrador'))
  expect(start.mock.calls[0][0]).toMatchObject({
    documentSource: { id: 'pdf', page: 2 },
    primary: 'Masa',
    receta: { id: null, proceso: 'Amasar' },
    lineas: [{ nombre_mostrado: 'Agua mineral', notas: 'Fría', cantidad_base_g: 350 }],
  })
  expect(apiPost).toHaveBeenCalledTimes(1)
  expect(apiPost).toHaveBeenCalledWith('/recipes/workspace/library/refresh', {})
})

it('actualiza un borrador sin grabarlo e ignora respuestas antiguas', async () => {
  await open(true)
  const post = vi.mocked(apiPost).mockClear()
  vi.mocked(apiPut).mockClear()
  let finish!: (d: ReturnType<typeof blank>) => void
  post
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockImplementation(async (_, body) => body)
  fireEvent.click(screen.getByText('Duplicar'))
  expect(screen.queryByText('Recalcular')).toBeNull()
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  fireEvent.change(screen.getByLabelText('Fórmula'), { target: { value: 'Pan nuevo' } })
  await screen.findByText('Borrador calculado · Sin guardar')
  finish(blank())
  await new Promise((resolve) => setTimeout(resolve, 1400))
  expect(screen.getByDisplayValue('Pan nuevo')).toBeTruthy()
  expect(post.mock.calls.map(([path]) => path)).toEqual([
    '/recipes/workspace/calculate',
    '/recipes/workspace/calculate',
  ])
  expect(apiPut).not.toHaveBeenCalled()
  expect(screen.getByText('Generar PDF').closest('button')?.disabled).toBe(true)
})
it('abre la configuración del PDF y genera una vista previa sin enviar correo', async () => {
  await open()
  vi.mocked(apiGet).mockResolvedValue([])
  vi.mocked(apiPut).mockClear().mockResolvedValue({ data: 'JVBERg==', signature: 'test' })
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:pdf'
      }
      static revokeObjectURL() {}
    },
  )
  try {
    fireEvent.click(screen.getByText('Generar PDF'))
    await screen.findByTitle('Vista previa PDF')
    expect(apiPut).toHaveBeenCalledWith(
      '/recipes/workspace/pdf/5',
      expect.objectContaining({ layout: 'minimal', mail: '' }),
    )
    fireEvent.change(screen.getByLabelText('Diseño del PDF'), { target: { value: 'extended' } })
    expect(screen.queryByRole('switch', { name: 'Escandallo' })).toBeNull()
    expect(screen.getByText('Guardar PDF').getAttribute('href')).toBeNull()
    await screen.findByTitle('Vista previa PDF')
    expect(screen.getByText('Guardar PDF').getAttribute('href')).toBe('blob:pdf')
    expect(apiPut).toHaveBeenCalledTimes(2)
    expect(apiPut).toHaveBeenLastCalledWith(
      '/recipes/workspace/pdf/5',
      expect.objectContaining({ layout: 'extended', cost: false, mail: '' }),
    )
    fireEvent.click(screen.getByText('Preparar correo'))
    fireEvent.change(screen.getByLabelText('Otros destinatarios'), { target: { value: 'demo@example.invalid' } })
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true),
      notice = vi.spyOn(window, 'alert').mockImplementation(() => {})
    try {
      fireEvent.click(screen.getByText('Crear borrador en Outlook'))
      await waitFor(() =>
        expect(apiPut).toHaveBeenLastCalledWith(
          '/recipes/workspace/pdf/5',
          expect.objectContaining({ reviewed: { data: 'JVBERg==', signature: 'test' } }),
        ),
      )
    } finally {
      ask.mockRestore()
      notice.mockRestore()
    }
    fireEvent.click(screen.getByRole('dialog').querySelector('header button')!)
    fireEvent.click(screen.getByText('Ver opciones'))
    fireEvent.change(screen.getByLabelText('Diseño del PDF'), { target: { value: 'minimal' } })
    fireEvent.click(screen.getByRole('switch', { name: 'Escandallo' }))
    fireEvent.click(screen.getByText('Restablecer'))
    expect((screen.getByRole('switch', { name: 'Escandallo' }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('switch', { name: 'Imágenes' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Diseño del PDF') as HTMLSelectElement).value).toBe('minimal')
    fireEvent.click(screen.getByText('Cerrar'))
  } finally {
    vi.unstubAllGlobals()
  }
})

it('mantiene las fichas y el mensaje al volver de la vista previa de Documentos', async () => {
  await open()
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('/docs/') ? [{ id: 'doc', product: 'Harina', name: 'Ficha', available: true }] : [],
  )
  vi.mocked(apiPut).mockClear().mockResolvedValue('')
  const confirmDraft = vi.spyOn(window, 'confirm').mockReturnValue(true)
  const notify = vi.spyOn(window, 'alert').mockImplementation(() => {})
  try {
    fireEvent.click(screen.getByText('Documentos'))
    expect(((await screen.findByLabelText(/Harina · Ficha/)) as HTMLInputElement).checked).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Destinatarios separados por ;'), {
      target: { value: 'test@example.invalid' },
    })
    fireEvent.click(screen.getByText('Vista previa PDF'))
    fireEvent.click(screen.getByText('Cerrar vista previa'))
    fireEvent.click(screen.getByText('Borrador Outlook'))
    await waitFor(() =>
      expect(apiPut).toHaveBeenCalledWith(
        '/recipes/workspace/pdf/5',
        expect.objectContaining({ ids: ['doc'], mail: 'test@example.invalid' }),
      ),
    )
  } finally {
    confirmDraft.mockRestore()
    notify.mockRestore()
  }
})

it('totaliza solo el proceso activo y abre la sustitución con doble clic', async () => {
  await open(true)
  const total = screen.getByText('SUBTOTAL').closest('tr')!
  expect(total.textContent).toContain('200,00 g')
  vi.mocked(apiGet).mockResolvedValue([])
  fireEvent.doubleClick(screen.getAllByRole('cell', { name: 'Harina' })[0])
  expect(await screen.findByPlaceholderText('Buscar ingrediente')).toBeTruthy()
  expect(screen.getByText('Proceso · Crema').closest('button')?.disabled).toBe(false)
})

it('bloquea fichas incompletas y permite continuar explícitamente sin ellas', async () => {
  await open()
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('/docs/')
      ? [
          { id: 'a', product: 'A', available: true, name: 'Ficha A' },
          { id: '', product: 'B', available: false, status: 'Falta' },
        ]
      : [],
  )
  vi.mocked(apiPut).mockClear()
  fireEvent.click(screen.getByText('Documentos'))
  await screen.findByText(/Hay fichas no disponibles/)
  fireEvent.click(screen.getByText('Abrir'))
  expect(apiPut).toHaveBeenCalledWith('/ingredients/products/documents/open', { ids: ['a'] })
  fireEvent.click(screen.getByText('Sin fichas'))
  fireEvent.click(screen.getByText('Generar PDF'))
  await waitFor(() =>
    expect(apiPut).toHaveBeenCalledWith('/recipes/workspace/pdf/5', expect.objectContaining({ ids: [] })),
  )
})
it('combina contactos del cliente y correos manuales sin duplicarlos', async () => {
  await open(false, 'c')
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path === '/contacts'
      ? {
          total: 1,
          items: [
            { contacto_id: 'x', cliente_id: 'c', nombre: 'Ana', apellidos: 'Pérez', email: 'ana@example.invalid' },
          ],
        }
      : [],
  )
  vi.mocked(apiPut).mockClear().mockResolvedValue('')
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(true),
    notice = vi.spyOn(window, 'alert').mockImplementation(() => {})
  try {
    fireEvent.click(screen.getByText('Documentos'))
    await screen.findByText('Sin fichas disponibles')
    fireEvent.click(screen.getByText('Destinatarios'))
    fireEvent.click(await screen.findByLabelText(/Ana Pérez/))
    fireEvent.change(screen.getByLabelText('Otros destinatarios'), {
      target: { value: 'Ana@example.invalid;otro@example.invalid' },
    })
    fireEvent.click(screen.getByText('Crear borrador en Outlook'))
    await waitFor(() =>
      expect(apiPut).toHaveBeenCalledWith(
        '/recipes/workspace/pdf/5',
        expect.objectContaining({ mail: 'ana@example.invalid;otro@example.invalid' }),
      ),
    )
  } finally {
    ask.mockRestore()
    notice.mockRestore()
  }
})
it('amplía BMP y respeta la cancelación de la eliminación múltiple', async () => {
  await open()
  vi.mocked(apiGet).mockResolvedValue([
    { image: 'Qk00', main: true },
    { image: 'Qk01', main: false },
  ])
  vi.mocked(apiPut).mockClear()
  fireEvent.click(screen.getByText('Imágenes'))
  const img = await screen.findByAltText('Imagen 1')
  fireEvent.doubleClick(img)
  expect(screen.getByAltText('Imagen ampliada').getAttribute('src')).toContain('image/bmp')
  fireEvent.click(screen.getByText('Cerrar imagen'))
  fireEvent.click(screen.getByLabelText('Seleccionar imagen 1'))
  fireEvent.click(screen.getByLabelText('Seleccionar imagen 2'))
  fireEvent.contextMenu(img)
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    fireEvent.click(screen.getByText('Eliminar (2)'))
    expect(ask).toHaveBeenCalled()
    expect(apiPut).not.toHaveBeenCalled()
  } finally {
    ask.mockRestore()
  }
})

it('previsualiza la escala, redondea y cancela sin guardar', async () => {
  await open(true)
  vi.mocked(apiPut).mockClear()
  fireEvent.click(screen.getByText('Escalar'))
  const dialog = screen.getByRole('dialog')
  fireEvent.click(dialog.querySelector('button[aria-expanded]')!)
  for (const k of ['1', '2', '3', ',', '5'])
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === k)!)
  const check = (keepDecimals: boolean) =>
    waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith(
        '/recipes/workspace/calculate',
        expect.objectContaining({ mode: 'dough', target: 123.5, keepDecimals }),
      ),
    )
  await check(true)
  fireEvent.click(screen.getByText('Redondear'))
  await check(false)
  fireEvent.click(screen.getByText('Deshacer redondeo'))
  fireEvent.click(screen.getByText('Cancelar'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(apiPut).not.toHaveBeenCalled()
})
