# Data Model

The model generalises the `Budgeting FY27.xlsx` workbook into records that support **two people**,
**joint costs with splits**, **different pay cycles** and **projected vs actual** reporting.

## Spreadsheet → model mapping

| Spreadsheet | Model |
|---|---|
| *Income Calcs* (package, tax, HECS, Medicare → monthly pay) | `IncomeSource` per person with its own pay cycle (`schedule`) and net amount per pay; optional `gross` details for a future tax calculator |
| *Rent Calcs* (fortnightly rent → 2 or 3 payments per month) | `RecurringItem` with `schedule.frequency = 'fortnightly'` – the recurrence engine counts real occurrences per month |
| *Rent Calcs* cost-of-living ratio (target 30% of income) | `settings.housingTargetPct` + categories in the `Housing` group |
| *Expenses* rows grouped Travel / Lifestyle / Utilities & Debt / Other | `Category` (with `group`) + `RecurringItem`, monthly grid = projection |
| *Expenses* "Expensed Account" (one column per bank account) + per-account totals | `Account` (owned by a person or joint) referenced by items/transactions |
| *Expenses* per-month cells that differ from the schedule | `RecurringItem.overrides["2026-11"]` |
| *Budget* savings rows (Emergency Fund, Home & Property, Travel, Stock Investments, Spendable) | `Bucket` (`savings` / `investment` / `spending`) + `Allocation` lines in the FY plan |
| *Budget* Net Balance / Asset Remaining / Distribution % | Derived in `projectMonth()` (`net`, `remaining`, `allocatedPct`) |
| *Stock Investments* / *Shares* / *Items of Interest* | Roadmap (`Holding`, `WishlistItem`) |

## Conventions

* **Money** is stored as **integer cents** (`Cents`) – never floats. Formatting uses `Intl.NumberFormat('en-AU', { currency: 'AUD' })`.
* **Dates** are ISO local dates `YYYY-MM-DD` (no time zone); months are `YYYY-MM`.
* **Financial year**: `settings.fyStartMonth = 7` (Australian FY). `FY2027` = 1 Jul 2026 – 30 Jun 2027 (displayed "FY27").
* **IDs**: `crypto.randomUUID()`.
* Every record carries audit fields: `createdAt`, `createdBy`, `updatedAt`, `updatedBy` (person id).
* Every document has a `schemaVersion` so it can be migrated on load.
* Runtime validation: all decrypted documents are validated with **Zod** schemas in [`src/domain/schema.ts`](../src/domain/schema.ts) – the TypeScript types are inferred from these schemas (single source of truth).

## Entity relationship

```mermaid
erDiagram
    HOUSEHOLD ||--|{ PERSON : has
    HOUSEHOLD ||--|{ ACCOUNT : has
    HOUSEHOLD ||--|{ CATEGORY : has
    HOUSEHOLD ||--|{ BUCKET : has
    PERSON ||--o{ INCOME_SOURCE : earns
    PLAN_FY ||--|{ INCOME_SOURCE : contains
    PLAN_FY ||--|{ RECURRING_ITEM : contains
    PLAN_FY ||--|{ ALLOCATION : contains
    RECURRING_ITEM }o--|| CATEGORY : "categorised as"
    RECURRING_ITEM }o--o| ACCOUNT : "paid from"
    ALLOCATION }o--|| BUCKET : funds
    LEDGER_MONTH ||--o{ TRANSACTION : contains
    LEDGER_MONTH ||--o{ SETTLEMENT : contains
    TRANSACTION }o--o| CATEGORY : "categorised as"
    TRANSACTION }o--o| BUCKET : "saves into"
    TRANSACTION }o--|| PERSON : "paid by"
    TRANSACTION }o--o| RECURRING_ITEM : "actual of"
    SETTLEMENT }o--|| PERSON : from
    SETTLEMENT }o--|| PERSON : to
```

## Documents (files on the `data` branch)

Each document is one encrypted file. Partitioning keeps files small and concurrent edits rare.

| Path | Document | Contents |
|---|---|---|
| `keyring.json` | `Keyring` (**not** encrypted as a whole) | Key slots per user + DEK-encrypted secrets. See [security.md](./security.md) |
| `household.enc.json` | `HouseholdDoc` | Settings, people, accounts, categories, buckets |
| `plans/FY2027.enc.json` | `PlanDoc` | The FY budget: income sources, recurring items, allocations |
| `ledger/2026-07.enc.json` | `LedgerDoc` | Actual transactions + settlements dated in that month |

### Shared types

