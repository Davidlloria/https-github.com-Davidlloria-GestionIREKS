import { ActionButton } from '../components/AppButton'
import { useState } from 'react'
import { apiPost, apiPut, apiDelete } from '../api/http'
import { Grid, Modal, Select, ImportFile } from './productUi'
import { base, useRights, errorText, type Catalogs, type Option, type Cell } from './productData'
type Props = { close: () => void; refresh: () => Promise<void> }
function useTask() {
  const [busy, set] = useState(false),
    [msg, say] = useState('')
  async function run(fn: () => Promise<void>) {
    set(true)
    say('')
    try {
      await fn()
    } catch (e) {
      say(errorText(e))
    } finally {
      set(false)
    }
  }
  return { busy, run, notice: msg && <div role="alert">{msg}</div> }
}
export function CatalogEditor({
  mode,
  catalogs: c,
  refresh,
  close,
}: Props & { mode: string; catalogs: Catalogs }) {
  const [kind, choose] = useState<'fabricante' | 'familia' | 'subfamilia' | 'envase'>(
    mode === 'Envases' ? 'envase' : 'fabricante',
  )
  const [row, pick] = useState<Option>({ id: '', name: '' }),
    { add, edit, del } = useRights(),
    { busy, run, notice } = useTask()
  const key = (kind + 's') as keyof Catalogs,
    parents = kind === 'familia' ? c.fabricantes : kind === 'subfamilia' ? c.familias : null
  const clear = () => pick({ id: '', name: '' })
  const selected = c[key].findIndex((o) => o.id === row.id && o.parent_id === row.parent_id)
  const [parent, set] = useState('')
  const url = base + 'catalog/' + kind + (row.id ? '/' + encodeURIComponent(row.id) : '')
  return (
    <Modal title={mode} close={close}>
      <div className="pr-tools">
        {kind !== 'envase' &&
          (['fabricante', 'familia', 'subfamilia'] as const).map((k) => (
            <button
              key={k}
              aria-pressed={k === kind}
              onClick={() => {
                choose(k)
                clear()
                set('')
              }}
            >
              {k[0].toUpperCase() + k.slice(1)}s
            </button>
          ))}
        {add && edit && <ImportFile kind={key} refresh={refresh} />}
      </div>
      <Grid
        heads={['Código', 'Nombre', ...(parents ? [kind === 'familia' ? 'Fabricante' : 'Familia'] : [])]}
        rows={c[key].map((x) => [
          x.code ?? '',
          x.name,
          ...(parents ? [parents.find((o) => o.id === x.parent_id)?.name ?? '—'] : []),
        ])}
        selected={selected}
        choose={(i) => {
          pick(c[key][i])
          set(c[key][i].parent_id ?? '')
        }}
      />
      <div className="pr-tools">
        {parents && (
          <Select label="Pertenece a" options={parents} value={parent} empty="Selecciona grupo" onChange={set} />
        )}
        <input
          aria-label="Código"
          placeholder="Código"
          value={row.code ?? ''}
          onChange={(e) => pick({ ...row, code: e.target.value })}
        />
        <input placeholder="Nombre" value={row.name} onChange={(e) => pick({ ...row, name: e.target.value })} />
      </div>
      {notice}
      <footer>
        <ActionButton action="create" onClick={clear}>Nuevo</ActionButton>
        <ActionButton action="delete"
          disabled={busy || !del || !row.id}
          onClick={() =>
            confirm('¿Eliminar ' + row.name + '?') &&
            run(async () => {
              await apiDelete(url + '?parent=' + encodeURIComponent(row.parent_id ?? ''))
              await refresh()
              clear()
            })
          }
        >
          Eliminar
        </ActionButton>
        <ActionButton action="save"
          className="primary"
          disabled={busy || !(row.id ? edit : add) || !row.name.trim()}
          onClick={() =>
            run(async () => {
              await (row.id ? apiPut : apiPost)(url, {
                name: row.name,
                code: row.code ?? '',
                parent,
                previous: row.parent_id ?? '',
              })
              await refresh()
              clear()
            })
          }
        >
          {row.id ? 'Guardar' : 'Crear'}
        </ActionButton>
      </footer>
    </Modal>
  )
}
type Result = { headers: string[]; rows: Cell[][]; title: string }
export function Reports({ ids, close }: { ids: number[]; close: () => void }) {
  const [prompt, set] = useState(''),
    [result, show] = useState<Result>(),
    { busy, run, notice } = useTask()
  return (
    <Modal title={'Listados · ' + (ids.length ? ids.length + ' seleccionados' : 'Todo el catálogo')} close={close}>
      <div className="pr-tools">
        <input
          type="search"
          placeholder="Describe el listado que necesitas…"
          value={prompt}
          disabled={busy}
          onChange={(e) => {
            set(e.target.value)
            show(undefined)
          }}
        />
        <ActionButton action="list"
          className="primary"
          disabled={!prompt.trim() || busy}
          onClick={() => run(async () => show(await apiPut<Result>(base + 'reports/preview', { prompt, ids })))}
        >
          Generar listado
        </ActionButton>
      </div>
      {notice}
      {result && (
        <>
          <h4>{result.title}</h4>
          <Grid heads={result.headers} rows={result.rows} />
          <footer>
            {['xlsx', 'pdf', 'print'].map((a, i) => (
              <ActionButton action={i===0?'excel':i===1?'pdf':'print'}
                key={a}
                disabled={busy}
                onClick={() => {
                  if (a !== 'print' || confirm('¿Imprimir listado?'))
                    void run(async () => {
                      await apiPut(base + 'reports/' + a, { prompt, ids, preview: result })
                    })
                }}
              >
                {['Excel', 'PDF', 'Imprimir'][i]}
              </ActionButton>
            ))}
          </footer>
        </>
      )}
    </Modal>
  )
}
