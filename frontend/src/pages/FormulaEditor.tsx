import { AppTableTotals } from '../components/AppTableTotals'
import { Yeast } from './Yeast'
import { yeastType } from './formulaDraft'
import { useState, useEffect, useCallback } from 'react'
import { FlaskConical } from 'lucide-react'
import { ActionButton as B } from '../components/AppButton'
import { useRef } from 'react'
import { apiGet, apiPost, apiPut, apiDelete } from '../api/http'
import { useCan } from '../session'
import { useAsyncResource } from '../features/useAsyncResource'
import type { RecipeListItem as Recipe } from '../types/api'
import { Import } from './FormulaImport'
import { clearReview, reviewNote } from './formulaDraft'
import { Files, Promos } from './FormulaFiles'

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
  const [input, set] = useState<Draft>(blank)
  const [calculation, computed] = useState<{ input: Draft; result?: Draft; warning?: string }>()
  const current = calculation?.input === input ? calculation : undefined
  const d = current?.result ?? input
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
  const [selection, selectSheets] = useState<{ key: number; ids: string[] }>()
  const [processQty, setProcessQty] = useState(0)
  const [scaled, preview] = useState<Draft | null>(null)
  const [mode, M] = useState('dough'),
    [target, V] = useState(1000)
  const [ready, R] = useState(!id)
  const { receta: r, lineas: lines } = d
  const key = r.id,
    base = r.receta_base_id,
    edit = can('recipes', key ? 4 : 2)
  const sheets = {
    customer: r.cliente_id,
    selectedIds: selection?.key === key ? selection?.ids : undefined,
    selectIds: (ids: string[]) => {
      if (key) selectSheets({ key, ids })
    },
  }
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
  const leaving = useRef<HTMLElement | null>(null)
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
    const t = setTimeout(save, leaving.current ? 0 : 1300)
    return () => clearTimeout(t)
  }, [dirty, busy, error, key, panel, save])
  useEffect(() => {
    if (error) leaving.current = null
    if (!busy && !dirty && leaving.current) {
      const next = leaving.current
      leaving.current = null
      next.click()
    }
  }, [busy, dirty, error])
  useEffect(() => {
    if (key || !dirty || busy || !edit) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const result = await apiPost<Draft>(url + 'calculate', input)
        if (active) computed({ input, result: { ...input, ...result, receta: { ...result.receta, id: null } } })
      } catch (e) {
        if (active) computed({ input, warning: e instanceof Error ? e.message : 'No se pudo calcular el borrador' })
      }
    }, 450)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [input, key, dirty, busy, edit])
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
      sourceStamp: r.updated_at,
      receta: {
        ...r,
        id: null,
        codigo_receta: '',
        nombre: r.nombre + (adapt ? '' : ' · Copia'),
        version: '1.0',
        estado: 'borrador',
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
  const primary = d.primary && processes.includes(d.primary) ? d.primary : processes[0]
  function reorder(delta: number) {
    const i = processes.indexOf(p)
    const next = processes.slice()
    if (!next[i + delta]) return
    next.splice(i, 1)
    next.splice(i + delta, 0, p)
    S(p)
    change({ order: next, primary })
  }
  function process(action: string) {
    if (action === 'remove') {
      if (primary === p || processes.length === 1) return
      const keep = lines.filter((x) => x.proceso_nombre !== p && x.proceso_origen_nombre !== p)
      if (
        !confirm(
          '¿Eliminar «' +
            p +
            '» junto con sus ingredientes y las referencias de otros procesos? Se quitarán ' +
            (lines.length - keep.length) +
            ' líneas.',
        )
      )
        return
      change({
        order: processes.filter((x) => x !== p),
        operations: [...(d.operations || []), { old: p }],
        lineas: keep,
      })
      S(primary)
      I(-1)
      return
    }
    const name = prompt('Nombre del proceso', action === 'rename' ? p : '')?.trim()
    if (!name || name === p) return
    if (
      name.includes('::') ||
      name.length > 120 ||
      processes.some((x) => x.trim().toLowerCase() === name.toLowerCase())
    )
      return err('Nombre no válido o ya utilizado.')
    if (action === 'add') change({ order: [...processes, name] })
    else
      change({
        order: processes.map((x) => (x === p ? name : x)),
        primary: primary === p ? name : primary,
        operations: [...(d.operations || []), { old: p, name }],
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
    else next[idx] = { ...a, notas: clearReview(l.notas) }
    change({ lineas: next })
    P('')
    I(-1)
  }
  function find(replace: boolean, selected = l) {
    setProcessQty(replace ? selected?.cantidad_base_g || 0 : 0)
    if (!replace) I(-1)
    Q('')
    P('ingredient')
  }
  const cost = tab === 1
  const [point, at] = useState({ x: 0, y: 0 })
  function context(e: React.MouseEvent, i: number) {
    if (!edit || busy) return
    e.preventDefault()
    e.stopPropagation()
    I(i)
    at({ x: e.clientX, y: e.clientY })
    P('context')
  }
  function sourceIndex(i: number) {
    return cost && d.sheets?.[p] && (!dirty || current?.result)
      ? (lines.map((line, index) => ({ line, index })).filter((x) => x.line.proceso_nombre === p)[i]?.index ?? -1)
      : i
  }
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
      const button = e.target instanceof Element ? e.target.closest('button') : null
      if (button && key && !panel && !error) {
        leaving.current = button
        if (!busy) void save()
        return
      }
      alert('Guarda o descarta los cambios antes de salir de Fórmulas.')
    }
    window.addEventListener('beforeunload', guard)
    nav?.addEventListener('click', stop, true)
    return () => {
      window.removeEventListener('beforeunload', guard)
      nav?.removeEventListener('click', stop, true)
    }
  }, [dirty, busy, key, panel, error, save])
  const displayed = cost && d.sheets?.[p] && (!dirty || current?.result) ? d.sheets[p] : lines
  const subtotal = displayed.filter((x) => x.proceso_nombre === p)
  const quantity = { value: subtotal.reduce((n, x) => n + x.cantidad_base_g, 0) / factor, unit }
  const percent = { value: subtotal.reduce((n, x) => n + (x.porcentaje_panadero || 0), 0), unit: '%' }
  const amount = { value: subtotal.reduce((n, x) => n + (x.coste_linea || 0), 0), unit: '€' }
  const now = new Date()
  const filename =
    [r.nombre, r.cliente_id ? names.get(r.cliente_id) || 'sin cliente' : 'sin cliente'].join('-') +
    '[' +
    now.getFullYear() +
    '-' +
    String(now.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(now.getDate()).padStart(2, '0') +
    ']'
  const [pad, toggle] = useState(false)
  const sheet = d.sheets?.[p] || []
  const mass = (items: Line[]) => items.reduce((sum, x) => sum + x.cantidad_base_g, 0)
  const weight = r.peso_pieza_g
  const count = weight ? mass(d.sheets?.[d.primary || 'Masa final'] || sheet) / weight : 0
  const sum = sheet.reduce((n, x) => n + (x.coste_linea || 0), 0)
  const extra = ['costes_fijos', 'costes_variables', 'otros_costes'].reduce(
    (n, k) =>
      n + (Number(String(d.extras?.['proceso::' + p + '::' + k] || d.extras?.[k] || 0).replace(',', '.')) || 0),
    0,
  )
  const results = cost
    ? [
        ['Masa · proceso', fmt(mass(sheet)) + ' g'],
        ['Peso en crudo', fmt(weight) + ' g'],
        [
          'Tras merma',
          weight && (!d.automatic || d.loss != null)
            ? fmt(weight * (1 - (d.automatic ? d.loss || 0 : r.merma_pct) / 100)) + ' g'
            : '—',
        ],
        ['Piezas', fmt(count)],
        ['Coste / pieza', count ? fmt((sum + extra) / count) + ' €' : '—'],
        ['Total', fmt(sum) + ' €'],
        ['Coste / kg', fmt(r.coste_kg) + ' €'],
      ]
    : [
        ['Masa', fmt(r.masa_total_g) + ' g'],
        ['Harina', fmt(r.total_harinas_g) + ' g'],
        ['Líquidos', fmt(r.total_liquidos_g) + ' g'],
        ['Hidratación', fmt(r.hidratacion_pct) + ' %'],
      ]
  return (
    <fieldset
      onFocusCapture={(e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === 'text') e.target.select()
      }}
      disabled={busy}
      className="formula-edit"
    >
      <div className="fe-tools">
        <B action="keyboard" aria-pressed={pad} onClick={() => toggle(!pad)}>
          {pad ? 'Teclado activo' : 'Teclado numérico'}
        </B>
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
                await apiPut(url + 'version/' + key, { comment, stamp: r.updated_at })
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
          action="pdf"
          disabled={!key || dirty || !edit}
          title={!key || dirty ? 'Guarda la fórmula para generar el PDF' : 'Configurar y ver el PDF'}
          onClick={() => P('pdf')}
        >
          Generar PDF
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
      {current?.warning && <div role="alert">{current.warning}</div>}
      {ready && (
        <>
          <div className="ui-head" data-tone="detail">
            <FlaskConical />
            <h3>Detalle de fórmula</h3>
            <span>
              {busy
                ? 'Procesando…'
                : !key && dirty
                  ? current?.warning
                    ? 'Revisar borrador'
                    : current?.result
                      ? 'Borrador calculado · Sin guardar'
                      : 'Calculando…'
                  : dirty
                    ? 'Cambios pendientes'
                    : key
                      ? '✓ Guardada'
                      : 'Nueva fórmula'}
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
              <input readOnly value={r.codigo_receta || 'Automático'} />
            </label>
            <label>
              Fórmula
              <input value={r.nombre} onChange={(e) => field({ nombre: e.target.value })} />
            </label>
            <label>
              {key && r.es_base ? 'Origen' : 'Cliente'}
              {key && r.es_base ? (
                <input
                  readOnly
                  value={r.cliente_id ? 'Base IREKS · ' + (names.get(r.cliente_id) || r.cliente_id) : 'Base IREKS'}
                />
              ) : (
                <select
                  value={r.cliente_id || ''}
                  onChange={(e) => {
                    if (!key || confirm('¿Cambiar el titular de la fórmula?'))
                      field({
                        cliente_id: e.target.value || null,
                        es_base: !e.target.value,
                        receta_base_id: e.target.value ? base : null,
                      })
                  }}
                >
                  {!key && (
                    <option value="" disabled={!!d.source && !r.es_base}>
                      {d.source && !r.es_base ? 'Seleccionar cliente' : 'Sin cliente · Base'}
                    </option>
                  )}
                  {Array.from(names, ([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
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
              <Decimal
                pad={pad}

                value={r.peso_pieza_g}
                onChange={(e) => field({ peso_pieza_g: +e.target.value })}
              />
            </label>
            <label>
              Piezas
              <Decimal
                pad={pad}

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
                <label className="fe-process">
                  Procesos · {processes.length}
                  <select
                    title={p}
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
                </label>
                {cost ? (
                  <>
                    <label>
                      Merma{' '}
                      <select
                        disabled={!edit}
                        value={d.automatic ? 'auto' : String(r.merma_pct)}
                        onChange={(e) => {
                          const v = e.target.value
                          if (v === 'auto')
                            return change({ automatic: true, receta: { ...r, merma_pct: d.loss || 0 } })
                          const n = v === 'other' ? prompt('Merma personalizada (%)', String(r.merma_pct)) : v
                          if (!n?.trim()) return
                          const value = Number(n.replace(',', '.'))
                          if (!(value >= 0 && value < 100)) return err('Merma entre 0 y menos de 100 %')
                          change({ automatic: false, receta: { ...r, merma_pct: value } })
                        }}
                      >
                        <option value="auto">Auto · {d.loss == null ? '—' : fmt(d.loss) + ' %'}</option>
                        {Array.from(new Set([...Array.from({ length: 36 }, (_, i) => i), r.merma_pct]), (n) => (
                          <option key={n} value={n}>
                            {fmt(n)} %
                          </option>
                        ))}
                        <option value="other">Otro…</option>
                      </select>
                    </label>
                    <B action="list" disabled={!r.cliente_id || dirty} onClick={() => P('promo')}>
                      Promociones
                    </B>
                  </>
                ) : (
                  <>
                    <button
                      aria-label="Adelantar proceso"
                      title="Adelantar proceso"
                      disabled={!edit || p === processes[0]}
                      onClick={() => reorder(-1)}
                    >
                      ↑
                    </button>
                    <button
                      aria-label="Retrasar proceso"
                      title="Retrasar proceso"
                      disabled={!edit || p === processes[processes.length - 1]}
                      onClick={() => reorder(1)}
                    >
                      ↓
                    </button>
                    {lines.some((x) => yeastType(x.nombre_mostrado, x)) && (
                      <B action="unit" disabled={!edit} onClick={() => P('yeast')}>
                        Levadura
                      </B>
                    )}
                    <B action="create" disabled={!edit} onClick={() => process('add')}>
                      Proceso
                    </B>
                    <B action="edit" disabled={!edit} onClick={() => process('rename')}>
                      Renombrar
                    </B>
                    <B
                      action="delete"
                      disabled={!edit || processes.length === 1 || primary === p}
                      onClick={() => process('remove')}
                    >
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
              </div>
              <div className="fe-list" onContextMenu={cost ? undefined : (e) => context(e, -1)}>
                <table>
                  <thead>
                    <tr>
                      <th>Ref.</th>
                      <th>Ingrediente</th>
                      {!cost && <th>Nota</th>}
                      <th>Cantidad · {unit}</th>
                      <th>% panadero</th>
                      {cost ? (
                        <>
                          <th>€/kg</th>
                          <th>Promo</th>
                          <th>Neto/kg</th>
                          <th>Importe</th>
                        </>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {displayed.map((a, i) =>
                      a.proceso_nombre !== p ? null : (
                        <tr
                          onContextMenu={cost ? undefined : (e) => context(e, i)}
                          key={i}
                          aria-selected={idx === i}
                          onClick={() => I(i)}
                          onFocus={() => I(i)}
                        >
                          <td>{a.codigo_ingrediente}</td>
                          <td
                            onDoubleClick={() => {
                              if (edit && !cost) {
                                I(i)
                                find(true, a)
                              }
                            }}
                          >
                            {a.nombre_mostrado}{' '}
                            {a.notas?.includes(reviewNote) && <strong className="fi-review">Revisar</strong>}
                          </td>
                          {!cost && (
                            <td>
                              <input
                                className="fe-note"
                                aria-label={'Nota ' + a.nombre_mostrado}
                                disabled={!edit}
                                value={a.notas || ''}
                                onChange={(e) => patch(i, { notas: e.target.value })}
                              />
                            </td>
                          )}
                          <td>
                            {cost ? (
                              fmt(a.cantidad_base_g / factor)
                            ) : (
                              <Decimal
                                pad={pad}
                                aria-label={'Cantidad ' + a.nombre_mostrado}
                                disabled={!edit}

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
                          <td>{fmt(a.porcentaje_panadero)} %</td>
                          {cost ? (
                            <>
                              <td
                                onContextMenu={a.tipo_origen === 'std' ? (e) => context(e, i) : undefined}
                                title={a.tipo_origen === 'std' ? 'Clic derecho para consultar precios' : undefined}
                              >
                                <Decimal
                                  pad={pad}
                                  aria-label={'Precio ' + a.nombre_mostrado}
                                  disabled={!edit || a.tipo_linea === 'proceso' || sourceIndex(i) < 0}
                                  value={a.precio_kg_snapshot}
                                  onChange={(e) => patch(sourceIndex(i), { precio_kg_snapshot: +e.target.value })}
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
                          ) : null}
                        </tr>
                      ),
                    )}
                  </tbody>
                  <AppTableTotals
                    label={processes.length > 1 ? 'SUBTOTAL' : 'TOTAL'}
                    tone={cost ? 'green' : 'blue'}
                    span={cost ? 2 : 3}
                    cells={cost ? [quantity, percent, null, null, null, amount] : [quantity, percent]}
                  />
                </table>
              </div>
              <div className="fe-tools">
                {!cost && processes.length > 1 && (
                  <select
                    aria-label="Mover línea"
                    value=""
                    disabled={!edit || !l}
                    onChange={(e) => {
                      patch(idx, { proceso_nombre: e.target.value })
                      I(-1)
                    }}
                  >
                    <option disabled value="">
                      Mover a…
                    </option>
                    {processes
                      .filter((x) => x !== p && x !== l?.proceso_origen_nombre)
                      .map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                  </select>
                )}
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
              <div className="fe-results">
                {results.map(([title, value]) => (
                  <div key={title}>
                    {title}
                    <strong>{value}</strong>
                  </div>
                ))}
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
            <Files
              {...sheets}
              filename={filename}
              key={tab}
              pictures={tab === 4}
              id={key}
              stamp={r.updated_at}
              run={run}
              reload={load}
            />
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
      {panel === 'context' && (
        <FormulaMenu
          point={point}
          line={displayed[idx]}
          cost={cost}
          close={() => P('')}
          add={() => find(false)}
          remove={() => {
            change({ lineas: lines.filter((_, i) => i !== idx) })
            I(-1)
            P('')
          }}
          move={(name) => {
            patch(idx, { proceso_nombre: name })
            I(-1)
            P('')
          }}
          processes={processes.filter((name) => name !== p)}
          price={(n) => {
            patch(sourceIndex(idx), { precio_kg_snapshot: n })
            P('')
          }}
        />
      )}
      {panel && panel !== 'context' && (
        <div className="fe-shade">
          <div
            className={panel === 'import' ? 'fe-box fi-box' : panel === 'pdf' ? 'fe-box fp-dialog' : 'fe-box'}
            role="dialog"
          >
            <div className="fe-tools">
              <strong>
                {
                  {
                    yeast: 'Convertir levadura · Todos los procesos',
                    ingredient: 'Seleccionar ingrediente o proceso',
                    scale: 'Escalar fórmula',
                    prices: 'Precios registrados',
                    import: 'Importar desde documentación IREKS',
                    pdf: 'Generar PDF · ' + r.nombre,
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
            {panel === 'yeast' && (
              <Yeast
                lines={lines}
                apply={(next) => {
                  change({ lineas: next })
                  P('')
                }}
              />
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
                  {processes.length > 1 && (
                    <label>
                      Cantidad de proceso · g{' '}
                      <Decimal pad={pad} value={processQty} onChange={(e) => setProcessQty(+e.target.value)} />
                    </label>
                  )}
                  {processes
                    .filter((x) => x !== p)
                    .map((x) => (
                      <button
                        key={x}
                        disabled={!(processQty > 0)}
                        onClick={() => pick(processLine(x, p, processQty))}
                      >
                        Proceso · {x}
                      </button>
                    ))}
                  {choices.error}
                  {choices.data.map((x) => (
                    <button
                      key={x.tipo_origen + x.ingrediente_id}
                      onClick={() => {
                        let n = l?.cantidad_base_g || 0
                        const from = l && yeastType(l.nombre_mostrado, l),
                          to = yeastType(x.nombre)
                        if (
                          from &&
                          to &&
                          from !== 'unknown' &&
                          to !== 'unknown' &&
                          from !== to &&
                          confirm('¿Convertir también la dosis de esta línea?')
                        ) {
                          n = Number((to === 'instant' ? n / 3 : n * 3).toFixed(2))
                          if (!Number.isFinite(n) || n <= 0) return err('Revise la dosis de levadura.')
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
                <div className="fe-total">
                  Masa actual · {fmt(mass(lines))} g · Harina · {fmt(mass(lines.filter((x) => x.es_harina)))} g ·
                  Piezas · {fmt(weight ? mass(lines) / weight : r.numero_piezas)}
                </div>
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
                  <Decimal
                    pad={pad}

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
            {panel === 'pdf' && key && (
              <Files
                {...sheets}
                filename={filename}
                pdfOnly
                pictures={false}
                id={key}
                stamp={r.updated_at}
                run={run}
                reload={load}
              />
            )}
            {panel === 'import' && <Import start={start} />}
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

function Decimal({
  pad,
  value,
  onChange,
  ...props
}: {
  pad: boolean
  value: number
  onChange: (e: { target: { value: string } }) => void
  disabled?: boolean
}) {
  const [text, setText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  function finish() {
    if (text !== null && text !== '' && Number.isFinite(+text.replace(',', '.')))
      onChange({ target: { value: text.replace(',', '.') } })
    setOpen(false)
    setText(null)
  }
  return (
    <>
      <input
        {...props}
        ref={input}
        onMouseDown={(e) => {
          if (e.button === 2) e.preventDefault()
        }}
        className="fe-num"
        inputMode={pad ? 'none' : 'decimal'}
        value={text ?? fmt(value)}
        onFocus={(e) => {
          e.target.select()
          if (pad) setOpen(true)
        }}
        onChange={(e) => {
          if (/^\d*[.,]?\d*$/.test(e.target.value)) setText(e.target.value)
        }}
        onBlur={() => {
          if (!open) finish()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            finish()
            input.current?.blur()
          }
          if (e.key === 'Escape') {
            setOpen(false)
            setText(null)
          }
        }}
      />
      {open && (
        <div
          className="fe-shade"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation()
            if (e.target === e.currentTarget) {
              setOpen(false)
              setText(null)
              input.current?.blur()
            }
          }}
        >
          <div className="fe-pad">
            <strong>{text ?? fmt(value)}</strong>
            {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫', 'Cancelar', 'C', 'Aceptar'].map((k) => (
              <button
                type="button"
                key={k}
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (k === 'Aceptar' || k === 'Cancelar') {
                    if (k === 'Aceptar') finish()
                    else {
                      setOpen(false)
                      setText(null)
                    }
                    input.current?.blur()
                    return
                  }
                  setText((t) =>
                    k === 'C'
                      ? ''
                      : k === '⌫'
                        ? (t ?? String(value)).slice(0, -1)
                        : k === ',' && /[.,]/.test(t || '')
                          ? t
                          : (t || '') + k,
                  )
                }}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

type Price = {
  price_per_kg: number | null
  format_price: number
  format_description?: string
  customer_name?: string
  recipe_name?: string
  price_date?: string
}
function FormulaMenu({
  point,
  line,
  cost,
  close,
  add,
  remove,
  move,
  processes,
  price,
}: {
  point: { x: number; y: number }
  line?: Line
  cost: boolean
  close: () => void
  add: () => void
  remove: () => void
  move: (name: string) => void
  processes: string[]
  price: (n: number) => void
}) {
  const data = useAsyncResource(
    async () => {
      if (!cost || !line) return []
      const result = await apiGet<{ catalog: Price[]; clients: Price[] }>(url + 'prices', {
        origin: line.tipo_origen,
        ingredient: line.ingrediente_id,
        code: line.codigo_ingrediente,
        name: line.nombre_mostrado,
      })
      return [...result.catalog, ...result.clients]
    },
    [],
    [cost, line],
  )
  function choose(x: Price) {
    let n = x.price_per_kg
    if (n == null) {
      const kg = Number(prompt('Peso neto del formato en kg ' + (x.format_description || ''))?.replace(',', '.'))
      if (!(kg > 0 && kg <= 1000000)) return
      n = x.format_price / kg
    }
    if (Number.isFinite(n)) price(n)
  }
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.focus()
  }, [])
  return (
    <div
      className="formula-dismiss"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <div
        tabIndex={-1}
        ref={box}
        className="formula-menu"
        role="dialog"
        aria-label={cost ? 'Precios anteriores' : 'Acciones de receta'}
        style={{
          left: Math.max(6, Math.min(point.x, window.innerWidth - 364)),
          top: Math.max(6, Math.min(point.y, window.innerHeight - 330)),
        }}
      >
        <strong>{line?.nombre_mostrado || 'Receta'}</strong>
        {cost ? (
          <>
            {data.loading
              ? 'Consultando precios…'
              : data.error || (!data.data.length ? 'Sin precios anteriores' : null)}
            {data.data.map((x, i) => (
              <button key={i} onClick={() => choose(x)}>
                <b>
                  {(x.price_per_kg ?? x.format_price).toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 8,
                  })}{' '}
                  {x.price_per_kg == null ? '€ por formato · indicar peso' : '€/kg'}
                </b>{' '}
                ·{' '}
                {x.customer_name
                  ? x.customer_name + ' · ' + x.recipe_name
                  : 'Ficha de materia prima ' + (x.price_date?.split('-').reverse().join('/') || '')}
              </button>
            ))}
          </>
        ) : (
          <>
            <button onClick={add}>＋ Añadir fila</button>
            <button disabled={!line} style={{ color: '#a32f43' }} onClick={remove}>
              − Eliminar fila
            </button>
            {line && line.tipo_linea !== 'proceso' && (
              <details>
                <summary>Traspasar ingrediente a proceso</summary>
                {processes.length
                  ? processes.map((name) => (
                      <button key={name} onClick={() => move(name)}>
                        {name}
                      </button>
                    ))
                  : 'Sin otros procesos'}
              </details>
            )}
          </>
        )}
      </div>
    </div>
  )
}
