import { useState } from 'react'
import { apiGet, apiPost } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { ActionButton as B } from '../components/AppButton'
import { blank, ingredient, processLine, fmt, url, clearReview, type Ingredient, type Draft } from './formulaDraft'
import './FormulaImport.css'

type Hit = { id: string; name: string; page: number; folder: string; fragment: string }
type Row = {
  source_name: string
  source_quantity: string
  quantity_g: number
  process_name: string
  source_process: string
  matched_ingredient?: Ingredient
  notes: string
}
type Page = {
  image: string
  pages: number
  marks: (number[] | null)[]
  draft: {
    relative_path: string
    recipe_name: string
    primary_process: string
    process_text: string
    number_of_pieces: number
    lines: Row[]
    warnings: string[]
  }
}
type Props = { start: (d: Draft) => void }
const library = url + 'library'
export function Import({ start }: Props) {
  const [term, setTerm] = useState(''),
    [folder, setFolder] = useState(''),
    [hits, setHits] = useState<Hit[]>([]),
    [selected, select] = useState<Hit>(),
    [busy, wait] = useState(false),
    [message, notify] = useState(''),
    [indexed, index] = useState(false),
    [mode, setMode] = useState('')
  const [links, link] = useState<Record<string, Ingredient>>({})
  async function list(search: boolean, refresh = false) {
    wait(true)
    notify('')
    setHits([])
    setFolder('')
    setMode('')
    try {
      if (!indexed || refresh) {
        notify(await apiPost<string>(library + '/refresh', {}))
        index(true)
      }
      const rows = await apiGet<Hit[]>(library, { q: search ? term.trim() : '' })
      setHits(rows)
      setMode(search ? 'search' : 'browse')
      if (refresh) link({})
    } catch (e) {
      notify(String(e))
    } finally {
      wait(false)
    }
  }
  if (selected) {
    const key = selected.id + ':' + selected.page
    return (
      <Review
        key={key}
        hit={selected}
        start={start}
        back={() => select(undefined)}
        go={(page) => select({ ...selected, page })}
        matches={links}
        assign={(i, x) => link({ ...links, [key + ':' + i]: x })}
      />
    )
  }
  return (
    <>
      <div className="fi-tools">
        <B action="open" disabled={busy} onClick={() => list(false)}>
          Explorar carpetas
        </B>
        <input
          placeholder="Buscar fórmula o ingrediente"
          value={term}
          disabled={busy}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && term.trim()) void list(true)
          }}
        />
        <B action="search" disabled={busy || !term.trim()} onClick={() => list(true)}>
          Buscar en PDF
        </B>
        <B
          action="refresh"
          disabled={busy}
          onClick={() => {
            if (
              !Object.keys(links).length ||
              confirm('Se descartarán las asociaciones provisionales. ¿Actualizar?')
            )
              void list(mode === 'search' && !!term.trim(), true)
          }}
        >
          Actualizar índice
        </B>
      </div>
      {message && (
        <div role="status" className="fi-message">
          {message}
        </div>
      )}
      <section className="fi-panel">
        <header>
          TÉCNICO / RECETAS{' '}
          {mode === 'browse' && (
            <select aria-label="Carpeta" value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">Todas las carpetas</option>
              {[...new Set(hits.map((h) => h.folder))].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          )}
        </header>
        <div className="fi-list">
          {hits.length ? (
            hits
              .filter((h) => !folder || folder === h.folder)
              .map((h) => (
                <button key={h.id + ':' + h.page} onClick={() => select(h)}>
                  <b>
                    {h.name} · Pág. {h.page}
                  </b>
                  <small>{h.folder}</small>
                  {mode === 'search' && h.fragment}
                </button>
              ))
          ) : (
            <p>
              {busy
                ? 'Actualizando y consultando el índice…'
                : mode
                  ? 'Sin documentos coincidentes.'
                  : 'Explora las carpetas o busca en el texto de los PDF. El índice se actualizará en la primera consulta.'}
            </p>
          )}
        </div>
      </section>
    </>
  )
}
function Review({
  hit,
  start,
  back,
  go,
  matches,
  assign,
}: Props & {
  hit: Hit
  back: () => void
  go: (page: number) => void
  matches: Record<string, Ingredient>
  assign: (i: number, x: Ingredient) => void
}) {
  const [zoom, enlarge] = useState(false),
    [pending, filter] = useState(false),
    [row, choose] = useState(-1),
    [term, query] = useState(''),
    [process, show] = useState(false)
  const page = useAsyncResource(() => apiGet<Page>(library + '/page', { doc: hit.id, page: hit.page }), null, [
    hit.id,
    hit.page,
  ])
  const choices = useAsyncResource(
    () => (row < 0 ? Promise.resolve([]) : apiGet<Ingredient[]>(url + 'ingredients', { q: term })),
    [],
    [term, row],
  )
  const data = page.data
  if (!data)
    return (
      <div className="fi-tools">
        <B action="open" onClick={back}>
          Documentos
        </B>
        {page.error || 'Leyendo PDF…'}
      </div>
    )
  const d = data.draft,
    mark = data.marks[row]
  const lines = d.lines.map((x, i) => {
    const match = matches[hit.id + ':' + hit.page + ':' + i]
    return match ? { ...x, matched_ingredient: match, notes: clearReview(x.notes) } : x
  })
  const count = lines.filter((x) => !x.source_process && !x.matched_ingredient).length,
    preps = lines.filter((x) => x.source_process).length
  const warnings = d.warnings.filter((x) => !x.includes('ingrediente(s) necesitan revisión manual.'))
  function load() {
    if (
      count &&
      !confirm(
        'Quedan ' + count + ' ingredientes sin asociar. ¿Cargar el borrador con esas líneas marcadas para revisar?',
      )
    )
      return
    const b = blank()
    start({
      ...b,
      documentSource: { id: hit.id, page: hit.page },
      primary: d.primary_process,
      order: [...new Set(lines.map((x) => x.process_name))],
      receta: {
        ...b.receta,
        nombre: d.recipe_name,
        proceso: d.process_text,
        numero_piezas: d.number_of_pieces,
        observaciones:
          'Importada desde documentación IREKS: ' +
          d.relative_path +
          ' (página ' +
          hit.page +
          ').\nRevisar ingredientes, cantidades y procesos antes de guardar.',
      },
      lineas: lines.map((x) => ({
        ...(x.source_process
          ? processLine(x.source_process, x.process_name, x.quantity_g)
          : x.matched_ingredient
            ? ingredient(x.matched_ingredient, x.process_name, x.quantity_g)
            : {
                nombre_mostrado: x.source_name,
                codigo_ingrediente: '',
                tipo_origen: 'std',
                precio_kg_snapshot: 0,
                proceso_nombre: x.process_name,
                cantidad_base_g: x.quantity_g,
              }),
        notas: x.notes,
      })),
    })
  }
  return (
    <>
      <div className="fi-tools">
        <B action="open" onClick={back}>
          Documentos
        </B>
        <strong title={hit.name}>{hit.name}</strong>
        <button disabled={hit.page <= 1} onClick={() => go(hit.page - 1)}>
          ‹ Anterior
        </button>
        <select aria-label="Página" value={hit.page} onChange={(e) => go(+e.target.value)}>
          {Array.from({ length: data.pages }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1} / {data.pages}
            </option>
          ))}
        </select>
        <button disabled={hit.page >= data.pages} onClick={() => go(hit.page + 1)}>
          Siguiente ›
        </button>
        <B action="expand" onClick={() => enlarge(!zoom)}>
          {zoom ? 'Ajustar' : 'Ampliar PDF'}
        </B>
      </div>
      <div className="fi-grid">
        <div className={zoom ? 'fi-paper zoom' : 'fi-paper'}>
          <div>
            <img alt="Página original" src={'data:image/png;base64,' + data.image} />
            {mark && (
              <i
                style={{
                  left: mark[0] * 100 + '%',
                  top: mark[1] * 100 + '%',
                  width: mark[2] * 100 + '%',
                  height: mark[3] * 100 + '%',
                }}
              />
            )}
          </div>
        </div>
        <section className="fi-panel review">
          <header>
            <strong title={d.recipe_name}>{d.recipe_name}</strong>
            {lines.length} líneas · {d.number_of_pieces} piezas
          </header>
          <div className="fi-tools">
            <span>{lines.length - count - preps} asociados</span>
            <button
              className="fi-review"
              aria-pressed={pending}
              onClick={() => {
                filter(!pending)
                choose(-1)
              }}
            >
              {count} por revisar
            </button>
            <span>{preps} preparaciones</span>
            <button onClick={() => show(!process)}>{process ? 'Ingredientes' : 'Proceso'}</button>
          </div>
          {warnings.length > 0 && <div className="fi-message">{warnings.join(' ')}</div>}
          <div className="fi-list">
            {process ? (
              <p>{d.process_text || 'Sin instrucciones en esta página.'}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Proceso</th>
                    <th>Documento</th>
                    <th>Gramos</th>
                    <th>Asociación</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((x, i) =>
                    pending && (x.source_process || x.matched_ingredient) ? null : (
                      <tr
                        key={i}
                        aria-selected={row === i}
                        onClick={() => {
                          choose(i)
                          query(x.source_name)
                        }}
                      >
                        <td>{x.process_name}</td>
                        <td>
                          <button>{x.source_name}</button>
                          <small>{x.source_quantity}</small>
                        </td>
                        <td>{fmt(x.quantity_g)}</td>
                        <td>
                          {x.source_process ? (
                            <b>↳ {x.source_process}</b>
                          ) : (
                            x.matched_ingredient?.nombre || <span className="fi-review">Revisar</span>
                          )}
                          <small>{clearReview(x.notes)}</small>
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            )}
            {pending && !count && !process && <p>Todo asociado</p>}
          </div>
          {!process && row >= 0 && !lines[row].source_process && (
            <div className="fi-tools">
              <input aria-label="Buscar materia prima" value={term} onChange={(e) => query(e.target.value)} />
              <select
                aria-label="Asignar materia prima"
                value=""
                disabled={choices.loading}
                onChange={(e) => {
                  assign(row, choices.data[+e.target.value])
                  choose(-1)
                }}
              >
                <option value="" disabled>
                  {choices.error ||
                    (choices.loading
                      ? 'Buscando…'
                      : choices.data.some((x) => x.tipo_origen === 'std')
                        ? 'Asignar materia prima'
                        : 'Sin coincidencias')}
                </option>
                {choices.data.map(
                  (x, i) =>
                    x.tipo_origen === 'std' && (
                      <option value={i} key={i}>
                        {x.nombre} · {x.codigo}
                      </option>
                    ),
                )}
              </select>
            </div>
          )}
          <div className="fi-tools">
            <small>Revisa las líneas antes de guardar.</small>
            <B action="import" disabled={!lines.length} onClick={load}>
              Cargar como borrador
            </B>
          </div>
        </section>
      </div>
    </>
  )
}
