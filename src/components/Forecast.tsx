import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { summariseAccounts } from '../domain/accounts'
import { addDays, addMonthsClamped, formatDate } from '../domain/dates'
import { cashFlowForecast, forecastEntries, type Forecast } from '../domain/forecast'
import { formatMoney } from '../domain/money'
import { useBudget } from '../state/budget'
import { ForecastChart } from './charts'
import { Alert, Card, Segmented } from './ui'

const HORIZONS = { '3': 3, '6': 6, '12': 12 } as const
type Horizon = keyof typeof HORIZONS

function useForecast(months: number): Forecast {
  const b = useBudget()
  const { household, plans, actuals, allActuals, today } = b
  return useMemo(() => {
    const to = addMonthsClamped(today, months)
    const balances = summariseAccounts(household, actuals, allActuals, today).balances
    return cashFlowForecast(household, forecastEntries(plans, household, addDays(today, 1), to), balances, today, to)
  }, [household, plans, actuals, allActuals, today, months])
}

/** Dashboard banner: accounts projected to go negative in the next 3 months. */
export function ForecastWarnings() {
  const b = useBudget()
  const f = useForecast(3)
  if (f.warnings.length === 0) return null
  const name = (id: string) => b.household.accounts.find((a) => a.id === id)?.name ?? 'An account'
  return (
    <Alert kind="warn">
      {f.warnings.map((w) => `${name(w.accountId)} is projected to go below $0 on ${formatDate(w.date)} (${formatMoney(w.balance, { cents: false })})`).join(' · ')}
      {' – '}
      <Link to="/accounts">see forecast</Link>
    </Alert>
  )
}

/** Accounts tab: projected balances from scheduled income, bills, savings and transfers. */
export function ForecastCard() {
  const b = useBudget()
  const { household } = b
  const [horizon, setHorizon] = useState<Horizon>('6')
  const [accountId, setAccountId] = useState('')
  const f = useForecast(HORIZONS[horizon])
  const accounts = household.accounts.filter((a) => !a.archived)
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '?'
  const data = f.points.map((p) => ({
    label: formatDate(p.date).replace(/ \d{4}$/, ''),
    total: p.totalCash,
    account: accountId ? p.byAccount[accountId] : undefined,
  }))
  const end = f.points.at(-1)
  const start = f.points[0]

  return (
    <Card
      title="Cash-flow forecast"
      actions={
        <Segmented
          label="Horizon"
          value={horizon}
          onChange={setHorizon}
          options={[
            { value: '3', label: '3 mo' },
            { value: '6', label: '6 mo' },
            { value: '12', label: '12 mo' },
          ]}
        />
      }
    >
      {f.warnings.length > 0 && (
        <Alert kind="warn">
          {f.warnings.map((w) => `${name(w.accountId)} drops below $0 on ${formatDate(w.date)} (${formatMoney(w.balance, { cents: false })})`).join(' · ')}.
          Move a transfer earlier or top it up.
        </Alert>
      )}
      <div className="row small" style={{ margin: '8px 0' }}>
        <select className="input" style={{ width: 'auto' }} aria-label="Highlight account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">Total cash only</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        {start && end && (
          <span className="muted">
            Total cash {formatMoney(start.totalCash, { cents: false })} today → <strong>{formatMoney(end.totalCash, { cents: false })}</strong> by{' '}
            {formatDate(end.date)}
          </span>
        )}
      </div>
      <ForecastChart data={data} accountName={accountId ? name(accountId) : undefined} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Account</th>
              <th className="num">Today</th>
              <th className="num">Lowest</th>
              <th className="num">At end</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => {
              const low = f.lowest[a.id]
              return (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td className="num">{formatMoney(start?.byAccount[a.id] ?? 0, { cents: false })}</td>
                  <td className={`num ${low && low.balance < 0 && a.kind !== 'credit' ? 'neg' : ''}`}>
                    {low ? `${formatMoney(low.balance, { cents: false })} · ${formatDate(low.date).replace(/ \d{4}$/, '')}` : '–'}
                  </td>
                  <td className="num">{formatMoney(end?.byAccount[a.id] ?? 0, { cents: false })}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted">
        Based on today’s estimated balances plus every scheduled income, bill, savings transfer and account transfer.
        {f.unassigned > 0 && ` ${f.unassigned} upcoming occurrences don’t have an account set, so they aren’t included – set accounts on them in Recurring.`}
        {' '}One-off spending isn’t predicted.
      </p>
    </Card>
  )
}
