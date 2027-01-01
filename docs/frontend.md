# Frontend Design

**Stack**: React 19 + TypeScript + Vite · React Router (`HashRouter`) · Recharts · Zod · hash-wasm (Argon2id) · Vitest.
No UI framework – a small set of hand-rolled components on CSS custom properties (light/dark via `prefers-color-scheme`).

## Principles

1. **Fast capture** – adding an expense should take < 10 seconds on a phone (quick-add button on every screen).
2. **Always know "whose money"** – every amount is tagged Personal (person colour) or Joint (split badge).
3. **Plan vs actual everywhere** – each figure can be compared to the FY plan.
4. **Spreadsheet familiarity** – the *Plan* screen keeps the 12-month grid you already use in Excel.
5. **Private by default** – nothing renders until the vault is unlocked; idle auto-lock.

## Site map

```mermaid
flowchart TD
    Login["/login<br/>Username + password"] --> Dash
    Setup["/setup<br/>First-run wizard"] --> Dash
    Login -->|mustChangePassword| ChangePw["/change-password"]
    Dash["/ Dashboard"] --- Tx["/transactions"]
    Dash --- Plan["/plan<br/>FY budget grid"]
    Dash --- Shared["/shared<br/>Joint costs & settle up"]
    Dash --- Goals["/goals<br/>Savings buckets"]
    Dash --- Settings["/settings<br/>Household · People · Accounts · Categories · Members · Token · Export"]
```

## Layout

```
Desktop (≥ 900px)                                   Mobile (< 900px)
┌────────────┬───────────────────────────────────┐  ┌──────────────────────────┐
│ MyBudget   │ FY27 ▾   Scope: [Household|Alex|  │  │ FY27 ▾   Household ▾   🔒 │
│            │          Sam|Joint]     + Add  🔒  │  ├──────────────────────────┤
│ ▣ Dashboard├───────────────────────────────────┤  │                          │
│ ≡ Transact.│                                   │  │        page content      │
│ ▦ Plan     │           page content            │  │                          │
│ ⇄ Shared   │                                   │  │                    (+)   │
│ ◎ Goals    │                                   │  ├──────────────────────────┤
│ ⚙ Settings │                                   │  │ ▣   ≡   ▦   ⇄   ⚙        │
└────────────┴───────────────────────────────────┘  └──────────────────────────┘
```

* **Top bar**: financial-year selector, **scope switcher** (Household / each person / Joint) that filters every screen,
  **Filters** button, quick-add, lock. On phones the scope switcher moves into the Filters panel and the button shows who is
  selected ("All", "Alex", …) plus a count of active filters, so the bar stays on one row.
* **Colours**: each person has a colour (e.g. Alex = blue, Sam = orange); **Joint = teal**. Used on chips, chart series and row accents.

### Filters (all tabs)
* Panel (top-bar button, or "Account & category" on Transactions / Recurring) with tap-to-toggle chips: **Person** (same as the
  scope switcher), **Accounts & cards** grouped by owner (plus *No account set*), **Categories** by group, and **Goals**.
  Changes apply straight away and are remembered on the device (`prefs.filters`, ids only).
