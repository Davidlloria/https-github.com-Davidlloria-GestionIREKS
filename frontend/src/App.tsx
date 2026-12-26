import { useCan } from './session'
import { useState } from 'react'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { AppShell, type TopbarItem } from './components/AppShell'
import type { ViewKey } from './components/SidebarNav'
import { DashboardPage } from './pages/DashboardPage'
import { ContactsPage } from './pages/ContactsPage'
import { CoursesPage } from './pages/CoursesPage'
import { CustomersPage } from './pages/CustomersPage'
import { DistributorsPage } from './pages/DistributorsPage'
import { ConfigurationPage } from './pages/ConfigurationPage'
import { IreksProductsPage } from './pages/IreksProductsPage'
import { IngredientsStdPage } from './pages/IngredientsStdPage'
import { OrdersPage } from './pages/OrdersPage'
import { RecipesPage } from './pages/RecipesPage'
import { SalesPage } from './pages/SalesPage'
import { TechniciansPage } from './pages/TechniciansPage'
import { WarehousePage } from './pages/WarehousePage'

type ViewMeta = {
  label: string
  title: string
  subtitle: string
}

const VIEWS: TopbarItem[] = [
  { key: 'dashboard', label: 'Inicio', icon: 'inicio', description: 'Resumen general' },
  { key: 'customers', label: 'Clientes', icon: 'clientes', description: 'Ficha y relaciones' },
  { key: 'contacts', label: 'Contactos', icon: 'contactos', description: 'Consulta read-only' },
  { key: 'technicians', label: 'Técnicos', icon: 'tecnicos', description: 'Consulta read-only' },
  { key: 'distributors', label: 'Distribuidores', icon: 'distribuidores', description: 'Consulta read-only' },
  { key: 'collaborators', label: 'Colaboradores', icon: 'colaboradores', pending: true },
  { key: 'courses', label: 'Cursos', icon: 'cursos', description: 'Cursos y asistentes' },
  { key: 'recipes', label: 'Fórmulas', icon: 'formulas', description: 'Listado y detalle read-only' },
  { key: 'warehouse', label: 'Almacén', icon: 'almacen', description: 'Stock, movimientos e inventario' },
  { key: 'ingredientsIreks', label: 'Productos', icon: 'productos', description: 'Catalogo read-only de productos IREKS' },
  { key: 'ingredientsStd', label: 'Materias primas', icon: 'materias-primas', description: 'Catalogo read-only de materias primas' },
  { key: 'orders', label: 'Pedidos', icon: 'pedidos', description: 'Consulta read-only' },
  { key: 'sales', label: 'Ventas', icon: 'ventas', description: 'Ventas anual y comparativas' },
  { key: 'documents', label: 'Documentos', icon: 'documentos', pending: true },
]

const VIEW_META: Record<ViewKey, ViewMeta> = {
  dashboard: {
    label: 'Inicio',
    title: 'Dashboard',
    subtitle: 'Resumen general de actividad',
  },
  settings: {
    label: 'Configuración',
    title: 'Configuración',
    subtitle: 'Acceso controlado y read-only desde Dashboard.',
  },
  sales: {
    label: 'Ventas',
    title: 'Comparacion anual de ventas',
    subtitle: 'Prototipo minimo para consumir la API read-only de ventas desde React.',
  },
  recipes: {
    label: 'Recetas',
    title: 'Consulta de recetas',
    subtitle: 'Vista read-only minima para explorar lista, detalle y lineas de receta.',
  },
  ingredients: {
    label: 'Productos IREKS',
    title: 'Productos IREKS',
    subtitle: 'Vista read-only minima para explorar listado y detalle de productos IREKS.',
  },
  courses: {
    label: 'Cursos',
    title: 'Consulta de cursos',
    subtitle: 'Vista read-only minima para explorar listado, detalle y asistentes.',
  },
  customers: {
    label: 'Clientes',
    title: 'Clientes',
    subtitle: 'Consulta read-only de clientes con detalle compacto y relaciones.',
  },
  contacts: {
    label: 'Contactos',
    title: 'Consulta de contactos',
    subtitle: 'Vista read-only minima para explorar listado y detalle de contactos.',
  },
  orders: {
    label: 'Pedidos',
    title: 'Consulta de pedidos',
    subtitle: 'Vista read-only minima para explorar listado, detalle, lineas y pendientes.',
  },
  technicians: {
    label: 'Tecnicos',
    title: 'Consulta de tecnicos',
    subtitle: 'Vista read-only minima para explorar listado y detalle de tecnicos.',
  },
  distributors: {
    label: 'Distribuidores',
    title: 'Consulta de distribuidores',
    subtitle: 'Vista read-only minima para explorar listado y detalle de distribuidores.',
  },
  ingredientsIreks: {
    label: 'Productos IREKS',
    title: 'Productos IREKS',
    subtitle: 'Vista read-only minima para explorar listado y detalle de productos IREKS.',
  },
  ingredientsStd: {
    label: 'Materias primas',
    title: 'Materias primas',
    subtitle: 'Vista read-only minima para explorar listado y detalle de materias primas.',
  },
  warehouse: {
    label: 'Almacen',
    title: 'Consulta de almacen',
    subtitle: 'Vista read-only de stock, movimientos e inventarios historicos.',
  },
}

