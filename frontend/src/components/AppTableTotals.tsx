import './AppTableTotals.css'

type Cell = number | null | { value: number; unit?: string; kind?: 'delta' | 'shared' }
export type TableTotals = { cells: Cell[]; label?: string; span?: number; tone?: 'blue' | 'green'; count?: number }
const format = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: true,
})
export function AppTableTotals({ cells, label = 'TOTAL', span = 1, tone = 'blue', count }: TableTotals) {
  return (
    <tfoot className="app-totals" data-tone={tone}>
      <tr>
        <th scope="row" colSpan={span}>
          {label}
          {count !== undefined && (
            <small>
              {count} {count === 1 ? 'línea' : 'líneas'}
            </small>
          )}
        </th>
        {cells.map((cell, i) => {
          if (cell === null) return <td key={i} />
          const { value, unit, kind } =
            typeof cell === 'number' ? { value: cell, unit: '', kind: undefined } : cell
          const n = Math.abs(value) < 0.005 ? 0 : value
          const color = kind === 'delta' ? (n < 0 ? 'negative' : n > 0 ? 'positive' : undefined) : kind
          return (
            <td key={i} data-mark={color}>
              {kind === 'delta' && n > 0 ? '+' : ''}
              {format.format(n)}
              {unit ? ' ' + unit : ''}
            </td>
          )
        })}
      </tr>
    </tfoot>
  )
}
