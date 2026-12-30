import { Link } from 'react-router'
import { goalBalance, summariseAccounts } from '../domain/accounts'
import { monthOf } from '../domain/dates'
import { formatMoney, formatPct } from '../domain/money'
import { totalFigures } from '../domain/projections'
import type { FyMonthRow } from '../domain/projections'
import { useBudget } from '../state/budget'
import { KIND_ICON } from './accountMeta'
import { bucketIcon } from './icons'
import { Card, Progress } from './ui'

export function AccountsWidget() {
  const b = useBudget()
  const { household, actuals, allActuals, today } = b
  const s = summariseAccounts(household, actuals, allActuals, today, { account: b.accountVisible, goal: b.goalVisible })
  const top = household.accounts
    .filter((a) => !a.archived && a.kind !== 'credit' && b.accountVisible(a))
    .map((a) => ({ a, money: s.balances.get(a.id) ?? 0 }))
    .sort((x, y) => y.money - x.money)
    .slice(0, 5)
  return (
    <Card title="Accounts" actions={<Link to="/accounts">All accounts →</Link>}>
      <div className="mortgage-mini">
        <div>
          <div className="stat-label">Cash & savings</div>
          <div className="stat-value">{formatMoney(s.cash, { cents: false })}</div>
        </div>
        <div>
          <div className="stat-label">Investments</div>
          <div className="stat-value">{formatMoney(s.investments, { cents: false })}</div>
        </div>
        <div>
          <div className="stat-label">Credit owed</div>
          <div className="stat-value">{formatMoney(s.creditOwed, { cents: false })}</div>
        </div>
      </div>
      <div className="stack" style={{ gap: 4, marginTop: 12 }}>
        {top.map(({ a, money }) => (
          <div key={a.id} className="row small" style={{ justifyContent: 'space-between' }}>
            <span>
              {KIND_ICON[a.kind]} {a.name}
            </span>
            <span className="num">{formatMoney(money, { cents: false })}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}

export function SavingsWidget({ rows }: { rows: FyMonthRow[] }) {
  const b = useBudget()
  const { household, actuals, allActuals, today } = b
  const s = summariseAccounts(household, actuals, allActuals, today, { account: b.accountVisible, goal: b.goalVisible })
  const toDate = rows.filter((r) => r.month <= monthOf(today))
  const saved = totalFigures(toDate.map((r) => r.actual)).savings
  const planned = totalFigures(toDate.map((r) => r.plan)).savings
  const goals = household.buckets
    .filter((g) => !g.archived && g.kind !== 'spending' && b.goalVisible(g))
    .map((g) => ({ g, balance: goalBalance(g, actuals) }))
    .sort((x, y) => y.balance - x.balance)
    .slice(0, 4)
  return (
    <Card title="Total savings" actions={<Link to="/goals">Goals →</Link>}>
      <div className="mortgage-mini">
        <div>
          <div className="stat-label">In goals</div>
          <div className="stat-value">{formatMoney(s.goalsSaved, { cents: false })}</div>
        </div>
        <div>
          <div className="stat-label">Saved this FY</div>
          <div className="stat-value">{formatMoney(saved, { cents: false })}</div>
          <div className="stat-sub">{planned > 0 ? `${formatPct(saved / planned)} of plan to date` : ' '}</div>
        </div>
        <div>
          <div className="stat-label">Savings + investments</div>
          <div className="stat-value">{formatMoney(s.cash + s.investments, { cents: false })}</div>
        </div>
      </div>
      <div className="stack" style={{ gap: 8, marginTop: 12 }}>
        {goals.map(({ g, balance }) => (
          <div key={g.id} className="stack" style={{ gap: 2 }}>
            <div className="row small" style={{ justifyContent: 'space-between' }}>
              <span>
                {bucketIcon(g)} {g.name}
              </span>
              <span className="num">
                {formatMoney(balance, { cents: false })}
                {g.target ? ` / ${formatMoney(g.target, { cents: false })}` : ''}
              </span>
            </div>
            {g.target ? <Progress value={balance / g.target} colour={g.colour} /> : null}
          </div>
        ))}
      </div>
    </Card>
  )
}
