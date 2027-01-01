# Roadmap

## Phase 0 – Foundations ✅ (this commit)
- [x] Public repo `jmathias686/mybudget-app`, orphan `data` branch, Pages deploy via Actions
- [x] Design docs: [architecture](./architecture.md), [data model](./data-model.md), [security](./security.md), [frontend](./frontend.md)
- [x] Domain layer with tests: schemas, money, FY dates, recurrence (3-pay months), splits, projections, joint balances
- [x] Crypto layer with tests: Argon2id, AES-GCM envelopes, multi-user keyring
- [x] Storage: GitHub Contents client with optimistic-concurrency retry; in-memory demo backend
- [x] UI skeleton: login, setup wizard, forced password change, dashboard charts, transactions, plan grid, shared balances, goals, settings (members, password, token)

## Phase 1 – Daily use
- [x] Scheduled series assumed as actuals, with Outlook-style edit/skip/this & following/delete series
- [x] Phone-friendly add dialog (who paid, for whom, category chips, goal tiles, repeats)
- [x] Phone layouts for Plan (month view) and Transactions
- [x] Start a new FY plan from the previous one
- [ ] Month cell overrides in the Plan grid (click to edit)
- [x] Accounts & cards per person, user-defined goals held in accounts
- [x] Mortgage tab: offset, principal/interest, payoff, lower-repayment tip, what-ifs; dashboard widget
- [x] Stay signed in across refreshes (non-extractable key in IndexedDB; optional 30-day remember)
- [x] Accounts tab: balances, in/out per month, spendable per person, scheduled transfers; dashboard account & savings widgets
- [x] Transfers between accounts (one-off & scheduled), managed funds / shares accounts
- [x] Custom categories (add, icon, regroup, archive, merge); Car and Medical defaults
- [x] Daily-interest mortgage model with statement check; repayments always counted as expenses
- [x] Carry ongoing series into the next financial year
- [x] Recurring tab (itemised series, price history, estimates to confirm, yearly cost view); one-off-only Transactions
- [x] Household switch to turn off split % / who-owes-whom
- [x] Insights: trends, month vs month, end-of-FY projection, net worth snapshots
- [x] Category budgets with alerts, safe to spend, cash-flow forecast with low-balance warnings
- [x] Transactions calendar view (month grid with one-off and recurring entries)
- [x] Loan repayments counted from FY start (or a chosen date) with a one-click fix for loans set up mid-year
- [x] Global filters (person, accounts & cards, categories, goals) across tabs, remembered per device
- [x] Mortgage repayments: explicit `loanId` link, double-up detection & fix with preview, repayments card on the Mortgage tab
- [x] Atomic multi-file saves (single commit); forward-compatible schemas; derived data computed once per change
- [x] Data health page (double-counted items, leftover edits, missing links) with one-tap fixes
- [x] Money plan (income → bills → savings → spending money per person + shared → not yet planned) and consistent terminology
- [x] Edit category, account and owner per occurrence; plan ticks aligned with bars in projected vs actual
- [x] Drill-down from charts/KPIs/budgets to filtered Transactions; customisable dashboard; bulk edit; global search
- [x] Previews before carry-over, merge categories and repayment fixes
- [ ] Mortgage: rate history, fixed/variable splits, redraw
- [x] PWA: installable on phone home screen, offline read-only from the encrypted copy

## Phase 2 – Insights
- [ ] Month drill-down page (plan vs actual per category with variance)
- [ ] Per-account cash-flow view (replaces the per-bank SUMIF rows of the spreadsheet)
- [ ] Goal projections (completion date from contribution rate)
- [ ] Budget alerts (category over plan by > X%)
- [x] Fast sync: one tree listing + encrypted local copy, only changed files downloaded

## Phase 3 – Import & tools
- [ ] Bank CSV import with category rules (match description → category/ownership)
- [ ] One-off import of the existing FY27 workbook (runs locally in the browser; file never uploaded)
- [ ] Income calculator: package → super, tax brackets, Medicare, HECS → net pay
- [ ] Investments: holdings, buy/sell, brokerage, manual prices, capital gains (from *Shares* sheet)
- [ ] Wishlist (*Items of Interest*)

## Phase 4 – Security hardening
- [ ] One-click DEK rotation (re-encrypt all files) + data-branch squash
- [ ] Ruleset on `main` (no force-push/delete; PR required)
- [ ] Move data to a separate repo so the write token cannot touch app code
- [ ] Option: migrate to Supabase/Firebase (server-side auth, per-user rows, no shared token) keeping the same domain layer
