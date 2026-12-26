import { ActionButton } from '../components/AppButton'
import { AppPanelHeader } from '../components/AppPanelHeader'
import { FlaskConical as CatalogIcon } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { catalog, groupRecipes } from './recipeCatalog'
import './RecipeCatalog.css'
import { getRecipeDetail, listRecipeItems } from '../api/recipes'
import { QueryState } from '../components/QueryState'
import { useAsyncResource } from '../features/useAsyncResource'
import type { RecipeDetail, RecipeItem, RecipeListItem } from '../types/api'

interface RecipeDetailPayload {
  detail: RecipeDetail | null
  items: RecipeItem[]
}

const EMPTY_DETAIL: RecipeDetailPayload = {
  detail: null,
  items: [],
}

type LeftRecipeTab = 'ireks' | 'customers'
type RecipeDetailTab = 'recipe' | 'process' | 'observations' | 'images'

const LEFT_TABS: Array<{ key: LeftRecipeTab; label: string }> = [
  { key: 'ireks', label: 'Por fórmula' },
  { key: 'customers', label: 'Por cliente' },
]

const DETAIL_TABS: Array<{ key: RecipeDetailTab; label: string }> = [
  { key: 'recipe', label: 'Receta' },
  { key: 'process', label: 'Proceso' },
  { key: 'observations', label: 'Observaciones' },
  { key: 'images', label: 'Imágenes' },
]

const ACTION_BUTTONS = [
  { action: 'create' as const, label: 'Nueva', className: 'recipes-action-btn-success' },
  { action: 'save' as const, label: 'Guardar', className: 'recipes-action-btn-primary' },
  { action: 'save' as const, label: 'Guardar como version', className: 'recipes-action-btn-warning' },
  { action: 'copy' as const, label: 'Duplicar', className: 'recipes-action-btn-outline' },
  { action: 'delete' as const, label: 'Eliminar', className: 'recipes-action-btn-danger' },
  { action: 'tools' as const, label: 'Recalcular', className: 'recipes-action-btn-primary' },
  { action: 'print' as const, label: 'Imprimir', className: 'recipes-action-btn-outline' },
  { action: 'pdf' as const, label: 'Exportar PDF', className: 'recipes-action-btn-outline' },
  { action: 'excel' as const, label: 'Exportar Excel', className: 'recipes-action-btn-outline' },
]

const LINE_ACTIONS = [
  { action: 'create' as const, label: 'Añadir', className: 'recipes-line-btn-success' },
  { action: 'delete' as const, label: 'Eliminar', className: 'recipes-line-btn-danger' },
  { action: 'tools' as const, label: 'Escalar', className: 'recipes-line-btn-primary' },
  { action: 'tools' as const, label: 'Técnica', className: 'recipes-line-btn-outline' },
]

const NUTRIENTS = [
  'Energía (kJ/kcal)',
  'Grasas',
  '- de las cuales saturadas',
  'Hidratos de carbono',
  '- de los cuales azúcares',
  'Fibra',
  'Proteínas',
  'Sal',
]

function valueOrDash(value: string | number | null | undefined) {
  if (value === null || value === undefined) {
    return '-'
  }

  const text = String(value).trim()
  return text || '-'
}

function boolLabel(value: boolean | null | undefined) {
  return value ? 'Si' : 'No'
}

function formatGrams(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '-'
  }

  return Number(value).toFixed(2)
}

function recipeLabel(recipe: RecipeListItem) {
  return recipe.nombre || recipe.codigo_receta || '-'
}

