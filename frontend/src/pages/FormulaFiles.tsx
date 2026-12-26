import { useState, useEffect } from 'react'
import { apiGet, apiPut, apiDelete } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import { ActionButton as B } from '../components/AppButton'
import { blank, ingredient, processLine, url, fmt, type Draft, type Ingredient, type Line } from './formulaDraft'
type Run = { run: (f: () => Promise<void>) => Promise<void> }
export function Files({
  pictures,
  id,
  stamp,
  run,
  reload,
}: Run & { pictures: boolean; id: number; stamp: string | null; reload: () => Promise<void> }) {
  const edit = useCan()('recipes', 4)
  const path = url + (pictures ? 'gallery/' : 'docs/') + id
  const list = useAsyncResource(
    () =>
      apiGet<
        {
          image: string
          main: boolean
          name: string
          product: string
          status: string
          id: string
          available: boolean
        }[]
      >(path),
    [],
    [path],
  )
  const [preview, show] = useState(''),
    [photo, choose] = useState(-1)
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview)
    },
    [preview],
  )
  const gallery = useAsyncResource(
    () => (pictures ? Promise.resolve([]) : apiGet<{ main: boolean }[]>(url + 'gallery/' + id)),
    [],
    [id, pictures],
  )
  const [layout, L] = useState('minimal'),
    [ids, D] = useState<string[]>([]),
    [mail, M] = useState(''),
    [message, F] = useState('')
  const [options, O] = useState({ dreidoppel: false, cost: false, nutrition: false, percent: true, images: true })
  const update = async (index: number, content?: string, remove = false) => {
    await apiPut(path, { index, stamp, content, remove })
    await reload()
    list.reload()
  }
  const add = (index: number, file?: File) => {
    if (file)
      run(async () => {
        if (file.size > 10485760) throw Error('Máximo 10 MB')
        const data = await new Promise<string>((ok, fail) => {
          const reader = new FileReader()
          reader.onload = () => ok(String(reader.result).split(',')[1])
          reader.onerror = fail
          reader.readAsDataURL(file)
        })
        await update(index, data)
      })
  }
  function pdf(draft = false) {
    run(async () => {
      if (draft && !confirm('¿Preparar un borrador de Outlook con la fórmula y las fichas seleccionadas?')) return
      const data = await apiPut<string>(url + 'pdf/' + id, {
        ...options,
        layout,
        photo,
        ids,
        mail: draft ? mail : '',
        message,
      })
      if (draft) {
        alert('Borrador preparado')
        return
      }
      const href = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'application/pdf' }),
      )
      show(href)
    })
  }
  const upload = (i: number) => (
    <label className="formula-origin">
      {i < 0 ? '+ Añadir imagen' : 'Sustituir'}
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        disabled={!edit}
        onChange={(e) => {
          add(i, e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </label>
  )
  return (
    <>
      {list.error}
      {preview && (
        <div className="fe-shade">
          <div className="fe-box" style={{ width: '88vw', height: '90vh' }}>
            <div className="fe-tools">
              <a download={'Formula-' + id + '.pdf'} href={preview}>
                Descargar PDF
              </a>
              <B action="close" onClick={() => show('')}>
                Cerrar vista previa
              </B>
            </div>
            <iframe style={{ flex: 1 }} title="Vista previa PDF" src={preview} />
          </div>
        </div>
      )}
      {pictures ? (
        <>
          {upload(-1)}
          <div className="fe-list">
            {list.data.map((x, i) => (
              <div className="fe-tools" key={i}>
                <img alt={'Imagen ' + (i + 1)} width="155" src={'data:image/png;base64,' + x.image} />
                <button disabled={x.main || !edit} onClick={() => run(() => update(i))}>
                  {x.main ? '★ Principal' : 'Marcar principal'}
                </button>
                {upload(i)}
                <B
                  action="delete"
                  disabled={!edit}
                  onClick={() => confirm('¿Quitar imagen?') && run(() => update(i, undefined, true))}
                >
                  Quitar
                </B>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="fe-tools">
            {layout === 'original' && gallery.data.length > 0 && (
              <select aria-label="Imagen PDF" value={photo} onChange={(e) => choose(+e.target.value)}>
                <option value={-1}>Principal</option>
                {gallery.data.map((_, i) => (
                  <option key={i} value={i}>
                    Imagen {i + 1}
                  </option>
                ))}
              </select>
            )}
            <select value={layout} onChange={(e) => L(e.target.value)}>
              <option value="minimal">Mínimo</option>
              <option value="simple">Simple</option>
              <option value="extended">Extendido</option>
              <option value="original">Original</option>
            </select>
            {(Object.keys(options) as (keyof typeof options)[]).map((k) => (
              <label key={k}>
                <input type="checkbox" checked={options[k]} onChange={() => O({ ...options, [k]: !options[k] })} />
                {
                  {
                    dreidoppel: 'Dreidoppel',
                    cost: 'Escandallo',
                    nutrition: 'Nutrición',
                    percent: '% panadero',
                    images: 'Imágenes',
                  }[k]
                }
              </label>
            ))}
            <B action="pdf" disabled={!edit} onClick={() => pdf()}>
              Vista previa PDF
            </B>
          </div>
          <strong>Fichas técnicas para adjuntar</strong>
          <div className="fe-list">
            {list.data.length === 0
              ? 'Sin fichas disponibles'
              : list.data.map((x, i) => (
                  <div key={i}>
                    <label>
                      <input
                        type="checkbox"
                        disabled={!x.available}
                        checked={ids.includes(x.id)}
                        onChange={(e) => D(e.target.checked ? [...ids, x.id] : ids.filter((v) => v !== x.id))}
                      />
                      {x.product} · {x.name || x.status}
                    </label>
                  </div>
                ))}
          </div>
          <div className="fe-tools">
            <input placeholder="Destinatarios separados por ;" value={mail} onChange={(e) => M(e.target.value)} />
            <input placeholder="Mensaje" value={message} onChange={(e) => F(e.target.value)} />
            <B action="mail" disabled={!edit || !mail.trim()} onClick={() => pdf(true)}>
              Borrador Outlook
            </B>
          </div>
        </>
      )}
    </>
  )
}
type Hit = { id: string; name: string; page: number }
type Doc = {
  recipe_name: string
  process_text: string
  number_of_pieces: number
  warnings: string[]
  lines: {
    source_name: string
    quantity_g: number
    process_name: string
    source_process: string
    matched_ingredient?: Ingredient
  }[]
}
export function Import({ run, start }: Run & { start: (x: Draft) => void }) {
  const [q, Q] = useState(''),
    [hits, H] = useState<Hit[]>([]),
    [doc, D] = useState<Doc>(),
    [fix, F] = useState(-1),
    [term, T] = useState('')
  const choices = useAsyncResource(
    () => (fix < 0 ? Promise.resolve([]) : apiGet<Ingredient[]>(url + 'ingredients', { q: term })),
    [],
    [fix, term],
  )
  return (
    <>
      <div className="fe-tools">
        <input
          placeholder="Buscar en documentos"
          value={q}
          onChange={(e) => {
            Q(e.target.value)
            H([])
            D(undefined)
            F(-1)
          }}
        />
        <B
          action="search"

          onClick={() => run(async () => H(await apiGet(url + 'library', { q })))}
        >
          Buscar
        </B>
      </div>
      {!doc ? (
        <div className="fe-list">
          {hits.map((h, i) => (
            <button
              key={i}
              onClick={() => run(async () => D(await apiGet(url + 'library', { q, doc: h.id, page: h.page })))}
            >
              {h.name} · pág. {h.page}
            </button>
          ))}
        </div>
      ) : fix >= 0 ? (
        <>
          <input value={term} onChange={(e) => T(e.target.value)} />
          <div className="fe-list">
            {choices.error}
            {choices.data.map((x) => (
              <button
                key={x.tipo_origen + x.ingrediente_id}
                onClick={() => {
                  D({ ...doc, lines: doc.lines.map((a, i) => (i === fix ? { ...a, matched_ingredient: x } : a)) })
                  F(-1)
                }}
              >
                {x.nombre}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <strong>{doc.recipe_name}</strong>
          <div className="fe-list">
            {doc.warnings.join(' · ')}
            {doc.lines.map((l, i) => (
              <button
                key={i}
                disabled={!!l.source_process}
                onClick={() => {
                  F(i)
                  T(l.source_name)
                }}
              >
                {l.source_name} · {fmt(l.quantity_g)} g →{' '}
                {l.source_process || l.matched_ingredient?.nombre || 'Asignar ingrediente'}
              </button>
            ))}
            <p>{doc.process_text}</p>
          </div>
          <B
            action="import"
            disabled={!doc.lines.length || doc.lines.some((x) => !x.source_process && !x.matched_ingredient)}
            onClick={() => {
              const d = blank()
              start({
                ...d,
                receta: {
                  ...d.receta,
                  nombre: doc.recipe_name,
                  proceso: doc.process_text,
                  numero_piezas: doc.number_of_pieces,
                },
                order: [...new Set(doc.lines.map((x) => x.process_name))],
                lineas: doc.lines.map((x) =>
                  x.source_process
                    ? processLine(x.source_process, x.process_name, x.quantity_g)
                    : ingredient(x.matched_ingredient!, x.process_name, x.quantity_g),
                ),
              })
            }}
          >
            Preparar borrador
          </B>
        </>
      )}
    </>
  )
}
export function Promos({ customer, lines, run }: Run & { customer: string; lines: Line[] }) {
  const can = useCan(),
    path = url + 'promotions'
  const initial = {
    producto_ireks_id: 0,
    unidades_compra: 1,
    unidades_sin_cargo: 1,
    fecha_desde: '',
    fecha_hasta: '',
    activa: true,
    observaciones: '',
    promotion_id: 0,
  }
  const [v, V] = useState(initial)
  const list = useAsyncResource(
    () => apiGet<{ promotion: typeof initial & { id: number } }[]>(path, { customer }),
    [],
    [customer],
  )
  const items = useAsyncResource(() => apiGet<Ingredient[]>(url + 'ingredients', { q: '' }), [], [])
  const products = new Map(
    lines.filter((x) => x.tipo_origen === 'ireks').map((x) => [x.ingrediente_id, x.nombre_mostrado]),
  )
  items.data.filter((x) => x.tipo_origen === 'ireks').forEach((x) => products.set(x.ingrediente_id, x.nombre))
  return (
    <>
      <div className="fe-list">
        {list.error || items.error}
        {list.data.map(({ promotion: a }) => (
          <div className="fe-tools" key={a.id}>
            <button
              onClick={() =>
                V({
                  ...initial,
                  producto_ireks_id: a.producto_ireks_id,
                  promotion_id: a.id,
                  unidades_compra: a.unidades_compra,
                  unidades_sin_cargo: a.unidades_sin_cargo,
                  fecha_desde: a.fecha_desde || '',
                  fecha_hasta: a.fecha_hasta || '',
                  activa: a.activa,
                  observaciones: a.observaciones,
                })
              }
            >
              {products.get(a.producto_ireks_id)} · {a.unidades_compra} + {a.unidades_sin_cargo}
            </button>
            <B
              action="delete"
              disabled={!can('recipes', 8)}
              onClick={() =>
                confirm('¿Eliminar promoción del cliente?') &&
                run(async () => {
                  await apiDelete(path + '/' + a.id)
                  V(initial)
                  list.reload()
                })
              }
            >
              Eliminar
            </B>
          </div>
        ))}
      </div>
      <select value={v.producto_ireks_id} onChange={(e) => V({ ...v, producto_ireks_id: +e.target.value })}>
        <option value="0">Producto IREKS</option>
        {Array.from(products, ([id, n]) => (
          <option key={id} value={id}>
            {n}
          </option>
        ))}
      </select>
      <div className="fe-tools">
        {(['unidades_compra', 'unidades_sin_cargo', 'fecha_desde', 'fecha_hasta', 'observaciones'] as const).map(
          (k, i) => (
            <label key={k}>
              {['Compra', 'Sin cargo', 'Desde', 'Hasta', 'Notas'][i]}
              <input
                type={i < 2 ? 'number' : i < 4 ? 'date' : 'text'}
                value={v[k]}
                onChange={(e) => V({ ...v, [k]: i < 2 ? +e.target.value : e.target.value })}
              />
            </label>
          ),
        )}
      </div>
      <div className="fe-tools">
        <label>
          <input type="checkbox" checked={v.activa} onChange={() => V({ ...v, activa: !v.activa })} />
          Activa
        </label>
        <B
          action="save"
          disabled={!can('recipes', 4) || !v.producto_ireks_id}
          onClick={() =>
            run(async () => {
              await apiPut(path, { ...v, promotion_id: v.promotion_id || null, cliente_id: customer })
              V(initial)
              list.reload()
            })
          }
        >
          Guardar promoción
        </B>
        <button onClick={() => V(initial)}>Nueva</button>
      </div>
    </>
  )
}
