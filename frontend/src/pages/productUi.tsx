import { ActionButton } from '../components/AppButton'
import { FileField } from '../components/FileField'
import { useRef } from 'react'
import { useState, type ReactNode } from 'react'
import { X, ArrowUp, ArrowDown } from 'lucide-react'
import { AppTableTotals } from '../components/AppTableTotals'
import { apiPostForm } from '../api/http'
import { type Option, type Cell, fmt, date, base, errorText } from './productData'
export function Select({
  options,
  value,
  onChange,
  label,
  empty,
  disabled,
}: {
  options: Option[]
  value: string
  onChange: (s: string) => void
  label: string
  empty?: string
  disabled?: boolean
}) {
  return (
    <select aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      {empty !== undefined && <option value="">{empty}</option>}
      {options.map((o, i) => (
        <option key={o.id + i} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  )
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <div className="pr-mask">
      <section className="pr-pop" role="dialog" aria-modal="true" aria-label={title}>
        <h3>
          {title}
          <ActionButton action="close" customIcon type="button" aria-label="Cerrar" onClick={close}>
            <X />
          </ActionButton>
        </h3>
        {children}
      </section>
    </div>
  )
}
export function Grid({
  heads,
  groups = [],
  rows,
  totals = [],
  selected,
  multi,
  choose,
  dates = [],
  expiry = -1,
  units = {},
  wide = false,
}: {
  heads: string[]
  groups?: { start: number; count: number; title: string; tone?: 'blue' | 'green' }[]
  rows: Cell[][]
  totals?: number[]
  selected?: number
  multi?: {
    indices: number[]
    update: (ids: number[]) => void
    copy: (order: number[]) => void
    ref: React.RefObject<HTMLDivElement | null>
  }
  choose?: (i: number) => void
  dates?: number[]
  expiry?: number
  units?: Record<number, string>
  wide?: boolean
}) {
  const [sort, set] = useState({ i: -1, d: 1 })
  const [focused, focus] = useState<string>()
  const data = rows.map((r, i) => ({ r, i }))
  if (sort.i >= 0)
    data.sort((a, b) => {
      const x = a.r[sort.i],
        y = b.r[sort.i]
      return (
        sort.d *
        (typeof x === 'number' && typeof y === 'number'
          ? x - y
          : String(x ?? '').localeCompare(String(y ?? ''), 'es', { numeric: true }))
      )
    })
  const anchor = useRef(0)
  function selectRow(i: number, e: React.MouseEvent | React.KeyboardEvent) {
    if (!multi) return choose?.(i)
    const { indices, update } = multi
    const toggle = e.ctrlKey || e.metaKey
    if (e.shiftKey) {
      const a = Math.max(
          0,
          data.findIndex((x) => x.i === anchor.current),
        ),
        b = data.findIndex((x) => x.i === i)
      const range = data.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.i)
      update(toggle ? [...new Set([...indices, ...range])] : range)
    } else {
      anchor.current = i
      update(!toggle ? [i] : indices.includes(i) ? indices.filter((x) => x !== i) : [...indices, i])
    }
  }
  const column = (i: number, span = 1) => (
    <th
      key={i}
      scope="col"
      data-tone={groupAt(i)?.tone}
      rowSpan={span}
      aria-sort={sort.i === i ? (sort.d === 1 ? 'ascending' : 'descending') : undefined}
    >
      <button onClick={() => set({ i, d: sort.i === i ? -sort.d : 1 })}>
        {heads[i]}
        {sort.i === i && (sort.d === 1 ? <ArrowUp /> : <ArrowDown />)}
      </button>
    </th>
  )
  const groupAt = (i: number) => groups.find((g) => i >= g.start && i < g.start + g.count)
  return (
    <div
      className="pr-list"
      ref={multi?.ref}
      onKeyDown={(e) => {
        if (multi && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
          e.preventDefault()
          multi.copy(data.map((x) => x.i))
        }
      }}
    >
      <table className={wide ? 'wide' : ''}>
        <thead>
          <tr>
            {heads.map((_, i) => {
              const group = groupAt(i)
              if (!group) return column(i, groups.length ? 2 : 1)
              return group.start === i ? (
                <th scope="colgroup" data-tone={group.tone} key={i} colSpan={group.count}>
                  {group.title}
                </th>
              ) : null
            })}
          </tr>
          {groups.length > 0 && <tr>{heads.map((_, i) => (groupAt(i) ? column(i) : null))}</tr>}
        </thead>
        <tbody>
          {!rows.length && (
            <tr>
              <td colSpan={heads.length}>Sin registros para esta selección.</td>
            </tr>
          )}
          {data.map(({ r, i }) => (
            <tr
              key={i}
              aria-selected={multi?.indices.includes(i)}
              data-index={multi ? i : undefined}
              className={
                multi
                  ? multi.indices.includes(i)
                    ? 'current'
                    : ''
                  : (selected === undefined ? focused === JSON.stringify([i, r]) : selected === i)
                    ? 'current'
                    : ''
              }
              onFocus={() => {
                if (selected === undefined) focus(JSON.stringify([i, r]))
              }}
              onClick={(e) => selectRow(i, e)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || (multi && e.key === ' ')) {
                  e.preventDefault()
                  selectRow(i, e)
                }
              }}
              tabIndex={0}
            >
              {r.map((v, j) => (
                <td
                  key={j}
                  className={
                    j === expiry && v && Date.parse(String(v)) <= Date.now() + 30 * 86400000
                      ? 'due'
                      : typeof v === 'number'
                        ? 'numeric'
                        : ''
                  }
                >
                  {dates.includes(j)
                    ? date(String(v || ''))
                    : typeof v === 'number'
                      ? fmt(v) + (units[j] || '')
                      : v || '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {!!totals.length && (
          <AppTableTotals
            span={totals[0]}
            cells={heads
              .slice(totals[0])
              .map((_, i) =>
                totals.includes(i + totals[0])
                  ? rows.reduce((s, r) => s + Number(r[i + totals[0]] || 0), 0)
                  : null,
              )}
          />
        )}
      </table>
    </div>
  )
}
export function ImportFile({
  kind,
  refresh,
  label = 'Importar',
}: {
  kind: string
  refresh?: () => void
  label?: string
}) {
  const [busy, set] = useState(false)
  return (
    <FileField
      caption={busy ? 'Importando…' : label}
      placeholder="CSV, Excel o JSON"
      label={'Importar ' + kind}
      disabled={busy}
      accept=".csv,.xlsx,.json"
      onChange={async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (
          !file ||
          !confirm('¿Importar ' + file.name + ' en ' + kind + '? Se actualizarán los registros coincidentes.')
        )
          return
        set(true)
        try {
          const data = new FormData()
          data.set('file', file)
          const result = await apiPostForm<{ imported: number; errors: string[] }>(base + 'import/' + kind, data)
          refresh?.()
          alert(
            result.imported +
              ' importados · ' +
              result.errors.length +
              ' errores. ' +
              result.errors.slice(0, 3).join(' '),
          )
        } catch (e) {
          alert(errorText(e))
        } finally {
          set(false)
        }
      }}
    />
  )
}
