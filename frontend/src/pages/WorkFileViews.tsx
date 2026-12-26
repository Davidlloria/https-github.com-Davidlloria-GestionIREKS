import { ActionButton } from '../components/AppButton'
import { apiGet } from '../api/http'
import { useState, useRef, useEffect } from 'react'
import {
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  File,
  FileText,
  FileSpreadsheet,
  FileImage,
  Folder,
  FolderOpen,
  FileArchive,
  FileVideo,
  Presentation,
} from 'lucide-react'

import { join, type Entry, type Listing } from './workFiles'

export function FileIcon({ item, icon }: { item: Entry; icon?: string }) {
  if (icon) return <img alt="" src={icon} />
  const ext = item.name.toLowerCase().split('.').pop() || ''
  if (item.folder) return <Folder className="wk-folder" />
  if (['xls', 'xlsx', 'csv', 'ods', 'xlsm'].includes(ext)) return <FileSpreadsheet color="#16825b" />
  if (['png', 'jpg', 'webp', 'jpeg', 'gif', 'svg'].includes(ext)) return <FileImage color="#8b50bb" />
  if (['ppt', 'pptx', 'odp'].includes(ext)) return <Presentation color="#d35833" />
  if (['zip', '7z', 'rar'].includes(ext)) return <FileArchive color="#a26709" />
  if (['mp4', 'avi', 'mov'].includes(ext)) return <FileVideo color="#8b50bb" />
  if (ext === 'pdf') return <FileText color="#c73746" />
  if (['doc', 'docx', 'rtf', 'txt', 'odt'].includes(ext)) return <FileText color="#2563eb" />
  return <File />
}

type BranchProps = {
  listing: Listing
  navigate: (path: string) => void
  expanded: Record<string, boolean>
  toggle: (path: string, open: boolean) => void
}

