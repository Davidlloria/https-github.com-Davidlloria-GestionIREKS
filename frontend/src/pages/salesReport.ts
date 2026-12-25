import { apiPost } from '../api/http'
export const base = '/sales/workspace/'
export function report(action: string, title: string, headers: string[], rows: unknown[][]) {
  return apiPost<{ path: string }>(base + 'report/' + action, { title, headers, rows })
}

export function warningsOf(raw: unknown): string[] {
  if (!raw) return []
  try {
    const values = JSON.parse(String(raw))
    if (Array.isArray(values)) return values.map(String).filter(Boolean)
  } catch {
    // Older entries can contain plain text.
  }
  return [String(raw)]
}
