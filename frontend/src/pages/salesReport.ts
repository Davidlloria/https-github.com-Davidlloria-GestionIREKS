import { apiPost } from '../api/http'
export const base = '/sales/workspace/'
export function report(action: string, title: string, headers: string[], rows: unknown[][]) {
  return apiPost<{ path: string }>(base + 'report/' + action, { title, headers, rows })
}
