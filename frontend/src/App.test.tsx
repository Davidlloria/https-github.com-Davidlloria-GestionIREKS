import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('./api/http', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api/http')>()
  return { ...original, apiGet: (path: string, params?: Record<string, string>) =>
    path === '/warehouse/workspace/locations' ? Promise.resolve([{id:'ALM-1',name:'IGSA'}]) :
    path === '/warehouse/workspace/ledger' ? Promise.resolve({stock:[{id:1,article:'A',lot:'L',expiry:null,day:'2026-10-01',units:3,doc:'123'}],moves:[],products:{A:{name:'Prueba',ref:'R',weight:1}},options:[],today:'2026-12-25',minimum:1}) :
    path === '/ingredients/products/references' || path === '/ingredients/ireks/ART-1/tarifas' ? Promise.resolve([]) : path === '/orders/desk/data' ? Promise.resolve({
      pending:{}, products:{}, cancelled:{}, warehouses:[{label:'IGSA (Distribuidor)',value:'ALM-1'},{label:'Cadelsa (Distribuidor)',value:'ALM-2'}], lines:[],
      notes:['A','B'].map(id=>({pedido_id:'P-1',albaran_id:id,albaran_numero:'ALB-'+id,albaran_fecha:'2026-01-04'})),
      receipts:['A','B'].map(id=>({pedido_id:'P-1',albaran_id:id,albaran_numero:'ALB-'+id,item_id:id,articulo_codigo:'REF-'+id,articulo_id:id,articulo_cantidad:2,units:2,split:{'P-1':2},recepcion_fisica_pendiente:id==='B'})),
      invoices:[], billed:[], incidents:[{pedido_id:'P-1',incidencia_id:'i1',albaran_item_id:'A',
      fecha_incidencia:'2026-01-05',observaciones:'Recuento',unidades_afectadas:1,shortage:'pendiente',
      tracking:{documented:2,counted:1,choices:[],history:[{fecha:'2026-01-05T10:30',accion:'Registrada',detalle:'Recuento inicial'}]}}], images:[],
    }) : path === '/settings/users' ? Promise.resolve([]) : path === '/dashboard/summary' ? Promise.resolve({
      today: '2026-12-19', today_count: 0, courses: 0, expired: 0, expiring: 0,
      sales: [], activities: [], islands: [], purchase_month: null,
    }) : path.startsWith('/dashboard/') ? Promise.resolve({ activities: [] }) : original.apiGet(path, params) }
})

const salesSummary = {
  source: 'ireks',
  year: 2024,
  month: 1,
  acumulado: false,
  total: 2,
  items: [
    {
      articulo_id: 'A-1',
      codigo: 'A-1',
      nombre: 'Venta 1',
      kilos_prev: 1,
      sc_prev: 0.5,
      kilos_curr: 2,
      sc_curr: 0.75,
      ventas_prev: 3,
      ventas_curr: 4,
      delta_kg: 1,
      delta_kg_pct: 100,
      delta_ventas: 1,
      delta_ventas_pct: 33.3333,
    },
  ],
}

