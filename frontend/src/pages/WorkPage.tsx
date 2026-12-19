import { useState, useEffect, useRef, Fragment, type CSSProperties, type FormEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  RefreshCw,
  List,
  LayoutGrid,
  PanelRight,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  FilePen,
  FolderInput,
  Trash,
  ExternalLink,
  House,
} from 'lucide-react'
import { apiGet, apiPost } from '../api/http'
import { FileIcon, FolderTree, Paged } from './WorkFileViews'
import { dateLabel, fileSize, join, parent, type Entry, type Listing } from './workFiles'
import './WorkPage.css'

type SortKey = 'name' | 'modified' | 'kind' | 'size'
const columns: [SortKey, string][] = [
  ['name', 'Nombre'],
  ['modified', 'Modificación'],
  ['kind', 'Tipo'],
  ['size', 'Tamaño'],
]
const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' })
function message(e: unknown) {
  if (e instanceof Error) {
    try {
      const info = JSON.parse(e.message)
      if (typeof info.detail === 'string') return info.detail
    } catch {
      return 'No se pudo contactar con el servicio de Trabajo.'
    }
  }
  return 'No se pudo completar la operación.'
}
export function WorkPage({ active }: { active: boolean }) {
  const [history, setHistory] = useState({ paths: [''], index: 0 })
  const [listing, setListing] = useState<Listing>()
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: number }>({ key: 'name', dir: 1 })
  const [icons, setIcons] = useState(false)
  const [details, setDetails] = useState(false)
  const [width, setWidth] = useState(30)
  const maxWidth = details ? 40 : 55
  const shownWidth = Math.min(width, maxWidth)
  function resize(percent: number) {
    setWidth(Math.max(22, Math.min(maxWidth, Math.round(percent))))
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [context, setContext] = useState<{ x: number; y: number }>()
  const [action, setAction] = useState<{ key: Action; path: string; item?: Entry }>()
  const [reload, setReload] = useState(0)

  const path = history.paths[history.index]
  const parts = path ? path.split('/') : []
  const items = (listing?.items ?? [])
    .filter((item) => item.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
    .sort((a, b) => {
      if (a.folder !== b.folder) return a.folder ? -1 : 1
      const x = a[sort.key],
        y = b[sort.key]
      return (
        sort.dir *
        (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)))
      )
    })
  const chosen = items.find((item) => item.name === selected)
  const ready = listing?.path === path && !busy
  function navigate(target: string, index?: number) {
    setSelected('')
    setFilter('')
    setError('')
    setContext(undefined)
    if (index !== undefined) setHistory({ ...history, index })
    else if (target !== path)
      setHistory({ paths: [...history.paths.slice(0, history.index + 1), target], index: history.index + 1 })
    else setReload((n) => n + 1)
  }
  function refresh() {
    setReload((v) => v + 1)
    setContext(undefined)
  }
  useEffect(() => {
    if (!active) return
    let live = true
    apiGet<Listing>('/work', { path })
      .then((result) => {
        if (!live) return
        setListing(result)
        if (result.path !== path) {
          setHistory((h) => ({ paths: h.paths.map((p, i) => (i === h.index ? result.path : p)), index: h.index }))
          setSelected('')
          setFilter('')
        }
        setSelected((prev) => (result.items.some((i) => i.name === prev) ? prev : ''))
        setError('')
      })
      .catch((e) => {
        if (live) {
          setListing(undefined)
          setError(message(e))
        }
      })
    return () => {
      live = false
    }
  }, [path, reload, active])
  function moveHistory(step: number) {
    const idx = history.index + step
    if (idx >= 0 && idx < history.paths.length) navigate(history.paths[idx], idx)
  }
  async function launch(target: string) {
    setBusy(true)
    setError('')
    try {
      await apiPost('/work/action', { action: 'open', path: target })
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  function open(item: Entry) {
    if (item.folder) navigate(join(path, item.name))
    else launch(join(path, item.name))
  }
  useEffect(() => {
    if (!active) return
    function key(e: KeyboardEvent) {
      if (action || busy || !active) return
      if (e.key === 'Escape') setContext(undefined)
      if (e.key === 'F5') {
        e.preventDefault()
        refresh()
      }
      if (e.altKey && ['ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault()
        if (e.key === 'ArrowUp') {
          if (path) navigate(parent(path))
        } else moveHistory(e.key === 'ArrowLeft' ? -1 : 1)
      }
      if (chosen && (e.target as HTMLElement)?.closest?.('.wk-item')) {
        if (e.key === 'Delete' || e.key === 'F2') {
          e.preventDefault()
          setContext(undefined)
          setAction({ key: e.key === 'Delete' ? 'recycle' : 'rename', path, item: chosen })
        }
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    if (!context) return
    const close = () => setContext(undefined)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [context])
  const tools = (
    <>
      <button
        className="wk-open"
        disabled={!ready || !chosen}
        title="Abrir"
        aria-label="Abrir"
        onClick={() => chosen && open(chosen)}
      >
        <FolderOpen />
        <span>Abrir</span>
      </button>
      {(
        [
          ['rename', 'Renombrar', FilePen],
          ['move', 'Mover a…', FolderInput],
          ['recycle', 'Eliminar', Trash],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          disabled={!ready || !chosen}
          title={label}
          aria-label={label}
          className={key === 'recycle' ? 'wk-delete' : ''}
          onClick={() => setAction({ key, path, item: chosen })}
        >
          <Icon />
          <span>{label}</span>
        </button>
      ))}
    </>
  )
  return (
    <section className="db-main wk">
      <header className="db-title">
        <div>
          <h1>Trabajo</h1>
          <span>Carpetas y archivos de trabajo</span>
        </div>
        <button disabled={!ready} onClick={() => launch(path)}>
          <ExternalLink />
          Abrir en Windows
        </button>
      </header>
      <div className="wk-box">
        <div className="wk-bar">
          {(
            [
              ['Atrás', ArrowLeft, () => moveHistory(-1), history.index === 0],
              ['Adelante', ArrowRight, () => moveHistory(1), history.index === history.paths.length - 1],
              ['Subir un nivel', ArrowUp, () => navigate(parent(path)), !path],
              ['Actualizar', RefreshCw, refresh, false],
            ] as const
          ).map(([title, Icon, run, disabled]) => (
            <button key={title} title={title} aria-label={title} disabled={disabled || busy} onClick={run}>
              <Icon />
            </button>
          ))}
          <div className="wk-path" aria-label="Ruta de Trabajo">
            <button title="Trabajo" aria-label="Trabajo raíz" onClick={() => navigate('')}>
              <House />
            </button>
            {parts.length === 0 && <button onClick={() => navigate('')}>Trabajo</button>}
            {parts.length > 2 && (
              <select aria-label="Carpetas superiores" value="" onChange={(e) => navigate(e.target.value)}>
                <option value="" disabled>
                  …
                </option>
                {parts.slice(0, -2).map((p, i) => (
                  <option key={i} value={parts.slice(0, i + 1).join('/')}>
                    {p}
                  </option>
                ))}
              </select>
            )}
            {parts.map(
              (p, i) =>
                i >= parts.length - 2 && (
                  <Fragment key={i}>
                    <ChevronRight />
                    <button title={p} onClick={() => navigate(parts.slice(0, i + 1).join('/'))}>
                      {p}
                    </button>
                  </Fragment>
                ),
            )}
          </div>
          <input
            type="search"
            placeholder="Filtrar esta carpeta"
            aria-label="Filtrar esta carpeta"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setSelected('')
            }}
          />
        </div>
        <div className="wk-actions">
          <button className="wk-create" disabled={!ready} onClick={() => setAction({ key: 'create', path })}>
            <FolderPlus />
            <span>Nueva carpeta</span>
          </button>
          {tools}
          <div className="wk-views">
            <button aria-label="Lista" title="Lista" aria-pressed={!icons} onClick={() => setIcons(false)}>
              <List />
            </button>
            <button aria-label="Iconos" title="Iconos" aria-pressed={icons} onClick={() => setIcons(true)}>
              <LayoutGrid />
            </button>
          </div>
          <button
            aria-label="Detalles"
            title="Detalles"
            aria-pressed={details}
            onClick={() => setDetails(!details)}
          >
            <PanelRight />
            <span>Detalles</span>
          </button>
        </div>
        {error && (
          <div role="alert" className="wk-error">
            {error}
          </div>
        )}
        {listing?.path === path && listing ? (
          <div className="wk-content" style={{ '--wk-folders': shownWidth + '%' } as CSSProperties}>
            <FolderTree listing={listing} navigate={(target) => navigate(target)} />
            <div
              className="wk-divider"
              role="separator"
              tabIndex={0}
              aria-label="Ancho del panel de carpetas"
              aria-orientation="vertical"
              aria-valuemin={22}
              aria-valuemax={maxWidth}
              aria-valuenow={shownWidth}
              aria-valuetext={shownWidth + ' %'}
              title="Arrastra para ajustar el ancho · Doble clic para restablecer"
              onDoubleClick={() => setWidth(30)}
              onPointerDown={(e) => {
                if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const bar = e.currentTarget
                if (!bar.hasPointerCapture(e.pointerId)) return
                const box = bar.parentElement!.getBoundingClientRect()
                resize(((e.clientX - box.left - bar.offsetWidth / 2) * 100) / box.width)
              }}
              onKeyDown={(e) => {
                if (e.altKey || e.ctrlKey || e.metaKey) return
                const keys: Record<string, number> = {
                  ArrowLeft: shownWidth - 2,
                  ArrowRight: shownWidth + 2,
                  Home: 22,
                  End: maxWidth,
                }
                if (Object.hasOwn(keys, e.key)) {
                  e.preventDefault()
                  resize(keys[e.key])
                }
              }}
            />
            <div className="wk-center">
              {!icons && (
                <div className="wk-sort">
                  {columns.map(([key, label]) => (
                    <button key={key} onClick={() => setSort({ key, dir: key === sort.key ? -sort.dir : 1 })}>
                      {label}
                      {key === sort.key && (sort.dir === 1 ? ' ↑' : ' ↓')}
                    </button>
                  ))}
                </div>
              )}
              <Paged
                key={JSON.stringify([path, filter, sort, icons])}
                count={items.length}
                focus={items.findIndex((i) => i.name === selected)}
                icons={icons}
                onPage={() => setSelected('')}
                label="Contenido"
              >
                {(start, end, cols) =>
                  items.length ? (
                    <div
                      role="listbox"
                      aria-label="Contenido de Trabajo"
                      className={icons ? 'wk-icons' : ''}
                      style={{ gridTemplateColumns: 'repeat(' + cols + ',minmax(0,1fr))' }}
                    >
                      {items.slice(start, end).map((item) => (
                        <div
                          key={item.name}
                          className="wk-item"
                          tabIndex={0}
                          role="option"
                          aria-selected={item === chosen}
                          title={item.name}
                          onClick={() => setSelected(item.name)}
                          onFocus={() => setSelected(item.name)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              open(item)
                            }
                          }}
                          onDoubleClick={() => open(item)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            setSelected(item.name)
                            setContext({
                              x: Math.min(e.clientX, innerWidth - 190),
                              y: Math.min(e.clientY, innerHeight - 173),
                            })
                          }}
                        >
                          {icons ? (
                            <>
                              <FileIcon item={item} icon={listing.icons?.[item.kind]} />
                              <span>{item.name}</span>
                            </>
                          ) : (
                            <>
                              <span>
                                <FileIcon item={item} icon={listing.icons?.[item.kind]} />
                                <strong>{item.name}</strong>
                              </span>
                              <span>{dateLabel(item)}</span>
                              <span title={item.kind}>{item.kind}</span>
                              <span>{fileSize(item)}</span>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="wk-empty">{filter ? 'No hay coincidencias.' : 'Esta carpeta está vacía.'}</p>
                  )
                }
              </Paged>
            </div>
            {details && (
              <div className="wk-details">
                <h3>Detalles</h3>
                {chosen ? (
                  <>
                    <FileIcon item={chosen} icon={listing.icons?.[chosen.kind]} />
                    <b title={chosen.name}>{chosen.name}</b>
                    <p>
                      {chosen.kind} {!chosen.folder && fileSize(chosen)}
                    </p>
                    <p>{dateLabel(chosen)}</p>Ubicación<p title={join('Trabajo', path)}>{join('Trabajo', path)}</p>
                  </>
                ) : (
                  <p>Selecciona un elemento.</p>
                )}
              </div>
            )}
          </div>
        ) : (
          !error && <div className="wk-empty">Cargando…</div>
        )}
      </div>
      {context && (
        <div className="wk-menu" style={{ left: context.x, top: context.y }}>
          {tools}
        </div>
      )}
      {action && (
        <WorkDialog
          action={action.key}
          path={action.path}
          item={action.item}
          close={() => setAction(undefined)}
          done={(name) => {
            setAction(undefined)
            setListing(undefined)
            setFilter('')
            setSelected(name)
            refresh()
          }}
        />
      )}
    </section>
  )
}

type Action = 'create' | 'rename' | 'move' | 'recycle'
const titles = { create: 'Nueva carpeta', rename: 'Renombrar', move: 'Mover a…', recycle: 'Enviar a la Papelera' }
function extension(name: string) {
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i).toLowerCase() : ''
}
function WorkDialog({
  action,
  path,
  item,
  close,
  done,
}: {
  action: Action
  path: string
  item?: Entry
  close: () => void
  done: (name: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(action === 'rename' ? (item?.name ?? '') : '')
  const [destination, setDestination] = useState('')
  const [listing, setListing] = useState<Listing>()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const source = action === 'create' ? path : join(path, item!.name)
  const changesExtension = action === 'rename' && !item?.folder && extension(name) !== extension(item!.name)
  useEffect(() => {
    const el = dialog.current!
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    el.querySelector('input')?.select()
    return () => el.close?.()
  }, [])
  useEffect(() => {
    if (action !== 'move') return
    let live = true
    apiGet<Listing>('/work', { path: destination })
      .then((data) => {
        if (!live) return
        setListing(data)
        if (data.path !== destination) {
          setDestination(data.path)
          setError('La carpeta de destino ha cambiado. Revisa la ubicación.')
        }
      })
      .catch((e) => {
        if (live) setError(message(e))
      })
    return () => {
      live = false
    }
  }, [action, destination])
  function go(next: string) {
    setError('')
    setDestination(next)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (changesExtension && !confirm) {
      setConfirm(true)
      return
    }
    setBusy(true)
    setError('')
    try {
      await apiPost('/work/action', {
        action,
        path: source,
        name,
        destination: action === 'move' ? destination : null,
        confirmed: action === 'recycle' || confirm,
      })
      done(action === 'create' || action === 'rename' ? name : '')
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  const folders =
    listing?.items
      .filter((i) => i.folder && join(destination, i.name) !== source)
      .sort((a, b) => collator.compare(a.name, b.name)) ?? []
  return (
    <dialog
      className="wk-dialog"
      aria-label={titles[action]}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <form onSubmit={submit}>
        <h2>{titles[action]}</h2>
        {action === 'recycle' ? (
          <p>
            ¿Enviar <strong>{item?.name}</strong>
            {item?.folder ? ' y todo su contenido' : ''} a la Papelera de Windows?
          </p>
        ) : action === 'move' ? (
          <>
            <p className="wk-ellipsis" title={source}>
              Mover <b>{item?.name}</b> a
            </p>
            <div className="wk-target">
              <button
                type="button"
                title="Subir un nivel"
                aria-label="Subir destino"
                disabled={!destination || busy}
                onClick={() => go(parent(destination))}
              >
                <ArrowUp />
              </button>
              <strong title={join('Trabajo', destination)}>{join('Trabajo', destination)}</strong>
            </div>
            <div className="wk-dest">
              <Paged key={destination} count={folders.length} rowHeight={32} label="Destinos">
                {(start, end) =>
                  folders.length ? (
                    folders.slice(start, end).map((i) => (
                      <button
                        key={i.name}
                        type="button"
                        title={i.name}
                        disabled={busy || listing?.path !== destination}
                        onClick={() => go(join(destination, i.name))}
                      >
                        <FolderOpen />
                        <span>{i.name}</span>
                      </button>
                    ))
                  ) : (
                    <p>No hay más subcarpetas.</p>
                  )
                }
              </Paged>
            </div>
          </>
        ) : confirm ? (
          <p>
            ¿Cambiar la extensión de <b>{item?.name}</b> a <b>{name}</b>? Windows podría abrirlo con otro programa.
          </p>
        ) : (
          <label>
            Nombre
            <input
              required
              maxLength={255}
              disabled={busy}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError('')
              }}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="wk-modal-actions">
          <button type="button" disabled={busy} onClick={() => (confirm ? setConfirm(false) : close())}>
            Cancelar
          </button>
          <button
            className={action === 'recycle' ? 'wk-delete' : 'wk-ok'}
            disabled={busy || (action === 'move' && (listing?.path !== destination || destination === path))}
            type="submit"
          >
            {action === 'move'
              ? 'Mover aquí'
              : action === 'create'
                ? 'Crear'
                : confirm
                  ? 'Cambiar extensión'
                  : action === 'rename'
                    ? 'Guardar'
                    : 'Enviar a la Papelera'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
