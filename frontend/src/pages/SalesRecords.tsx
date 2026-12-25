import { fmt } from './productData'
export type RecordRow = Record<string, unknown>
const text = (v: unknown) =>
  typeof v === 'number'
    ? fmt(v)
    : v == null
      ? '—'
      : typeof v === 'boolean'
        ? v
          ? 'Sí'
          : 'No'
        : Array.isArray(v)
          ? v.join(' · ')
          : typeof v === 'object'
            ? JSON.stringify(v)
            : String(v)
export function Records({
  rows,
  cols,
  choose,
  activate,
  index,
}: {
  rows: RecordRow[]
  cols?: string[]
  activate?: (i: number) => void
  choose?: (i: number) => void
  index?: number
}) {
  const fields =
    cols ??
    Object.keys(rows[0] ?? {}).filter(
      (k) =>
        !['snapshot', 'raw_id', 'articulo_id', 'historial', 'payload_json', 'lote_id', 'archivo_hash'].includes(k),
    )
  return (
    <div className="sd-scroll">
      <table>
        <thead>
          <tr>
            {fields.map((k) => (
              <th key={k}>{k.replaceAll('_', ' ')}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              tabIndex={choose ? 0 : undefined}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (activate ?? choose)?.(i)
              }}
              onDoubleClick={() => activate?.(i)}
              onClick={() => choose?.(i)}
              aria-selected={index === i}
            >
              {fields.map((k) => (
                <td key={k} className={Number(r[k]) < 0 ? 'minus' : ''}>
                  {text(r[k])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>Sin registros.</p>}
    </div>
  )
}