const recipeList = {
  items: [
    {
      id: 1,
      codigo_receta: 'R-1',
      nombre: 'Receta 1',
      version: '1',
      estado: 'Publicada',
      es_base: true,
      proceso: 'Proceso 1',
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const courseList = {
  items: [{ curso_id: 'CUR-1', curso_nombre: 'Curso 1', curso_fecha: '2026-01-01' }],
  total: 1,
  limit: 25,
  offset: 0,
}

const ingredientList = {
  items: [
    {
      id: 'ireks:1',
      codigo: 'ING-1',
      nombre: 'Ingrediente 1',
      fabricante_id: '',
      proveedor_id: 'PROV-1',
      familia_id: 'FAM-1',
      subfamilia_id: 'SUB-1',
      unidad: 'kg',
      activo: true,
      precio: 0,
      source: 'ireks',
    },
    {
      id: 'std:1',
      codigo: 'STD-1',
      nombre: 'Materia prima 1',
      fabricante_id: '',
      proveedor_id: 'PROV-2',
      familia_id: 'FAM-2',
      subfamilia_id: 'SUB-2',
      unidad: 'kg',
      activo: true,
      precio: 2.5,
      source: 'std',
    },
  ],
  total: 2,
  limit: 25,
  offset: 0,
}

const stdIngredientList = {
  items: [
    {
      articulo_id: 'std-1',
      articulo_referencia_distribuidor: 'STD-001',
      proveedor_id: 'PROV-1',
      distribuidor_id: 'DIST-1',
      distribuidor_nombre: 'Proveedor 1',
      articulo_descripcion: 'Materia prima 1',
      articulo_grupo_id: 'GRP-1',
      articulo_familia_id: 'FAM-1',
      articulo_subfamilia_id: 'SUB-1',
      categoria: 'HARINAS',
      formato: 'SACO',
      formato_cantidad: 25,
      formato_unidad: 'kg',
      pvp_formato: 12.5,
      pvp_unidad_medida: 0.5,
      activo: true,
    },
    {
      articulo_id: 'std-2',
      articulo_referencia_distribuidor: 'STD-002',
      proveedor_id: 'PROV-2',
      distribuidor_id: 'DIST-2',
      distribuidor_nombre: 'Proveedor 2',
      articulo_descripcion: 'Materia prima 2',
      articulo_grupo_id: 'GRP-2',
      articulo_familia_id: 'FAM-2',
      articulo_subfamilia_id: 'SUB-2',
      categoria: 'MEJORANTES',
      formato: 'BOLSA',
      formato_cantidad: 10,
      formato_unidad: 'kg',
      pvp_formato: 15,
      pvp_unidad_medida: 1.5,
      activo: true,
    },
  ],
  total: 2,
  limit: 25,
  offset: 0,
}

const stdIngredientDetail = stdIngredientList.items[0]

const stdIngredientPrices = [
  {
    id: 1,
    articulo_id: 'std-1',
    fecha_precio: '2026-01-01',
    costo_neto: 11.25,
  },
]

const ireksIngredientList = {
  items: [
    {
      id: 1,
      almacen_id: 'ALM-1',
      fabricante_id: 'FAB-1',
      distribuidor_id: 'DIST-1',
      articulo_id: 'ART-1',
      articulo_referencia: 'IR-001',
      articulo_referencia_corta: 'IR-1',
      articulo_descripcion: 'Producto IREKS 1',
      articulo_envase_id: 'ENV-1',
      articulo_contenido_unidad: 'kg',
      articulo_envase_cantidad: 1,
      articulo_envase_peso: 1,
      articulo_envase_unidad_medida: 'kg',
      articulo_envase_peso_total: 1,
      transporte_pallet_tipo: '',
      transporte_cajas_por_capa: 0,
      transporte_capas_por_pallet: 0,
      transporte_cajas_por_pallet: 0,
      transporte_unidades_por_pallet: 0,
      transporte_kg_por_pallet: 0,
      transporte_observaciones: '',
      articulo_familia_id: 'FAM-1',
      articulo_grupo_id: 'GRP-1',
      articulo_subfamilia_id: 'SUB-1',
      categoria: 'PAN',
      articulo_status_activo: true,
      articulo_status_en_lista: true,
    },
    {
      id: 2,
      almacen_id: 'ALM-1',
      fabricante_id: 'FAB-2',
      distribuidor_id: 'DIST-2',
      articulo_id: 'ART-2',
      articulo_referencia: 'IR-002',
      articulo_referencia_corta: 'IR-2',
      articulo_descripcion: 'Producto IREKS 2',
      articulo_envase_id: 'ENV-2',
      articulo_contenido_unidad: 'kg',
      articulo_envase_cantidad: 2,
      articulo_envase_peso: 2,
      articulo_envase_unidad_medida: 'kg',
      articulo_envase_peso_total: 2,
      transporte_pallet_tipo: '',
      transporte_cajas_por_capa: 0,
      transporte_capas_por_pallet: 0,
      transporte_cajas_por_pallet: 0,
      transporte_unidades_por_pallet: 0,
      transporte_kg_por_pallet: 0,
      transporte_observaciones: '',
      articulo_familia_id: 'FAM-2',
      articulo_grupo_id: 'GRP-2',
      articulo_subfamilia_id: 'SUB-2',
      categoria: 'MIX',
      articulo_status_activo: true,
      articulo_status_en_lista: false,
    },
  ],
  total: 2,
  limit: 25,
  offset: 0,
  catalogs: {
    distribuidores: [],
    fabricantes: [],
    familias: [],
    subfamilias: [],
    envases: [],
  },
}

const warehouseStock = {
  items: [
    { almacen_id: 'ALM-1', articulo_id: 'ART-1', cantidad_total: 12.5 },
    { almacen_id: 'ALM-1', articulo_id: 'ART-2', cantidad_total: 3 },
  ],
  total: 2,
  limit: 12,
  offset: 0,
}

const warehouseMovements = {
  items: [
    {
      id: 1,
      almacen_id: 'ALM-1',
      articulo_id: 'ART-1',
      pedido_numero: 'P-1',
      pedido_albaran_numero: 'A-1',
      cantidad: 4,
      articulo_lote: 'L-1',
      fecha_pedido: '2026-01-01',
      albaran_item_id: 'AI-1',
    },
  ],
  total: 1,
  limit: 12,
  offset: 0,
}

const warehouseHistory = {
  items: [
    {
      inventario_id: 'INV-1',
      almacen_id: 'ALM-1',
      fecha: '2026-01-02',
      contador: 'Contador 1',
      aprobador: 'Aprobador 1',
      estado: 'Cerrado',
      lineas: 1,
      ajustes: 1,
    },
  ],
  total: 1,
  limit: 12,
  offset: 0,
}

const orderList = {
  items: [
    {
      pedido_id: 'P-1',
      almacen_id: 'ALM-1',
      almacen_nombre: 'Almacen 1',
      pedido_fecha: '2026-01-03',
      pedido_numero: 'PED-1',
      pedido_albaran_numero: 'ALB-1',
      pedido_factura_numero: 'FAC-1',
      pedido_ref: 'REF-1',
      pedido_estado: 'N',
      semana: 1,
      total_kg: 25.5,
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const orderDetail = {
  pedido_id: 'P-1',
  almacen_id: 'ALM-1',
  pedido_fecha: '2026-01-03',
  pedido_numero: 'PED-1',
  pedido_albaran_numero: 'ALB-1',
  pedido_factura_numero: 'FAC-1',
  pedido_ref: 'REF-1',
  pedido_estado: 'N',
}

const orderItems = {
  items: [
    {
      item_id: 'I-1',
      pedido_id: 'P-1',
      pedido_numero: 'PED-1',
      pedido_albaran_numero: 'ALB-1',
      pedido_item_fecha: '2026-01-03',
      articulo_id: 'ART-1',
      articulo_cantidad: 5,
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const orderPending = {
  items: [
    {
      pendiente_id: 'PE-1',
      pedido_id: 'P-1',
      albaran_id: 'ALB-1',
      articulo_id: 'ART-1',
      cantidad_pedida: 5,
      cantidad_recibida: 3,
      cantidad_pendiente: 2,
      estado: 'Pendiente',
      fecha_registro: '2026-01-03',
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const technicianList = {
  items: [
    {
      tecnico_id: 'TECH-1',
      tecnico_codigo: 10,
      nombre: 'Ana',
      apellidos: 'Lopez',
      movil: '600000010',
      interno: '101',
      email: 'ana@example.com',
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const technicianDetail = {
  ...technicianList.items[0],
  created_at: null,
  updated_at: null,
}

const distributorList = {
  items: [
    {
      distribuidor_id: 'DIST-1',
      distribuidor_codigo: 10,
      distribuidor_razon_social: 'Distribuciones Norte SL',
      distribuidor_nombre_comercial: 'Norte',
      distribuidor_cif: 'B123',
      distribuidor_telefono: '928000011',
      distribuidor_contacto: 'Ana',
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const distributorDetail = {
  ...distributorList.items[0],
}

const customerList = {
  items: [
    {
      cliente_id: 'C-1',
      cliente_codigo: 101,
      cliente_nombre_comercial: 'Cliente Uno',
      cliente_nombre_fiscal: 'Cliente Uno SL',
      cliente_cif: 'B123',
      cliente_actividad: 'PANADERIA',
      cliente_tipo: 'Distribuidor',
      cliente_direccion_isla_id: 'I1',
      cliente_email: 'cliente1@example.com',
      cliente_telefono: '928000000',
      cliente_prospeccion: false,
      activo: true,
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

const customerDetail = {
  ...customerList.items[0],
  cliente_nombre_interno: 'Interno Uno',
  cliente_abreviatura: 'C1',
  cliente_direccion: 'Calle 1',
  cliente_direccion_cp: '35001',
  cliente_direccion_localidad_id: 'L1',
  cliente_direccion_municipio_id: 'M1',
  cliente_direccion_provincia_id: 'P1',
  cliente_direccion_isla_id: 'I1',
  distribuidor_id: 'D1',
}

const customerContacts = {
  items: [
    {
      contacto_id: 'CT-1',
      contacto_codigo: 1,
      cliente_id: 'C-1',
      cliente_nombre: 'Cliente Uno',
      nombre: 'Ana',
      apellidos: 'Lara',
      cargo: 'Ventas',
      nif: '123',
      telefono: '600000000',
      email: 'ana@example.com',
    },
  ],
  total: 1,
  limit: 25,
  offset: 0,
}

vi.mock('./api/sales', () => ({
  getSalesAnnualSummary: vi.fn(async () => salesSummary),
  listSalesAnnualClients: vi.fn(async () => ({ items: [{ id: '1', name: 'Cliente 1', code: 'C1' }] })),
  listSalesAnnualYears: vi.fn(async () => ({ items: [{ year: 2024, label: '2024' }] })),
  listSalesAnnualManufacturers: vi.fn(async () => ({ items: [{ id: 'FAB-1', name: 'Fabricante 1', code: 'F1' }] })),
  listSalesAnnualFamilies: vi.fn(async () => ({ items: [{ id: 'FAM-1', name: 'Familia 1', code: 'FA1' }] })),
  listSalesAnnualSubfamilies: vi.fn(async () => ({ items: [{ id: 'SUB-1', name: 'Subfamilia 1', code: 'SU1' }] })),
}))

vi.mock('./api/customers', () => ({
  getCustomerAddressCatalogs: vi.fn(async () => ({
    provincias: [{ id: 'P1', label: 'Provincia 1', parent_id: '', code: 'PR1' }],
    islas: [{ id: 'I1', label: 'Isla Uno', parent_id: 'P1', code: 'IU' }],
    municipios: [{ id: 'M1', label: 'Municipio 1', parent_id: 'I1', code: 'MU1' }],
    codigos_postales: [{ id: 'P1:35001', label: '35001', parent_id: 'M1', code: '35001' }],
    localidades: [{ id: 'L1', label: 'Localidad 1', parent_id: 'M1', code: 'LOC1' }],
  })),
  getCustomerDetail: vi.fn(async () => customerDetail),
  listCustomers: vi.fn(async () => customerList),
  createCustomer: vi.fn(async () => customerDetail),
  updateCustomer: vi.fn(async () => customerDetail),
  deleteCustomer: vi.fn(async () => undefined),
}))

vi.mock('./api/contacts', () => ({
  contactCourses: async () => [],
  getContactDetail: vi.fn(async () => ({
    contacto_id: 'CT-1',
    contacto_codigo: 1,
    cliente_id: 'C-1',
    cliente_nombre: 'Cliente Uno',
    nombre: 'Ana',
    apellidos: 'Lara',
    cargo: 'Ventas',
    nif: '123',
    telefono: '600000000',
    email: 'ana@example.com',
    created_at: null,
    updated_at: null,
  })),
  listContactCompanies: vi.fn(async () => [{ cliente_id: 'C-1', nombre: 'Cliente Uno' }]),
  listContacts: vi.fn(async () => customerContacts),
}))

vi.mock('./api/recipes', () => ({
  getRecipeDetail: vi.fn(async () => ({
    id: 1,
    nombre: 'Receta 1',
    codigo_receta: 'R-1',
    cliente_id: 'C-1',
    proceso: 'Proceso 1',
    estado: 'Publicada',
  })),
  listRecipeItems: vi.fn(async () => ({
    items: [
      {
        id: 1,
        orden: 1,
        nombre_mostrado: 'Harina',
        codigo_ingrediente: 'H-1',
        cantidad_base_g: 1,
        cantidad_calculada_g: 1,
      },
    ],
  })),
  listRecipes: vi.fn(async () => recipeList),
}))

vi.mock('./api/courses', () => ({
  getCourseDetail: vi.fn(async () => ({
    curso_id: 'CUR-1',
    curso_nombre: 'Curso 1',
    curso_fecha: '2026-01-01',
  })),
  listCourseAttendees: vi.fn(async () => ({
    items: [{ id: 1, nombre: 'Asistente 1', empresa: 'Empresa 1', confirmado: true }],
  })),
  listCourses: vi.fn(async () => courseList),
}))

vi.mock('./api/ingredients', () => ({
  getIreksIngredientDetail: vi.fn(async (rowId: number) => {
    if (rowId === 2) {
      return {
        id: 2,
        almacen_id: 'ALM-1',
        fabricante_id: 'FAB-2',
        distribuidor_id: 'DIST-2',
        articulo_id: 'ART-2',
        articulo_referencia: 'IR-002',
        articulo_referencia_corta: 'IR-2',
        articulo_descripcion: 'Producto IREKS 2',
        articulo_envase_id: 'ENV-2',
        articulo_contenido_unidad: 'kg',
        articulo_envase_cantidad: 2,
        articulo_envase_peso: 2,
        articulo_envase_unidad_medida: 'kg',
        articulo_envase_peso_total: 2,
        transporte_pallet_tipo: '',
        transporte_cajas_por_capa: 0,
        transporte_capas_por_pallet: 0,
        transporte_cajas_por_pallet: 0,
        transporte_unidades_por_pallet: 0,
        transporte_kg_por_pallet: 0,
        transporte_observaciones: '',
        articulo_familia_id: 'FAM-2',
        articulo_grupo_id: 'GRP-2',
        articulo_subfamilia_id: 'SUB-2',
        categoria: 'MIX',
        articulo_status_activo: true,
        articulo_status_en_lista: false,
      }
    }

    return {
      id: 1,
      almacen_id: 'ALM-1',
      fabricante_id: 'FAB-1',
      distribuidor_id: 'DIST-1',
      articulo_id: 'ART-1',
      articulo_referencia: 'IR-001',
      articulo_referencia_corta: 'IR-1',
      articulo_descripcion: 'Producto IREKS 1',
      articulo_envase_id: 'ENV-1',
      articulo_contenido_unidad: 'kg',
      articulo_envase_cantidad: 1,
      articulo_envase_peso: 1,
      articulo_envase_unidad_medida: 'kg',
      articulo_envase_peso_total: 1,
      transporte_pallet_tipo: '',
      transporte_cajas_por_capa: 0,
      transporte_capas_por_pallet: 0,
      transporte_cajas_por_pallet: 0,
      transporte_unidades_por_pallet: 0,
      transporte_kg_por_pallet: 0,
      transporte_observaciones: '',
      articulo_familia_id: 'FAM-1',
      articulo_grupo_id: 'GRP-1',
      articulo_subfamilia_id: 'SUB-1',
      categoria: 'PAN',
      articulo_status_activo: true,
      articulo_status_en_lista: true,
    }
  }),
  listIreksIngredients: vi.fn(async () => ireksIngredientList),
  getIngredientDetail: vi.fn(async (ingredientId: string) => {
    if (ingredientId === 'std:1') {
      return {
        id: 'std:1',
        codigo: 'STD-1',
        nombre: 'Materia prima 1',
        fabricante_id: '',
        proveedor_id: 'PROV-2',
        familia_id: 'FAM-2',
        subfamilia_id: 'SUB-2',
        unidad: 'kg',
        activo: true,
        precio: 2.5,
        source: 'std',
      }
    }

    return {
      id: 'ireks:1',
      codigo: 'ING-1',
      nombre: 'Ingrediente 1',
      fabricante_id: '',
      proveedor_id: 'PROV-1',
      familia_id: 'FAM-1',
      subfamilia_id: 'SUB-1',
      unidad: 'kg',
      activo: true,
      precio: 0,
      source: 'ireks',
    }
  }),
  listIngredients: vi.fn(async () => ingredientList),
  getStdIngredient: vi.fn(async (articuloId: string) => {
    if (articuloId === 'std-2') {
      return stdIngredientList.items[1]
    }
    return stdIngredientDetail
  }),
  listStdIngredients: vi.fn(async () => stdIngredientList),
  listStdIngredientPrices: vi.fn(async () => stdIngredientPrices),
}))

vi.mock('./api/warehouse', () => ({
  getInventoryDetail: vi.fn(async () => [
    {
      id: 1,
      inventario_id: 'INV-1',
      almacen_id: 'ALM-1',
      articulo_id: 'ART-1',
      articulo_lote: 'L-1',
      articulo_caducidad: '2026-12-31',
      teorico_uds: 10,
      conteo_uds: 9,
      diferencia_uds: -1,
      kg_ajuste: -2.5,
    },
  ]),
  listInventoryHistory: vi.fn(async () => warehouseHistory),
  listMovements: vi.fn(async () => warehouseMovements),
  listStock: vi.fn(async () => warehouseStock),
}))

vi.mock('./api/orders', () => ({
  getOrderDetail: vi.fn(async () => orderDetail),
  listOrderItems: vi.fn(async () => orderItems),
  listOrderPending: vi.fn(async () => orderPending),
  listOrders: vi.fn(async () => orderList),
}))

vi.mock('./api/technicians', () => ({
  getTechnicianDetail: vi.fn(async () => technicianDetail),
  listTechnicians: vi.fn(async () => technicianList),
}))

vi.mock('./api/distributors', () => ({
  getDistributorDetail: vi.fn(async () => distributorDetail),
  listDistributors: vi.fn(async () => distributorList),
}))

describe('App shell smoke', () => {
  it.each(['Directo','Distribuidor'])('vuelve a Contactos conservando la selección y filtro de %s', async (tipo) => {
    const customers=await import('./api/customers')
    vi.mocked(customers.listCustomers).mockResolvedValueOnce({...customerList,items:[{...customerDetail,cliente_tipo:tipo}]})
    render(<App />)
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button',{name:'Contactos'}))
    fireEvent.change(await screen.findByLabelText('Buscar contacto'),{target:{value:'Lara'}})
    await screen.findByText('Ana Lara')
    fireEvent.click(screen.getByRole('button',{name:'Empresa'}))
    fireEvent.click(screen.getByText('Abrir ficha del cliente'))
    await waitFor(()=>expect(customers.getCustomerDetail).toHaveBeenCalledWith('C-1'))
    if(tipo==='Distribuidor')expect(await screen.findByText('Distribuidor · Solo lectura')).toBeVisible()
    fireEvent.click(await screen.findByText('Volver a Contactos'))
    expect(screen.getByLabelText('Buscar contacto')).toHaveValue('Lara')
    expect(screen.getByText('Abrir ficha del cliente')).toBeVisible()
  })

  it('renders the app shell and the main modules', async () => {
    render(<App />)
    const getNav = () => within(screen.getByRole('navigation', { name: 'Navegacion principal' }))

    expect(screen.getByText('GESTIÓN')).toBeInTheDocument()
    await screen.findByRole('heading', { name: 'Resumen' })

    expect(getNav().getAllByRole('button').map(button => button.textContent)).toEqual([
      'Inicio', 'Clientes', 'Contactos', 'Técnicos', 'Distribuidores', 'Colaboradores', 'Cursos',
      'Fórmulas', 'Almacén', 'Productos', 'Materias primas', 'Pedidos', 'Ventas', 'Documentos',
    ])
    expect(getNav().getByRole('button', { name: 'Colaboradores' })).toBeDisabled()
    expect(getNav().getByRole('button', { name: 'Documentos' })).toBeDisabled()
    expect(getNav().getByRole('button', { name: 'Inicio' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Ventas' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Fórmulas' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Cursos' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Clientes' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Contactos' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Pedidos' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Técnicos' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Distribuidores' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Productos' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Materias primas' })).toBeInTheDocument()
    expect(getNav().getByRole('button', { name: 'Almacén' })).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Configuración' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Configuración' }))
    expect(await screen.findByRole('heading', { name: 'Configuración' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Nombre completo')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al inicio' }))
    expect(await screen.findByRole('heading', { name: 'Resumen' })).toBeInTheDocument()
  })

  it('switches the visible page when the user clicks the sidebar items', async () => {
    render(<App />)
    const getNav = () => within(screen.getByRole('navigation', { name: 'Navegacion principal' }))

    await screen.findByRole('heading', { name: 'Resumen' })

    fireEvent.click(getNav().getByRole('button', { name: 'Fórmulas' }))
    expect(await screen.findByPlaceholderText('Buscar receta por nombre, codigo o proceso')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Cursos' }))
    expect(await screen.findByPlaceholderText('Buscar curso por nombre o codigo')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Clientes' }))
    await waitFor(() => expect(document.querySelector('main .ui-toolbar')).toBeInTheDocument())
    expect(await screen.findByPlaceholderText('Buscar cliente...')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Contactos' }))
    expect(await screen.findByRole('heading', { name: 'Contactos' })).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Inicio' }))
    expect(await screen.findByRole('heading', { name: 'Resumen' })).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Pedidos' }))
    await waitFor(() => expect(document.querySelector('main .ui-toolbar')).toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: 'Pedidos', level: 3 })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Nuevo pedido' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Pedido' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Albarán' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Factura' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Pendientes' })).toBeInTheDocument()
    expect(screen.getByLabelText('Año')).toBeInTheDocument()
    expect(screen.getByLabelText('Mes inicial')).toBeInTheDocument()
    expect(screen.getByLabelText('Mes final')).toBeInTheDocument()
    expect(screen.getByLabelText('Cliente/Distribuidor')).toHaveValue('ALM-1')
    fireEvent.change(screen.getByLabelText('Año'), {target:{value:''}})
    fireEvent.contextMenu(screen.getByTitle('PED-1'))
    expect(screen.getByText('Asignar recepciones')).toBeEnabled()
    fireEvent.keyDown(window, {key:'Escape'})
    expect(screen.queryByText('Asignar recepciones')).toBeNull()
    for(const name of ['Albarán','Incidencias','Factura','Pendientes']){
      fireEvent.click(screen.getByRole('tab',{name}))
      expect(screen.getByRole('tabpanel',{name})).toBeInTheDocument()
      if(name==='Incidencias'){
        expect(screen.getByText('Confirmar y ajustar stock')).toBeDisabled()
        fireEvent.change(screen.getByLabelText('Acción'),{target:{value:'correct'}})
        expect(screen.getByLabelText('Nuevo recuento')).toHaveValue(1)
        fireEvent.click(screen.getByText('Historial'))
        expect(screen.getByText('Recuento inicial')).toBeInTheDocument()
        fireEvent.click(screen.getByText('Adjuntos · 0'))
        expect(screen.getByText('Sin adjuntos.')).toBeInTheDocument()
      }
      if(name==='Albarán'){
        let lines=within(screen.getByRole('table',{name:'Artículos del albarán'}))
        expect(lines.getByText('Uds.')).toBeInTheDocument()
        expect(lines.getByText('REF-A')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button',{name:'Registrar faltante'}))
        const missing=within(screen.getByRole('dialog',{name:'Faltante de recepción'}))
        fireEvent.change(missing.getByLabelText('Recuento'),{target:{value:'1'}})
        expect(missing.getByText('1,00 uds.')).toBeInTheDocument()
        fireEvent.change(missing.getByLabelText('Observaciones'),{target:{value:'Recuento verificado'}})
        expect(missing.getByText('Guardar faltante')).toBeEnabled()
        fireEvent.change(missing.getByLabelText('Recuento'),{target:{value:'1.5'}})
        expect(missing.getByText('Guardar faltante')).toBeDisabled()
        fireEvent.click(missing.getByText('Cancelar'))
        fireEvent.click(screen.getByRole('button',{name:/Con incidencias/}))
        expect(lines.getByText('SUBTOTAL')).toBeInTheDocument()
        fireEvent.click(screen.getByText('Ver en Incidencias'))
        expect(screen.getByRole('tab',{name:'Incidencias'})).toHaveAttribute('aria-selected','true')
        expect(screen.getByText('Confirmar y ajustar stock')).toBeDisabled()
        fireEvent.click(screen.getByRole('tab',{name:'Albarán'}))
        expect(screen.getByText('Ver todas las líneas')).toBeInTheDocument()
        const returned=within(screen.getByRole('table',{name:'Albaranes del pedido'}))
        fireEvent.click(returned.getByText('ALB-B'))
        lines=within(screen.getByRole('table',{name:'Artículos del albarán'}))
        expect(screen.queryByText('Ver todas las líneas')).toBeNull()
        expect(lines.queryByText('REF-A')).toBeNull()
        fireEvent.contextMenu(lines.getByText('REF-B'))
        expect(screen.getByText('Registrar faltante de recepción')).toBeDisabled()
        fireEvent.click(screen.getByText('Registrar otra incidencia'))
        const other=within(screen.getByRole('dialog',{name:'Nueva incidencia'}))
        expect(other.getByRole('combobox')).toHaveValue('B')
        expect(other.getByLabelText('Añadir imágenes')).toHaveAttribute('multiple')
        fireEvent.click(other.getByText('Cancelar'))
        fireEvent.keyDown(window,{key:'Escape'})
      }
    }
    expect(screen.queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Pagina/i)).not.toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Técnicos' }))
    expect(await screen.findByPlaceholderText('Buscar por nombre, apellido, movil, interno o email')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Distribuidores' }))
    expect(await screen.findByPlaceholderText('Buscar por codigo, nombre, razon social, CIF o contacto')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Productos' }))
    await waitFor(() => expect(document.querySelector('main .ui-toolbar')).toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: 'Productos IREKS', level: 3 })).toBeInTheDocument()
    expect(await screen.findByPlaceholderText('Buscar producto por referencia o nombre')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Anterior' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Siguiente' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Pagina/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Datos' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tarifa' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Detalle del producto' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Presentación' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tarifa' }))
    expect(await screen.findByText('Añadir tarifa')).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Materias primas' }))
    expect(await screen.findByRole('heading', { name: 'Materias primas', level: 2 })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Articulos', level: 3 })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Buscar materia prima por nombre, codigo o referencia')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Articulo' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Proveedores' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Detalle de materia prima', level: 3 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nuevo' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Importar Excel/CSV' })).toBeDisabled()

    fireEvent.click(getNav().getByRole('button', { name: 'Almacén' }))
    expect(await screen.findByRole('heading', { name: 'Almacén', level: 2 })).toBeInTheDocument()
    expect(screen.queryByText('Consulta de almacen')).not.toBeInTheDocument()
    expect(screen.queryByText('Vista read-only de stock, movimientos e inventarios historicos.')).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /^Stock/ })).toBeInTheDocument()
    expect(screen.getByRole('combobox',{name:'Almacén'})).toHaveValue('ALM-1')
    for(const name of ['Entradas','Salidas','Refrescar','Caducidades','Informes']){
      expect(screen.getByRole('button',{name})).toBeInTheDocument()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Inventarios' }))
    expect(screen.getByRole('button', { name: 'Historial' })).toBeInTheDocument()
    const input = screen.getByLabelText('Conteo Prueba L')
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    try {
      fireEvent.change(input, { target: { value: '0' } })
      fireEvent.click(getNav().getByRole('button', { name: 'Ventas' }))
      expect(ask).toHaveBeenCalledOnce()
      expect(screen.getByLabelText('Conteo Prueba L')).toHaveValue('0')
      fireEvent.change(input, { target: { value: '' } })
    } finally {
      ask.mockRestore()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Stock' }))
    expect(await screen.findByRole('heading', { name: /^Stock/ })).toBeInTheDocument()

    fireEvent.click(getNav().getByRole('button', { name: 'Ventas' }))
    await waitFor(() => expect(document.querySelector('main .ui-toolbar')).toBeInTheDocument())
    expect(await screen.findByRole('heading', { name: 'Ventas' })).toBeInTheDocument()
    const sales = screen.getByRole('heading', { name: 'Ventas' }).closest('.sales-workspace')
    expect(sales).toBeInTheDocument()
    expect(sales).not.toHaveClass('view-panel')
  }, 15000)
})
