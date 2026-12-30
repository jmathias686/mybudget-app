# Roadmap

## Phase 0 – Foundations ✅ (this commit)
- [x] Public repo `jmathias686/mybudget-app`, orphan `data` branch, Pages deploy via Actions
- [x] Design docs: [architecture](./architecture.md), [data model](./data-model.md), [security](./security.md), [frontend](./frontend.md)
- [x] Domain layer with tests: schemas, money, FY dates, recurrence (3-pay months), splits, projections, joint balances
- [x] Crypto layer with tests: Argon2id, AES-GCM envelopes, multi-user keyring
- [x] Storage: GitHub Contents client with optimistic-concurrency retry; in-memory demo backend
- [x] UI skeleton: login, setup wizard, forced password change, dashboard charts, transactions, plan grid, shared balances, goals, settings (members, password, token)

## Phase 1 – Daily use
- [ ] Edit/delete for recurring items, income sources and allocations (add exists)
- [ ] Month cell overrides in the Plan grid (click to edit)
- [ ] Mark a planned bill as paid → creates the actual transaction (`recurringId` link)
- [ ] Accounts / categories / buckets CRUD in Settings
- [ ] Copy plan to next FY
- [ ] PWA: installable on phone home screen, offline read-only cache (encrypted)

## Phase 2 – Insights
- [ ] Month drill-down page (plan vs actual per category with variance)
- [ ] Per-account cash-flow view (replaces the per-bank SUMIF rows of the spreadsheet)
- [ ] Goal projections (completion date from contribution rate)
- [ ] Budget alerts (category over plan by > X%)
- [ ] Balance snapshots / cached ledgers so login doesn't fetch every historical month as history grows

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
