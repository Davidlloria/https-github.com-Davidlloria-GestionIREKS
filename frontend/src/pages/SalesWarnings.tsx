import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { Copy, ArrowLeft } from 'lucide-react'

const fields = ['Fila', 'Cliente', 'Código', 'Incidencia']

function parse(line: string) {
  const match = /^Fila (.+?) - (.+?)(?: - (.*?))?: (.*)$/s.exec(line.trim())
  return match ? match.slice(1).map((value) => value ?? '') : ['', '', '', line]
}

export function SalesWarnings({ warnings, back }: { warnings: string[]; back: () => void }) {
  const [query, search] = useState('')
  const [sort, order] = useState({ col: 0, dir: 1 })
  const [status, say] = useState('')
  const rows = warnings
    .map(parse)
    .filter((row) => row.join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort.dir * a[sort.col].localeCompare(b[sort.col], 'es', { numeric: true }))
  async function copy() {
    const clean = (v: string) => v.replace(/[\r\n\t]+/g, ' ').replace(/^(\s*[=+@-])/, "'$1")
    try {
      await navigator.clipboard.writeText(
        [fields, ...rows].map((row) => row.map(clean).join('\t')).join('\r\n'),
      )
      say('Tabla copiada')
    } catch {
      say('No se pudo copiar la tabla')
    }
  }
  return (
    <>
      <div className="sd-line">
        <ActionButton action="history" customIcon onClick={back}>
          <ArrowLeft />
          Historial
        </ActionButton>
        <strong>
          Avisos · {rows.length} de {warnings.length}
        </strong>
        <input
          type="search"
          aria-label="Buscar aviso"
          placeholder="Buscar aviso"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            say('')
          }}
        />
      </div>
      <div className="sd-scroll">
        <table className="sales-warnings">
          <thead>
            <tr>
              {fields.map((field, col) => (
                <th
                  key={field}
                  aria-sort={sort.col === col ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                >
                  <button
                    onClick={() => {
                      say('')
                      order({ col, dir: sort.col === col ? -sort.dir : 1 })
                    }}
                  >
                    {field}
                    {sort.col === col ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v || '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>Sin coincidencias.</p>}
      </div>
      <footer>
        <span role="status">{status}</span>
        <ActionButton action="copy" customIcon disabled={!rows.length} onClick={copy}>
          <Copy />
          Copiar para Excel
        </ActionButton>
      </footer>
    </>
  )
}
