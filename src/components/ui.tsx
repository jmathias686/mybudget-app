import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import type { PasswordCheck } from '../crypto/passwordPolicy'
import { JOINT_COLOUR } from '../domain/defaults'
import { formatMoney } from '../domain/money'
import { JOINT_PAYER, type Cents, type Ownership, type Person } from '../domain/schema'
import { describeSplit, type SplitContext } from '../domain/splits'

export function Card({
  title,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-header">
          {typeof title === 'string' ? <h2>{title}</h2> : title}
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Stat({ label, value, sub, to }: { label: string; value: ReactNode; sub?: ReactNode; /** Drill-down link. */ to?: string }) {
  return (
    <div className="card">
      <div className="stat-label">
        {to ? (
          <Link to={to} className="stat-link" title="See the transactions">
            {label} ›
          </Link>
        ) : (
          label
        )}
      </div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

export function Money({ cents, signed = false, tone = false }: { cents: Cents; signed?: boolean; tone?: boolean }) {
  const cls = tone ? (cents > 0 ? 'pos' : cents < 0 ? 'neg' : '') : ''
  return <span className={`num ${cls}`}>{formatMoney(cents, { signed })}</span>
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <div className="small">{children}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row" role="status">
      <span className="spinner" aria-hidden />
      {label && <span>{label}</span>}
    </span>
  )
}

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : undefined}>
      {children}
    </div>
  )
}

export function Field({
  label,
  hint,
  error,
  group = false,
  children,
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  /** Use for composite controls (button groups): a <label> would forward clicks to the first button. */
  group?: boolean
  children: ReactNode
}) {
  const id = useId()
  const extras = (
    <>
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </>
  )
  if (group)
    return (
      <div className="field" role="group" aria-labelledby={id}>
        <span id={id}>{label}</span>
        {children}
        {extras}
      </div>
    )
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {extras}
    </label>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: Array<{ value: T; label: ReactNode }>
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Modal({
  title,
  onClose,
  children,
  footer,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  const titleId = useId()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // Portal: a modal opened from the sticky top bar would otherwise be clipped by its backdrop-filter.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function PersonChip({ person }: { person?: Person }) {
  if (!person) return <span className="chip">Unknown</span>
  return (
    <span className="chip">
      <span className="dot" style={{ background: person.colour }} />
      {person.name}
    </span>
  )
}

export function PayerChip({ payerId, people }: { payerId: string; people: Person[] }) {
  if (payerId === JOINT_PAYER)
    return (
      <span className="chip">
        <span className="dot" style={{ background: JOINT_COLOUR }} />
        Joint account
      </span>
    )
  return <PersonChip person={people.find((p) => p.id === payerId)} />
}

export function OwnershipBadge({ ownership, people, ctx }: { ownership: Ownership; people: Person[]; ctx: SplitContext }) {
  if (ownership.type === 'personal') return <PersonChip person={people.find((p) => p.id === ownership.personId)} />
  return (
    <span className="chip" title="Shared cost">
      <span className="dot" style={{ background: JOINT_COLOUR }} />
      {ctx.splitsEnabled === false ? 'Shared' : `Joint · ${describeSplit(ownership.split, people, ctx)}`}
    </span>
  )
}

export function PasswordStrength({ check }: { check: PasswordCheck | null }) {
  if (!check) return null
  const colours = ['#dc2626', '#f97316', '#eab308', '#22c55e', '#16a34a']
  const labels = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong']
  return (
    <div className="stack" style={{ gap: 4 }} aria-live="polite">
      <div className="strength" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={i <= check.score ? { background: colours[check.score] } : undefined} />
        ))}
      </div>
      <span className="field-hint">
        {labels[check.score]}
        {check.problems.length > 0 && ` – ${check.problems.join('; ')}`}
      </span>
    </div>
  )
}

export function Progress({ value, colour }: { value: number; colour: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%`, background: colour }} />
    </div>
  )
}
