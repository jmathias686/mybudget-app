import type { DashboardLayout } from '../state/prefs'
import { normaliseOrder, DEFAULT_ORDER } from './dashboardWidgets'
import { Card } from './ui'

export function DashboardCustomise({
  layout,
  titles,
  onChange,
  onClose,
}: {
  layout: DashboardLayout
  titles: Record<string, string>
  onChange: (l: DashboardLayout) => void
  onClose: () => void
}) {
  const order = normaliseOrder(layout.order)
  const move = (i: number, d: number) => {
    const next = [...order]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onChange({ ...layout, order: next })
  }
  const toggle = (id: string) =>
    onChange({ ...layout, order, hidden: layout.hidden.includes(id) ? layout.hidden.filter((x) => x !== id) : [...layout.hidden, id] })
  return (
    <Card
      title="Customise dashboard"
      actions={
        <div className="row">
          <button className="btn btn-sm" onClick={() => onChange({ order: [...DEFAULT_ORDER], hidden: [] })}>
            Reset
          </button>
          <button className="btn btn-sm btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Show, hide and reorder the widgets below the key figures. Saved on this device.
      </p>
      <div className="stack" style={{ gap: 4 }}>
        {order.map((id, i) => (
          <div key={id} className="dash-custom-row">
            <label className="row">
              <input type="checkbox" checked={!layout.hidden.includes(id)} onChange={() => toggle(id)} />
              {titles[id]}
            </label>
            <span className="row">
              <button className="btn btn-sm btn-ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${titles[id]} up`}>
                ▲
              </button>
              <button className="btn btn-sm btn-ghost" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${titles[id]} down`}>
                ▼
              </button>
            </span>
          </div>
        ))}
      </div>
    </Card>
  )
}
