import { useState } from 'react'
import { apiPost, apiPut, apiDelete } from '../api/http'
import { Grid, Modal, Select, ImportFile } from './productUi'
import {
  base,
  useRights,
  errorText,
  norm,
  type Catalogs,
  type Option,
  type Ref,
  type Cell,
  type loadProducts,
} from './productData'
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
        <button onClick={clear}>Nuevo</button>
        <button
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
        </button>
        <button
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
        </button>
      </footer>
    </Modal>
  )
}
export function References({ data, refresh, close }: Props & { data: Awaited<ReturnType<typeof loadProducts>> }) {
  const blank = {
    articulo_id: '',
    distribuidor_id: '',
    articulo_referencia_distribuidor: '',
    articulo_descripcion_distribuidor: '',
  }
  const [row, set] = useState<Ref>(blank),
    [q, search] = useState(''),
    { busy, notice, run } = useTask(),
    { add, edit, del } = useRights()
  const options = data.items.map((x) => ({
    id: x.articulo_id,
    name: x.articulo_referencia + ' · ' + x.articulo_descripcion,
  }))
  const dist = data.catalogs.distribuidores
  const rows = data.refs
    .map((r) => ({
      r,
      values: [
        options.find((x) => x.id === r.articulo_id)?.name ?? '—',
        dist.find((x) => x.id === r.distribuidor_id)?.name ?? '—',
        r.articulo_referencia_distribuidor,
        r.articulo_descripcion_distribuidor,
      ],
    }))
    .filter((x) => norm(x.values.join(' ')).includes(norm(q)))
  const match = (r: Ref) => r.articulo_id === row.articulo_id && r.distribuidor_id === row.distribuidor_id
  return (
    <Modal title="Referencias de distribuidores" close={close}>
      <div className="pr-tools">
        <input
          type="search"
          placeholder="Buscar producto o distribuidor"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        {add && edit && <ImportFile kind="referencias" refresh={refresh} />}
      </div>
      <Grid
        heads={['Producto', 'Distribuidor', 'Referencia', 'Descripción']}
        rows={rows.map((x) => x.values)}
        selected={rows.findIndex((x) => match(x.r))}
        choose={(i) => set(rows[i].r)}
      />
      <div className="pr-grid">
        <Select
          label="Producto"
          value={row.articulo_id}
          options={options}
          empty="Producto"
          onChange={(v) => set({ ...row, articulo_id: v })}
        />
        <Select
          label="Distribuidor"
          value={row.distribuidor_id}
          options={dist}
          empty="Distribuidor"
          onChange={(v) => set({ ...row, distribuidor_id: v })}
        />
        <input
          placeholder="Referencia"
          value={row.articulo_referencia_distribuidor}
          onChange={(e) => set({ ...row, articulo_referencia_distribuidor: e.target.value })}
        />
        <input
          placeholder="Descripción"
          value={row.articulo_descripcion_distribuidor}
          onChange={(e) => set({ ...row, articulo_descripcion_distribuidor: e.target.value })}
        />
      </div>
      {notice}
      <footer>
        <button onClick={() => set(blank)}>Nueva</button>
        <button
          disabled={!del || busy || !data.refs.some(match)}
          onClick={() =>
            confirm('¿Eliminar la referencia?') &&
            run(async () => {
              await apiDelete(
                base +
                  'references/' +
                  encodeURIComponent(row.articulo_id) +
                  '/' +
                  encodeURIComponent(row.distribuidor_id),
              )
              await refresh()
              set(blank)
            })
          }
        >
          Eliminar
        </button>
        <button
          className="primary"
          disabled={!edit || busy || !row.articulo_id || !row.distribuidor_id}
          onClick={() =>
            run(async () => {
              await apiPut(base + 'references', row)
              await refresh()
              set(blank)
            })
          }
        >
          Guardar referencia
        </button>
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
        <button
          className="primary"
          disabled={!prompt.trim() || busy}
          onClick={() => run(async () => show(await apiPut<Result>(base + 'reports/preview', { prompt, ids })))}
        >
          Generar listado
        </button>
      </div>
      {notice}
      {result && (
        <>
          <h4>{result.title}</h4>
          <Grid heads={result.headers} rows={result.rows} />
          <footer>
            {['xlsx', 'pdf', 'print'].map((a, i) => (
              <button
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
              </button>
            ))}
          </footer>
        </>
      )}
    </Modal>
  )
}
