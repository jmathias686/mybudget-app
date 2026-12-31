import { useState } from 'react'
import { formatDate, fyOf, fyRange, todayISO } from '../domain/dates'
import { loanSeries, MORTGAGE_CATEGORY_ID, normaliseRepayments, possibleRepaymentSeries, repaymentCandidates, repaymentChange } from '../domain/loans'
import { formatMoney, parseMoney } from '../domain/money'
import { FREQUENCY_LABELS } from '../domain/recurrence'
import { PERIODS_PER_YEAR, periodsBetween, requiredRepayment } from '../domain/mortgage'
import { newId, upsertById } from '../domain/records'
import { JOINT_PAYER, LOAN_FREQUENCIES, type Loan, type LoanFrequency } from '../domain/schema'
import { useBudget } from '../state/budget'
import { AccountForm } from './AccountForm'
import { accountLabel } from './accountMeta'
import { fixLines } from './loanView'
import { ChoiceGroup, MoneyInput, PayerPicker } from './inputs'
import { Alert, Field, Modal } from './ui'

const FREQ_LABEL: Record<LoanFrequency, string> = { weekly: 'Weekly', fortnightly: 'Fortnightly', monthly: 'Monthly' }
const toInput = (c?: number) => (c === undefined ? '' : (c / 100).toFixed(2))