```ts
type Cents = number              // integer
type ISODate = `${number}-${number}-${number}`
type YearMonth = `${number}-${number}`

type Frequency = 'once' | 'weekly' | 'fortnightly' | 'four-weekly'
               | 'monthly' | 'quarterly' | 'half-yearly' | 'annually'

interface Schedule {
  frequency: Frequency
  startDate: ISODate         // anchor: first occurrence (e.g. first pay day / first rent payment)
  endDate?: ISODate
}

type SplitRule =
  | { method: 'household-default' }                 // use settings.defaultSplit
  | { method: 'equal' }
  | { method: 'weights'; weights: Record<PersonId, number> }   // e.g. { alex: 60, sam: 40 }
  | { method: 'fixed'; amounts: Record<PersonId, Cents> }
  | { method: 'income-ratio' }                      // proportional to planned net income for the FY

type Ownership =
  | { type: 'personal'; personId: PersonId }
  | { type: 'joint'; split: SplitRule }
```

### `HouseholdDoc`

```ts
interface HouseholdDoc {
  schemaVersion: 1
  settings: {
    name: string
    currency: 'AUD'
    locale: 'en-AU'
    fyStartMonth: number          // 7 = July
    defaultSplit: SplitRule        // e.g. { method: 'equal' } or { method: 'income-ratio' }
    housingTargetPct: number       // 30
    autoLockMinutes: number        // 15
  }
  people:   Person[]    // { id, name, colour, slotId? }   slotId links a login (key slot) to the person
  accounts: Account[]   // { id, name, institution?, kind: 'everyday'|'savings'|'credit'|'offset'|'investment'|'cash', ownership: {type:'personal',personId} | {type:'joint'}, balance?, balanceAsOf?, archived }
  categories: Category[]// { id, name, group, kind: 'expense'|'income', colour, archived }
  buckets:  Bucket[]    // { id, name, kind: 'savings'|'investment'|'spending', ownership, target?, targetDate?, openingBalance, colour, accountId? (where it's held), archived }
  loans:    Loan[]
}

interface Loan {
  id; name; lender?; ownership                // personal or joint
  balance: Cents; balanceAsOf: ISODate        // principal owed at the last update
  annualRatePct: number
  repaymentType: 'principal-and-interest' | 'interest-only'
  repayment: Cents; repaymentFrequency: 'weekly' | 'fortnightly' | 'monthly'
  termEndDate?: ISODate; propertyValue?: Cents
  offsetAccountIds: string[]                  // accounts whose balances reduce interest
  repaymentSeriesId?: string                  // the regular expense in the plan for repayments
  countRepaymentsFrom?: ISODate               // count repayments as expenses from this date (default: FY start)
  archived: boolean
}
```

* Repayment series carry an explicit **`RecurringItem.loanId`** (optional). Loans saved by older versions are still recognised through
  `repaymentSeriesId` + the `copiedFrom` chain, and series an older version left behind (named “<loan> repayment”, or the loan's amount,
  frequency and category) are *adopted* when the repayments are next normalised – that is how a double-count is found and removed.
* `normaliseRepayments` keeps a loan's parts non-overlapping and on the loan's repayment cycle; running it twice changes nothing.
* Repayments are a `recurring` series (category *Mortgage*) linked by `repaymentSeriesId`; schedule changes add a linked series
  from the next repayment date (`copiedFrom` = chain root). Saving a loan fills any gap so the chain covers the period from
  max(FY start, `countRepaymentsFrom`): a linked series built from the loan (repayment amount, frequency, payer, account) runs from
  the first repayment on or after that date to the day before the earliest existing part. `repaymentGaps()` detects loans whose
  repayments start late or sit in the wrong category.

### Recurring series, budgets & snapshots

* Every series (`incomes`, `recurring`, `allocations`, `transfers`) may be flagged **`estimate: true`** (amount varies, e.g. power):
  past occurrences without a confirmed amount (an `exceptions[date].amount`) are listed for one-tap confirmation.
* "Change from a date" (this & following) links the new series to the original via `copiedFrom` (the chain root). The Recurring tab
  shows **one row per chain** (the member in effect today), with amount history and price-change flags.
* `PlanDoc.categoryBudgets: Record<categoryId, Cents>` – monthly limits per category (household level). Actual = one-off + recurring
  spending in that category; the current month is projected at its daily pace plus bills still due.
* `settings.trackSplits` (default `true`). When `false`, split %, who-owes-whom, settle-up and the Shared tab are hidden; person
  views show personal items only; `jointBalances` returns zero. Data is unchanged, so turning it back on restores everything.
* New document **`snapshots.enc.json`** (`SnapshotsDoc`): `months[YYYY-MM] = { recordedAt, accounts: {id: cents}, loans: {id: cents} }`,
  recorded automatically about once a week (latest per month) for **net worth over time** (accounts + property value − loans − cards).

### Derived planning figures

