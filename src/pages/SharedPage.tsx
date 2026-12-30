import { useState } from 'react'
import { Navigate } from 'react-router'
import { SettlementForm } from '../components/forms'
import { Card, EmptyState, Money, PayerChip, PersonChip, Segmented } from '../components/ui'
import { jointBalances, settleUp } from '../domain/balances'
import { formatDate } from '../domain/dates'
import { formatMoney, formatPct } from '../domain/money'
import type { SplitRule } from '../domain/schema'
import { allocateCents, describeSplit, splitAmount } from '../domain/splits'
import { useBudget } from '../state/budget'

function DefaultSplitEditor() {
  const b = useBudget()
  const { household, ctx } = b
  const rule = household.settings.defaultSplit
  const people = household.people
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    Object.fromEntries(people.map((p) => [p.id, rule.method === 'weights' ? String(rule.weights[p.id] ?? 0) : '50'])),
  )
  const save = (split: SplitRule) =>
    b.updateHousehold((h) => ({ ...h, settings: { ...h.settings, defaultSplit: split } }))
  const method = rule.method === 'weights' ? 'weights' : rule.method === 'income-ratio' ? 'income-ratio' : 'equal'

  return (
    <div className="stack">
      <Segmented
        label="Default split for joint costs"
        value={method}
        onChange={(m) =>
          save(
            m === 'weights'
              ? { method: 'weights', weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v) || 0])) }
              : { method: m },
          )
        }
        options={[
          { value: 'equal', label: 'Equal' },
          { value: 'income-ratio', label: 'By income' },
          { value: 'weights', label: 'Custom %' },
        ]}
      />
      {method === 'weights' && (
        <div className="row">
          {people.map((p) => (
            <label key={p.id} className="row small">
              {p.name}
              <input
                className="input num"
                style={{ width: 70 }}
                inputMode="decimal"
                value={weights[p.id] ?? ''}
                onChange={(e) => setWeights({ ...weights, [p.id]: e.target.value })}
                onBlur={() =>
                  save({ method: 'weights', weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v) || 0])) })
                }
              />
              %
            </label>
          ))}
        </div>
      )}
      <div className="muted small">Current default: {describeSplit(rule, people, ctx)}</div>
    </div>
  )
}

export function SharedPage() {
  const b = useBudget()
  const { household, ctx, actuals, settlements, allActuals, allSettlements } = b
  const people = household.people
  const person = (id: string) => people.find((p) => p.id === id)
  const balances = jointBalances(allActuals, allSettlements, ctx)
  const transfers = settleUp(balances)
  const [settling, setSettling] = useState<{ from: string; to: string; amount: number } | null>(null)

  const joint = actuals.filter((t) => t.ownership.type === 'joint').sort((a, c) => c.date.localeCompare(a.date))
  const jointTotal = joint.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0)
  const incomeShares = allocateCents(10_000, ctx.incomeWeights, ctx.personIds)

  if (!b.splitsOn) return <Navigate to="/" replace />
  return (
    <>
      <div className="page-header">
        <h1>Shared costs</h1>
      </div>

      <div className="grid grid-2">
        <Card title="Balance (all time)">
          {transfers.length === 0 ? (
            <EmptyState title="All square 🎉">No one owes anything.</EmptyState>
          ) : (
            <div className="stack">
              {transfers.map((t) => (
                <div key={`${t.from}-${t.to}`} className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="row" style={{ fontSize: '1.1rem' }}>
                    <PersonChip person={person(t.from)} /> owes <PersonChip person={person(t.to)} />
                    <strong>
                      <Money cents={t.amount} />
                    </strong>
                  </span>
                  <button className="btn btn-primary" onClick={() => setSettling(t)}>
                    Settle up
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="table">
              <tbody>
                {people.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <PersonChip person={p} />
                    </td>
                    <td className="num">
                      <Money cents={balances[p.id] ?? 0} signed tone />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Positive = is owed. Counts shared costs one person paid (including regular bills set to a person) and anything paid on someone else’s behalf. Anything paid from the joint account doesn’t create a balance.</p>
        </Card>

        <Card title="How joint costs are split">
          <DefaultSplitEditor />
          <h3 style={{ marginTop: 16 }}>Planned income share</h3>
          <div className="row">
            {people.map((p) => (
              <span key={p.id} className="chip">
                <span className="dot" style={{ background: p.colour }} />
                {p.name} {formatPct((incomeShares[p.id] ?? 0) / 10_000)}
              </span>
            ))}
          </div>
          <p className="muted small">“By income” uses each person’s planned net income for the FY from the Plan page.</p>
        </Card>
      </div>

      <Card title="Joint transactions" actions={<span className="muted small">Total joint spending {formatMoney(jointTotal)}</span>}>
        {joint.length === 0 ? (
          <EmptyState title="No joint transactions yet" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Paid by</th>
                  <th className="num">Total</th>
                  {people.map((p) => (
                    <th key={p.id} className="num">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {joint.slice(0, 100).map((t) => {
                  const shares = splitAmount(t.amount, t.ownership, ctx)
                  return (
                    <tr key={t.id}>
                      <td className="muted">{formatDate(t.date)}</td>
                      <td>{t.description}</td>
                      <td>
                        <PayerChip payerId={t.paidBy} people={people} />
                      </td>
                      <td className="num">{formatMoney(t.amount)}</td>
                      {people.map((p) => (
                        <td key={p.id} className="num muted">
                          {formatMoney(shares[p.id] ?? 0)}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Settlements this financial year">
        {settlements.length === 0 ? (
          <EmptyState title="No settlements recorded" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {[...settlements]
                  .sort((a, c) => c.date.localeCompare(a.date))
                  .map((s) => (
                    <tr key={s.id}>
                      <td className="muted">{formatDate(s.date)}</td>
                      <td>
                        <span className="row">
                          <PersonChip person={person(s.from)} /> → <PersonChip person={person(s.to)} />
                        </span>
                      </td>
                      <td className="muted">{s.note}</td>
                      <td className="num">{formatMoney(s.amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {settling && <SettlementForm initial={settling} onClose={() => setSettling(null)} />}
    </>
  )
}
