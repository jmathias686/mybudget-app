import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { fyOf } from '../domain/dates'
import { searchAll, type SearchGroup } from '../domain/search'
import { useBudget } from '../state/budget'
import { Modal } from './ui'

const ORDER: SearchGroup[] = ['Transactions', 'Regular items', 'Goals', 'Accounts', 'Categories', 'Loans']

function SearchDialog({ onClose }: { onClose: () => void }) {
  const b = useBudget()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const results = useMemo(
    () => searchAll(query, b.household, b.plans, b.ledgers, (d) => fyOf(d, b.household.settings.fyStartMonth)),
    [query, b.household, b.plans, b.ledgers],
  )
  const open = (r: (typeof results)[number]) => {
    // A result from another financial year: switch to it first (the page then loads with the same address).
    if (r.fy !== undefined && r.fy !== b.fy) b.setFy(r.fy)
    navigate(r.to)
    onClose()
  }
  return (
    <Modal title="Search" onClose={onClose}>
      <input
        className="input"
        type="search"
        autoFocus
        placeholder="Search everything – bills, purchases, goals, accounts, amounts…"
        aria-label="Search everything"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && results[0] && open(results[0])}
      />
      {query.trim().length >= 2 && results.length === 0 && <span className="muted">Nothing found for “{query.trim()}”.</span>}
      {query.trim().length < 2 && <span className="small muted">Type at least two letters. Searches every financial year.</span>}
      {ORDER.map((g) => {
        const list = results.filter((r) => r.group === g)
        if (list.length === 0) return null
        return (
          <div key={g}>
            <div className="tx-day">{g}</div>
            {list.map((r) => (
              <button key={r.key} className="plan-row" onClick={() => open(r)}>
                <span className="tx-icon" aria-hidden>
                  {r.icon}
                </span>
                <span className="tx-main">
                  <span className="tx-title">{r.title}</span>
                  <span className="small muted">{r.detail}</span>
                </span>
                <span className="muted" aria-hidden>
                  ›
                </span>
              </button>
            ))}
          </div>
        )
      })}
    </Modal>
  )
}

/** Top-bar search button; `/` opens it on desktop (when not typing in a field). */
export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)} aria-label="Search" title="Search (press /)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m16 16 4.5 4.5" />
        </svg>
      </button>
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </>
  )
}