| Function | Output |
|---|---|
| `summariseSeries` / `collapseChains` | Per-series monthly & yearly equivalents, next date, status, amount history, unconfirmed estimates |
| `safeToSpend` | This month: income − bills (paid + due) − savings/investing − one-off spending, and per day |
| `budgetStatuses` | Spent / projected vs monthly limit per category, ok / warn / over |
| `compareMonths` | Per category: month vs previous vs 3-month average |
| `projectEofy` | FY totals = actual to date + remaining schedule + average one-off spending; goal balances at 30 June |
| `forecastEntries` + `cashFlowForecast` | Projected account balances (next FYs projected from ongoing series) and first date an account goes below $0 |

### Accounts, transfers & investments

* Transaction types: `expense`, `income`, `savings` (into a goal) and **`transfer`** (between two accounts: `accountId` → `toAccountId`).
* Plans have a fourth series list, **`transfers: TransferSeries[]`** (`fromAccountId`, `toAccountId`, amount, schedule, exceptions) – e.g. pay-day sweeps into the offset or monthly managed-fund contributions. They support the same Outlook-style occurrence editing.
* Savings allocations may name the account the money comes **from** (`accountId`); it goes **to** the goal's account.
* Account kinds: everyday, savings, credit, offset, investment, **managed-fund**, **shares**, cash.
* **Account balance** = last balance snapshot + every flow dated after it (income paid in, expenses paid from it, transfers in/out, savings into goals held there). Credit cards are amounts owed.
* Transfers are neither income nor spending. Moving money from cash into an investment account (managed fund/shares/investment) counts as **saved**; the reverse un-saves. Transfers never create who-owes-whom balances.
* Categories can be added, renamed, regrouped, given an emoji icon, archived or **merged** (every transaction and series is re-pointed, then the old one archived).
* Series only generate occurrences inside their plan's financial year. Series that continue past 30 June are **carried into** the next FY's plan on request (`copiedFrom` links the copies), and the app prompts when any are missing.

### Mortgages & offset

* **Offset balance** = the offset account's last balance snapshot + savings into goals *held in* that account since the snapshot
  (goals choose their account). Update the snapshot from your banking app any time.
* **Interest** accrues **daily** on `max(0, balance − offset) × rate ÷ 365` and is debited on each repayment date, or monthly on
  the loan's `interestChargeDay`; repayments come out on dates anchored on `repaymentStartDate` (see [`mortgage.ts`](../src/domain/mortgage.ts)).
  The loan balance is rolled forward from its last update assuming scheduled repayments.
* Projections assume the offset **stays at today's balance** (like a bank calculator) unless “include planned savings” is ticked.
* Loans keep a linked **repayment series** (category *Mortgage repayments*) in the current FY plan in sync, so repayments always count as expenses.
* The Mortgage page compares the loan **with vs without the offset** (interest saved, years saved), shows the **repayment that
  would still finish by the term end** thanks to the offset, and runs what-ifs (extra repayments, extra offset savings, rate).

```ts
```

Default category groups (seeded from the spreadsheet): **Housing**, **Travel**, **Lifestyle**, **Utilities & Debt**, **Other**, **Income**.
Default buckets: Emergency fund, Home & property, Travel, Investments (savings/investment) and Spending money (spending, per person; an optional shared
“Shared spending” pot is added from Plan → Money plan). The UI terms are **Income → Bills → Savings → Spending money → Not yet planned**.

### `PlanDoc` (one per financial year)

```ts
interface PlanDoc {
  schemaVersion: 1
  fy: number                      // 2027 => FY27
  incomes:    IncomeSource[]
  recurring:  RecurringItem[]
  allocations: Allocation[]
}

interface IncomeSource extends Audit {
  id; personId; name                         // "Salary – Employer"
  netAmount: Cents                            // per pay
  schedule: Schedule                          // weekly / fortnightly / monthly … each person can differ
  accountId?: string
  categoryId?: string                         // Income › Salary
  gross?: { annualPackage: Cents; superRatePct: number; includesSuper: boolean }  // for the roadmap tax calculator
  overrides?: Record<YearMonth, Cents>        // e.g. bonus month
  notes?: string
}

interface RecurringItem extends Audit {
  id; name; categoryId
  amount: Cents                               // per occurrence
  schedule: Schedule
  ownership: Ownership                        // personal or joint + split
  paidBy?: PersonId | 'joint'                 // who normally pays; 'joint' = joint account (no balance)
  accountId?: string
  overrides?: Record<YearMonth, Cents>        // per-month value replaces the scheduled amount
  exceptions?: Record<ISODate, OccurrenceException> // Outlook-style per-occurrence changes (see below)
  notes?: string                              // "15th of each month"
}

/** Keyed by the occurrence's original scheduled date. */
interface OccurrenceException {
  skip?: boolean          // "delete this occurrence"
  amount?: Cents          // different amount this time
  date?: ISODate          // moved
  paidBy?: string         // someone else paid this time
  note?: string
}

interface Allocation extends Audit {          // "Savings" block of the Budget sheet
  id; bucketId
  amount: Cents
  schedule: Schedule                          // usually monthly
  ownership: Ownership                        // whose savings it counts as
  paidBy?: PersonId | 'joint'                 // transferred from
  overrides?: Record<YearMonth, Cents>
  exceptions?: Record<ISODate, OccurrenceException>
}
// IncomeSource also has `exceptions`.
```