function Branch(props: BranchProps & { path: string; name: string; depth: number }) {
  const { listing, navigate, expanded, toggle, path, name, depth } = props
  const known = listing.ancestors.find((a) => a.path === path)
  const open = expanded[path] ?? !!known
  const [extra, setExtra] = useState<string[]>()
  const [failed, setFailed] = useState(false)
  const current = listing.path === path
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [current])
  useEffect(() => {
    if (!open || known) return
    let live = true
    apiGet<Listing>('/work', { path })
      .then((data) => {
        if (live) {
          const branch = data.ancestors.find((a) => a.path === path)
          setFailed(!branch)
          setExtra(branch?.folders)
        }
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [open, known, path, listing])
  const folders = known?.folders ?? extra
  return (
    <>
      <div className="wk-branch" style={{ paddingLeft: Math.min(42, depth * 12) }}>
        <button
          className="wk-toggle"
          aria-label={(open ? 'Contraer ' : 'Desplegar ') + name}
          aria-expanded={open}
          onClick={() => toggle(path, !open)}
        >
          {open ? <ChevronDown /> : <ChevronRight />}
        </button>
        <button
          ref={ref}
          title={join('Trabajo', path)}
          aria-current={current ? 'location' : undefined}
          onClick={() => navigate(path)}
        >
          {open ? <FolderOpen /> : <Folder />}
          <span>{name}</span>
        </button>
      </div>
      {open &&
        (failed && !known ? (
          <small>No se pudo leer la carpeta.</small>
        ) : folders ? (
          folders.length ? (
            folders.map((child) => (
              <Branch {...props} key={child} name={child} path={join(path, child)} depth={depth + 1} />
            ))
          ) : (
            <small>Sin subcarpetas</small>
          )
        ) : (
          <small>Cargando…</small>
        ))}
    </>
  )
}

export function FolderTree(props: BranchProps) {
  return (
    <div className="wk-tree">
      <h3>Carpetas</h3>
      <div className="wk-rows">
        <Branch {...props} path="" name="Trabajo" depth={0} />
      </div>
    </div>
  )
}

type Content = {
  kind: 'text' | 'image' | 'pdf' | 'word' | 'excel'
  content: string
  truncated: boolean
  pages?: number
  sheets?: string[]
  rows?: string[][]
}
export function Preview({ path, item }: { path: string; item?: Entry }) {
  const [content, setContent] = useState<Content | null>()
  const [zoom, setZoom] = useState(100)
  const [page, setPage] = useState(1)
  const [sheet, setSheet] = useState(0)
  const [loading, setLoading] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  function go(n: number) {
    setLoading(true)
    setPage(n)
  }
  useEffect(() => {
    if (!item || item.folder) return
    let live = true
    const timer = setTimeout(() => {
      apiGet<Content>('/work/preview', { path: join(path, item.name), page, sheet, formatted: 1 })
        .then((data) => {
          if (live) {
            setContent(data)
            body.current?.scrollTo?.(0, 0)
          }
        })
        .catch(() => {
          if (live) setContent(null)
        })
        .finally(() => {
          if (live) setLoading(false)
        })
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [item, path, page, sheet])
  const pages = content?.pages ?? 1
  return (
    <aside className="wk-preview">
      <h3>Vista previa</h3>
      {item ? (
        <>
          <b title={item.name}>{item.name}</b>
          {content && (
            <div className="wk-zoom" role="group" aria-label="Zoom">
              <ActionButton action="zoomout" customIcon aria-label="Reducir zoom" disabled={zoom <= 25} onClick={() => setZoom(zoom - 25)}>
                −
              </ActionButton>
              <ActionButton action="reset" customIcon aria-label="Ajustar al ancho" title="Ajustar al ancho" onClick={() => setZoom(100)}>
                {zoom}%
              </ActionButton>
              <ActionButton action="zoomin" customIcon aria-label="Ampliar zoom" disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}>
                +
              </ActionButton>
            </div>
          )}
          {content?.kind === 'pdf' && (
            <div className="wk-pages">
              <button aria-label="Página anterior del PDF" disabled={page <= 1} onClick={() => go(page - 1)}>
                <ChevronLeft />
              </button>
              <form
                key={page}
                onSubmit={(e) => {
                  e.preventDefault()
                  const n = Number(new FormData(e.currentTarget).get('page'))
                  if (n >= 1 && n <= pages && n !== page) go(n)
                }}
              >
                <input
                  name="page"
                  aria-label="Página del PDF"
                  type="number"
                  min={1}
                  max={pages}
                  required
                  defaultValue={page}
                  onBlur={(e) => {
                    e.currentTarget.value = String(page)
                  }}
                />
                <span>de {pages}</span>
              </form>
              <button aria-label="Página siguiente del PDF" disabled={page >= pages} onClick={() => go(page + 1)}>
                <ChevronRight />
              </button>
            </div>
          )}
          {content?.sheets?.length ? (
            <select
              aria-label="Hoja de Excel"
              value={sheet}
              onChange={(e) => {
                setLoading(true)
                setPage(1)
                setSheet(Number(e.target.value))
              }}
            >
              {content.sheets?.map((name, i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}
          <div className="wk-preview-body" ref={body}>
            {item.folder ? (
              <p>Selecciona un archivo para ver su contenido.</p>
            ) : loading || content === undefined ? (
              <p>Cargando…</p>
            ) : !content ? (
              <p>Vista previa no disponible.</p>
            ) : content.kind === 'excel' ? (
              content.rows?.length ? (
                <table style={{ zoom: zoom / 100 }}>
                  <tbody>
                    {content.rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((value, j) => (
                          <td key={j}>{value}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>Hoja vacía.</p>
              )
            ) : content.kind === 'text' || content.kind === 'word' ? (
              <pre style={{ zoom: zoom / 100 }}>{content.content || 'Sin texto disponible.'}</pre>
            ) : (
              <img style={{ width: zoom + '%', maxWidth: 'none' }} src={content.content} alt={item.name} />
            )}
          </div>
          {content && content.kind !== 'pdf' && /\.(docx?|docm|xlsx?|xlsm)$/i.test(item.name) && (
            <small>Vista simplificada sin formato de impresión</small>
          )}
          {content?.truncated && <small>Vista parcial por tamaño</small>}
        </>
      ) : (
        <p>Selecciona un archivo.</p>
      )}
    </aside>
  )
}
export function Divider({
  right = false,
  value,
  max,
  change,
}: {
  right?: boolean
  value: number
  max: number
  change: (value: number) => void
}) {
  const min = right ? 18 : 22
  const step = right ? -2 : 2
  function resize(n: number) {
    change(Math.max(min, Math.min(max, Math.round(n))))
  }
  return (
    <div
      className="wk-divider"
      role="separator"
      tabIndex={0}
      aria-label={right ? 'Ancho de la vista previa' : 'Ancho del panel de carpetas'}
      aria-orientation="vertical"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={value + ' %'}
      title="Arrastra para ajustar el ancho · Doble clic para restablecer"
      onDoubleClick={() => resize(30)}
      onPointerDown={(e) => {
        if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const bar = e.currentTarget
        if (!bar.hasPointerCapture(e.pointerId)) return
        const box = bar.parentElement!.getBoundingClientRect()
        resize((((right ? box.right - e.clientX : e.clientX - box.left) - bar.offsetWidth / 2) * 100) / box.width)
      }}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return
        const keys: Record<string, number> = {
          ArrowLeft: value - step,
          ArrowRight: value + step,
          Home: min,
          End: max,
        }
        if (Object.hasOwn(keys, e.key)) {
          e.preventDefault()
          resize(keys[e.key])
        }
      }}
    />
  )
}
