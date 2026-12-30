import { daysInMonth, formatDate, monthLabel, toISO } from '../domain/dates'
import { formatMoneyShort } from '../domain/money'
import type { ISODate, YearMonth } from '../domain/schema'

export interface CalendarItem {
  key: string
  icon: string
  title: string
  /** Full description for the tooltip. */
  label: string
  amount: number
  tone: 'in' | 'out' | 'save' | 'move'
  upcoming: boolean
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const SIGN = { in: '+', out: '−', save: '', move: '' }

/** Month grid (Monday first) with each day's entries; tap a day to select it. */
export function MonthCalendar({
  month,
  items,
  today,
  selected,
  onSelect,
  onPrev,
  onNext,
}: {
  month: YearMonth
  items: Map<ISODate, CalendarItem[]>
  today: ISODate
  selected: ISODate | null
  onSelect: (date: ISODate) => void
  onPrev?: () => void
  onNext?: () => void
}) {
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const days = daysInMonth(y, m)
  const cells: Array<ISODate | null> = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => toISO(y, m, i + 1))]
  while (cells.length % 7) cells.push(null)

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button className="btn btn-sm" onClick={onPrev} disabled={!onPrev} aria-label="Previous month">
          ‹
        </button>
        <h2>{monthLabel(month, 'long')}</h2>
        <button className="btn btn-sm" onClick={onNext} disabled={!onNext} aria-label="Next month">
          ›
        </button>
      </div>
      <div className="cal-grid" role="grid" aria-label={monthLabel(month, 'long')}>
        {WEEKDAYS.map((d) => (
          <div key={d} className="cal-weekday" role="columnheader">
            {d}
          </div>
        ))}
        {cells.map((date, i) => {
          if (!date) return <div key={`blank-${i}`} className="cal-cell is-blank" aria-hidden />
          const list = items.get(date) ?? []
          const out = list.filter((x) => x.tone === 'out').reduce((s, x) => s + x.amount, 0)
          const inn = list.filter((x) => x.tone === 'in').reduce((s, x) => s + x.amount, 0)
          return (
            <button
              key={date}
              role="gridcell"
              className={`cal-cell ${date === today ? 'is-today' : ''} ${date === selected ? 'is-selected' : ''} ${date > today ? 'is-future' : ''}`}
              aria-label={`${formatDate(date)}: ${list.length} item${list.length === 1 ? '' : 's'}`}
              aria-pressed={date === selected}
              onClick={() => onSelect(date)}
            >
              <span className="cal-day">{Number(date.slice(8))}</span>
              <span className="cal-items">
                {list.slice(0, 3).map((x) => (
                  <span key={x.key} className={`cal-item tone-${x.tone} ${x.upcoming ? 'is-upcoming' : ''}`} title={x.label}>
                    <span className="cal-icon" aria-hidden>
                      {x.icon}
                    </span>
                    <span className="cal-title">{x.title}</span>
                    <span className="cal-amt">
                      {SIGN[x.tone]}
                      {formatMoneyShort(x.amount)}
                    </span>
                  </span>
                ))}
                {list.length > 3 && <span className="cal-more">+{list.length - 3}</span>}
              </span>
              {(out > 0 || inn > 0) && (
                <span className="cal-totals">
                  {inn > 0 && <span className="pos">+{formatMoneyShort(inn)}</span>}
                  {out > 0 && <span>−{formatMoneyShort(out)}</span>}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
