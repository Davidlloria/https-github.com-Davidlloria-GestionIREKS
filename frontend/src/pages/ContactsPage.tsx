import { useLayoutEffect, useEffect, useState, useMemo, useRef } from 'react'
import { Building2, Contact, GraduationCap, Phone, UserRound, Ellipsis, UserRoundPlus } from 'lucide-react'
import { ActionButton } from '../components/AppButton'
import { AppPanelHeader } from '../components/AppPanelHeader'
import { useCan } from '../session'
import { useAsyncResource } from '../features/useAsyncResource'
import {
  contactCourses,
  listContacts,
  listContactCompanies,
  createContact,
  updateContact,
  deleteContact,
} from '../api/contacts'
import type { ContactListItem as Row } from '../types/api'
import './ContactsPage.css'

type Draft = Parameters<typeof createContact>[0]
const blank: Draft = { nombre: '', apellidos: '', nif: '', cliente_id: '', cargo: '', telefono: '', email: '' }
const nameOf = (r: Row) => (r.nombre + ' ' + r.apellidos).trim()
const clean = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
function message(e: unknown) {
  if (e instanceof Error) {
    try {
      const text = JSON.parse(e.message).detail
      if (typeof text === 'string') return text
    } catch {
      return e.message
    }
  }
  return 'No se pudo completar la operación.'
}
async function allRows() {
  const rows: Row[] = []
  for (;;) {
    const page = await listContacts('', '', 1000, rows.length)
    rows.push(...page.items)
    if (rows.length >= page.total) return rows
    if (!page.items.length) throw new Error('Listado incompleto. Actualiza los contactos.')
  }
}
function Courses({ id }: { id: string }) {
  const result = useAsyncResource(() => contactCourses(id), [], [id])
  if (result.loading || result.error || !result.data.length)
    return <p>{result.error || (result.loading ? 'Cargando cursos…' : 'Sin cursos asociados')}</p>
  return (
    <>
      <div className="ct-scroll">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Curso</th>
              <th>Confirmación</th>
            </tr>
          </thead>
          <tbody>
            {result.data.map((c, i) => (
              <tr key={i}>
                <td>{c.date.split('-').reverse().join('/')}</td>
                <td>{c.name}</td>
                <td style={{ color: c.confirmed ? 'var(--ui-green)' : 'var(--ui-amber)' }}>
                  {c.confirmed ? '✓ Confirmada' : 'Pendiente'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer>{result.data.length} cursos asociados</footer>
    </>
  )
}

export function ContactsPage({
  revision = 0,
  openCustomer,
  onBusy,
}: {
  revision?: number
  openCustomer: (id: string) => void
  onBusy: (v: boolean) => void
}) {
  const can = useCan()
  const [rows, setRows] = useState<Row[]>([])
  const [companies, setCompanies] = useState<Awaited<ReturnType<typeof listContactCompanies>>>([])
  const [search, query] = useState('')
  const [company, filter] = useState('')
  const [sort, order] = useState(1)
  const [selected, select] = useState('')
  const [tab, switchTab] = useState(can('courses') ? 'courses' : 'company')
  const [changes, setChanges] = useState<Partial<Draft> | null>(null)
  const [creating, create] = useState(false)
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const [loadedRevision, setLoadedRevision] = useState(-1)
  const [refreshing, load] = useState(false)
  const loading = refreshing || loadedRevision !== revision
  const listRef = useRef<HTMLDivElement>(null)
  const returnScroll = useRef<number | null>(null)
  const reveal = useRef(false)
  const [tick, reload] = useState(0)
  const [menu, show] = useState<{ x: number; y: number } | null>(null)
  const [notice, notify] = useState('')
  const menuRef = useRef<HTMLDivElement>(null)
  const locked = busy || creating || !!changes
  const blocked = locked || loading
  useEffect(() => {
    let alive = true
    Promise.all([allRows(), listContactCompanies()])
      .then(([items, options]) => {
        if (alive) {
          fail('')
          setRows(items)
          setCompanies(options)
        }
      })
      .catch((e) => {
        if (alive) fail(message(e))
      })
      .finally(() => {
        if (alive) {
          load(false)
          setLoadedRevision(revision)
        }
      })
    return () => {
      alive = false
    }
  }, [tick, revision])
  useEffect(() => {
    onBusy(locked)
    if (!locked) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [locked, onBusy])
  useEffect(() => {
    if (!menu) return
    function outside(e: Event) {
      if (!menuRef.current?.contains(e.target as Node)) show(null)
    }
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape') show(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', esc)
    }
  }, [menu])
  const visible = useMemo(() => {
    const term = clean(search)
    const value = Math.abs(sort) === 1 ? nameOf : (r: Row) => r.cliente_nombre
    return rows
      .filter(
        (r) =>
          (!company || r.cliente_id === company) &&
          (!term ||
            clean(
              [nameOf(r), r.cliente_nombre, r.telefono, r.email, r.cargo, r.nif, r.contacto_codigo].join(' '),
            ).includes(term)),
      )
      .sort(
        (a, b) =>
          Math.sign(sort) * value(a).localeCompare(value(b), 'es', { numeric: true }) ||
          nameOf(a).localeCompare(nameOf(b), 'es'),
      )
  }, [rows, search, company, sort])
  const row = creating ? undefined : (visible.find((r) => r.contacto_id === selected) ?? visible[0])
  const id = row?.contacto_id
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || loading) return
    if (returnScroll.current !== null) {
      list.scrollTop = returnScroll.current
      returnScroll.current = null
    }
    if (!reveal.current) return
    reveal.current = false
    const selectedRow = list.querySelector('tr[aria-selected="true"]')
    if (!selectedRow) return
    const bounds = list.getBoundingClientRect()
    const top = bounds.top + (list.querySelector('thead')?.offsetHeight ?? 0)
    const target = selectedRow.getBoundingClientRect()
    if (target.top < top) list.scrollTop += target.top - top
    else if (target.bottom > bounds.bottom) list.scrollTop += target.bottom - bounds.bottom
  }, [sort, loading, revision])
  function sortBy(column: number) {
    if (id) select(id)
    reveal.current = true
    order(sort === column ? -column : column)
  }
  const draft = { ...(row ?? blank), ...changes }
  const valid = !!draft.nombre.trim() && !!draft.cliente_id
  const readonly = (!creating && (!row || !can('contacts', 4))) || loading
  const peers = row ? rows.filter((r) => r.cliente_id === row.cliente_id && r.contacto_id !== id) : []
  // Send one patch at a time. Preserve keystrokes entered while the request was in flight.
  useEffect(() => {
    if (!changes || !id || !valid || busy || error || creating) return
    const t = setTimeout(async () => {
      working(true)
      try {
        const saved = await updateContact(id, changes)
        setRows((list) => list.map((r) => (r.contacto_id === id ? saved : r)))
        select(id)
        if (company && saved.cliente_id !== company) filter('')
        if (
          search &&
          !clean(
            [
              nameOf(saved),
              saved.cliente_nombre,
              saved.telefono,
              saved.email,
              saved.cargo,
              saved.nif,
              saved.contacto_codigo,
            ].join(' '),
          ).includes(clean(search))
        )
          query('')
        setChanges((latest) => {
          if (!latest || latest === changes) return null
          const pending = Object.fromEntries(
            Object.entries(latest).filter(([k, v]) => v !== saved[k as keyof Draft]),
          )
          return Object.keys(pending).length ? pending : null
        })
      } catch (e) {
        fail(message(e))
      } finally {
        working(false)
      }
    }, 350)
    return () => clearTimeout(t)
  }, [changes, id, valid, busy, error, creating, company, search])
  function edit(k: keyof Draft, v: string) {
    fail('')
    notify('')
    setChanges((prev) => ({ ...prev, [k]: v }))
  }
  function pick(r: Row) {
    select(r.contacto_id)
    fail('')
    notify('')
  }
  function reset() {
    setChanges(null)
    create(false)
    fail('')
    notify('')
  }
  async function add() {
    if (!valid || busy) return
    working(true)
    try {
      const saved = await createContact({ ...blank, ...changes })
      setRows((list) => [saved, ...list])
      reset()
      query('')
      filter('')
      pick(saved)
    } catch (e) {
      fail(message(e))
    } finally {
      working(false)
    }
  }
  async function remove() {
    show(null)
    if (!row || locked || !confirm('¿Eliminar el contacto ' + nameOf(row) + ' de ' + row.cliente_nombre + '?'))
      return
    working(true)
    fail('')
    try {
      await deleteContact(row.contacto_id)
      setRows((list) => list.filter((r) => r.contacto_id !== id))
      select('')
    } catch (e) {
      fail(message(e))
    } finally {
      working(false)
    }
  }
  function field(k: keyof Draft, label: string) {
    return (
      <label>
        {label}
        <input
          value={draft[k]}
          disabled={readonly || (creating && busy)}
          onChange={(e) => edit(k, e.target.value)}
        />
      </label>
    )
  }
  function open() {
    show(null)
    if (row && !locked && !loading) {
      select(row.contacto_id)
      returnScroll.current = listRef.current?.scrollTop ?? 0
      openCustomer(row.cliente_id)
    }
  }
  async function copy(value: string) {
    show(null)
    try {
      await navigator.clipboard.writeText(value)
      notify('Copiado')
    } catch {
      fail('No se pudo copiar.')
    }
  }
  function context(r: Row, x: number, y: number) {
    if (blocked) return
    pick(r)
    show({
      x: Math.max(4, Math.min(x, window.innerWidth - 244)),
      y: Math.max(4, Math.min(y, window.innerHeight - 240)),
    })
  }
  return (
    <section className="ct-page ui-grid">
      <div className="ui-toolbar">
        {creating ? (
          <ActionButton action="save" disabled={!valid || busy} onClick={add}>
            Crear contacto
          </ActionButton>
        ) : (
          <ActionButton
            action="create"
            customIcon
            disabled={blocked || !can('contacts', 2)}
            onClick={() => {
              reset()
              create(true)
              setChanges({ cliente_id: company })
            }}
          >
            <UserRoundPlus />
            Nuevo
          </ActionButton>
        )}
        {locked && !busy && (
          <ActionButton action="close" onClick={reset}>
            {creating ? 'Cancelar' : 'Descartar'}
          </ActionButton>
        )}
        <ActionButton action="delete" disabled={blocked || !row || !can('contacts', 8)} onClick={remove}>
          Eliminar
        </ActionButton>
        <ActionButton
          action="refresh"
          disabled={blocked}
          onClick={() => {
            reset()
            load(true)
            reload((n) => n + 1)
          }}
        >
          Actualizar
        </ActionButton>
        {error && changes && !creating && (
          <ActionButton action="save" onClick={() => fail('')}>
            Reintentar
          </ActionButton>
        )}
        {error ? (
          <span role="alert" title={error}>
            {error}
          </span>
        ) : (
          <span role="status">{notice}</span>
        )}
      </div>
      <div className="ct-grid">
        <section className="ui-panel ct-list">
          <AppPanelHeader icon={Contact} title="Contactos">
            {visible.length} visibles
          </AppPanelHeader>
          <div className="ct-filters">
            <input
              type="search"
              aria-label="Buscar contacto"
              placeholder="Buscar contacto, cargo o empresa…"
              disabled={blocked}
              value={search}
              onChange={(e) => {
                query(e.target.value)
                select('')
              }}
            />
            <select
              aria-label="Filtrar por empresa"
              disabled={blocked}
              value={company}
              onChange={(e) => {
                filter(e.target.value)
                select('')
              }}
            >
              <option value="">Todas las empresas</option>
              {companies.map((c) => (
                <option key={c.cliente_id} value={c.cliente_id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="ct-scroll" ref={listRef} aria-busy={loading}>
            <table>
              <thead>
                <tr>
                  {['Nombre', 'Empresa'].map((n, i) => (
                    <th
                      key={n}
                      aria-sort={Math.abs(sort) !== i + 1 ? 'none' : sort > 0 ? 'ascending' : 'descending'}
                    >
                      <button disabled={blocked} aria-label={'Ordenar por ' + n} onClick={() => sortBy(i + 1)}>
                        {n}
                        {Math.abs(sort) === i + 1 ? (sort > 0 ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr
                    key={r.contacto_id}
                    aria-selected={id === r.contacto_id}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      context(r, e.clientX, e.clientY)
                    }}
                    onClick={() => {
                      if (!blocked) pick(r)
                    }}
                  >
                    <td>
                      <button disabled={blocked} title={nameOf(r)}>
                        {nameOf(r)}
                      </button>
                    </td>
                    <td title={r.cliente_nombre}>{r.cliente_nombre}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visible.length && <p>{loading ? 'Cargando contactos…' : 'Sin resultados'}</p>}
          </div>
        </section>
        <div className="ct-details">
          <section className="ui-panel">
            <div className="ui-head" data-tone="detail">
              <UserRound />
              {creating ? 'Nuevo contacto' : 'Detalle del contacto'}
              <small role="status">
                {creating
                  ? 'Nombre y empresa obligatorios'
                  : !row
                    ? ''
                    : readonly
                      ? 'Solo lectura'
                      : error && changes
                        ? 'Sin guardar'
                        : !valid && changes
                          ? 'Completa nombre y empresa'
                          : busy || changes
                            ? 'Guardando…'
                            : '✓ Autoguardado'}
              </small>
            </div>
            <div className="ct-fields">
              <div>
                {field('nombre', 'Nombre')}
                {field('apellidos', 'Apellidos')}
              </div>
              {field('nif', 'NIF')}
              <label>
                Empresa
                <select
                  disabled={readonly || (creating && busy)}
                  value={draft.cliente_id}
                  onChange={(e) => edit('cliente_id', e.target.value)}
                >
                  <option value="">Seleccionar empresa</option>
                  {companies.map((c) => (
                    <option key={c.cliente_id} value={c.cliente_id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
          <section className="ui-panel">
            <div className="ui-head" data-tone="classification">
              <Phone />
              Comunicación
              <button
                aria-label="Acciones del contacto"
                disabled={!row || blocked}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  if (row) context(row, rect.left, rect.bottom)
                }}
              >
                <Ellipsis />
              </button>
            </div>
            <div className="ct-fields">
              {field('cargo', 'Cargo')}
              {field('telefono', 'Teléfono')}
              {field('email', 'Correo electrónico')}
            </div>
          </section>
          <section className="ui-panel ct-history">
            <div className="ui-tabs">
              <button
                disabled={!can('courses')}
                aria-pressed={tab === 'courses'}
                onClick={() => switchTab('courses')}
              >
                <GraduationCap />
                Cursos
              </button>
              <button aria-pressed={tab === 'company'} onClick={() => switchTab('company')}>
                <Building2 />
                Empresa
              </button>
            </div>
            {!row ? (
              <p>{creating ? 'Crea el contacto para consultar sus relaciones.' : 'Selecciona un contacto'}</p>
            ) : tab === 'courses' ? (
              <Courses key={JSON.stringify([id, revision, tick])} id={row.contacto_id} />
            ) : (
              <>
                <footer className="ui-tools">
                  <strong>{row.cliente_nombre}</strong>
                  <ActionButton action="open" disabled={blocked} onClick={open}>
                    Abrir ficha del cliente
                  </ActionButton>
                </footer>
                <div className="ct-scroll">
                  {!peers.length ? (
                    <p>Sin otros contactos en esta empresa</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>Otros contactos</th>
                          <th>Cargo</th>
                          <th>Teléfono</th>
                        </tr>
                      </thead>
                      <tbody>
                        {peers.map((r) => (
                          <tr
                            key={r.contacto_id}
                            onClick={() => {
                              if (!blocked) {
                                query('')
                                pick(r)
                              }
                            }}
                          >
                            <td>
                              <button disabled={blocked}>{nameOf(r)}</button>
                            </td>
                            <td>{r.cargo}</td>
                            <td>{r.telefono}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </div>
      {menu && row && (
        <div className="ui-menu ui-tools" ref={menuRef} style={{ left: menu.x, top: menu.y }}>
          <ActionButton action="open" onClick={open}>
            Abrir ficha del cliente
          </ActionButton>
          <ActionButton action="copy" disabled={!row.telefono} onClick={() => copy(row.telefono)}>
            Copiar teléfono
          </ActionButton>
          <ActionButton action="copy" disabled={!row.email} onClick={() => copy(row.email)}>
            Copiar correo electrónico
          </ActionButton>
          <ActionButton
            action="calendar"
            disabled={!can('courses')}
            onClick={() => {
              show(null)
              switchTab('courses')
            }}
          >
            Ver cursos asociados
          </ActionButton>
          <ActionButton action="delete" disabled={!can('contacts', 8)} onClick={remove}>
            Eliminar contacto
          </ActionButton>
        </div>
      )}
    </section>
  )
}
