# MyBudget

A private, two-person household budgeting app: track income and expenses per person, split joint costs,
handle different pay cycles, and see dashboards of savings, spending and **projected vs actual**.

* **Live site**: https://jmathias686.github.io/mybudget-app/
* **Hosting**: static React app on GitHub Pages
* **Storage**: client-side **encrypted** JSON files on the `data` branch of this repo (AES-256-GCM, Argon2id-derived keys)
* **Login**: username + password per person; the partner does not need a GitHub account

> ⚠️ This repository is public. Never commit spreadsheets, exports or tokens – `.gitignore` blocks `*.xlsx`/`*.csv`/`.env*`.
> All real data lives only as ciphertext on the `data` branch.

## Design docs

| Doc | What's in it |
|---|---|
| [Architecture & hosting](docs/architecture.md) | Components, branch layout, Pages deployment, read/write flow |
| [Data model](docs/data-model.md) | Spreadsheet → model mapping, entities, documents, derived calculations |
| [Security](docs/security.md) | Threat model, key hierarchy, keyring format, login/setup flows, password policy, hardening |
| [Frontend design](docs/frontend.md) | Site map, layouts, screens, charts, components, state |
| [Roadmap](docs/roadmap.md) | Phased plan |

## First-time setup (household owner)

1. **Create a fine-grained token** on GitHub (`jmathias686` → Settings → Developer settings → Personal access tokens → Fine-grained tokens):
   * Repository access: *Only select repositories* → `mybudget-app`
   * Permissions: **Contents: Read and write** (nothing else)
   * Expiration: up to 1 year
2. Open the site → **Set up household** → paste the token, create your username + passphrase (≥ 12 chars),
   optionally add your partner with a temporary password.
3. Share the partner's username and temporary password in person. They will be asked to change it on first login.

Want to look around first? Use **Explore the demo** on the login page (fictional data, nothing is saved).

## Development

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (domain + crypto)
npm run lint
npm run build
```

The dev server talks to the real `data` branch configured in `src/config.ts` (override with `VITE_GH_OWNER`, `VITE_GH_REPO`, `VITE_GH_DATA_BRANCH`). Use the demo mode for UI work.

### Project layout

```
src/
  domain/    pure logic: schema (zod), money, dates, recurrence, splits, projections, balances, defaults, demo data
  crypto/    argon2id KDF, AES-GCM envelopes, keyring
  storage/   GitHub Contents API client, encrypted backend, in-memory backend
  state/     session + budget data providers
  components/ shared UI pieces and charts
  pages/     screens
```
