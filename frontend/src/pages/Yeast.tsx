import { useState } from 'react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { ActionButton as B } from '../components/AppButton'
import { ingredient, fmt, yeastType, url, type Ingredient, type Line } from './formulaDraft'
const labels = { fresh: 'Fresca', instant: 'Seca instantánea' }
type Kind = keyof typeof labels
export function Yeast({ lines, apply }: { lines: Line[]; apply: (next: Line[]) => void }) {
  const [target, setTarget] = useState<Kind>('instant')
  const [identified, identify] = useState<Record<number, Kind>>({})
  const [code, select] = useState('')
  const search = useAsyncResource(() => apiGet<Ingredient[]>(url + 'ingredients', { q: 'levadura' }), [], [])
  const list = search.data.filter((x) => yeastType(x.nombre) === target)
  const choice = list.length === 1 ? list[0] : list.find((x) => x.tipo_origen + x.ingrediente_id === code)
  const name = choice?.nombre || (target === 'instant' ? 'Levadura liofilizada' : 'Levadura fresca')
  const rows = lines.flatMap((x, i) => {
    const kind = yeastType(x.nombre_mostrado, x)
    if (!kind) return []
    const current = kind === 'unknown' ? identified[i] : kind
    const dose = Number((target === 'instant' ? x.cantidad_base_g / 3 : x.cantidad_base_g * 3).toFixed(2))
    return [{ x, i, kind, current, dose } as const]
  })
  const changed = rows.filter((row) => row.current && row.current !== target)
  const invalid = changed.some((x) => !Number.isFinite(x.dose) || x.dose <= 0)
  function convert() {
    const next = lines.slice()
    for (const { x, i, dose } of changed) {
      const line = choice
        ? ingredient(choice, x.proceso_nombre, dose)
        : {
            tipo_origen: 'std',
            codigo_ingrediente: '',
            nombre_mostrado: name,
            proceso_nombre: x.proceso_nombre,
            cantidad_base_g: dose,
            precio_kg_snapshot: 0,
            familia: 'Levaduras',
          }
      next[i] = { ...line, notas: x.notas }
    }
    apply(next)
  }
  return (
    <>
      <div className="fe-tools">
        <label>
          Convertir a{' '}
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value as Kind)
              select('')
            }}
          >
            <option value="fresh">Fresca</option>
            <option value="instant">Seca instantánea</option>
          </select>
        </label>
        {list.length > 1 && (
          <select aria-label="Ficha de destino" value={code} onChange={(e) => select(e.target.value)}>
            <option value="">Seleccionar ficha</option>
            {list.map((x) => (
              <option key={x.tipo_origen + x.ingrediente_id} value={x.tipo_origen + x.ingrediente_id}>
                {x.nombre} · {x.codigo}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="fe-list">
        <table>
          <thead>
            <tr>
              <th>Proceso</th>
              <th>Levadura actual</th>
              <th>Tipo</th>
              <th>Actual</th>
              <th>{name}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ x, i, kind, current, dose }) => (
              <tr key={i}>
                <td>{x.proceso_nombre}</td>
                <td>{x.nombre_mostrado}</td>
                <td>
                  {kind === 'unknown' ? (
                    <select
                      aria-label={'Identificar ' + x.nombre_mostrado}
                      value={current || ''}
                      onChange={(e) => identify({ ...identified, [i]: e.target.value as Kind })}
                    >
                      <option value="">Identificar</option>
                      <option value="fresh">Fresca</option>
                      <option value="instant">Instantánea</option>
                    </select>
                  ) : (
                    labels[kind]
                  )}
                </td>
                <td>{fmt(x.cantidad_base_g)} g</td>
                <td>{!current ? '—' : current === target ? 'Sin cambio' : fmt(dose) + ' g'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {search.error ||
        (search.loading
          ? 'Buscando fichas…'
          : invalid
            ? 'Revise las dosis antes de convertir.'
            : !choice?.precio_kg
              ? 'Sin precio de destino. Revísalo en Escandallo.'
              : fmt(choice.precio_kg) + ' €/kg')}
      <div className="fe-tools">
        Se mantiene el agua y se conservan las notas.
        <B
          action="save"
          disabled={
            !!search.error ||
            search.loading ||
            invalid ||
            !changed.length ||
            rows.some((x) => !x.current) ||
            (list.length > 1 && !choice)
          }
          onClick={convert}
        >
          Aplicar dosis
        </B>
      </div>
    </>
  )
}
