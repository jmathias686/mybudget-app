import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router'
import { fyLabel, fyOf } from '../domain/dates'
import type { Scope } from '../domain/splits'
import { useBudget } from '../state/budget'
import { useSession, useUnlocked } from '../state/session'
import { EntryForm } from './EntryForm'
import { ActiveFilters, FilterButton } from './Filters'
import { GlobalSearch } from './GlobalSearch'
import { Alert } from './ui'

const NAV = [
  { to: '/', label: 'Dashboard', icon: '▣', mobile: true },
  { to: '/transactions', label: 'Transactions', icon: '≡', mobile: true },
  { to: '/recurring', label: 'Recurring', icon: '↻', mobile: true },
  { to: '/accounts', label: 'Accounts', icon: '$', mobile: true },
  { to: '/plan', label: 'Plan', icon: '▦', mobile: false },
  { to: '/insights', label: 'Insights', icon: '◔', mobile: false },
  { to: '/mortgage', label: 'Mortgage', icon: '⌂', mobile: false },
  { to: '/shared', label: 'Shared', icon: '⇄', mobile: false },
  { to: '/goals', label: 'Goals', icon: '◎', mobile: false },
  { to: '/settings', label: 'Settings', icon: '⚙', mobile: false },
]

const scopeKey = (s: Scope) => (s.kind === 'person' ? `person:${s.personId}` : s.kind)
const parseScope = (v: string): Scope =>
  v.startsWith('person:') ? { kind: 'person', personId: v.slice(7) } : { kind: v as 'household' | 'joint' }

export function AppShell({ children }: { children: ReactNode }) {
  const { lock } = useSession()
  const session = useUnlocked()
  const b = useBudget()
  const [adding, setAdding] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const nav = NAV.filter((n) => n.to !== '/shared' || b.splitsOn)
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  const currentFy = fyOf(b.today, b.household.settings.fyStartMonth)
  const fyOptions = [currentFy - 1, currentFy, currentFy + 1]

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand">
          <img src="./favicon.svg" alt="" />
          MyBudget
        </div>
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className="nav-link">
            <span className="nav-icon" aria-hidden>
              {n.icon}
            </span>
            {n.label}
          </NavLink>
        ))}
        <div style={{ flex: 1 }} />
        <div className="muted small" style={{ padding: '0 12px' }}>
          Signed in as <strong>{b.me?.name ?? session.username}</strong>
          <br />
          {b.household.settings.name}
        </div>
      </aside>

      <div className="main">
        {session.backend.offline && (
          <div className="demo-banner offline-banner" role="status">
            Offline – showing your last synced data. Changes can’t be saved until you’re back online.{' '}
            <button className="btn btn-sm" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
        {session.mode === 'demo' && (
          <div className="demo-banner">Demo mode – fictional data, nothing is saved. Lock to exit.</div>
        )}
        <header className="topbar">
          <select
            className="input"
            style={{ width: 'auto' }}
            aria-label="Financial year"
            value={b.fy}
            onChange={(e) => b.setFy(Number(e.target.value))}
          >
            {fyOptions.map((y) => (
              <option key={y} value={y}>
                {fyLabel(y)}
              </option>
            ))}
          </select>
          <select
            className="input hide-mobile"
            style={{ width: 'auto' }}
            aria-label="Show amounts for"
            value={scopeKey(b.scope)}
            onChange={(e) => b.setScope(parseScope(e.target.value))}
          >
            <option value="household">Household</option>
            {b.household.people.map((p) => (
              <option key={p.id} value={`person:${p.id}`}>
                {b.splitsOn ? `${p.name}’s view` : `${p.name} (personal)`}
              </option>
            ))}
            <option value="joint">{b.splitsOn ? 'Joint only' : 'Shared'}</option>
          </select>
          <FilterButton />
          <GlobalSearch />
          <span className="spacer" />
          {b.saving && <span className="spinner" aria-label="Saving" />}
          <button className="btn btn-primary" onClick={() => setAdding(true)}>
            + Add
          </button>
          <button className="btn" onClick={() => lock('manual')} title="Lock (clears keys from memory)">
            🔒<span className="hide-mobile">Lock</span>
          </button>
        </header>
        <main className="content">
          <ActiveFilters />
          {b.error && !adding && (
            <Alert>
              {b.error}{' '}
              <button className="btn btn-sm btn-ghost" onClick={b.clearError}>
                Dismiss
              </button>
            </Alert>
          )}
          {children}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Main navigation">
        {nav.filter((n) => n.mobile).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className="nav-link" onClick={() => setMoreOpen(false)}>
            <span aria-hidden>{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
        <button
          className={`nav-link ${nav.some((n) => !n.mobile && n.to === pathname) ? 'active' : ''}`}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
        >
          <span aria-hidden>⋯</span>
          More
        </button>
        {moreOpen && (
          <div className="more-menu" role="menu">
            {nav.filter((n) => !n.mobile).map((n) => (
              <NavLink key={n.to} to={n.to} className="nav-link" role="menuitem" onClick={() => setMoreOpen(false)}>
                <span className="nav-icon" aria-hidden>
                  {n.icon}
                </span>
                {n.label}
              </NavLink>
            ))}
          </div>
        )}
      </nav>
      {adding && <EntryForm onClose={() => setAdding(false)} />}
    </div>
  )
}
