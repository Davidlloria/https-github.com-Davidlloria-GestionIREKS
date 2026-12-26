import { base as products } from './productData'
import { listContacts } from '../api/contacts'
import { Download, Eye, LayoutTemplate, Paperclip, SlidersHorizontal } from 'lucide-react'
import './FormulaPdf.css'
import { useState, useEffect } from 'react'
import { apiGet, apiPut, apiDelete } from '../api/http'
import { useAsyncResource } from '../features/useAsyncResource'
import { useCan } from '../session'
import { ActionButton as B } from '../components/AppButton'
import { url, type Ingredient, type Line } from './formulaDraft'
type Reviewed = { data: string; signature: string }
type Run = { run: (f: () => Promise<void>) => Promise<void> }
export function Files({
  pdfOnly = false,
  filename,
  customer,
  selectedIds,
  selectIds,
  pictures,
  id,
  stamp,
  run,
  reload,
}: Run & {
  pdfOnly?: boolean
  filename?: string
  customer: string | null
  selectedIds?: string[]
  selectIds: (ids: string[]) => void
  pictures: boolean
  id: number
  stamp: string | null
  reload: () => Promise<void>
}) {
  const can = useCan(),
    edit = can('recipes', 4)
  const [sheetError, report] = useState('')
  async function openSheet(doc: string) {
    report('')
    try {
      await apiPut(products + 'documents/open', { ids: [doc] })
    } catch (e) {
      report(e instanceof Error ? e.message : 'No se pudo abrir la ficha')
    }
  }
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
    () => (pictures ? Promise.resolve([]) : apiGet<{ main: boolean; image: string }[]>(url + 'gallery/' + id)),
    [],
    [id, pictures],
  )
  const [layout, L] = useState('minimal'),
    [mail, M] = useState(''),
    [message, F] = useState('')
  const [options, O] = useState({ dreidoppel: false, cost: false, nutrition: false, percent: true, images: true })
  const [marked, mark] = useState<number[]>([]),
    [large, zoom] = useState<number | null>(null),
    [popup, menu] = useState<{ i: number; x: number; y: number } | null>(null)
  const source = (image: string) =>
    'data:image/' +
    (image.startsWith('Qk')
      ? 'bmp'
      : image.startsWith('/9j')
        ? 'jpeg'
        : image.startsWith('UklG')
          ? 'webp'
          : 'png') +
    ';base64,' +
    image
  function removeImages(indices: number[]) {
    menu(null)
    if (!edit || !indices.length || !confirm('¿Quitar ' + indices.length + ' imágenes de la fórmula?')) return
    void run(async () => {
      await apiPut(path, { stamp, removeIndices: indices })
      mark([])
      await reload()
      list.reload()
    })
  }
  const update = async (index: number, content?: string, remove = false) => {
    await apiPut(path, { index, stamp, content, remove })
    mark([])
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
  const available = [...new Set(list.data.filter((x) => x.available).map((x) => x.id))]
  const ids = selectedIds ?? available
  const missing = list.data.some((x) => !x.available) || ids.some((i) => !available.includes(i))
  const warning = list.loading
    ? 'Consultando fichas…'
    : list.error
      ? 'No se han podido comprobar las fichas técnicas.'
      : ids.length && missing
        ? 'Hay fichas no disponibles. Revisa el listado o continúa sin fichas.'
        : ''
  const minimal = layout === 'minimal',
    original = layout === 'original'
  const selectedPhoto = photo < 0 ? (gallery.data.find((x) => x.main) ?? gallery.data[0]) : gallery.data[photo]
  const settings = {
    layout,
    photo: original && options.images ? photo : -1,
    ids,
    cost: minimal && options.cost,
    nutrition: minimal && options.nutrition,
    percent: minimal && options.percent,
    dreidoppel: original && options.dreidoppel,
    images: (minimal || original) && options.images,
  }
  const [reviewed, setReviewed] = useState<Reviewed>()
  const [compose, composeMail] = useState(false),
    [chosen, chooseMail] = useState<string[]>([]),
    [problem, setProblem] = useState('')
  const contacts = useAsyncResource(
    async () => {
      if (!compose || !customer || !can('contacts', 1)) return []
      const page = await listContacts('', customer, 100, 0)
      while (page.items.length < page.total) {
        const next = await listContacts('', customer, 100, page.items.length)
        if (!next.items.length) throw Error('Listado incompleto')
        page.items.push(...next.items)
      }
      return page.items.filter((x) => x.cliente_id === customer)
    },
    [],
    [compose, customer],
  )
  const recipients = [
    ...new Set([...chosen, ...mail.split(/[;,]/)].map((v) => v.trim().toLowerCase()).filter(Boolean)),
  ]
  const valid = (v: string) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v)
  const previewing = pdfOnly || preview
  function outlook() {
    setProblem('')
    if (!recipients.length || !recipients.every(valid)) {
      setProblem('Revisa las direcciones de correo.')
      return
    }
    run(async () => {
      if (
        !confirm(
          '¿Preparar un borrador de Outlook con la fórmula y las fichas seleccionadas para ' +
            recipients.join('; ') +
            '?',
        )
      )
        return
      try {
        await apiPut(url + 'pdf/' + id, {
          ...settings,
          reviewed: compose && previewing ? reviewed : undefined,
          mail: recipients.join(';'),
          message,
        })
      } catch (e) {
        setProblem(e instanceof Error ? e.message : 'No se pudo preparar el correo')
        return
      }
      composeMail(false)
      alert('Borrador preparado')
    })
  }
  const upload = (i: number) => (
    <label className="formula-origin">
      {i < 0 ? '+ Añadir imagen' : 'Sustituir'}
      <input
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp,.bmp"
        disabled={!edit}
        onChange={(e) => {
          menu(null)
          add(i, e.target.files?.[0])
          e.target.value = ''
        }}
      />
    </label>
  )
  const design = (
    <>
      {' '}
      {original && options.images && gallery.data.length > 0 && (
        <select aria-label="Imagen PDF" value={photo} onChange={(e) => choose(+e.target.value)}>
          <option value={-1}>Principal</option>
          {gallery.data.map((_, i) => (
            <option key={i} value={i}>
              Imagen {i + 1}
            </option>
          ))}
        </select>
      )}
      {original && options.images && selectedPhoto?.image && (
        <img
          alt="Imagen seleccionada"
          style={{ height: 58, maxWidth: '100%', objectFit: 'contain' }}
          src={source(selectedPhoto.image)}
        />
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
      {(Object.keys(options) as (keyof typeof options)[])
        .filter((k) => (minimal ? k !== 'dreidoppel' : original && (k === 'images' || k === 'dreidoppel')))
        .map((k) => (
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
    <>
      {sheetError && <div role="alert">{sheetError}</div>}
      {list.data.length > 0 && (
        <div className="fe-tools">
          <B action="list" onClick={() => selectIds(available)}>
            Todas
          </B>
          <B action="close" onClick={() => selectIds([])}>
            Sin fichas
          </B>
        </div>
      )}
      {warning && !list.loading && <div role="alert">{warning}</div>}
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
                      checked={x.available && ids.includes(x.id)}
                      onChange={(e) => selectIds(e.target.checked ? [...ids, x.id] : ids.filter((v) => v !== x.id))}
                    />
                    {x.product} · {x.available ? x.name : x.status}
                  </label>
                  {x.available && (
                    <B
                      action="open"
                      disabled={!can('ingredients', 4)}
                      title="Abrir ficha técnica"
                      onClick={() => openSheet(x.id)}
                    >
                      Abrir
                    </B>
                  )}
                </div>
              ))}
      </div>
    </>
  )

  const mailDialog = compose && (
    <div className="fe-shade">
      <div className="fe-box fp-mail" role="dialog" aria-label="Preparar correo">
        <div className="fe-tools">
          <strong>Destinatarios · {filename}</strong>
          <B action="close" onClick={() => composeMail(false)}>
            Volver
          </B>
        </div>
        <div className="fe-list">
          {contacts.loading
            ? 'Consultando contactos…'
            : contacts.error ||
              (!contacts.data.length
                ? 'Sin contactos disponibles. Introduce las direcciones manualmente.'
                : contacts.data.map((c) => (
                    <label key={c.contacto_id}>
                      <input
                        type="checkbox"
                        disabled={!valid(c.email || '')}
                        checked={chosen.includes(c.email)}
                        onChange={(e) =>
                          chooseMail(e.target.checked ? [...chosen, c.email] : chosen.filter((v) => v !== c.email))
                        }
                      />
                      {c.nombre} {c.apellidos} · {c.email || 'Sin correo'}
                    </label>
                  )))}
        </div>
        <input
          aria-label="Otros destinatarios"
          placeholder="Correos separados por ;"
          value={mail}
          onChange={(e) => M(e.target.value)}
        />
        <textarea
          aria-label="Mensaje del correo"
          placeholder="Mensaje"
          value={message}
          onChange={(e) => F(e.target.value)}
        />
        {problem && <div role="alert">{problem}</div>}
        <B action="mail" disabled={!recipients.length || !!warning} onClick={outlook}>
          Crear borrador en Outlook
        </B>
      </div>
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
              <div className="fp-options">{minimal || original ? switches : 'Contenido fijo del diseño'}</div>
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
            {warning ? (
              <div className="fp-status">{warning}</div>
            ) : (
              <PdfPreview
                compose={(snapshot) => {
                  setReviewed(snapshot)
                  setProblem('')
                  composeMail(true)
                }}
                key={id + request}
                id={id}
                request={request}
                filename={filename || 'Formula-' + id}
                reset={() => {
                  L('minimal')
                  choose(-1)
                  selectIds(available)
                  O({ dreidoppel: false, cost: false, nutrition: false, percent: true, images: true })
                }}
              />
            )}
          </section>
        </div>
        {mailDialog}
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
          <div className="fe-tools">
            {upload(-1)}
            <B action="delete" disabled={!edit || !marked.length} onClick={() => removeImages(marked)}>
              Quitar seleccionadas ({marked.length})
            </B>
          </div>
          {large !== null && (
            <div className="fe-shade" onClick={() => zoom(null)}>
              <div className="fe-box fp-dialog" role="dialog" onClick={(e) => e.stopPropagation()}>
                <div className="fe-tools">
                  <strong>Imagen {large + 1}</strong>
                  <B action="close" onClick={() => zoom(null)}>
                    Cerrar imagen
                  </B>
                </div>
                <img
                  style={{ minHeight: 0, flex: 1, objectFit: 'contain', width: '100%' }}
                  alt="Imagen ampliada"
                  src={source(list.data[large].image)}
                />
              </div>
            </div>
          )}
          {popup && (
            <div
              className="fe-shade fp-back"
              onClick={() => menu(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') menu(null)
              }}
            >
              <div
                className="formula-menu fp-menu"
                style={{ top: popup.y, left: popup.x }}
                onClick={(e) => e.stopPropagation()}
              >
                <B
                  autoFocus
                  action="open"
                  disabled={!list.data[popup.i].image}
                  onClick={() => {
                    zoom(popup.i)
                    menu(null)
                  }}
                >
                  Abrir imagen
                </B>
                {upload(popup.i)}
                <B
                  action="delete"
                  disabled={!edit}
                  onClick={() => removeImages(marked.includes(popup.i) ? marked : [popup.i])}
                >
                  Eliminar ({marked.includes(popup.i) ? marked.length : 1})
                </B>
              </div>
            </div>
          )}
          <div className="fe-list">
            {list.data.map((x, i) => (
              <div
                className="fe-tools fp-photo"
                key={i}
                onContextMenu={(e) => {
                  e.preventDefault()
                  menu({
                    i,
                    x: Math.min(e.clientX, window.innerWidth - 230),
                    y: Math.min(e.clientY, window.innerHeight - 175),
                  })
                }}
              >
                <input
                  type="checkbox"
                  aria-label={'Seleccionar imagen ' + (i + 1)}
                  checked={marked.includes(i)}
                  onChange={(e) => mark(e.target.checked ? [...marked, i] : marked.filter((n) => n !== i))}
                />
                {x.image ? (
                  <img onDoubleClick={() => zoom(i)} alt={'Imagen ' + (i + 1)} width="155" src={source(x.image)} />
                ) : (
                  'Imagen no disponible'
                )}
                <B action="expand" disabled={!x.image} onClick={() => zoom(i)}>
                  Ampliar
                </B>
                <button disabled={x.main || !edit} onClick={() => run(() => update(i))}>
                  {x.main ? '★ Principal' : 'Marcar principal'}
                </button>
                {upload(i)}
                <B action="delete" disabled={!edit} onClick={() => removeImages([i])}>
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
              <B
                action="list"
                disabled={!edit || !!warning}
                onClick={() => {
                  setProblem('')
                  composeMail(true)
                }}
              >
                Destinatarios
              </B>
              {mailDialog}
              {!compose && problem && <span role="alert">{problem}</span>}
              <B action="mail" disabled={!edit || !!warning || !recipients.length} onClick={outlook}>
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
  compose,
  id,
  request,
  filename,
  reset,
}: {
  id: number
  compose: (snapshot: Reviewed) => void
  request: string
  filename: string
  reset: () => void
}) {
  const [snapshot, setSnapshot] = useState<Reviewed>()
  const [href, setHref] = useState(''),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true,
      objectUrl = ''
    const timer = setTimeout(async () => {
      try {
        const result = await apiPut<Reviewed>(url + 'pdf/' + id, { ...JSON.parse(request), preview: true })
        if (!active) return
        objectUrl = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0))], { type: 'application/pdf' }),
        )
        setSnapshot(result)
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
        <B action="mail" disabled={!href || !snapshot} onClick={() => snapshot && compose(snapshot)}>
          Preparar correo
        </B>
        <a aria-disabled={!href} href={href || undefined} download={name}>
          <Download />
          Guardar PDF
        </a>
      </footer>
    </>
  )
}