export function RecipesPage() {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | null>(null)
  const [leftTab, setLeftTab] = useState<LeftRecipeTab>('ireks')
  const [detailTab, setDetailTab] = useState<RecipeDetailTab>('recipe')

  const recipesQuery = useAsyncResource(catalog, { rows: [], names: new Map<string, string>() }, [])
  const { rows, names } = recipesQuery.data
  const groups = useMemo(
    () => groupRecipes(rows, names, leftTab === 'customers', search, filter),
    [rows, names, leftTab, search, filter],
  )
  const recipeRows = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const selectedRecipeId = useMemo(() => {
    if (!recipeRows.length) {
      return null
    }
    if (selectedCandidateId !== null && recipeRows.some((row) => row.id === selectedCandidateId)) {
      return selectedCandidateId
    }
    return recipeRows[0].id
  }, [recipeRows, selectedCandidateId])

  const loadSelectedRecipe = useCallback(() => {
    if (!selectedRecipeId) {
      return Promise.resolve(EMPTY_DETAIL)
    }

    return Promise.all([getRecipeDetail(selectedRecipeId), listRecipeItems(selectedRecipeId)]).then(
      ([detail, items]) => ({ detail, items: items.items }),
    )
  }, [selectedRecipeId])

  const detailQuery = useAsyncResource(loadSelectedRecipe, EMPTY_DETAIL, [loadSelectedRecipe, selectedRecipeId])
  const detailRecipe = detailQuery.data.detail
  const origin = rows.find((r) => r.es_base && r.id === detailRecipe?.receta_base_id)
  const totalMass = detailRecipe ? formatGrams(detailRecipe.masa_final_deseada_g) : '-'
  const technicalRows = [
    { label: 'Masa total', value: totalMass },
    { label: 'Total harinas', value: '-' },
    { label: 'Total liquidos', value: '-' },
    { label: 'Hidratacion', value: '-' },
  ]

  return (
    <section className="recipes-saas-page ui-catalog">
      <div className="recipes-saas-workspace">
        <aside className="recipes-list-panel">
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
              error={recipesQuery.error}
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

        <section className="recipes-detail-panel">
          <div className="recipes-actions-bar" aria-label="Acciones de receta">
            {ACTION_BUTTONS.map((button) => (
              <ActionButton
                action={button.action}
                key={button.label}
                type="button"
                className={`recipes-action-btn ${button.className}`}
                disabled
              >
                {button.label}
              </ActionButton>
            ))}
          </div>

          <section className="recipes-detail-card">
            <AppPanelHeader title="Detalle de fórmula" icon={CatalogIcon} detail>
              {origin && (
                <button
                  className="formula-origin"
                  onClick={() => {
                    setLeftTab('ireks')
                    setFilter('')
                    setSearch('')
                    setSelectedCandidateId(origin.id)
                  }}
                >
                  ↗ Base · {origin.nombre}
                </button>
              )}
            </AppPanelHeader>

            {!selectedRecipeId && <div className="state">Selecciona una receta para ver el detalle.</div>}

            {!!selectedRecipeId && (
              <QueryState
                loading={detailQuery.loading}
                error={detailQuery.error}
                empty={!detailRecipe}
                emptyMessage="No se encontro detalle para la receta seleccionada."
              />
            )}

            {!detailQuery.loading && !detailQuery.error && !!detailRecipe && (
              <div className="recipes-detail-grid">
                <label className="recipes-field recipes-field-wide">
                  <span>Nombre</span>
                  <input className="input recipes-field-input" readOnly value={valueOrDash(detailRecipe.nombre)} />
                </label>

                <label className="recipes-field">
                  <span>Codigo</span>
                  <input
                    className="input recipes-field-input"
                    readOnly
                    value={valueOrDash(detailRecipe.codigo_receta)}
                  />
                </label>

                <label className="recipes-field">
                  <span>Cliente</span>
                  <input
                    className="input recipes-field-input"
                    readOnly
                    value={names.get(detailRecipe.cliente_id) || detailRecipe.cliente_id || 'IREKS'}
                  />
                </label>

                <label className="recipes-field">
                  <span>Estado</span>
                  <input className="input recipes-field-input" readOnly value={valueOrDash(detailRecipe.estado)} />
                </label>

                <label className="recipes-field">
                  <span>Version</span>
                  <input className="input recipes-field-input" readOnly value={valueOrDash(detailRecipe.version)} />
                </label>

                <label className="recipes-field">
                  <span>Base</span>
                  <input className="input recipes-field-input" readOnly value={boolLabel(detailRecipe.es_base)} />
                </label>

                <label className="recipes-field">
                  <span>Masa final (g)</span>
                  <input
                    className="input recipes-field-input"
                    readOnly
                    value={formatGrams(detailRecipe.masa_final_deseada_g)}
                  />
                </label>

                <label className="recipes-field">
                  <span>Peso pieza (g)</span>
                  <input
                    className="input recipes-field-input"
                    readOnly
                    value={formatGrams(detailRecipe.peso_pieza_g)}
                  />
                </label>

                <label className="recipes-field">
                  <span>No. piezas</span>
                  <input
                    className="input recipes-field-input"
                    readOnly
                    value={valueOrDash(detailRecipe.numero_piezas)}
                  />
                </label>

                <label className="recipes-field recipes-field-wide">
                  <span>Cliente</span>
                  <input className="input recipes-field-input" readOnly value="-" />
                </label>
              </div>
            )}
          </section>

          <section className="recipes-tabs-panel">
            <div className="recipes-tabs ui-tabs" role="tablist" aria-label="Secciones de la receta">
              {DETAIL_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={detailTab === tab.key}
                  className={`recipes-tab ${detailTab === tab.key ? 'active' : ''}`}
                  onClick={() => setDetailTab(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="recipes-tabs-body">
              {detailTab === 'recipe' && (
                <div className="recipes-recipe-layout">
                  <div className="recipes-recipe-main">
                    <div className="recipes-lines-toolbar" aria-label="Acciones de lineas de receta">
                      {LINE_ACTIONS.map((button) => (
                        <ActionButton
                          action={button.action}
                          key={button.label}
                          type="button"
                          className={`recipes-line-btn ${button.className}`}
                          disabled
                        >
                          {button.label}
                        </ActionButton>
                      ))}

                      <div className="recipes-process-group">
                        <label className="recipes-process-field">
                          <span>Proceso</span>
                          <select
                            className="recipes-process-select"
                            value={valueOrDash(detailRecipe?.proceso)}
                            disabled
                          >
                            <option value={valueOrDash(detailRecipe?.proceso)}>
                              {valueOrDash(detailRecipe?.proceso)}
                            </option>
                          </select>
                        </label>
                        <button
                          type="button"
                          className="recipes-process-modifier recipes-process-modifier-positive"
                          disabled
                        >
                          +
                        </button>
                        <button
                          type="button"
                          className="recipes-process-modifier recipes-process-modifier-negative"
                          disabled
                        >
                          -
                        </button>
                      </div>
                    </div>

                    <div className="recipes-items-panel">
                      <div className="recipes-section-head recipes-section-head-compact">
                        <div>
                          <h3>Lineas de receta</h3>
                          <p>Composicion read-only de la formula seleccionada.</p>
                        </div>
                        <span className="surface-chip">
                          {detailQuery.loading || detailQuery.error
                            ? '0 lineas'
                            : `${detailQuery.data.items.length} lineas`}
                        </span>
                      </div>

                      {!selectedRecipeId && <div className="state">Selecciona una receta para ver las lineas.</div>}

                      {!!selectedRecipeId &&
                        !detailQuery.loading &&
                        !detailQuery.error &&
                        !detailQuery.data.items.length && <div className="state">Sin lineas registradas.</div>}

                      {!detailQuery.loading && !detailQuery.error && !!detailQuery.data.items.length && (
                        <div className="recipes-items-scroll">
                          <div className="recipes-items-table-wrap">
                            <table className="recipes-items-table">
                              <thead>
                                <tr>
                                  <th>Orden</th>
                                  <th>Ingrediente</th>
                                  <th>Codigo ingrediente</th>
                                  <th>Cantidad base (g)</th>
                                  <th>Cantidad calculada (g)</th>
                                </tr>
                              </thead>
                              <tbody>
                                {detailQuery.data.items.map((item) => (
                                  <tr key={item.id ?? `${item.orden}-${item.codigo_ingrediente}`}>
                                    <td>{valueOrDash(item.orden)}</td>
                                    <td>{valueOrDash(item.nombre_mostrado)}</td>
                                    <td>{valueOrDash(item.codigo_ingrediente)}</td>
                                    <td>{formatGrams(item.cantidad_base_g)}</td>
                                    <td>{formatGrams(item.cantidad_calculada_g)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="recipes-summary-panel">
                      <div className="recipes-section-head recipes-section-head-compact">
                        <div>
                          <h3>Resumen tecnico</h3>
                          <p>Valores derivados solo de los datos reales disponibles.</p>
                        </div>
                      </div>

                      <div className="recipes-summary-grid">
                        {technicalRows.map((item) => (
                          <div key={item.label} className="recipes-summary-card">
                            <span>{item.label}</span>
                            <strong>{item.value}</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <aside className="recipes-nutrition-panel">
                    <div className="recipes-section-head recipes-section-head-compact">
                      <div>
                        <h3>Valores nutricionales</h3>
                        <p>Bloque visual read-only sin calculos inventados.</p>
                      </div>
                    </div>

                    <div className="recipes-nutrition-table">
                      <div className="recipes-nutrition-head">
                        <span>Información nutricional</span>
                        <span>Por 100 g</span>
                      </div>
                      {NUTRIENTS.map((nutrient) => (
                        <div key={nutrient} className="recipes-nutrition-row">
                          <span>{nutrient}</span>
                          <span>-</span>
                        </div>
                      ))}
                    </div>
                  </aside>
                </div>
              )}

              {detailTab === 'process' && (
                <div className="recipes-tab-empty-panel">
                  <div className="state">
                    {valueOrDash(detailRecipe?.proceso) === '-'
                      ? 'Sin datos disponibles en esta versión read-only.'
                      : valueOrDash(detailRecipe?.proceso)}
                  </div>
                </div>
              )}

              {detailTab === 'observations' && (
                <div className="recipes-tab-empty-panel">
                  <div className="recipes-tab-note">
                    <span>Observaciones</span>
                    <strong>{valueOrDash(detailRecipe?.observaciones)}</strong>
                  </div>
                  <div className="state">Sin datos disponibles en esta versión read-only.</div>
                </div>
              )}

              {detailTab === 'images' && (
                <div className="recipes-tab-empty-panel">
                  <div className="state">Sin datos disponibles en esta versión read-only.</div>
                </div>
              )}
            </div>
          </section>
        </section>
      </div>
    </section>
  )
}
