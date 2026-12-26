import { useEffect, useState } from 'react'
import { Calculator, Check, Undo2, X } from 'lucide-react'
import { apiPost } from '../api/http'
import { fmt, url, type Draft } from './formulaDraft'
import './FormulaScale.css'

function values(d: Draft) {
  const mass = d.lineas.reduce((a, l) => a + l.cantidad_base_g, 0)
  const flour = d.lineas.reduce((a, l) => a + (l.es_harina ? l.cantidad_base_g : 0), 0)
  return { dough: mass, flour, pieces: d.receta.numero_piezas }
}
const options = { dough: 'Masa total', flour: 'Harina', pieces: 'Piezas' }
type Mode = keyof typeof options

export function FormulaScale({
  draft,
  keyboard,
  apply,
  close,
}: {
  draft: Draft
  keyboard: boolean
  apply: (d: Draft) => void
  close: () => void
}) {
  const base = values(draft)
  const [mode, setMode] = useState<Mode>('dough')
  const [text, setText] = useState('1000')
  const [round, setRound] = useState(false)
  const [pad, setPad] = useState(keyboard)
  const [fresh, setFresh] = useState(true)
  const [answer, setAnswer] = useState<{ draft: Draft; key: string; result?: Draft; error?: string }>()
  const unit = mode === 'pieces' ? 'uds.' : 'g'
  const target = Number(text.replace(',', '.'))
  const key = [mode, target, round].join(':')
  const invalid =
    !/^\d+([.,]\d{0,2})?$/.test(text) || !Number.isFinite(target) || target <= 0
      ? 'Introduce una cantidad positiva con hasta dos decimales.'
      : !base[mode]
        ? 'Sin valor de origen para ' + options[mode].toLowerCase()
        : ''
  useEffect(() => {
    if (invalid) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const result = await apiPost<Draft>(url + 'calculate', { ...draft, mode, target, keepDecimals: !round })
        if (active) setAnswer({ draft, key, result })
      } catch (e) {
        if (active) setAnswer({ draft, key, error: e instanceof Error ? e.message : 'No se pudo calcular' })
      }
    }, 220)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [draft, key, mode, target, round, invalid])
  const current = !invalid && answer?.draft === draft && answer.key === key ? answer : undefined
  const result = current?.result
  const totals = result && values(result)
  const zero = result?.lineas.some((l, i) => !l.cantidad_base_g && draft.lineas[i]?.cantidad_base_g > 0)
  function press(k: string) {
    const s = fresh ? '' : text
    setFresh(false)
    setText(
      k === 'C'
        ? ''
        : k === '⌫'
          ? text.slice(0, -1)
          : k === ','
            ? s.includes(',') || s.includes('.')
              ? s
              : (s || '0') + ','
            : s + k,
    )
  }
  return (
    <>
      <div className="fs-grid">
        <section>
          <h3>Objetivo de producción</h3>
          <div className="fs-controls">
            {(Object.keys(options) as Mode[]).map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => {
                  if (m === mode) return
                  if (!invalid) setText(String(+((target / base[mode]) * base[m]).toFixed(2)).replace('.', ','))
                  setFresh(true)
                  setMode(m)
                }}
              >
                {options[m]}
                {mode === m && <Check size={16} />}
              </button>
            ))}
            <label htmlFor="fs-target">Cantidad deseada · {unit}</label>
            <input
              id="fs-target"
              inputMode={pad ? 'none' : 'decimal'}
              value={text}
              onFocus={(e) => {
                e.target.select()
                setFresh(true)
              }}
              onChange={(e) => {
                setText(e.target.value)
                setFresh(false)
              }}
            />
            <small>
              Actual · {fmt(base[mode])} {unit}
            </small>
            <button
              aria-expanded={pad}
              onClick={() => {
                setPad(!pad)
                setFresh(true)
              }}
            >
              <Calculator size={16} />
              Teclado numérico
            </button>
            {pad && (
              <div className="fs-pad">
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫', 'C'].map((k) => (
                  <button key={k} onClick={() => press(k)}>
                    {k}
                  </button>
                ))}
              </div>
            )}
            {!pad && draft.receta.peso_pieza_g > 0 && <small>Por pieza · {fmt(draft.receta.peso_pieza_g)} g</small>}
          </div>
        </section>
        <section>
          <h3>
            Vista previa <span>{!invalid ? '× ' + fmt(target / base[mode]) : ''}</span>
          </h3>
          <div className="fe-list">
            <table>
              <thead>
                <tr>
                  <th>Proceso · Ingrediente</th>
                  <th>Actual (g)</th>
                  <th>Escalada (g)</th>
                  <th>Δ g</th>
                </tr>
              </thead>
              <tbody>
                {draft.lineas.map((l, i) => {
                  const n = result?.lineas[i]?.cantidad_base_g
                  return (
                    <tr key={i}>
                      <td>
                        {l.proceso_nombre} · {l.nombre_mostrado}
                      </td>
                      <td>{fmt(l.cantidad_base_g)}</td>
                      <td>{n == null ? '—' : fmt(n)}</td>
                      <td>{n == null ? '—' : fmt(n - l.cantidad_base_g)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="fs-summary" aria-live="polite">
            {(Object.keys(options) as Mode[]).map((m) => (
              <div key={m}>
                {options[m]}
                <strong>{totals ? fmt(totals[m]) + (m === 'pieces' ? '' : ' g') : '—'}</strong>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="fs-status" role="status">
        {invalid ||
          current?.error ||
          (!result
            ? 'Calculando…'
            : zero
              ? 'Hay ingredientes que pasan a 0,00 g. Revisa las cantidades.'
              : round
                ? 'Redondeo al gramo por línea'
                : 'Cantidades con dos decimales')}
      </div>
      <footer className="fs-actions">
        <button aria-pressed={round} onClick={() => setRound(!round)}>
          {round ? <Undo2 size={16} /> : <Calculator size={16} />}
          {round ? 'Deshacer redondeo' : 'Redondear'}
        </button>
        <button onClick={close}>
          <X size={16} />
          Cancelar
        </button>
        <button
          disabled={!result || !totals?.dough}
          onClick={() => {
            if (result) apply(result)
          }}
        >
          <Check size={16} />
          Aplicar escala
        </button>
      </footer>
    </>
  )
}
