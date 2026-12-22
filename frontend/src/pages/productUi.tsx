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
          <button type="button" aria-label="Cerrar" onClick={close}>
            <X />
          </button>
        </h3>
        {children}
      </section>
    </div>
  )
}
export function Grid({
  heads,
  rows,
  totals = [],
  selected,
  choose,
  dates = [],
  expiry = -1,
  units = {},
  wide = false,
}: {
  heads: string[]
  rows: Cell[][]
  totals?: number[]
  selected?: number
  choose?: (i: number) => void
  dates?: number[]
  expiry?: number
  units?: Record<number, string>
  wide?: boolean
}) {
  const [sort, set] = useState({ i: -1, d: 1 })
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
  return (
    <div className="pr-list">
      <table className={wide ? 'wide' : ''}>
        <thead>
          <tr>
            {heads.map((h, i) => (
              <th key={i}>
                <button onClick={() => set({ i, d: sort.i === i ? -sort.d : 1 })}>
                  {h}
                  {sort.i === i && (sort.d === 1 ? <ArrowUp /> : <ArrowDown />)}
                </button>
              </th>
            ))}
          </tr>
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
              className={selected === i ? 'current' : ''}
              onClick={() => choose?.(i)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') choose?.(i)
              }}
              tabIndex={choose ? 0 : undefined}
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
export function ImportFile({ kind, refresh }: { kind: string; refresh: () => void }) {
  const [busy, set] = useState(false)
  return (
    <label className="pr-upload">
      {busy ? 'Importando…' : 'Importar'}
      <input
        type="file"
        aria-label={'Importar ' + kind}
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
            refresh()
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
    </label>
  )
}
