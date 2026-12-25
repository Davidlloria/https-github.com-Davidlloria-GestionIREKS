import { useState } from 'react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { base } from './salesReport'
import { useEffect, type RefObject } from 'react'
import type { RecordRow } from './SalesRecords'
import type { Filters } from './SalesPage'

export const productKey = (r: RecordRow | SalesAnnualSummaryRow) =>
  r.articulo_id ? 'id:' + r.articulo_id : 'code:' + r.codigo
import type { SalesAnnualSummaryRow } from '../types/api'
type FlagSet = Map<number, Set<string>>
export function flagCell(flags: FlagSet | undefined, index: number, name = '') {
  const notes = flags?.get(index)
  if (!notes) return {}
  const doc = [...notes].some((s) => s.startsWith('Documento'))
  const diff = [...notes].some((s) => s.startsWith('Comparativa'))
  return {
    'data-issue': doc && diff ? 'both' : doc ? 'document' : 'comparison',
    title: [name, ...notes].filter(Boolean).join('\n'),
  }
}
export function useIgsaFlags(
  filters: Filters,
  tick: number,
  items: SalesAnnualSummaryRow[],
  table: RefObject<HTMLDivElement | null>,
) {
  const enabled = filters.source === 'igsa' && !!filters.year
  const params = { ...filters, acumulado: String(filters.acumulado) }
  const key = JSON.stringify([params, tick])
  const comparison = useAsyncResource(
    () => (enabled ? apiGet<RecordRow[]>(base + 'igsa/compare', params) : Promise.resolve([])),
    [],
    [key],
  )
  const docs = useDocuments(filters, tick, items, table)
  const byProduct = new Map<string, FlagSet>()
  function mark(r: RecordRow, index: number, note: string) {
    const id = productKey(r)
    const marks = byProduct.get(id) ?? new Map<number, Set<string>>()
    for (const i of [-1, index]) {
      const group = marks.get(i) ?? new Set<string>()
      group.add(note)
      marks.set(i, group)
    }
    byProduct.set(id, marks)
  }
  if (!comparison.loading)
    for (const r of comparison.data) {
      if (r.estado === 'Coincide') continue
      const offset = String(r.periodo).startsWith(String(filters.year)) ? 3 : 0
      mark(
        r,
        offset + (r.dato === 'Kg vendidos' ? 0 : 1),
        'Comparativa · ' + r.periodo + ' · ' + r.dato + ' · ' + r.estado,
      )
    }
  for (const r of docs.data) {
    mark(
      r,
      String(r.periodo).startsWith(String(filters.year)) ? 5 : 2,
      'Documento · ' + r.periodo + ' · ' + (r.incidencias as string[]).join(' · '),
    )
  }
  return {
    get: (r: SalesAnnualSummaryRow) => byProduct.get(productKey(r)),
    error: docs.error || comparison.error,
    loading: docs.loading || comparison.loading,
  }
}

function useDocuments(
  filters: Filters,
  tick: number,
  items: SalesAnnualSummaryRow[],
  table: RefObject<HTMLDivElement | null>,
) {
  const [state, setState] = useState<{ data: RecordRow[]; error: string; loading: boolean }>({
    data: [],
    error: '',
    loading: false,
  })
  const { source, year, month, acumulado } = filters
  useEffect(() => {
    if (source !== 'igsa' || !year || !items.length || !table.current) return
    const root = table.current
    const lookup = new Map(items.map((r) => [productKey(r), r]))
    const queue = new Set<string>(),
      seen = new Set<string>()
    let stopped = false,
      running = 0,
      error = ''
    const data: RecordRow[] = []
    const publish = () => {
      if (!stopped) setState({ data: [...data], error, loading: !!(running || queue.size) })
    }
    function pump() {
      while (!stopped && running < 2 && queue.size) {
        const id = queue.values().next().value!
        queue.delete(id)
        const r = lookup.get(id)
        if (!r || seen.has(id)) continue
        running++
        seen.add(id)
        apiGet<RecordRow[]>(base + 'igsa/detail', {
          source,
          year,
          month,
          acumulado: String(acumulado),
          article: r.articulo_id,
          code: r.codigo,
        })
          .then((lines) => {
            for (const line of lines) if ((line.incidencias as string[])?.length) data.push(line)
          })
          .catch(() => {
            error = 'No se pudieron comprobar todos los documentos'
          })
          .finally(() => {
            running--
            pump()
          })
      }
      publish()
    }
    const elements = root.querySelectorAll<HTMLElement>('tr[data-product]')
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const id = (entry.target as HTMLElement).dataset.product!
                if (entry.isIntersecting && !seen.has(id)) queue.add(id)
                else queue.delete(id)
              }
              pump()
            },
            { root, rootMargin: '80px' },
          )
    elements.forEach((el) => {
      if (observer) observer.observe(el)
      else queue.add(el.dataset.product!)
    })
    queueMicrotask(pump)
    return () => {
      stopped = true
      observer?.disconnect()
    }
  }, [source, year, month, acumulado, tick, items, table])
  return state
}
