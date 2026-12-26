import { Download, Eye, LayoutTemplate, Paperclip, SlidersHorizontal } from 'lucide-react'
import './FormulaPdf.css'
import { useState, useEffect } from 'react'
import { apiGet, apiPut, apiDelete } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import { ActionButton as B } from '../components/AppButton'
import { url, type Ingredient, type Line } from './formulaDraft'
type Run = { run: (f: () => Promise<void>) => Promise<void> }
export function Files({
  pdfOnly = false,
  filename,
  pictures,
  id,
  stamp,
  run,
  reload,
}: Run & {
  pdfOnly?: boolean
  filename?: string
  pictures: boolean
  id: number
  stamp: string | null
  reload: () => Promise<void>
}) {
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
  const [preview, show] = useState(false),
    [wide, expand] = useState(false),
    [photo, choose] = useState(-1)
  const gallery = useAsyncResource(
    () => (pictures ? Promise.resolve([]) : apiGet<{ main: boolean }[]>(url + 'gallery/' + id)),
    [],
    [id, pictures],
  )
  const [layout, L] = useState(pdfOnly ? 'simple' : 'minimal'),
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
  const settings = { ...options, layout, photo, ids }
  function outlook() {
    run(async () => {
      if (!confirm('¿Preparar un borrador de Outlook con la fórmula y las fichas seleccionadas?')) return
      await apiPut(url + 'pdf/' + id, { ...settings, mail, message })
      alert('Borrador preparado')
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
  const design = (
    <>
      {' '}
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
      <select aria-label="Diseño del PDF" value={layout} onChange={(e) => L(e.target.value)}>
        <option value="minimal">Mínimo</option>
        <option value="simple">Simple</option>
        <option value="extended">Extendido</option>
        <option value="original">Original</option>
      </select>
    </>
  )
  const switches = (
    <>
      {' '}
      {(Object.keys(options) as (keyof typeof options)[]).map((k) => (
        <label key={k}>
          <input
            type="checkbox"
            role="switch"
            checked={options[k]}
            onChange={() => O({ ...options, [k]: !options[k] })}
          />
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
    </>
  )
  const attachments = (
    <div className="fe-list">
      {list.loading
        ? 'Cargando fichas…'
        : list.data.length === 0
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
  )

  if ((pdfOnly || preview) && edit) {
    const request = JSON.stringify({ ...settings, mail: '', message: '' })
    const content = (
      <>
        <div className={'fp-grid' + (wide ? ' fp-wide' : '')}>
          <aside hidden={wide}>
            <section>
              <header>
                <LayoutTemplate />
                Diseño
              </header>
              <div className="fp-options">
                {design}
                {gallery.error}
              </div>
            </section>
            <section>
              <header>
                <SlidersHorizontal />
                Contenido
              </header>
              <div className="fp-options">{switches}</div>
            </section>
            <section>
              <header>
                <Paperclip />
                Fichas técnicas ({ids.length})
              </header>
              {list.error || attachments}
            </section>
          </aside>
          <section>
            <header>
              <Eye />
              Vista previa
              <B action="expand" aria-pressed={wide} onClick={() => expand(!wide)}>
                {wide ? 'Ver opciones' : 'Ampliar'}
              </B>
            </header>
            <PdfPreview
              key={id + request}
              id={id}
              request={request}
              filename={filename || 'Formula-' + id}
              reset={() => {
                L(pdfOnly ? 'simple' : 'minimal')
                choose(-1)
                D([])
                O({ dreidoppel: false, cost: false, nutrition: false, percent: true, images: true })
              }}
            />
          </section>
        </div>
      </>
    )
    return pdfOnly ? (
      content
    ) : (
      <div className="fe-shade">
        <div role="dialog" className="fe-box fp-dialog">
          <div className="fe-tools">
            <strong>Generar PDF</strong>
            <B
              action="close"
              onClick={() => {
                show(false)
                expand(false)
              }}
            >
              Cerrar vista previa
            </B>
          </div>
          {content}
        </div>
      </div>
    )
  }
  return (
    <>
      {list.error}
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
            {design}
            {switches}
            <B action="pdf" disabled={!edit} onClick={() => show(true)}>
              Vista previa PDF
            </B>
          </div>
          <strong>Fichas técnicas para adjuntar</strong>
          {attachments}{' '}
          {!pdfOnly && (
            <div className="fe-tools">
              <input placeholder="Destinatarios separados por ;" value={mail} onChange={(e) => M(e.target.value)} />
              <input placeholder="Mensaje" value={message} onChange={(e) => F(e.target.value)} />
              <B action="mail" disabled={!edit || !mail.trim()} onClick={outlook}>
                Borrador Outlook
              </B>
            </div>
          )}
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

function PdfPreview({
  id,
  request,
  filename,
  reset,
}: {
  id: number
  request: string
  filename: string
  reset: () => void
}) {
  const [href, setHref] = useState(''),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true,
      objectUrl = ''
    const timer = setTimeout(async () => {
      try {
        const data = await apiPut<string>(url + 'pdf/' + id, JSON.parse(request))
        if (!active) return
        objectUrl = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'application/pdf' }),
        )
        setHref(objectUrl)
      } catch (e) {
        if (active) fail(e instanceof Error ? e.message : 'No se pudo generar el PDF')
      }
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [request, id, attempt])
  const name = filename.replace(/[<>:"/\\|?*]/g, '-').slice(0, 150) + '.pdf'
  return (
    <>
      {href ? (
        <iframe title="Vista previa PDF" src={href + '#view=Fit&navpanes=0'} />
      ) : (
        <div className="fp-status" role="status">
          {error || 'Generando vista previa…'}
          {error && (
            <B
              action="refresh"
              onClick={() => {
                fail('')
                retry(attempt + 1)
              }}
            >
              Reintentar
            </B>
          )}
        </div>
      )}
      <footer>
        <span title={name}>{name}</span>
        <B action="refresh" onClick={reset}>
          Restablecer
        </B>
        <a aria-disabled={!href} href={href || undefined} download={name}>
          <Download />
          Guardar PDF
        </a>
      </footer>
    </>
  )
}
