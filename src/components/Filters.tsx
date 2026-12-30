import { useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { filtersWhat, NO_ACCOUNT, NO_FILTERS, type Filters } from '../domain/filters'
import type { Scope } from '../domain/splits'
import { useBudget } from '../state/budget'
import { KIND_ICON } from './accountMeta'
import { bucketIcon, categoryIcon } from './icons'
import { Modal } from './ui'

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
const sameScope = (a: Scope, b: Scope) => a.kind === b.kind && (a.kind !== 'person' || (b.kind === 'person' && a.personId === b.personId))

/** Why some filters don't change what a page shows (balances and who-owes-whom always use everything). */
function pageNote(pathname: string, f: Filters): string | null {
  if (['/mortgage', '/shared', '/settings'].includes(pathname)) return 'Filters aren’t applied on this page.'
  if (pathname === '/accounts' && filtersWhat(f)) return 'Category and goal filters don’t apply to accounts.'
  if (pathname === '/goals' && f.categoryIds.length > 0) return 'Category filters don’t apply to goals.'
  return null
}

function FunnelIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden>
      <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />
    </svg>
  )
}

function Section({ title, onClear, children }: { title: string; onClear?: () => void; children: ReactNode }) {
  return (
    <section className="filter-section">
      <div className="filter-section-head">
        <h3>{title}</h3>
        {onClear && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
      {children}
    </section>
  )
}

function Choice({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="choice" aria-pressed={pressed} onClick={onClick}>
      {children}
    </button>
  )
}

/** Person, accounts, categories and goals – applied straight away and kept when switching tabs. */
export function FilterPanel({ onClose }: { onClose: () => void }) {
  const b = useBudget()
  const { household, filters: f } = b
  const set = (patch: Partial<Filters>) => b.setFilters({ ...f, ...patch })
  const accounts = household.accounts.filter((a) => !a.archived)
  const owners: Array<{ key: string; label: string }> = [
    ...household.people.map((p) => ({ key: p.id, label: p.name })),
    { key: 'joint', label: b.splitsOn ? 'Joint' : 'Shared' },
  ]
  const ownerOf = (a: (typeof accounts)[number]) => (a.ownership.type === 'joint' ? 'joint' : a.ownership.personId)
  const categories = household.categories.filter((c) => !c.archived)
  const groups = [...new Set(categories.map((c) => c.group))]
  const goals = household.buckets.filter((g) => !g.archived)
  const scopes: Array<{ scope: Scope; label: string }> = [
    { scope: { kind: 'household' }, label: 'Household' },
    ...household.people.map((p) => ({ scope: { kind: 'person', personId: p.id } as Scope, label: p.name })),
    { scope: { kind: 'joint' }, label: b.splitsOn ? 'Joint only' : 'Shared' },
  ]

  return (
    <Modal
      title="Filters"
      onClose={onClose}
      footer={
        <>
          <button className="btn" disabled={!b.filtering} onClick={() => b.setFilters(NO_FILTERS)}>
            Clear all
          </button>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="small muted" style={{ margin: 0 }}>
        Filters apply across Dashboard, Transactions, Recurring, Accounts, Plan, Insights and Goals, and are remembered on this device.
      </p>
      <Section title="Person">
        <div className="choice-group">
          {scopes.map(({ scope, label }) => (
            <Choice key={label} pressed={sameScope(scope, b.scope)} onClick={() => b.setScope(scope)}>
              {label}
            </Choice>
          ))}
        </div>
      </Section>
      <Section title="Accounts & cards" onClear={f.accountIds.length ? () => set({ accountIds: [] }) : undefined}>
        {owners.map(({ key, label }) => {
          const list = accounts.filter((a) => ownerOf(a) === key)
          if (list.length === 0) return null
          return (
            <div key={key} className="filter-group">
              <span className="filter-group-label">{label}</span>
              <div className="choice-group">
                {list.map((a) => (
                  <Choice key={a.id} pressed={f.accountIds.includes(a.id)} onClick={() => set({ accountIds: toggle(f.accountIds, a.id) })}>
                    {KIND_ICON[a.kind]} {a.name}
                  </Choice>
                ))}
              </div>
            </div>
          )
        })}
        <div className="choice-group">
          <Choice pressed={f.accountIds.includes(NO_ACCOUNT)} onClick={() => set({ accountIds: toggle(f.accountIds, NO_ACCOUNT) })}>
            ❔ No account set
          </Choice>
        </div>
      </Section>
      <Section title="Categories" onClear={f.categoryIds.length ? () => set({ categoryIds: [] }) : undefined}>
        {groups.map((g) => (
          <div key={g} className="filter-group">
            <span className="filter-group-label">{g}</span>
            <div className="choice-group">
              {categories
                .filter((c) => c.group === g)
                .map((c) => (
                  <Choice key={c.id} pressed={f.categoryIds.includes(c.id)} onClick={() => set({ categoryIds: toggle(f.categoryIds, c.id) })}>
                    {categoryIcon(c)} {c.name}
                  </Choice>
                ))}
            </div>
          </div>
        ))}
      </Section>
      <Section title="Goals" onClear={f.goalIds.length ? () => set({ goalIds: [] }) : undefined}>
        <div className="choice-group">
          {goals.map((g) => (
            <Choice key={g.id} pressed={f.goalIds.includes(g.id)} onClick={() => set({ goalIds: toggle(f.goalIds, g.id) })}>
              {bucketIcon(g)} {g.name}
            </Choice>
          ))}
        </div>
      </Section>
    </Modal>
  )
}

/** Opens the filter panel. `label` shows text on phones too (e.g. inside a page's own filter row). */
export function FilterButton({ label }: { label?: string }) {
  const b = useBudget()
  const { filters: f, scope } = b
  const [open, setOpen] = useState(false)
  const count = f.accountIds.length + f.categoryIds.length + f.goalIds.length
  // Phones hide the person dropdown, so the top-bar button shows who is selected.
  const who =
    scope.kind === 'household'
      ? 'All'
      : scope.kind === 'joint'
        ? b.splitsOn
          ? 'Joint'
          : 'Shared'
        : (b.household.people.find((p) => p.id === scope.personId)?.name ?? 'Person')
  return (
    <>
      <button
        className={`btn ${count ? 'is-filtering' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={label ? undefined : `Filters – ${who}${count ? `, ${count} on` : ''}`}
      >
        <FunnelIcon />
        {label ? (
          <span>{label}</span>
        ) : (
          <>
            <span className="hide-mobile">Filters</span>
            <span className="show-mobile">{who}</span>
          </>
        )}
        {count > 0 && <span className="count-badge">{count}</span>}
      </button>
      {open && <FilterPanel onClose={() => setOpen(false)} />}
    </>
  )
}

/** Strip under the top bar listing the active filters; each can be removed with one tap. */
export function ActiveFilters() {
  const b = useBudget()
  const { pathname } = useLocation()
  const [editing, setEditing] = useState(false)
  const { household, filters: f } = b
  if (!b.filtering) return null
  const account = (id: string) => household.accounts.find((a) => a.id === id)
  const chips = [
    ...f.accountIds.map((id) => ({
      key: `a:${id}`,
      label: id === NO_ACCOUNT ? '❔ No account set' : `${KIND_ICON[account(id)!.kind]} ${account(id)!.name}`,
      remove: () => b.setFilters({ ...f, accountIds: f.accountIds.filter((x) => x !== id) }),
    })),
    ...f.categoryIds.map((id) => {
      const c = household.categories.find((x) => x.id === id)
      return { key: `c:${id}`, label: `${categoryIcon(c)} ${c?.name}`, remove: () => b.setFilters({ ...f, categoryIds: f.categoryIds.filter((x) => x !== id) }) }
    }),
    ...f.goalIds.map((id) => {
      const g = household.buckets.find((x) => x.id === id)
      return { key: `g:${id}`, label: `${bucketIcon(g)} ${g?.name}`, remove: () => b.setFilters({ ...f, goalIds: f.goalIds.filter((x) => x !== id) }) }
    }),
  ]
  const note = pageNote(pathname, f)
  return (
    <div className="filter-bar" role="region" aria-label="Active filters">
      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
        <FunnelIcon /> Filtered:
      </button>
      {chips.map((c) => (
        <span key={c.key} className="chip filter-chip">
          {c.label}
          <button type="button" onClick={c.remove} aria-label={`Remove filter ${c.label}`}>
            ✕
          </button>
        </span>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => b.setFilters(NO_FILTERS)}>
        Clear all
      </button>
      {note && <span className="small muted">{note}</span>}
      {editing && <FilterPanel onClose={() => setEditing(false)} />}
    </div>
  )
}