export function LoanForm({ existing, onClose }: { existing?: Loan; onClose: () => void }) {
  const b = useBudget()
  const { household } = b
  const fyStartMonth = household.settings.fyStartMonth
  const currentFy = fyOf(b.today, fyStartMonth)
  const fyDates = fyRange(currentFy, fyStartMonth)
  const fyPlan = b.plans[currentFy]
  const linked = existing && fyPlan ? loanSeries(existing, b.plans, fyPlan) : []
  const [name, setName] = useState(existing?.name ?? 'Home loan')
  const [lender, setLender] = useState(existing?.lender ?? '')
  const [owner, setOwner] = useState(existing ? (existing.ownership.type === 'joint' ? 'joint' : existing.ownership.personId) : 'joint')
  const [balance, setBalance] = useState(toInput(existing?.balance))
  const [asOf, setAsOf] = useState(existing?.balanceAsOf ?? todayISO())
  const [rate, setRate] = useState(existing ? String(existing.annualRatePct) : '')
  const [type, setType] = useState<Loan['repaymentType']>(existing?.repaymentType ?? 'principal-and-interest')
  const [repayment, setRepayment] = useState(toInput(existing?.repayment))
  const [frequency, setFrequency] = useState<LoanFrequency>(existing?.repaymentFrequency ?? 'fortnightly')
  const [termEnd, setTermEnd] = useState(existing?.termEndDate ?? '')
  const [propertyValue, setPropertyValue] = useState(toInput(existing?.propertyValue))
  const [offsetIds, setOffsetIds] = useState<string[]>(existing?.offsetAccountIds ?? [])
  const [countRepayments, setCountRepayments] = useState(existing?.countRepayments ?? true)
  const [countFrom, setCountFrom] = useState(existing?.countRepaymentsFrom ?? fyDates.start)
  // Older loans have no repayment date: use the linked series' dates rather than today (which would shift every repayment).
  const [repaymentDate, setRepaymentDate] = useState(existing?.repaymentStartDate ?? linked.at(-1)?.schedule.startDate ?? todayISO())
  const [adoptId, setAdoptId] = useState('')
  const [chargeDay, setChargeDay] = useState(existing?.interestChargeDay ? String(existing.interestChargeDay) : '')
  const [accountId, setAccountId] = useState(existing?.accountId ?? '')
  const [paidBy, setPaidBy] = useState(existing?.paidBy ?? JOINT_PAYER)
  const [newAccount, setNewAccount] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const accounts = [...household.accounts]
    .filter((a) => !a.archived || offsetIds.includes(a.id))
    .sort((x, y) => Number(y.kind === 'offset') - Number(x.kind === 'offset'))

  const minRepayment = (() => {
    const bal = parseMoney(balance)
    const r = Number(rate)
    if (!bal || !termEnd || !Number.isFinite(r)) return null
    const ppy = PERIODS_PER_YEAR[frequency]
    return requiredRepayment(bal, r, periodsBetween(asOf, termEnd, ppy), ppy)
  })()

  const build = (): { loan: Loan } | { error: string } => {
    const bal = parseMoney(balance)
    const rep = parseMoney(repayment || '0')
    const r = Number(rate)
    if (!name.trim()) return { error: 'Give the loan a name' }
    if (bal === null || bal <= 0) return { error: 'Enter the current loan balance' }
    if (!rate.trim() || !Number.isFinite(r) || r < 0 || r > 30) return { error: 'Enter the interest rate as a percentage, e.g. 6.09' }
    if (rep === null || (type === 'principal-and-interest' && rep <= 0)) return { error: 'Enter the repayment amount' }
    const pv = propertyValue.trim() ? parseMoney(propertyValue) : undefined
    if (pv === null) return { error: 'Enter a valid property value' }

    const day = chargeDay.trim() ? Number(chargeDay) : undefined
    if (day !== undefined && !(Number.isInteger(day) && day >= 1 && day <= 31)) return { error: 'Interest charge day must be 1–31' }
    const loan: Loan = {
      ...existing,
      id: existing?.id ?? newId(),
      name: name.trim(),
      lender: lender.trim() || undefined,
      ownership: owner === 'joint' ? { type: 'joint' } : { type: 'personal', personId: owner },
      balance: bal,
      balanceAsOf: asOf,
      annualRatePct: r,
      repaymentType: type,
      repayment: rep,
      repaymentFrequency: frequency,
      repaymentStartDate: repaymentDate,
      interestChargeDay: day,
      termEndDate: termEnd || undefined,
      propertyValue: pv,
      offsetAccountIds: offsetIds,
      accountId: accountId || undefined,
      paidBy,
      countRepayments,
      countRepaymentsFrom: countFrom || undefined,
      archived: existing?.archived ?? false,
    }
    return { loan }
  }

  const save = async () => {
    const built = build()
    if ('error' in built) return setError(built.error)
    if (await b.saveLoan(built.loan, adoptId ? [adoptId] : [])) onClose()
  }

  // What saving will do to the counted repayments this financial year.
  const others =
    fyPlan && existing ? possibleRepaymentSeries(existing, household, b.plans, fyPlan) : fyPlan ? possibleRepaymentSeries({ id: '', name, categoryId: MORTGAGE_CATEGORY_ID } as Loan, household, b.plans, fyPlan) : []
  const preview = (() => {
    const built = build()
    if (!countRepayments || 'error' in built || !fyPlan) return null
    const loan = { ...built.loan, categoryId: built.loan.categoryId ?? MORTGAGE_CATEGORY_ID }
    const from = loan.countRepaymentsFrom && loan.countRepaymentsFrom > fyDates.start ? loan.countRepaymentsFrom : fyDates.start
    const hh = { ...household, loans: upsertById(household.loans, loan) }
    const adopt = [...repaymentCandidates(loan, hh, b.plans, fyPlan), ...fyPlan.recurring.filter((r) => r.id === adoptId)]
    const res = normaliseRepayments({ plan: fyPlan, plans: b.plans, loan, range: fyDates, from, today: b.today, adopt, applyLoanDetails: true, newId: () => 'preview', t: { actor: '', now: '' } })
    const change = repaymentChange(res.before, res.after)
    if (linked.length === 0 && res.merged.length === 0)
      return change.added.length ? [`Counts ${change.added.length} repayments from ${formatDate(change.added[0].date)} as expenses`] : []
    return fixLines({ loan, from, change, merged: res.merged, wrongCategory: [...linked, ...res.merged].some((r) => r.categoryId !== loan.categoryId) })
  })()

  if (newAccount)
    return (
      <AccountForm
        defaultKind="offset"
        onClose={() => {
          setNewAccount(false)
        }}
      />
    )

  return (
    <Modal
      title={existing ? `Edit ${existing.name}` : 'Add a loan'}
      onClose={onClose}
      footer={
        <>
          <span />
          <div className="row">
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save} disabled={b.saving}>
              Save
            </button>
          </div>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Lender (optional)">
          <input className="input" value={lender} onChange={(e) => setLender(e.target.value)} />
        </Field>
      </div>
      <Field label="Whose loan" group>
        <ChoiceGroup
          label="Owner"
          value={owner}
          onChange={setOwner}
          options={[...household.people.map((p) => ({ value: p.id, label: p.name })), { value: 'joint', label: '👫 Joint' }]}
        />
      </Field>
      <div className="form-grid">
        <Field label="Amount owed (principal)">
          <MoneyInput value={balance} onChange={setBalance} required />
        </Field>
        <Field label="As of" hint="Update any time from your banking app">
          <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <Field label="Interest rate (% p.a.)">
          <input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="6.09" style={{ textAlign: 'left' }} />
        </Field>
        <Field label="Property value (optional)" hint="For loan-to-value ratio">
          <MoneyInput value={propertyValue} onChange={setPropertyValue} />
        </Field>
      </div>
      <Field label="Repayment type" group>
        <ChoiceGroup
          label="Repayment type"
          value={type}
          onChange={setType}
          options={[
            { value: 'principal-and-interest', label: 'Principal & interest' },
            { value: 'interest-only', label: 'Interest only' },
          ]}
        />
      </Field>
      <div className="form-grid">
        <Field label="Repayment amount" hint={type === 'interest-only' ? 'Used for the plan; the calculator assumes interest only' : undefined}>
          <MoneyInput value={repayment} onChange={setRepayment} />
        </Field>
        <Field label="Frequency">
          <select className="input" value={frequency} onChange={(e) => setFrequency(e.target.value as LoanFrequency)}>
            {LOAN_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {FREQ_LABEL[f]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Loan term ends (optional)">
          <input className="input" type="date" value={termEnd} onChange={(e) => setTermEnd(e.target.value)} />
        </Field>
      </div>
      {minRepayment !== null && type === 'principal-and-interest' && (
        <div className="small muted">
          Minimum to finish by the term end without an offset: {formatMoney(minRepayment)} {FREQ_LABEL[frequency].toLowerCase()}
        </div>
      )}

      <Field label="Offset accounts" group hint="Their balances reduce the interest charged">
        <div className="stack" style={{ gap: 6 }}>
          {accounts.length === 0 && <span className="small muted">No accounts yet.</span>}
          {accounts.map((a) => (
            <label key={a.id} className="row small">
              <input
                type="checkbox"
                checked={offsetIds.includes(a.id)}
                onChange={(e) => setOffsetIds(e.target.checked ? [...offsetIds, a.id] : offsetIds.filter((x) => x !== a.id))}
              />
              {accountLabel(a)}
            </label>
          ))}
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setNewAccount(true)}>
            + New offset account
          </button>
        </div>
      </Field>

      <div className="form-grid">
        <Field label="Any repayment date" hint="A recent or upcoming repayment – sets which days repayments fall on">
          <input className="input" type="date" value={repaymentDate} onChange={(e) => setRepaymentDate(e.target.value)} />
        </Field>
        <Field label="Interest charged on day (optional)" hint="Day of month the bank debits interest; blank = with each repayment">
          <input className="input num" inputMode="numeric" value={chargeDay} onChange={(e) => setChargeDay(e.target.value)} style={{ textAlign: 'left' }} />
        </Field>
        <Field label="Repayments come out of">
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">—</option>
            {household.accounts
              .filter((a) => !a.archived)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
          </select>
        </Field>
      </div>
      <Field label="Paid by" group hint="Joint account = no one owes anyone">
        <PayerPicker value={paidBy} onChange={setPaidBy} people={household.people} />
      </Field>
      <label className="row small">
        <input type="checkbox" checked={countRepayments} onChange={(e) => setCountRepayments(e.target.checked)} /> Count repayments as an
        expense (keeps a “{name || 'Loan'} repayment” regular expense in the plan in sync)
      </label>
      {countRepayments && (
        <>
          <Field label="Count repayments as expenses from" hint="Start of the financial year, or the settlement date if the loan started later">
            <input className="input" type="date" value={countFrom} onChange={(e) => setCountFrom(e.target.value)} />
          </Field>
          <Field
            label="Repayments are counted as"
            hint={linked.length ? `Currently “${linked[0].name}”${linked.length > 1 ? ` (${linked.length} parts)` : ''}` : 'A new regular expense is created'}
          >
            <select className="input" value={adoptId} onChange={(e) => setAdoptId(e.target.value)} aria-label="Use an existing expense">
              <option value="">{linked.length ? 'Keep the current repayments' : 'Create a new regular expense'}</option>
              {others.length > 0 && (
                <optgroup label="Or use an existing expense (so it isn’t counted twice)">
                  {others.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · {formatMoney(r.amount)} {FREQUENCY_LABELS[r.schedule.frequency].toLowerCase()}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>
          {preview && preview.length > 0 && (
            <Alert kind="info">
              <strong>When you save</strong>
              <ul className="fix-preview">
                {preview.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </Alert>
          )}
        </>
      )}
      {(error || b.error) && <Alert>{error ?? b.error}</Alert>}
    </Modal>
  )
}

/** Quick "update balance from my banking app" dialog. */
export function LoanBalanceForm({ loan, onClose }: { loan: Loan; onClose: () => void }) {
  const b = useBudget()
  const [balance, setBalance] = useState(toInput(loan.balance))
  const [asOf, setAsOf] = useState(todayISO())
  const [rate, setRate] = useState(String(loan.annualRatePct))
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const bal = parseMoney(balance)
    const r = Number(rate)
    if (bal === null || bal < 0) return setError('Enter the balance')
    if (!Number.isFinite(r) || r < 0 || r > 30) return setError('Enter a valid rate')
    if (await b.updateHousehold((h) => ({ ...h, loans: upsertById(h.loans, { ...loan, balance: bal, balanceAsOf: asOf, annualRatePct: r }) })))
      onClose()
  }
  return (
    <Modal
      title={`Update ${loan.name}`}
      onClose={onClose}
      footer={
        <>
          <span />
          <button className="btn btn-primary" onClick={save} disabled={b.saving}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Amount owed">
          <MoneyInput value={balance} onChange={setBalance} />
        </Field>
        <Field label="As of">
          <input className="input" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
        <Field label="Interest rate (% p.a.)">
          <input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} style={{ textAlign: 'left' }} />
        </Field>
      </div>
      {error && <Alert>{error}</Alert>}
    </Modal>
  )
}
