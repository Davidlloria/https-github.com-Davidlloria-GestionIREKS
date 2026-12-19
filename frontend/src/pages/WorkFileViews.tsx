import { useState, useRef, useEffect, type ReactNode } from 'react'
import {
  ChevronLeft,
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

export function Paged({
  count,
  focus = -1,
  label,
  icons = false,
  rowHeight = 36,
  onPage,
  children,
}: {
  count: number
  focus?: number
  label: string
  icons?: boolean
  rowHeight?: number
  onPage?: () => void
  children: (start: number, end: number, cols: number) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 500, h: 250 })
  const [page, setPage] = useState(0)
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    )
    watcher.observe(ref.current)
    return () => watcher.disconnect()
  }, [])
  const cols = icons ? Math.max(1, Math.floor(size.w / 115)) : 1
  const limit = Math.max(1, Math.floor(size.h / (icons ? 92 : rowHeight))) * cols
  const last = Math.max(0, Math.ceil(count / limit) - 1)
  const [prev, setPrev] = useState([focus, limit])
  if (prev[0] !== focus || prev[1] !== limit) {
    setPrev([focus, limit])
    if (focus >= 0) setPage(Math.floor(focus / limit))
  }
  const current = Math.min(last, page),
    start = current * limit,
    end = Math.min(count, start + limit)
  return (
    <div className="wk-paged">
      <div className="wk-rows" ref={ref}>
        {children(start, end, cols)}
      </div>
      <div className="wk-paging">
        <span>
          {count ? start + 1 : 0}–{end} de {count}
        </span>
        <button
          type="button"
          disabled={!current}
          aria-label={label + ' anterior'}
          onClick={() => {
            onPage?.()
            setPage(current - 1)
          }}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          disabled={current === last}
          aria-label={label + ' siguiente'}
          onClick={() => {
            onPage?.()
            setPage(current + 1)
          }}
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}
export function FolderTree({ listing, navigate }: { listing: Listing; navigate: (path: string) => void }) {
  const rows = [{ path: '', name: 'Trabajo', depth: 0 }]
  function append(index: number) {
    const node = listing.ancestors[index]
    if (!node) return
    for (const name of node.folders) {
      const path = join(node.path, name)
      rows.push({ path, name, depth: index + 1 })
      if (listing.ancestors[index + 1]?.path === path) append(index + 1)
    }
  }
  append(0)
  return (
    <div className="wk-tree">
      <h3>Carpetas</h3>
      <Paged
        count={rows.length}
        focus={rows.findIndex((r) => r.path === listing.path)}
        rowHeight={32}
        label="Carpetas"
      >
        {(start, end) =>
          rows.slice(start, end).map(({ path, name, depth }) => (
            <button
              key={path}
              title={join('Trabajo', path)}
              aria-current={listing.path === path ? 'location' : undefined}
              style={{ paddingLeft: 8 + Math.min(depth, 4) * 11 }}
              onClick={() => navigate(path)}
            >
              {path === listing.path ? <FolderOpen /> : <Folder />}
              <span>{name}</span>
            </button>
          ))
        }
      </Paged>
    </div>
  )
}
