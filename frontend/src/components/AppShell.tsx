import { type ReactNode } from 'react'
import { SidebarNav, type SidebarNavItem, type ViewKey } from './SidebarNav'

export type TopbarItem =
  | (SidebarNavItem & { icon: string; pending?: false })
  | { key: 'collaborators' | 'documents'; label: string; icon: string; pending: true }

const icons = import.meta.glob<string>('../../../assets/icons/main_navigation/*.svg', {
  eager: true, query: '?inline', import: 'default',
})

interface AppShellProps {
  activeView: ViewKey
  onChangeView: (view: ViewKey) => void
  currentTitle: string
  currentSubtitle: string
  navItems: TopbarItem[]
  children: ReactNode
}

export function AppShell({
  activeView,
  onChangeView,
  currentTitle,
  currentSubtitle,
  navItems,
  children,
}: AppShellProps) {
  const isCustomers = activeView === 'customers'
  const isSaasShell =
    isCustomers ||
    activeView === 'contacts' ||
    activeView === 'dashboard' ||
    activeView === 'settings' ||
    activeView === 'technicians' ||
    activeView === 'distributors' ||
    activeView === 'courses' ||
    activeView === 'recipes' ||
    activeView === 'ingredients' ||
    activeView === 'ingredientsIreks' ||
    activeView === 'ingredientsStd' ||
    activeView === 'warehouse' ||
    activeView === 'orders' ||
    activeView === 'sales'

  return (
    <div className={`app-shell ${isSaasShell ? 'app-shell-customers' : ''}`}>
      {isSaasShell ? (
        <>
          <header className="app-topbar">
            <div className="app-topbar-brand">
              <span className="app-topbar-brand-name">GESTIÓN</span>
            </div>

            <nav className="app-topbar-nav" aria-label="Navegacion principal">
              {navItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-label={item.label}
                  className={`app-topbar-nav-item ${activeView === item.key ? 'app-topbar-nav-item-active' : ''}`}
                  aria-current={activeView === item.key ? 'page' : undefined}
                  disabled={item.pending}
                  title={item.pending ? 'Pendiente de migración a React' : undefined}
                  onClick={() => { if (!item.pending) onChangeView(item.key) }}
                >
                  <span
                    aria-hidden="true"
                    className="app-topbar-nav-icon"
                    style={{ maskImage: `url("${icons[`../../../assets/icons/main_navigation/${item.icon}.svg`]}")` }}
                  />
                  <span className="app-topbar-nav-label">{item.label}</span>
                </button>
              ))}
            </nav>
          </header>

          <main className="app-content">
            <section className="view-panel view-panel-customers">{children}</section>
          </main>
        </>
      ) : (
        <>
          <header className={`app-header ${isCustomers ? 'app-header-customers' : ''}`}>
            <div className="app-brand app-brand-compact">
              <div className="app-brand-row">
                <p className="app-brand-kicker">Gestion IREKS</p>
              </div>
              <h1>{currentTitle}</h1>
              <p className="app-brand-subtitle">{currentSubtitle}</p>
            </div>
          </header>

          <div className={`app-nav-shell ${isCustomers ? 'app-nav-shell-customers' : ''}`}>
            <SidebarNav activeView={activeView} onChange={onChangeView} items={navItems.filter(item => !item.pending)} />
          </div>

          <div className={`app-stage ${isCustomers ? 'app-stage-customers' : ''}`}>
            <main className="app-content">{children}</main>
          </div>
        </>
      )}
    </div>
  )
}
