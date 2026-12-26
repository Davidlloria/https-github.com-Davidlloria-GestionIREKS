import { useState, useEffect, useCallback } from 'react'
import { FlaskConical } from 'lucide-react'
import { ActionButton as B } from '../components/AppButton'
import { useRef } from 'react'
import { apiGet, apiPost, apiPut, apiDelete } from '../api/http'
import { useCan } from '../session'
import { useAsyncResource } from '../features/useAsyncResource'
import type { RecipeListItem as Recipe } from '../types/api'
import { Files, Import, Promos } from './FormulaFiles'

import { url, blank, fmt, ingredient, processLine, type Line, type Draft, type Ingredient } from './formulaDraft'
type Props = {
  id: number | null
  rows: Recipe[]
  names: Map<string, string>
  navigate: (id: number | null) => void
  refresh: () => void
  block: (b: boolean) => void
  expand: () => void
  wide: boolean
}
const tabs = ['Receta', 'Escandallo', 'Proceso', 'Observaciones', 'Imágenes', 'Documentos', 'Comparar', 'Nutrición']
export function FormulaEditor({ id, rows, names, navigate, refresh, block, wide, expand }: Props) {
  const can = useCan()
  const [d, set] = useState<Draft>(blank)
  const [dirty, mark] = useState(false),
    [busy, wait] = useState(false),
    [error, err] = useState(''),
    [tab, T] = useState(0),
    [panel, P] = useState('')
  const [proc, S] = useState(''),
    [idx, I] = useState(-1),
    [query, Q] = useState(''),
    [unit, U] = useState('g')
  const [prices, H] = useState<
    { price_per_kg: number; customer_name?: string; price_date?: string; recipe_name?: string }[]
  >([])
  const [scaled, preview] = useState<Draft | null>(null)
  const [mode, M] = useState('dough'),
    [target, V] = useState(1000)
  const [ready, R] = useState(!id)
  const { receta: r, lineas: lines } = d
  const key = r.id,
    base = r.receta_base_id,
    edit = can('recipes', key ? 4 : 2)
  const processes = Array.from(new Set([...d.order, ...lines.map((l) => l.proceso_nombre)]))
  const p = processes.includes(proc) ? proc : processes[0] || 'Masa final'
  const factor = unit === 'kg' || unit === 'l' ? 1000 : 1
  const l = lines[idx]
  const choices = useAsyncResource(
    () => (panel === 'ingredient' ? apiGet<Ingredient[]>(url + 'ingredients', { q: query }) : Promise.resolve([])),
    [],
    [panel, query],
  )
  const ref = useAsyncResource(
    () => (base && tab === 6 ? apiGet<Draft>(url + 'record/' + base) : Promise.resolve(null)),
    null,
    [base, tab],
  )
  const run = useCallback(async (fn: () => Promise<void>) => {
    wait(true)
    err('')
    try {
      await fn()
    } catch (e) {
      err(e instanceof Error ? e.message : String(e))
    } finally {
      wait(false)
    }
  }, [])
  const load = useCallback(async () => {
    if (id) {
      set(await apiGet<Draft>(url + 'record/' + id))
      R(true)
    }
    mark(false)
    P('')
    I(-1)
  }, [id])
  useEffect(() => {
    let live = true
    void Promise.resolve().then(() => {
      if (live) void run(load)
    })
    return () => {
      live = false
    }
  }, [run, load])
  useEffect(() => {
    block(dirty || busy)
    return () => block(false)
  }, [block, dirty, busy])
  function change(x: Partial<Draft>) {
    set({ ...d, ...x })
    mark(true)
    err('')
  }
  function field(x: Partial<Draft['receta']>) {
    change({ receta: { ...r, ...x } })
  }
  function patch(i: number, x: Partial<Line>) {
    change({ lineas: lines.map((a, j) => (j === i ? { ...a, ...x } : a)) })
  }
  const save = useCallback(
    () =>
      run(async () => {
        const saved = d.receta.id
          ? await apiPut<Draft>(url + 'record/' + d.receta.id, d)
          : await apiPost<Draft>(url + 'record', d)
        set(saved)
        mark(false)
        if (!d.receta.id) navigate(saved.receta.id)
        else refresh()
      }),
    [d, navigate, refresh, run],
  )
  useEffect(() => {
    if (!dirty || busy || error || !key || panel) return
    const t = setTimeout(save, 1300)
    return () => clearTimeout(t)
  }, [dirty, busy, error, key, panel, save])
  function start(next: Draft) {
    set(next)
    S('')
    I(-1)
    T(0)
    P('')
    mark(true)
    err('')
  }
  function copy(adapt: boolean) {
    start({
      ...d,
      source: key!,
      receta: {
        ...r,
        id: null,
        codigo_receta: '',
        nombre: r.nombre + (adapt ? '' : ' · Copia'),
        version: '1.0',
        es_base: adapt ? false : r.es_base,
        cliente_id: adapt ? null : r.cliente_id,
        receta_base_id: r.es_base && adapt ? key : base,
      },
    })
  }
  function order(delta: number) {
    const next = lines.slice()
    let j = idx + delta
    while (next[j] && next[j].proceso_nombre !== p) j += delta
    if (next[j]) {
      ;[next[idx], next[j]] = [next[j], next[idx]]
      I(j)
      change({ lineas: next })
    }
  }
  function process(action: string) {
    const name = action === 'remove' ? '' : prompt('Nombre del proceso', action === 'rename' ? p : '')?.trim()
    if (action === 'remove') {
      if (lines.some((x) => x.proceso_nombre === p || x.proceso_origen_nombre === p))
        return err('Mueva las líneas y referencias antes de quitar el proceso.')
      change({ order: processes.filter((a) => a !== p) })
      S('')
      return
    }
    if (!name || processes.includes(name)) return
    if (action === 'add') change({ order: [...processes, name] })
    else
      change({
        order: processes.map((x) => (x === p ? name : x)),
        lineas: lines.map((x) => ({
          ...x,
          proceso_nombre: x.proceso_nombre === p ? name : x.proceso_nombre,
          ...(x.proceso_origen_nombre === p
            ? {
                proceso_origen_nombre: name,
                codigo_ingrediente: 'PROC:' + name,
                nombre_mostrado: 'Proceso: ' + name,
              }
            : {}),
        })),
      })
    S(name)
    I(-1)
  }
  function pick(a: Line) {
    const next = lines.slice()
    if (idx < 0) next.push(a)
    else next[idx] = { ...a, notas: l.notas }
    change({ lineas: next })
    P('')
    I(-1)
  }
  function find(replace: boolean) {
    if (!replace) I(-1)
    Q('')
    P('ingredient')
  }
  const cost = tab === 1
  useEffect(() => {
    if (!dirty && !busy) return
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    const nav = document.querySelector('header nav')
    const stop = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      alert('Guarda o descarta los cambios antes de salir de Fórmulas.')
    }
    window.addEventListener('beforeunload', guard)
    nav?.addEventListener('click', stop, true)
    return () => {
      window.removeEventListener('beforeunload', guard)
      nav?.removeEventListener('click', stop, true)
    }
  }, [dirty, busy])
  const displayed = cost && d.sheets?.[p] && !dirty ? d.sheets[p] : lines
  return (
    <fieldset disabled={busy} className="formula-edit">
      <div className="fe-tools">
        <B action="create" disabled={dirty || !can('recipes', 2)} onClick={() => start(blank())}>
          Nueva
        </B>
        <B action="save" disabled={!dirty || !edit} onClick={save}>
          Guardar
        </B>
        {dirty && (
          <B action="close" onClick={() => (id ? run(load) : (set(blank()), mark(false)))}>
            Descartar
          </B>
        )}
        <B action="assign" disabled={dirty || !key || !can('recipes', 2)} onClick={() => copy(true)}>
          Adaptar a cliente
        </B>
        <B action="copy" disabled={dirty || !key || !can('recipes', 2)} onClick={() => copy(false)}>
          Duplicar
        </B>
        <B
          action="history"
          disabled={dirty || !key || !edit}
          onClick={() => {
            const comment = prompt('Guardar versión · Comentario')
            if (comment !== null)
              run(async () => {
                await apiPut(url + 'version/' + key, { comment })
                alert('Versión guardada')
              })
          }}
        >
          Versión
        </B>
        <B action="import" disabled={dirty || !can('recipes', 2)} onClick={() => P('import')}>
          Importar
        </B>
        <B
          action="delete"
          disabled={dirty || !key || !can('recipes', 8)}
          onClick={() =>
            confirm('¿Eliminar ' + r.nombre + '?') &&
            run(async () => {
              await apiDelete(url + 'record/' + key)
              navigate(null)
            })
          }
        >
          Eliminar
        </B>
      </div>
      {error && <div role="alert">{error}</div>}
      {ready && (
        <>
          <div className="ui-head" data-tone="detail">
            <FlaskConical />
            <h3>Detalle de fórmula</h3>
            <span>
              {busy ? 'Procesando…' : dirty ? 'Cambios pendientes' : key ? '✓ Guardada' : 'Nueva fórmula'}
            </span>
            {base && !dirty && (
              <button className="formula-origin" onClick={() => navigate(base)}>
                ↗ Base · {rows.find((x) => x.id === base)?.nombre}
              </button>
            )}
            <B action="expand" aria-pressed={wide} onClick={expand}>
              {wide ? 'Reducir' : 'Ampliar'}
            </B>
          </div>
          <fieldset className="fe-fields" disabled={!edit}>
            <label>
              Código
              <input value={r.codigo_receta} onChange={(e) => field({ codigo_receta: e.target.value })} />
            </label>
            <label>
              Fórmula
              <input value={r.nombre} onChange={(e) => field({ nombre: e.target.value })} />
            </label>
            <label>
              Cliente
              <select
                value={r.cliente_id || ''}
                onChange={(e) => {
                  if (!key || confirm('¿Cambiar el titular de esta fórmula?'))
                    field({
                      cliente_id: e.target.value || null,
                      es_base: !e.target.value,
                      receta_base_id: e.target.value ? base : null,
                    })
                }}
              >
                <option value="">IREKS</option>
                {Array.from(names, ([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Versión
              <input value={r.version} onChange={(e) => field({ version: e.target.value })} />
            </label>
            <label>
              Estado
              <input value={r.estado} onChange={(e) => field({ estado: e.target.value })} />
            </label>
            <label>
              Vinculación
              <select
                disabled={r.es_base}
                value={base || ''}
                onChange={(e) => {
                  if (!key || confirm('¿Actualizar solo el vínculo, conservando las cantidades?'))
                    field({ receta_base_id: Number(e.target.value) || null })
                }}
              >
                <option value="">{r.es_base ? 'Base IREKS' : 'Propia de cliente'}</option>
                {rows
                  .filter((x) => x.es_base && x.id !== key)
                  .map((x) => (
                    <option key={x.id} value={x.id!}>
                      {x.nombre}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Peso por pieza · g
              <input
                type="number"
                value={r.peso_pieza_g}
                onChange={(e) => field({ peso_pieza_g: +e.target.value })}
              />
            </label>
            <label>
              Piezas
              <input
                type="number"
                value={r.numero_piezas}
                onChange={(e) => field({ numero_piezas: +e.target.value })}
              />
            </label>
          </fieldset>
          <div className="fe-tabs">
            {tabs.map((x, i) => (
              <button
                key={x}
                aria-pressed={i === tab}
                disabled={(i === 6 && !base) || ([4, 5].includes(i) && (!key || dirty))}
                onClick={() => {
                  T(i)
                  P('')
                  I(-1)
                }}
              >
                {x}
              </button>
            ))}
          </div>
          {tab < 2 && (
            <>
              <div className="fe-tools">
                <select
                  aria-label="Proceso"
                  value={p}
                  onChange={(e) => {
                    S(e.target.value)
                    I(-1)
                  }}
                >
                  {processes.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                {cost ? (
                  <>
                    <label>
                      Merma %{' '}
                      <input
                        type="number"
                        disabled={!edit}
                        value={r.merma_pct}
                        onChange={(e) => change({ automatic: false, receta: { ...r, merma_pct: +e.target.value } })}
                      />
                    </label>
                    <B
                      action="unit"
                      disabled={!edit || d.loss == null}
                      onClick={() => change({ automatic: true, receta: { ...r, merma_pct: d.loss || 0 } })}
                    >
                      {d.automatic ? '✓ Automática' : 'Sugerida'} {fmt(d.loss ?? 0)} %
                    </B>
                    <B action="list" disabled={!r.cliente_id || dirty} onClick={() => P('promo')}>
                      Promociones
                    </B>
                  </>
                ) : (
                  <>
                    <B action="create" disabled={!edit} onClick={() => process('add')}>
                      Proceso
                    </B>
                    <B action="edit" disabled={!edit} onClick={() => process('rename')}>
                      Renombrar
                    </B>
                    <B action="delete" disabled={!edit || processes.length === 1} onClick={() => process('remove')}>
                      Quitar
                    </B>
                    <B action="create" disabled={!edit} onClick={() => find(false)}>
                      Ingrediente
                    </B>
                    <select value={unit} aria-label="Unidad" onChange={(e) => U(e.target.value)}>
                      {['g', 'kg', 'ml', 'l'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                    <B
                      action="unit"
                      disabled={!edit || !lines.length}
                      onClick={() => {
                        preview(null)
                        P('scale')
                      }}
                    >
                      Escalar
                    </B>
                  </>
                )}
                <B
                  action="refresh"
                  disabled={!can('recipes', 2)}
                  onClick={() =>
                    run(async () => {
                      const x = await apiPost<Draft>(url + 'calculate', d)
                      set({ ...d, ...x })
                    })
                  }
                >
                  Recalcular
                </B>
              </div>
              <div className="fe-list">
                <table>
                  <thead>
                    <tr>
                      <th>Ref.</th>
                      <th>Ingrediente</th>
                      <th>Cantidad · {unit}</th>
                      <th>% panadero</th>
                      {cost ? (
                        <>
                          <th>€/kg</th>
                          <th>Promo</th>
                          <th>Neto/kg</th>
                          <th>Importe</th>
                        </>
                      ) : (
                        <>
                          <th>Proceso</th>
                          <th>Notas</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {displayed.map((a, i) =>
                      a.proceso_nombre !== p ? null : (
                        <tr key={i} aria-selected={idx === i} onClick={() => I(i)} onFocus={() => I(i)}>
                          <td>{a.codigo_ingrediente}</td>
                          <td>{a.nombre_mostrado}</td>
                          <td>
                            {cost ? (
                              fmt(a.cantidad_base_g / factor)
                            ) : (
                              <input
                                aria-label={'Cantidad ' + a.nombre_mostrado}
                                disabled={!edit}
                                type="number"
                                step="any"
                                value={a.cantidad_base_g / factor}
                                onChange={(e) =>
                                  patch(i, {
                                    cantidad_base_g: +e.target.value * factor,
                                    ...(a.tipo_linea === 'proceso'
                                      ? { cantidad_origen_g: +e.target.value * factor }
                                      : {}),
                                  })
                                }
                              />
                            )}
                          </td>
                          <td>{fmt(a.porcentaje_panadero)}</td>
                          {cost ? (
                            <>
                              <td>
                                <input
                                  aria-label={'Precio ' + a.nombre_mostrado}
                                  type="number"
                                  step="any"
                                  disabled={
                                    !edit || !lines.some((x) => x.codigo_ingrediente === a.codigo_ingrediente)
                                  }
                                  value={a.precio_kg_snapshot}
                                  onChange={(e) =>
                                    change({
                                      lineas: lines.map((x) =>
                                        x.codigo_ingrediente === a.codigo_ingrediente &&
                                        x.nombre_mostrado === a.nombre_mostrado
                                          ? { ...x, precio_kg_snapshot: +e.target.value }
                                          : x,
                                      ),
                                    })
                                  }
                                />
                              </td>
                              <td>
                                {a.promocion_compra_snapshot
                                  ? a.promocion_compra_snapshot + ' + ' + a.promocion_sin_cargo_snapshot
                                  : '—'}
                              </td>
                              <td>{fmt(a.precio_kg_efectivo_snapshot)}</td>
                              <td>{fmt(a.coste_linea)} €</td>
                            </>
                          ) : (
                            <>
                              <td>
                                <select
                                  disabled={!edit}
                                  value={a.proceso_nombre}
                                  onChange={(e) => patch(i, { proceso_nombre: e.target.value })}
                                >
                                  {processes
                                    .filter((x) => x !== a.proceso_origen_nombre)
                                    .map((x) => (
                                      <option key={x}>{x}</option>
                                    ))}
                                </select>
                              </td>
                              <td>
                                <input
                                  disabled={!edit}
                                  value={a.notas || ''}
                                  onChange={(e) => patch(i, { notas: e.target.value })}
                                />
                              </td>
                            </>
                          )}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
              <div className="fe-tools">
                {!cost && (
                  <>
                    <button disabled={!edit || !l} onClick={() => order(-1)}>
                      ↑ Subir
                    </button>
                    <button disabled={!edit || !l} onClick={() => order(1)}>
                      ↓ Bajar
                    </button>
                    <B action="assign" disabled={!l || !edit} onClick={() => find(true)}>
                      Sustituir
                    </B>
                    <B
                      action="delete"
                      disabled={!l || !edit}
                      onClick={() => {
                        change({ lineas: lines.filter((_, i) => idx !== i) })
                        I(-1)
                      }}
                    >
                      Quitar línea
                    </B>
                  </>
                )}
                <B
                  action="history"
                  disabled={!displayed[idx]}
                  onClick={() =>
                    run(async () => {
                      const x = displayed[idx]
                      const result = await apiGet<{ clients: typeof prices; catalog: typeof prices }>(
                        url + 'prices',
                        {
                          origin: x.tipo_origen,
                          ingredient: x.ingrediente_id,
                          code: x.codigo_ingrediente,
                          name: x.nombre_mostrado,
                        },
                      )
                      H([...result.clients, ...result.catalog])
                      P('prices')
                    })
                  }
                >
                  Histórico de precios
                </B>
              </div>
              <div className="fe-total">
                Masa {fmt(r.masa_total_g)} g ·
                {cost
                  ? 'Total ' +
                    fmt(r.coste_total) +
                    ' € · ' +
                    fmt(r.coste_kg) +
                    ' €/kg · ' +
                    fmt(r.coste_pieza) +
                    ' €/pieza'
                  : 'Harina ' +
                    fmt(r.total_harinas_g) +
                    ' g · Líquidos ' +
                    fmt(r.total_liquidos_g) +
                    ' g · Hidratación ' +
                    fmt(r.hidratacion_pct) +
                    ' %'}
              </div>
            </>
          )}
          {(tab === 2 || tab === 3) && (
            <>
              {tab === 2 && (
                <B
                  action="analysis"
                  disabled={!edit || !key || dirty}
                  onClick={() =>
                    confirm('¿Enviar nombre, ingredientes y cantidades a ChatGPT para generar una propuesta?') &&
                    run(async () => {
                      const text = await apiPut<string>(url + 'process/' + key, {})
                      if (confirm(text + '\n¿Aplicar este texto?'))
                        change({ rich: '', receta: { ...r, proceso: text } })
                    })
                  }
                >
                  Generar proceso con ChatGPT
                </B>
              )}
              {tab === 2 ? (
                <ProcessText draft={d} enabled={edit} change={change} />
              ) : (
                <textarea
                  disabled={!edit}
                  aria-label="Observaciones"
                  value={r.observaciones}
                  onChange={(e) => field({ observaciones: e.target.value })}
                />
              )}
            </>
          )}
          {(tab === 4 || tab === 5) && key && (
            <Files key={tab} pictures={tab === 4} id={key} stamp={r.updated_at} run={run} reload={load} />
          )}
          {tab === 7 && (
            <div className="fe-list">
              <strong>Valores por 100 g · ingredientes con ficha nutricional</strong>
              {Object.keys(d.nutrition || {}).length ? (
                <table>
                  <tbody>
                    {Object.entries(d.nutrition || {}).map(([k, v]) => (
                      <tr key={k}>
                        <td>{k.replace('_', ' · ')}</td>
                        <td>{fmt(v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>Sin información nutricional</p>
              )}
            </div>
          )}
          {tab === 6 && <div className="fe-list">{ref.error || (ref.data && <Compare a={ref.data} b={d} />)}</div>}
        </>
      )}
      {panel && (
        <div className="fe-shade">
          <div className="fe-box" role="dialog">
            <div className="fe-tools">
              <strong>
                {
                  {
                    ingredient: 'Seleccionar ingrediente o proceso',
                    scale: 'Escalar fórmula',
                    prices: 'Precios registrados',
                    import: 'Importar desde documentos',
                    promo: 'Promociones del cliente',
                  }[panel]
                }
              </strong>
              <B
                action="close"
                onClick={() => {
                  P('')
                  err('')
                }}
              >
                Cerrar
              </B>
            </div>
            {error && <div role="alert">{error}</div>}
            {panel === 'prices' && (
              <div className="fe-list">
                {!prices.length && 'Sin precios registrados'}
                {prices.map((x, i) => (
                  <p key={i}>
                    {x.customer_name || 'Catálogo'} · {x.recipe_name || x.price_date} · {fmt(x.price_per_kg ?? 0)}{' '}
                    €/kg
                  </p>
                ))}
              </div>
            )}
            {panel === 'ingredient' && (
              <>
                <input
                  autoFocus
                  placeholder="Buscar ingrediente"
                  value={query}
                  onChange={(e) => Q(e.target.value)}
                />
                <div className="fe-list">
                  {processes
                    .filter((x) => x !== p)
                    .map((x) => (
                      <button key={x} onClick={() => pick(processLine(x, p, l?.cantidad_base_g || 0))}>
                        Proceso · {x}
                      </button>
                    ))}
                  {choices.error}
                  {choices.data.map((x) => (
                    <button
                      key={x.tipo_origen + x.ingrediente_id}
                      onClick={() => {
                        let n = l?.cantidad_base_g || 0
                        if (l && /levadura/i.test(l.nombre_mostrado) && /levadura/i.test(x.nombre)) {
                          if (
                            confirm(
                              '¿Convertir la dosis de levadura? Fresca a instantánea ÷3, instantánea a fresca ×3',
                            )
                          )
                            n = Number((/seca|instant/i.test(x.nombre) ? n / 3 : n * 3).toFixed(2))
                        }
                        pick(ingredient(x, p, n))
                      }}
                    >
                      {x.codigo} {x.nombre} · {fmt(x.precio_kg)} €/kg
                    </button>
                  ))}
                </div>
              </>
            )}
            {panel === 'scale' && (
              <>
                <div className="fe-tools">
                  <select
                    value={mode}
                    onChange={(e) => {
                      M(e.target.value)
                      preview(null)
                    }}
                  >
                    <option value="dough">Masa · g</option>
                    <option value="flour">Harina · g</option>
                    <option value="pieces">Piezas</option>
                  </select>
                  <input
                    type="number"
                    value={target}
                    onChange={(e) => {
                      V(+e.target.value)
                      preview(null)
                    }}
                  />
                  <B
                    action="review"
                    onClick={() =>
                      run(async () => preview(await apiPost<Draft>(url + 'calculate', { ...d, mode, target })))
                    }
                  >
                    Vista previa
                  </B>
                </div>
                {scaled && (
                  <>
                    <div className="fe-list">
                      <Compare a={d} b={scaled} />
                    </div>
                    <B
                      action="save"
                      onClick={() => {
                        change(scaled)
                        P('')
                      }}
                    >
                      Aplicar escala
                    </B>
                  </>
                )}
              </>
            )}
            {panel === 'import' && <Import run={run} start={start} />}
            {panel === 'promo' && r.cliente_id && <Promos run={run} customer={r.cliente_id} lines={lines} />}
          </div>
        </div>
      )}
    </fieldset>
  )
}
function Compare({ a, b }: { a: Draft; b: Draft }) {
  const amounts = (x: Draft) => {
    const m = new Map<string, number>()
    for (const l of x.lineas) {
      const k = l.proceso_nombre + ' · ' + l.nombre_mostrado
      m.set(k, (m.get(k) || 0) + l.cantidad_base_g)
    }
    return m
  }
  const x = amounts(a),
    y = amounts(b)
  return (
    <table>
      <thead>
        <tr>
          <th>Proceso · Ingrediente</th>
          <th>Origen · g</th>
          <th>Resultado · g</th>
          <th>Δ g</th>
        </tr>
      </thead>
      <tbody>
        {Array.from(new Set([...x.keys(), ...y.keys()]), (k) => (
          <tr key={k}>
            <td>{k}</td>
            <td>{fmt(x.get(k))}</td>
            <td>{fmt(y.get(k))}</td>
            <td>{fmt((y.get(k) || 0) - (x.get(k) || 0))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ProcessText({
  draft,
  enabled,
  change,
}: {
  draft: Draft
  enabled: boolean
  change: (x: Partial<Draft>) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el || document.activeElement === el) return
    if (draft.rich) el.innerHTML = draft.rich
    else el.innerText = draft.receta.proceso
  }, [draft.rich, draft.receta.proceso])
  function update() {
    const el = ref.current
    if (el) change({ rich: el.innerHTML, receta: { ...draft.receta, proceso: el.innerText } })
  }
  return (
    <>
      <div className="fe-tools">
        {[
          ['Negrita', 'bold', ''],
          ['Cursiva', 'italic', ''],
          ['Subrayar', 'underline', ''],
          ['Pequeña', 'fontSize', '2'],
          ['Normal', 'fontSize', '3'],
          ['Grande', 'fontSize', '5'],
        ].map(([label, cmd, v]) => (
          <button
            key={label}
            disabled={!enabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              ref.current?.focus()
              document.execCommand(cmd, false, v)
              update()
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="fe-list"
        style={{ whiteSpace: 'pre-wrap', padding: 10, border: '1px solid #d9e0ed' }}
        ref={ref}
        role="textbox"
        aria-label="Proceso"
        contentEditable={enabled}
        onDrop={(e) => e.preventDefault()}
        onPaste={(e) => {
          e.preventDefault()
          document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
        }}
        onInput={update}
      />
    </>
  )
}