### `LedgerDoc` (one per calendar month)

```ts
interface LedgerDoc {
  schemaVersion: 1
  month: YearMonth
  transactions: Transaction[]
  settlements:  Settlement[]
}

interface Transaction extends Audit {
  id
  date: ISODate
  type: 'expense' | 'income' | 'savings'
  amount: Cents                               // always positive
  description: string
  categoryId?: string                         // expense / income
  bucketId?: string                           // savings contributions
  accountId?: string
  paidBy: PersonId                            // who actually paid / received
  ownership: Ownership                        // whose cost it is; joint splits are frozen to concrete weights on save
  recurringId?: string                        // links an actual to its planned item
  tags?: string[]
  notes?: string
}

interface Settlement extends Audit {          // "settle up" between partners
  id; date; from: PersonId; to: PersonId; amount: Cents; note?: string
}
```

## Scheduled series & assumed actuals

Incomes, regular expenses and savings transfers in a plan are **series**. Every occurrence up to today is
**assumed to have happened** – nobody has to type in each pay or bill – unless it is changed:

| Action (Outlook-style) | Stored as |
|---|---|
| Change *this occurrence* (amount, date, payer, note) | `exceptions[originalDate] = { … }` |
| Skip *this occurrence* | `exceptions[originalDate] = { skip: true }` (restorable) |
| Change *this and following* | original series gets `endDate = day before`; a new series starts at that occurrence |
| Change *all occurrences* | the series' `amount` / `paidBy` |
| Delete *this and following* | `endDate = day before` |
| Delete *series* | series removed |

One-off (ad-hoc) spending, income and savings are ordinary `Transaction`s in the monthly ledger.
**Actuals = ledger transactions + non-skipped series occurrences up to today.** Series generate occurrences only within their
plan's financial year; a new FY starts with "Start FY28 from FY27", which copies the series (without exceptions).
Spending buckets ("Spending money") are budgets, not transfers, so they don't create assumed actuals. Spending money left this month = transfers into
the person's (or shared) spending pot minus their personal (or joint) one-off expenses that month.

## Derived values (never stored)

All in [`src/domain`](../src/domain) as pure functions with unit tests.

| Function | Output |
|---|---|
| `occurrences(schedule, from, to)` | All dates a schedule fires in a range (handles 3-pay months, month-end clamping, end dates) |
| `amountInMonth(line, month)` | `overrides[month] ?? occurrences × amount` |
| `splitAmount(amount, ownership, ctx)` | `{ personId: cents }` – largest-remainder rounding so shares always sum to the total |
| `projectMonth(plan, household, month, scope, ctx)` | Planned income (per person), expenses (per category / group / owner), allocations (per bucket); `netOf`, `remainingOf`, `allocatedPctOf` derive the Budget-sheet rows |
| `actualMonth(transactions, household, month, scope, ctx)` | Same shape from transactions |
| `jointBalances(allTransactions, allSettlements, ctx)` + `settleUp()` | Net position per person (`+` = is owed) and the transfers that settle it ("Sam owes Alex $X") |
| `savingsRateOf`, `housingRatioOf`, `plannedSpendOf` | Dashboard KPIs |

**Frozen splits**: plan items keep rules like `household-default` / `income-ratio` so projections follow the current settings,
but an actual `Transaction` stores the *resolved* percentages when saved. Changing the default split or planned incomes later never
re-splits past (possibly already settled) costs.

**Balances are all-time**: who-owes-whom is computed over every `ledger/*` month (the app lists the folder), not just the selected FY,
so settling June's costs in July works across the FY boundary.

**Person scope**: every amount can be viewed for the *household*, a single *person* (their personal items + their share of joint items) or *joint only*.

## Concurrency & merging

Mutations are expressed as functions `(doc) => doc` (e.g. `upsert(transactions, tx)`).
When a write hits a `sha` conflict the latest document is fetched and the **same mutation is re-applied**,
so two people adding different transactions to the same month never lose data. Editing the *same* record at the same time is last-writer-wins.

## Migrations

`schemaVersion` is checked on load; `migrate*()` functions upgrade older documents in memory and they are re-saved on next write.
