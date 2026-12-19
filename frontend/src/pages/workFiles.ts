export type Entry = { name: string; folder: boolean; size: number; modified: number; kind: string }
export type Listing = {
  path: string
  items: Entry[]
  icons?: Record<string, string>
  ancestors: { path: string; folders: string[] }[]
}
export const join = (path: string, name: string) => [path, name].filter(Boolean).join('/')
export const parent = (path: string) => path.split('/').slice(0, -1).join('/')
export function fileSize(item: Entry) {
  if (item.folder) return '—'
  const unit = Math.min(3, Math.floor(Math.log(Math.max(1, item.size)) / Math.log(1024)))
  return (
    (item.size / 1024 ** unit).toLocaleString('es-ES', { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB'][unit]
  )
}
export const dateLabel = (item: Entry) =>
  new Date(item.modified * 1000).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })
