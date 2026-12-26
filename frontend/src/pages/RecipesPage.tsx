import { FormulaEditor } from './FormulaEditor'
import { AppPanelHeader } from '../components/AppPanelHeader'
import { FlaskConical as CatalogIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { catalog, groupRecipes, ingredientMatches } from './recipeCatalog'
import './RecipeCatalog.css'
import { QueryState } from '../components/QueryState'
import { useAsyncResource } from '../features/useAsyncResource'
import type { RecipeListItem } from '../types/api'

type LeftRecipeTab = 'ireks' | 'customers'
const LEFT_TABS: Array<{ key: LeftRecipeTab; label: string }> = [
  { key: 'ireks', label: 'Por fórmula' },
  { key: 'customers', label: 'Por cliente' },
]

function recipeLabel(recipe: RecipeListItem) {
  return recipe.nombre || recipe.codigo_receta || '-'
}

export function RecipesPage() {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | null>(null)
  const [leftTab, setLeftTab] = useState<LeftRecipeTab>('ireks')
  const [wide, W] = useState(false),
    [blocked, block] = useState(false)

  const recipesQuery = useAsyncResource(catalog, { rows: [], names: new Map<string, string>() }, [])
  const { rows, names } = recipesQuery.data
  const match = useAsyncResource(() => ingredientMatches(search), new Set<number | null>(), [search])
  const groups = useMemo(
    () => groupRecipes(rows, names, leftTab === 'customers', search, filter, match.data),
    [rows, names, leftTab, search, filter, match.data],
  )
  const recipeRows = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const selectedRecipeId = useMemo(() => {
    if (search.trim() && match.loading) return null
    if (!recipeRows.length) {
      return null
    }
    if (selectedCandidateId !== null && recipeRows.some((row) => row.id === selectedCandidateId)) {
      return selectedCandidateId
    }
    return recipeRows[0].id
  }, [recipeRows, selectedCandidateId, search, match.loading])

  const navigate = (next: number | null) => {
    setSelectedCandidateId(next)
    setLeftTab('ireks')
    setSearch('')
    setFilter('')
    recipesQuery.reload()
  }
  return (
    <section className="recipes-saas-page ui-catalog">
      <div className={'recipes-saas-workspace' + (wide ? ' wide' : '')}>
        <aside inert={blocked} className="recipes-list-panel">
          <AppPanelHeader title="Recetas" icon={CatalogIcon}>
            <span className="surface-chip">
              {recipesQuery.loading ? 'Cargando...' : `${recipeRows.length} visibles`}
            </span>
          </AppPanelHeader>

          <div className="recipes-left-tabs" role="tablist" aria-label="Tipos de listado de recetas">
            {LEFT_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={leftTab === tab.key}
                className={`recipes-left-tab ${leftTab === tab.key ? 'active' : ''}`}
                onClick={() => {
                  setLeftTab(tab.key)
                  setFilter('')
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="recipes-list-filters">
            <input
              className="input recipes-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)

                setSelectedCandidateId(null)
              }}
              maxLength={120}
              title="Buscar por fórmula, cliente, ingrediente, familia o proceso"
              placeholder="Buscar receta por nombre, codigo o proceso"
            />
          </div>

          {leftTab === 'ireks' ? (
            <select
              aria-label="Vinculación"
              className="input"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">Todas las fórmulas</option>
              <option value="linked">Bases con adaptaciones</option>
              <option value="single">Bases sin adaptaciones</option>
              <option value="own">Propias de clientes</option>
            </select>
          ) : (
            <strong>{groups.length} clientes</strong>
          )}
          <div className="formula-tree">
            <QueryState
              loading={recipesQuery.loading}
              error={recipesQuery.error || match.error}
              empty={!recipeRows.length}
              emptyMessage="Sin fórmulas para esta selección"
            />
            {groups.map((g) => (
              <details key={leftTab + g.key} open={g.items.some((r) => r.id === selectedRecipeId) || !!search}>
                <summary>
                  {g.title} · {g.items.length}
                </summary>
                {g.items.map((r) => (
                  <button
                    key={r.id}
                    aria-pressed={r.id === selectedRecipeId}
                    onClick={() => setSelectedCandidateId(r.id)}
                  >
                    <strong>
                      {r.codigo_receta} {recipeLabel(r)}
                    </strong>
                    <small>
                      {r.es_base ? 'Base IREKS' : r.receta_base_id ? '↳ Adaptación' : 'Propia'} ·{' '}
                      {leftTab === 'customers'
                        ? rows.find((b) => b.id === r.receta_base_id)?.nombre || r.version
                        : names.get(r.cliente_id) || r.cliente_id || r.version}
                    </small>
                  </button>
                ))}
              </details>
            ))}
          </div>
        </aside>

        {(!recipesQuery.loading && !match.loading) || selectedRecipeId ? (
          <FormulaEditor
            key={selectedRecipeId ?? 'empty'}
            id={selectedRecipeId}
            rows={rows}
            names={names}
            navigate={navigate}
            refresh={recipesQuery.reload}
            wide={wide}
            expand={() => W(!wide)}
            block={block}
          />
        ) : (
          <div className="state">Cargando catálogo…</div>
        )}
      </div>
    </section>
  )
}
