import { AppTableTotals } from '../components/AppTableTotals'
import { CheckCircle2 } from 'lucide-react'
import './Yeast.css'
import { useState } from 'react'
import { apiGet } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { ActionButton as B } from '../components/AppButton'
import { ingredient, fmt, yeastType, url, type Ingredient, type Line } from './formulaDraft'
const labels = { fresh: 'Fresca', instant: 'Seca instantánea' }
type Kind = keyof typeof labels
export function Yeast({
  lines,
  apply,
  close,
}: {
  close?: () => void
  lines: Line[]
  apply: (next: Line[]) => void
}) {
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

  const pending = rows.some((r) => !r.current)
  const processes = new Set(rows.map((r) => r.x.proceso_nombre)).size
  const affected = new Set(changed.map((r) => r.x.proceso_nombre)).size
  const total = rows.reduce((sum, r) => sum + r.x.cantidad_base_g, 0)
  const nextTotal = rows.reduce((sum, r) => sum + (r.current === target ? r.x.cantidad_base_g : r.dose), 0)
  return (
    <div className="fy">
      <h3>¿Qué levadura vas a utilizar?</h3>
      <div className="fy-options">
        {(['fresh', 'instant'] as const).map((k) => (
          <button
            type="button"
            key={k}
            aria-label={labels[k]}
            aria-pressed={target === k}
            onClick={() => {
              if (target !== k) {
                setTarget(k)
                select('')
              }
            }}
          >
            {k === 'fresh' ? (
              <svg viewBox="0 0 64 56" aria-hidden="true">
                <path fill="#d3a571" d="M6 18 34 9 58 19 58 42 31 51 6 40Z" />
                <path fill="#f4dbac" d="M6 18 34 9 58 19 31 29Z" />
                <path fill="#e7be89" d="M6 18 31 29 31 51 6 40Z" />
                <path
                  d="m14 21 3 6 -2 5m29-7 2 6 -3 3m-20 7 2 1m26-6 2-1M30 15l3 1"
                  fill="none"
                  stroke="#b78556"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 64 56" aria-hidden="true">
                <path fill="#b88547" d="M3 33Q6 51 32 51T61 33Z" />
                <ellipse cx="32" cy="33" rx="29" ry="11" fill="#f5e1c1" />
                <path fill="#d8ab67" d="M7 33Q14 27 22 19Q32 9 43 21L57 33Q32 46 7 33Z" />
                <path
                  d="m22 26 2-1m8 4 2 1m5-5 2 1m4 6 2 1m-30-1 2 1m7 2 2-1m2-14 2 1m4 14 2-1"
                  stroke="#a46d33"
                  strokeLinecap="round"
                  strokeWidth="2"
                />
              </svg>
            )}
            <span>
              <b>{labels[k]}</b>
              <small>
                {k === 'fresh' ? '1 g de seca equivale a 3 g de fresca' : '3 g de fresca equivalen a 1 g de seca'}
              </small>
            </span>
            <CheckCircle2 size={21} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="fy-choice">
        <span>Ficha de destino</span>
        {list.length > 1 ? (
          <select aria-label="Ficha de destino" value={code} onChange={(e) => select(e.target.value)}>
            <option value="">Seleccionar ficha</option>
            {list.map((x) => (
              <option key={x.tipo_origen + x.ingrediente_id} value={x.tipo_origen + x.ingrediente_id}>
                {x.nombre} · {x.codigo}
              </option>
            ))}
          </select>
        ) : (
          <b title={name}>
            {search.loading ? 'Buscando fichas…' : name}
            {choice?.codigo ? ' · ' + choice.codigo : ''}
          </b>
        )}
        <span role="status">
          {search.error ||
            (!search.loading &&
              (list.length > 1 && !choice
                ? 'Selecciona una ficha'
                : choice?.precio_kg
                  ? fmt(choice.precio_kg) + ' €/kg'
                  : 'Sin precio de destino. Revísalo en Escandallo.'))}
        </span>
      </div>
      <section>
        <h3>
          Vista previa por proceso{' '}
          <span>
            {affected} de {processes} procesos con cambios
          </span>
        </h3>
        <div className="fe-list">
          <table>
            <thead>
              <tr>
                <th>Proceso</th>
                <th>Levadura actual</th>
                <th>Tipo actual</th>
                <th>Actual</th>
                <th>Nueva dosis</th>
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
                  <td>
                    {!current ? '—' : current === target ? fmt(x.cantidad_base_g) + ' g' : fmt(dose) + ' g'}
                    {current === target && <small>Sin cambio</small>}
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <AppTableTotals
                label="Total de levadura"
                tone="green"
                span={3}
                cells={[{ value: total, unit: 'g' }, pending || invalid ? null : { value: nextTotal, unit: 'g' }]}
              />
            )}
          </table>
        </div>
      </section>
      <div role="status">
        {!rows.length
          ? 'No se ha detectado levadura de panadero.'
          : pending
            ? 'Identifica el tipo de levadura de las líneas pendientes.'
            : invalid
              ? 'Revise las dosis antes de convertir.'
              : !changed.length
                ? 'Todas las líneas tienen el tipo elegido.'
                : target === 'instant'
                  ? 'Fresca → Seca instantánea · Dividir entre 3'
                  : 'Seca instantánea → Fresca · Multiplicar por 3'}
      </div>
      <div className="fe-tools">
        <span>Se mantiene el agua y se conservan las notas.</span>
        {close && (
          <B action="close" onClick={close}>
            Cancelar
          </B>
        )}
        <B
          action="save"
          disabled={
            !!search.error ||
            search.loading ||
            invalid ||
            !changed.length ||
            pending ||
            (list.length > 1 && !choice)
          }
          onClick={convert}
        >
          Aplicar dosis
        </B>
      </div>
    </div>
  )
}