* Matching: an entry matches an account if money leaves **or** arrives there (transfers, savings into a goal's account); it matches
  categories/goals if it's for any selected one; account and category/goal filters combine with AND. The person filter works as
  before (scoped amounts), and now also limits Accounts and Goals to that person's (and, with splits on, the shared) ones.
* A strip under the top bar lists active filters with ✕ to remove each and *Clear all*, plus a note on tabs where some filters
  don't apply. Applied on Dashboard, Transactions (list & calendar), Recurring, Plan, Insights (account, category, goal),
  Accounts (account → which accounts, totals, forecast and transfers are shown) and Goals (account → held in, goal).
  Not applied: Mortgage, Shared (who-owes-whom must use everything), Settings, account balances, goal balances and net worth.
* *Spending money left* is hidden while a category/goal filter is on (income isn't in the filter, so the figure would be meaningless).

## Screens

### Login / Setup / Change password
* Centered card; username + password; generic error; spinner during Argon2id (~1 s).
* "Explore the demo" link loads fictional sample data in memory (nothing saved) – useful to preview the design.
* Setup wizard (only when no keyring exists): **1. Connect GitHub token → 2. Household & you → 3. Partner (optional) → Create**.
  Passphrase strength meter + policy (≥ 12 chars).

### Dashboard
KPI cards (selected month, with plan comparison):

| Income | Spent | Saved | Savings rate | Housing cost | Joint balance |
|---|---|---|---|---|---|
| $ actual / plan | $ actual / plan (▲▼ %) | $ actual / plan | % of income | % of income vs 30% target | "Sam owes Alex $84.20" |

Charts:

| Chart | Type | Purpose |
|---|---|---|
| Projected vs actual | Composed bar + line (12 FY months) | Planned vs actual income & spending per month |
| Spending by category | Donut (group → category drill-down) | Where the money goes for the period/scope |
| Savings trajectory | Area (cumulative) | Projected vs actual cumulative savings over the FY |
| Who pays | Stacked bar per month | Alex personal / Sam personal / Joint |
| Budget allocation | Donut | Plan split of income: expenses, each savings bucket, spendable, unallocated (mirrors the *Budget* sheet) |
| Upcoming | List | Next 14 days of bills and pay days from schedules |

### Transactions
* Filters: month, type and text search on the page; person, account, category and goal via the global Filters.
* Rows grouped by date: description, category chip, account, payer avatar, **Joint 50/50** badge, amount (red/green).
* **List / Calendar** switch (remembered per device). The calendar is a Monday-first month grid with every entry on its date –
  one-offs and recurring, including upcoming ones (faded) – showing each entry's icon, name and amount, coloured by type
  (in / out / saved / moved), with daily in/out totals. On phones the cells show names only (up to two lines). Tap a day to
  list its entries below the grid; tap an entry to edit it.
* Rows from regular series are marked 🔁 and counted automatically; *Show upcoming* / *Show skipped* toggles.
  Tapping a 🔁 row opens the **occurrence dialog**: change amount/date/payer and save to *This one*, *This & following* or
  *All occurrences*; *Skip this one*; *Delete this & following*; *Delete series*; or edit the series details.
* **Add dialog** (global + button), designed for one-handed phone use:
  1. Tiles: 💸 Expense · 💰 Income · 🏦 Savings
  2. Large amount field
  3. Chips: *Who paid?* (each person or 🤝 Joint account) · *Who is it for?* (a person or 👫 Shared + split, with a live
     "Alex $32.10, Sam $32.10" preview) · *What was it for?* (category chips with icons) or *Into which goal?* (goal tiles)
  4. Date and **Repeats** (doesn't repeat / weekly / fortnightly / monthly / …) – repeating entries become a series

### Plan (FY budget) – the spreadsheet view
On phones the grid becomes a **month view**: a swipeable strip of months, that month's Budget-sheet summary, and lists of
incomes, regular expenses and savings with the month's amount (tap to edit the series).
* **Income** table: person, source, pay cycle, net per pay, next pay date, months with 3 pays highlighted.
* **Recurring expenses** grid grouped by category group: rows = items, columns = Jul…Jun + FY total, cells computed from
  the schedule (months with an extra weekly/fortnightly payment are highlighted). Each row shows owner/split, frequency and account;
  click a row to edit. *(Roadmap: click a cell to override a single month – the data model already supports `overrides`.)*
* **Allocations** grid: savings/investment/spending buckets per month.
* **Summary rows** (sticky footer) exactly like the *Budget* sheet: Net income · Total expenses · Net balance · Allocated · Remaining (red "LOSS" when negative) · Allocation %.
* "Copy to next FY" action (roadmap).

### Shared
* Big balance card: who owes whom, with **Settle up** (records a `Settlement`).
* Default split setting (Equal / Custom % / Income ratio) with preview of each person's income share.
* Joint transactions list with each person's share.

### Recurring
* One row per regular item (income, bills, savings & spending budgets, transfers, loan repayments): amount, frequency, next date,
  monthly & yearly equivalent, account, chips (*Estimate*, *▲ from $X*, *→ $Y from date*, *Ends*, *🏠 Loan*).
* Totals: income, bills, saved & invested, left over per month. Filters by type/status, search, sort; **Yearly cost** view for a
  subscriptions audit (share of all bills).
* **Confirm actual amounts** card for estimate bills. Tapping a row opens the series: details, amount history, upcoming & recent
  occurrences (tap to change/skip one), and actions – Edit, Change amount from…, Skip next, End…, Duplicate, Delete.
* Transactions shows **one-off entries by default**; “Include recurring” adds the occurrences.

### Insights
* End-of-FY projection (income, spending, saved, left over; goals by 30 June; budgeted categories projected vs yearly budget).
* Spending by group per month, savings-rate trend, month-vs-month table, net worth over time (with “Record snapshot now”).

### Budgets, safe to spend & forecast
* Plan → **Category budgets** (monthly limits, with the last-3-month average as a guide); Dashboard **Budgets** widget with alerts.
* Dashboard **Spending money left** KPI (falls back to “Left to spend this month” when no spending money is planned); low-balance banner from the forecast.
* Accounts → **Cash-flow forecast** (3/6/12 months, total cash + any account, lowest point per account).

### Money plan (Plan tab)
* Top of the Plan tab: income split into **Bills → Savings → Spending money → Not yet planned** (average month or this month), with a bar,
  per-goal and per-person/shared amounts you can edit inline (a change applies from the next transfer, history kept), “+ Shared spending money”,
  drill-down links (›) to the matching transactions, and a “What do these mean?” explainer. Over-planned months show in red.
* Dashboard **Spending money left** (each person + shared, per-day estimate), Accounts **Spending money** card, Recurring KPIs use the same terms.

### Data health, search, bulk edit, offline
* **Settings → Data health** (and a Dashboard notice): double-counted items, leftover edits on removed dates, links to deleted accounts/categories/goals
  – each with *Open* and a one-tap fix that shows what it changes. Loan double-ups use the repayment banner with a preview (Dashboard, Recurring, Mortgage).
* **Search** (🔍 or `/`): transactions, regular items, goals, accounts, categories, loans across every financial year.
* **Bulk edit**: Transactions → ☑ Select → pick one-off entries → change category / account / whose cost / who paid, or delete (preview of how many change; one save).
* **Drill-down**: donut slices, Income/Spent/Saved KPIs, budget rows, Insights rows and Money plan lines open Transactions with a temporary chip (saved filters untouched).
* **Customise** the Dashboard: show/hide/reorder widgets (per device).
* **Installable & offline**: add to home screen; offline shows a banner and opens read-only from the encrypted copy on the device.

### Goals
* Create/edit/archive goals: type (savings / investment / spending budget), owner, **held in account** (e.g. offset), target, date, colour.
* Cards show progress, monthly plan, projected completion, and the interest a goal saves when held in an offset.

### Mortgage
* Per loan: balance (estimated since last update), offset, net debt & LVR, this month's interest vs principal, interest saved by the
  offset, payoff date and time saved; tip showing the lower repayment that still finishes on time.
* Charts: balance projection (with vs without offset, offset area) and interest vs principal per year.
* Offset accounts and the goals held in them; **What if** (extra repayment, extra offset savings, rate) vs current.
* Dashboard widget: net debt, interest this month, offset savings, debt-free date.
* **Repayment check** banner (Mortgage, Dashboard, Recurring): if a loan's repayments aren't counted as expenses from the start of
  the FY (or the chosen *count from* date) – e.g. loans set up mid-year in older versions – pick the date and **Fix repayments**.

### Settings
* Household (name, housing target, auto-lock minutes), People (name, colour).
* **Accounts & cards**: any number per person or joint (everyday, savings, credit card, offset, investment, cash) with optional balance snapshot.
* **Members & security**: change password, add member (temporary password), list of logins.
* **GitHub token**: expiry date, rotate token.
* **Export**: download decrypted JSON backup (warns it is plaintext).

## Component inventory

| Component | Notes |
|---|---|
| `AppShell` | Sidebar / bottom nav, top bar (FY, scope, add, lock) |
| `Card`, `Stat`, `EmptyState` | Basic surfaces |
| `Money` | `Intl` formatting, sign colouring, cents → dollars |
| `PersonChip`, `OwnershipBadge` | Colour-coded owner/split |
| `Modal` / `Drawer` | Quick-add & edit forms |
| `TransactionForm`, `RecurringForm`, `IncomeForm` | Controlled forms with Zod validation |
| `PlanGrid` | 12-month sticky-header grid |
| Charts | Thin wrappers over Recharts with shared palette/tooltip/currency formatting |

## State management

* `SessionProvider` – `locked | unlocking | unlocked`, holds backend + current member, idle timer.
* `BudgetProvider` – loaded `household`, `plan` (selected FY), `ledgers` (12 months); exposes mutations
  (`saveTransaction`, `deleteTransaction`, `saveRecurring`, …) that update via the backend's conflict-safe `update(path, mutate)`.
* Derived data via memoised selectors over pure domain functions.
* UI preferences (scope, FY, theme) in `localStorage` – never financial data.

## Accessibility & responsiveness

* Semantic HTML, labelled inputs, focus-visible styles, keyboard-navigable modals, `aria-live` for save status.
* Colour is never the only signal (icons/text on badges and variances).
* Charts have table fallbacks (Plan grid) and accessible titles.
* Mobile-first CSS grid; tables scroll horizontally with sticky first column.