function App() {
  const [activeView, setActiveView] = useState<ViewKey>('dashboard')
  const [target, setTarget] = useState<{article:string;code:string;year:number;warehouse?:boolean;stockLocation?:string}>()
  const can=useCan()
  const [countDirty, setCountDirty] = useState(false)
  const [contactTarget,setContactTarget]=useState('')
  const [contactRevision, refreshContacts] = useState(0)
  const [contactBusy,setContactBusy]=useState(false)
  function navigate(key:ViewKey){
    if(activeView==='contacts' && contactBusy) {
      alert('Hay cambios pendientes en Contactos. Espera al guardado o descarta los cambios.')
      return
    }
    if(activeView==='warehouse' && key!=='warehouse' && can(key) && countDirty){
      if(!confirm('Se perderán los conteos sin aplicar. ¿Salir de Almacén?'))return
      setCountDirty(false)
    }
    if(!can(key))return
    if (contactTarget && key === 'contacts') refreshContacts(n => n + 1)
    setContactTarget('')
    setTarget(undefined)
    setActiveView(key)
  }
  const currentView = VIEW_META[activeView]

  return (
    <AppShell
      activeView={activeView}
      onChangeView={navigate}
      currentTitle={currentView.title}
      currentSubtitle={currentView.subtitle}
      navItems={VIEWS.filter(v=>can(v.key))}
    >
      <section className={activeView === 'sales' ? 'sales-workspace' : 'view-panel'}>
        <AppErrorBoundary>
          {activeView === 'dashboard' && <DashboardPage onChangeView={key=>{if(can(key))setActiveView(key)}} />}
          {(activeView === 'sales' || (target && !target.warehouse)) && (
            <div style={{display:target?'none':'flex',flex:1,minHeight:0}}>
              <SalesPage openProduct={can('ingredientsIreks') ? item=>{
                setTarget(item)
                setActiveView('ingredientsIreks')
              }:undefined} />
            </div>
          )}
          {activeView === 'recipes' && <RecipesPage />}
          {activeView === 'courses' && <CoursesPage />}
          {activeView === 'customers' && <CustomersPage initialId={contactTarget} back={contactTarget ? ()=>navigate('contacts') : undefined} />}
          {(activeView === 'contacts' || contactTarget) && (
            <div style={{display:contactTarget?'none':'flex',flex:1,minHeight:0,minWidth:0}}>
              <ContactsPage revision={contactRevision} onBusy={setContactBusy} openCustomer={id=>{
                if(!contactBusy && can('customers') && id){setContactTarget(id);setActiveView('customers')}
              }}/>
            </div>
          )}
          {activeView === 'settings' && <ConfigurationPage onBack={() => setActiveView('dashboard')} />}
          {activeView === 'orders' && <OrdersPage />}
          {activeView === 'technicians' && <TechniciansPage />}
          {activeView === 'distributors' && <DistributorsPage />}
          {(activeView === 'ingredients' || activeView === 'ingredientsIreks') && <IreksProductsPage key={target?.article || target?.code || 'catalog'} origin={target} back={target?()=>navigate(target.warehouse?'warehouse':'sales'):undefined} />}
          {activeView === 'ingredientsStd' && <IngredientsStdPage />}
          {(activeView === 'warehouse' || target?.warehouse) && (
            <div style={{display:target?'none':'flex',flex:1,minHeight:0,minWidth:0}}>
              <WarehousePage onDirty={setCountDirty} openProduct={can('ingredientsIreks') ? item=>{
                setTarget({...item,warehouse:true})
                setActiveView('ingredientsIreks')
              }:undefined} />
            </div>
          )}
        </AppErrorBoundary>
      </section>
    </AppShell>
  )
}

export default App
