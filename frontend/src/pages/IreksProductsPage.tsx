import { ActionButton } from '../components/AppButton'
import { AppSwitch } from '../components/AppSwitch'
import { useRef, useState } from 'react'
import {
  Tags,
  ClipboardList,
  ArrowDownToLine,
  ArrowUpFromLine,
  Warehouse,
  ArrowLeftRight,
  ShoppingCart,
  Apple,
  Files,
  Users,
  Boxes,
  PackageCheck,
  Plus,
  Trash2,
  Fingerprint,
  List,
  Network,
  Package,
  Truck,
  RefreshCw,
  Maximize2,
  Minimize2,
  Check,
} from 'lucide-react'
import { useAsyncResource } from '../features/useAsyncResource'
import { apiPatch, apiPost, apiDelete, apiPut } from '../api/http'
import { Select, Modal } from './productUi'
import {
  type Product,
  type Ref,
  type Option,
  type Catalogs,
  loadProducts,
  base,
  ireks,
  fmt,
  norm,
  useRights,
  errorText,
} from './productData'
import { ProductTabs } from './ProductTabs'
import { CatalogEditor, Reports } from './ProductTools'
import './Products.css'

const tabIcons = [
  ClipboardList,
  Tags,
  ArrowDownToLine,
  ArrowUpFromLine,
  Warehouse,
  ArrowLeftRight,
  ShoppingCart,
  Apple,
  Files,
  Users,
]
const tabs = [
  'Datos',
  'Tarifa',
  'Entradas',
  'Salidas',
  'Stock',
  'Movimientos',
  'Pedidos',
  'Nutrición',
  'Documentos',
  'Clientes',
]
type Data = Awaited<ReturnType<typeof loadProducts>>
const blank: Product = {
  id: null,
  articulo_id: '',
  almacen_id: '',
  articulo_grupo_id: '',
  articulo_familia_id: '',
  articulo_subfamilia_id: '',
  fabricante_id: '',
  distribuidor_id: '',
  articulo_descripcion: '',
  articulo_referencia: '',
  articulo_referencia_corta: '',
  articulo_envase_id: '',
  articulo_envase_cantidad: 1,
  articulo_envase_peso: 0,
  articulo_envase_unidad_medida: 'kg',
  articulo_envase_peso_total: 0,
  articulo_contenido_unidad: '',
  transporte_pallet_tipo: '',
  transporte_cajas_por_capa: 0,
  transporte_capas_por_pallet: 0,
  transporte_cajas_por_pallet: 0,
  transporte_unidades_por_pallet: 0,
  transporte_kg_por_pallet: 0,
  transporte_observaciones: '',
  categoria: '',
  articulo_status_activo: true,
  articulo_status_en_lista: true,
}
function clean(p: Product) {
  return Object.fromEntries(
    Object.entries(p).filter(
      ([k]) =>
        ![
          'articulo_envase_peso_total',
          'transporte_cajas_por_pallet',
          'transporte_unidades_por_pallet',
          'transporte_kg_por_pallet',
        ].includes(k),
    ),
  )
}
const opts = (names: string[]) => names.map((name) => ({ name, id: name }))
const children = (list: Option[], parent: string) => list.filter((x) => !parent || x.parent_id === parent)
const code = (p: Product) => p.articulo_referencia_corta || p.articulo_referencia
function Field({
  label,
  value,
  save,
  disabled = false,
}: {
  label: string
  value: string | number
  save: (s: string) => void
  disabled?: boolean
}) {
  const numeric = typeof value === 'number',
    text = numeric ? fmt(value) : value
  return (
    <label>
      {label}
      <input
        key={text}
        defaultValue={text}
        disabled={disabled}
        inputMode={numeric ? 'decimal' : 'text'}
        onFocus={(e) => {
          if (numeric) {
            e.target.value = String(value).replace('.', ',')
            e.target.select()
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = text
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          const v = e.target.value.trim()
          if (v === text) return
          if (numeric) {
            const n = Number(v.replace(',', '.'))
            if (!Number.isFinite(n) || n < 0) {
              e.target.value = text
              alert('Introduce una cantidad válida.')
              return
            }
            e.target.value = fmt(n)
            if (n !== value) save(String(n))
          } else save(v)
        }}
      />
    </label>
  )
}
function Form({
  p,
  c,
  refRow,
  change,
  changeRef,
  mode,
  disabled,
}: {
  p: Product
  c: Catalogs
  refRow?: Ref
  change: (v: Partial<Product>) => void
  changeRef?: (r: Ref) => void
  mode: 'head' | 'data' | 'new'
  disabled: boolean
}) {
  const input = (label: string, k: keyof Product) => (
    <Field
      label={label}
      value={p[k] as string | number}
      save={(v) => change({ [k]: typeof p[k] === 'number' ? Number(v) : v })}
    />
  )
  const pick = (label: string, k: keyof Product, options: Option[], reset: Partial<Product> = {}) => (
    <label>
      {label}
      <Select
        label={label}
        value={String(p[k])}
        options={options}
        empty="—"
        onChange={(v) => change({ ...reset, [k]: v })}
      />
    </label>
  )
  const reference: Ref = refRow ?? {
    articulo_id: p.articulo_id,
    distribuidor_id: p.distribuidor_id,
    articulo_referencia_distribuidor: '',
    articulo_descripcion_distribuidor: '',
  }
  const cartons = p.transporte_capas_por_pallet * p.transporte_cajas_por_capa,
    total = p.articulo_envase_cantidad * p.articulo_envase_peso
  return (
    <fieldset disabled={disabled} className="pr-fields">
      {mode !== 'data' && (
        <>
          <div className="pr-fields3">
            {input('Referencia', 'articulo_referencia')}
            {input('Ref. corta', 'articulo_referencia_corta')}
            {input('Descripción del producto', 'articulo_descripcion')}
          </div>
          <div className="pr-fields3">
            {pick('Distribuidor', 'distribuidor_id', c.distribuidores)}
            {mode === 'head' ? (
              <>
                <Field
                  label="Ref. distribuidor"
                  disabled={!p.distribuidor_id}
                  value={reference.articulo_referencia_distribuidor}
                  save={(v) => changeRef?.({ ...reference, articulo_referencia_distribuidor: v })}
                />
                <Field
                  label="Descripción del distribuidor"
                  disabled={!p.distribuidor_id}
                  value={reference.articulo_descripcion_distribuidor}
                  save={(v) => changeRef?.({ ...reference, articulo_descripcion_distribuidor: v })}
                />
              </>
            ) : null}
          </div>
        </>
      )}
      {mode !== 'head' && (
        <>
          <div className="pr-groups">
            <section>
              <h4>
                <Network />
                Clasificación
              </h4>
              <div className="pr-classify">
                {pick('Fabricante', 'fabricante_id', c.fabricantes, {
                  articulo_familia_id: '',
                  articulo_subfamilia_id: '',
                })}
                {pick('Familia', 'articulo_familia_id', children(c.familias, p.fabricante_id), {
                  articulo_subfamilia_id: '',
                })}
                {pick('Subfamilia', 'articulo_subfamilia_id', children(c.subfamilias, p.articulo_familia_id))}
              </div>
            </section>
            <section>
              <h4>
                <PackageCheck />
                Estatus
              </h4>
              <div className="pr-switch">
                {(
                  [
                    ['articulo_status_activo', 'Estado del producto', 'Activo', 'Inactivo'],
                    ['articulo_status_en_lista', 'En lista de pedidos', 'Incluido', 'No incluido'],
                  ] as const
                ).map(([key, label, on, off]) => (
                  <label key={key}>
                    {label}
                    <AppSwitch
                      label={label}
                      checked={p[key]}
                      onChange={() => change({ [key]: !p[key] })}
                      onText={on}
                      offText={off}
                    />
                  </label>
                ))}
                {pick('Categoría', 'categoria', [
                  { id: 'harina', name: 'Harina' },
                  { id: 'liquido', name: 'Líquido' },
                ])}
              </div>
            </section>
          </div>
          <div className="pr-pair">
            <section>
              <h4>
                <Package />
                Presentación
              </h4>
              <div className="pr-grid">
                {pick('Envase', 'articulo_envase_id', c.envases)}
                {input('Contenido', 'articulo_envase_cantidad')}
                {pick(
                  'Unidad contenido',
                  'articulo_contenido_unidad',
                  opts(['BOLSA', 'BOTELLA', 'SACO', 'LATA', 'CUBO', 'UNIDAD']),
                )}
                {input('Peso unidad', 'articulo_envase_peso')}
                {pick('Unidad peso', 'articulo_envase_unidad_medida', opts(['kg', 'g', 'L', 'Unidades']))}
              </div>
              <footer>
                Total presentación{' '}
                <b>
                  {fmt(total)} {p.articulo_envase_unidad_medida}
                </b>
              </footer>
            </section>
            <section>
              <h4>
                <Truck />
                Transporte
              </h4>
              <div className="pr-grid">
                {pick('Palé', 'transporte_pallet_tipo', opts(['EUR', 'Americano', 'Medio pallet', 'Otro']))}
                {input('Envases / capa', 'transporte_cajas_por_capa')}
                {input('Capas', 'transporte_capas_por_pallet')}
                <label>
                  Envases / palé<output>{fmt(cartons)}</output>
                </label>
                {input('Observaciones', 'transporte_observaciones')}
              </div>
              <footer>
                {fmt(cartons * p.articulo_envase_cantidad)} uds. / palé{' '}
                <b>
                  {fmt(cartons * total)} {p.articulo_envase_unidad_medida}
                </b>
              </footer>
            </section>
          </div>
        </>
      )}
    </fieldset>
  )
}

type SalesOrigin={article:string;code:string;year:number;warehouse?:boolean;stockLocation?:string}
export function IreksProductsPage({origin,back}:{origin?:SalesOrigin;back?:()=>void}={}) {
  const [tick, reload] = useState(0)
  const result = useAsyncResource(loadProducts, null, [tick])
  const exact = origin?.article && result.data?.items.find(x=>x.articulo_id===origin.article)
  const byCode = origin?.code ? result.data?.items.filter(x=>[x.articulo_referencia,x.articulo_referencia_corta].includes(origin.code)) : []
  const match = exact || (byCode?.length===1 ? byCode[0] : undefined)
  return (
    <div className="pr ui-grid">
      {back && (!result.data || !match) && <ActionButton action="back" customIcon onClick={back}>← Volver a {origin?.warehouse?'Almacén':'Ventas'}</ActionButton>}
      {result.error ? (
        <p role="alert">
          {errorText(Error(result.error))}
          <ActionButton action="refresh" onClick={() => reload(tick + 1)}>Reintentar</ActionButton>
        </p>
      ) : result.data ? (
        origin && !match ? <p role="alert">No hay una ficha única para {origin.code || origin.article}.</p> :
        <Desk initial={result.data} start={match} back={back} warehouse={origin?.warehouse} stockLocation={origin?.stockLocation} salesYear={origin?.year} />
      ) : (
        <p>Cargando catálogo…</p>
      )}
    </div>
  )
}

function Desk({ initial,start,back,salesYear,warehouse,stockLocation }: { warehouse?:boolean;stockLocation?:string;initial: Data;start?:Product;back?:()=>void;salesYear?:number }) {
  const { add, edit, del } = useRights()
  const [data, set] = useState(initial),
    [id, pick] = useState<number | null>(start?.id??null),
    [q, search] = useState(''),
    [active, status] = useState(start?'Todos':'Activos'),
    [m, maker] = useState(''),
    [f, family] = useState(''),
    [s, sub] = useState(''),
    [checked, check] = useState<number[]>([]),
    [tab, select] = useState(start?(warehouse?4:9):0),
    [wide, expand] = useState(false),
    [modal, open] = useState(''),
    [draft, create] = useState(blank),
    [sort, order] = useState(1),
    [message, say] = useState(''),
    [busy, lock] = useState(false),
    [saving, count] = useState(0),
    [failed, fail] = useState('')
  // Keep the confirmed value for each switch until its last queued save completes.
  const switches = useRef(new Map<string, { confirmed: boolean; pending: number }>())
  const queue = useRef(Promise.resolve())
  const c = data.catalogs
  const rows = data.items.filter(
    (a) =>
      (!m || a.fabricante_id === m) &&
      (!f || a.articulo_familia_id === f) &&
      (!s || a.articulo_subfamilia_id === s) &&
      (active === 'Todos' || a.articulo_status_activo === (active === 'Activos')) &&
      norm([a.articulo_descripcion, a.articulo_referencia, a.articulo_referencia_corta].join(' ')).includes(
        norm(q.trim()),
      ),
  )
  const val = (x: Product) =>
    Math.abs(sort) === 1
      ? code(x)
      : Math.abs(sort) === 2
        ? x.articulo_descripcion
        : String(checked.includes(x.id!))
  rows.sort((a, b) => Math.sign(sort) * val(a).localeCompare(val(b), 'es', { numeric: true }))
  const p = rows.find((x) => x.id === id) ?? rows[0]
  const refRow =
    p && data.refs.find((x) => x.articulo_id === p.articulo_id && x.distribuidor_id === p.distribuidor_id)
  function save(fn: () => Promise<unknown>) {
    count((n) => n + 1)
    queue.current = queue.current
      .then(fn)
      .then(() => {})
      .catch((e) => fail(errorText(e)))
      .finally(() => count((n) => n - 1))
  }
  function change(v: Partial<Product>) {
    if (v.articulo_status_activo !== undefined) {
      pick(p.id)
      status('Todos')
    }
    const next = { ...p, ...v }
    next.articulo_envase_peso_total = next.articulo_envase_peso * next.articulo_envase_cantidad
    set((d) => ({ ...d, items: d.items.map((x) => (x.id === p.id ? next : x)) }))
    const rowId = p.id,
      payload = {
        ...v,
        articulo_envase_cantidad: next.articulo_envase_cantidad,
        articulo_envase_peso: next.articulo_envase_peso,
        transporte_capas_por_pallet: next.transporte_capas_por_pallet,
        transporte_cajas_por_capa: next.transporte_cajas_por_capa,
        transporte_pallet_tipo: next.transporte_pallet_tipo,
        transporte_observaciones: next.transporte_observaciones,
      }
    const key = (['articulo_status_activo', 'articulo_status_en_lista'] as const).find((k) => v[k] !== undefined)
    const url = ireks + '/' + rowId
    if (!key) return save(() => apiPatch(url, payload))
    const token = rowId + ':' + key
    const state = switches.current.get(token) ?? { confirmed: p[key], pending: 0 }
    state.pending++
    switches.current.set(token, state)
    save(async () => {
      try {
        const result = await apiPatch<Product>(url, payload)
        if (result[key] !== next[key]) throw Error('El servidor no confirmó el cambio de estatus.')
        state.confirmed = result[key]
      } finally {
        if (--state.pending === 0) {
          switches.current.delete(token)
          if (state.confirmed !== next[key]) {
            set((d) => ({
              ...d,
              items: d.items.map((x) => (x.id === rowId ? { ...x, [key]: state.confirmed } : x)),
            }))
          }
        }
      }
    })
  }
  function changeRef(r: Ref) {
    set((d) => ({
      ...d,
      refs: [
        ...d.refs.filter((x) => x.articulo_id !== r.articulo_id || x.distribuidor_id !== r.distribuidor_id),
        r,
      ],
    }))
    save(() => apiPut(base + 'references', r))
  }
  async function run(fn: () => Promise<void>) {
    lock(true)
    say('')
    try {
      await queue.current
      await fn()
    } catch (e) {
      say(errorText(e))
    } finally {
      lock(false)
    }
  }
  async function refresh() {
    const next = await loadProducts()
    set(next)
    fail('')
    check((ids) => ids.filter((i) => next.items.some((x) => x.id === i)))
  }
  function reset() {
    maker('')
    family('')
    sub('')
    search('')
    status('Todos')
  }
  const close = () => {
    open('')
    say('')
  }
  const all = !!rows.length && rows.every((a) => checked.includes(a.id!))
  const activeId = p?.id
  const [attachments, attach] = useState<Record<string, string>>({})
  const buttons = [
    ['Nuevo', Plus, add],
    ['Eliminar', Trash2, del && !!p],
    ['Listados', List, edit],
    ['Clasificación', Network, true],
    ['Envases', Package, true],
  ] as const
  return (
    <>
      <div className="pr-actions ui-toolbar">
        {back && <ActionButton action="back" customIcon className="pr-edit" disabled={busy||!!saving} onClick={back}>← Volver a {warehouse?'Almacén':'Ventas'}</ActionButton>}
        {buttons.map(([label, Icon, allowed]) => (
          <ActionButton action={label==='Nuevo'?'create':label==='Eliminar'?'delete':label==='Listados'?'list':label==='Clasificación'?'classification':'product'} customIcon
            key={label}
            data-action={label === 'Nuevo' ? 'create' : label === 'Eliminar' ? 'delete' : 'open'}
            disabled={!allowed || busy || saving > 0}
            onClick={() => {
              if (label === 'Nuevo') create(blank)
              if (label === 'Eliminar') {
                if (confirm('¿Eliminar ' + p.articulo_descripcion + '?'))
                  void run(async () => {
                    await apiDelete(ireks + '/' + p.id)
                    await refresh()
                  })
                return
              }
              open(label)
            }}
          >
            <Icon />
            {label}
          </ActionButton>
        ))}
        <ActionButton action="refresh" customIcon data-action="refresh" aria-label="Actualizar catálogo" disabled={busy || !!saving} onClick={() => void run(refresh)}>
          <RefreshCw />
        </ActionButton>
      </div>
      {(message || failed) && !modal && (
        <div role="alert">
          {failed ? 'Error de guardado. Actualiza para recuperar los datos guardados. ' + failed : message}
        </div>
      )}
      <div className={'pr-desk' + (wide && p ? ' expanded' : '')}>
        <aside className="pr-box">
          <h3 className="ui-head" aria-label="Productos IREKS">
            <Boxes />
            CATÁLOGO DE PRODUCTOS <small>{rows.length}</small>
          </h3>
          <div className="pr-filter">
            <input
              type="search"
              aria-label="Buscar producto"
              placeholder="Buscar producto por referencia o nombre"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
            <Select
              label="Fabricante"
              value={m}
              options={c.fabricantes}
              empty="Fabricante"
              onChange={(v) => {
                maker(v)
                family('')
                sub('')
              }}
            />
            <Select
              label="Estado"
              value={active}
              options={opts(['Activos', 'Inactivos', 'Todos'])}
              onChange={status}
            />
            <Select
              label="Familia"
              value={f}
              empty="Familia"
              options={children(c.familias, m)}
              onChange={(v) => {
                family(v)
                sub('')
              }}
            />
            <Select
              label="Subfamilia"
              value={s}
              empty="Subfamilia"
              options={children(c.subfamilias, f)}
              onChange={sub}
            />
          </div>
          <div className="pr-list">
            <table>
              <thead>
                <tr>
                  {['Ref.', 'Nombre', 'Sel.'].map((x, i) => (
                    <th key={x}>
                      <button onClick={() => order(sort === i + 1 ? -sort : i + 1)}>
                        {x}
                        {Math.abs(sort) === i + 1 ? (sort > 0 ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} ref={start===x && x===p ? el=>el?.scrollIntoView?.({block:"nearest"}) : undefined} className={x === p ? 'current' : ''} onClick={() => pick(x.id)}>
                    <td>{code(x)}</td>
                    <td>
                      <button onClick={() => pick(x.id)}>{x.articulo_descripcion}</button>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        aria-label={'Seleccionar ' + x.articulo_descripcion}
                        type="checkbox"
                        checked={checked.includes(x.id!)}
                        onChange={(e) =>
                          check(e.target.checked ? [...checked, x.id!] : checked.filter((k) => k !== x.id))
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer>
            <label>
              <input
                type="checkbox"
                checked={all}
                onChange={() =>
                  check(
                    all
                      ? checked.filter((k) => !rows.some((a) => a.id === k))
                      : [...new Set([...checked, ...rows.map((x) => x.id!)])],
                  )
                }
              />
              Visibles
            </label>
            <span>{checked.length} seleccionados</span>
            <ActionButton action="reset"
              onClick={() => {
                check([])
                reset()
              }}
            >
              Limpiar
            </ActionButton>
          </footer>
        </aside>
        {!p ? (
          <div className="pr-box">Sin productos para estos filtros.</div>
        ) : (
          <div className="pr-right">
            <section className="pr-box pr-detail">
              <h3 className="ui-head" data-tone="detail" aria-label="Detalle del producto">
                <PackageCheck />
                DETALLE DEL PRODUCTO{' '}
                <ActionButton action="id" customIcon className="pr-id" disabled={busy || !!saving} onClick={() => open('ID')}>
                  <Fingerprint />
                  ID
                </ActionButton>
                <small>
                  {!edit
                    ? 'Solo lectura'
                    : failed
                      ? 'Error de guardado'
                      : saving
                        ? 'Guardando…'
                        : '✓ Autoguardado'}
                </small>
              </h3>
              <Form
                key={activeId}
                p={p}
                c={c}
                mode="head"
                change={change}
                refRow={refRow}
                changeRef={changeRef}
                disabled={!edit || busy || !!failed}
              />
            </section>
            <section className="pr-box pr-bottom">
              <h3 className="ui-head" data-tone="classification">
                <Package />
                {code(p)} · {p.articulo_descripcion}
                <ActionButton action="expand" aria-pressed={wide} customIcon onClick={() => expand(!wide)}>
                  {wide ? <Minimize2 /> : <Maximize2 />}
                  {wide ? 'Restaurar' : 'Ampliar'}
                </ActionButton>
              </h3>
              <div className="pr-tabs ui-tabs">
                {tabs.map((x, i) => {
                  const Icon = tabIcons[i]
                  return (
                    <button key={x} aria-pressed={tab === i} onClick={() => select(i)}>
                      <Icon />
                      {x}
                    </button>
                  )
                })}
              </div>
              {tab === 0 ? (
                <Form
                  key={activeId}
                  p={p}
                  c={c}
                  mode="data"
                  change={change}
                  disabled={!edit || busy || !!failed}
                />
              ) : (
                <ProductTabs
                  salesYear={salesYear} stockLocation={stockLocation}
                  key={activeId + '-' + tab}
                  p={p}
                  tab={tab}
                  save={save}
                  waitForSaves={()=>queue.current}
                  blocked={busy || !!failed}
                  attachments={attachments}
                  attach={attach}
                />
              )}
            </section>
          </div>
        )}
      </div>
      {modal === 'Nuevo' && (
        <Modal title="Nuevo producto" close={close}>
          <Form p={draft} c={c} mode="new" change={(v) => create((x) => ({ ...x, ...v }))} disabled={busy} />
          <footer>
            <ActionButton action="close" onClick={close}>Cancelar</ActionButton>
            <ActionButton action="create" customIcon
              className="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!draft.articulo_descripcion.trim() || !draft.articulo_referencia.trim())
                    throw Error('Indica referencia y descripción.')
                  const added = await apiPost<Product>(ireks, clean(draft))
                  await refresh()
                  reset()
                  pick(added.id)
                  select(0)
                  expand(false)
                  close()
                })
              }
            >
              <Check />
              Crear producto
            </ActionButton>
          </footer>
        </Modal>
      )}
      {modal === 'ID' && p && (
        <Modal title="ID del producto" close={close}>
          <input aria-label="ID del producto" readOnly value={p.articulo_id} />
          <ActionButton action="copy"
            onClick={() =>
              void run(async () => {
                await navigator.clipboard.writeText(p.articulo_id)
                close()
              })
            }
          >
            Copiar
          </ActionButton>
        </Modal>
      )}
      {modal === 'Listados' && <Reports ids={checked} close={close} />}
      {['Clasificación', 'Envases'].includes(modal) && (
        <CatalogEditor key={modal} mode={modal} catalogs={c} close={close} refresh={refresh} />
      )}

      {modal && message && (
        <div role="alert" onClick={() => say('')}>
          {message}
        </div>
      )}
    </>
  )
}
