import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { CircleCheck, TriangleAlert, ArrowRight } from 'lucide-react'
import { fmt, date, type Incident } from './orderLedger'
import './LotIncidents.css'

const pending = (x: Incident) => !!x.shortage && x.shortage !== 'resuelta'
const states: Record<string, string> = {
  pendiente: 'Por comprobar',
  confirmado: 'Confirmada',
  reclamada: 'Reclamada',
  resuelta: 'Resuelta',
}
function description(x: Incident) {
  return [
    date(x.fecha_incidencia),
    x.shortage ? 'Faltante · ' + (states[x.shortage] || x.shortage) : 'Otra incidencia',
    fmt(x.unidades_afectadas) + ' uds.',
    x.observaciones,
  ]
    .filter(Boolean)
    .join(' · ')
}
type Props = { lot: string; cases: Incident[] }
export function LotBadge({
  product,
  lot,
  cases,
  select,
}: {
  product: string
  lot: string
  cases?: Incident[]
  select: () => void
}) {
  if (!cases?.length) return <>{product}</>
  const tone = cases.some(pending) ? 'pending' : cases.every((x) => x.shortage === 'resuelta') ? 'closed' : 'other'
  const tip = cases.map(description).join('\n')
  return (
    <>
      <strong className="lot-product">{product}</strong>
      <button
        className={'lot-count ' + tone}
        title={tip}
        aria-label={
          cases.length +
          ' ' +
          (cases.length === 1 ? 'incidencia' : 'incidencias') +
          ' · ' +
          product +
          ' · Lote ' +
          (lot || '—') +
          ' · ' +
          tip
        }
        onClick={(e) => {
          e.stopPropagation()
          select()
        }}
      >
        {tone === 'closed' ? <CircleCheck /> : <TriangleAlert />}
        {cases.length}
      </button>
    </>
  )
}
export function LotSummary({ lot, cases, visit }: Props & { visit: (id: string) => void }) {
  const [choice, set] = useState('')
  const current = cases.find((x) => x.incidencia_id === choice) ?? cases.find(pending) ?? cases[0]
  const text = description(current)
  return (
    <div className="lot-summary">
      <b>Lote {lot || '—'}</b>
      {cases.length > 1 ? (
        <select
          aria-label="Incidencia del lote"
          title={text}
          value={current.incidencia_id}
          onChange={(e) => set(e.target.value)}
        >
          {cases.map((x) => (
            <option key={x.incidencia_id} value={x.incidencia_id}>
              {description(x)}
            </option>
          ))}
        </select>
      ) : (
        <span title={text}>{text}</span>
      )}
      <ActionButton action="alert" customIcon onClick={() => visit(current.incidencia_id)}>
        Ver en Incidencias <ArrowRight />
      </ActionButton>
    </div>
  )
}
