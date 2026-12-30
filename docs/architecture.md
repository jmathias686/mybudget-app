# Architecture & Hosting

MyBudget is a **static single-page app** hosted on **GitHub Pages**. There is no server.
All household data is stored as **client-side encrypted JSON files** on a dedicated
`data` branch of this (public) repository and read/written through the GitHub REST API.

```mermaid
flowchart LR
    subgraph Browser["Browser (phone / laptop)"]
        UI["React UI"] --> Store["Budget data store<br/>(decrypted, in memory only)"]
        Store --> Vault["Encrypted backend<br/>AES-256-GCM"]
        Login["Login<br/>username + password"] -->|Argon2id| Keyring["Unwrap data key (DEK)<br/>+ GitHub write token"]
        Keyring --> Vault
    end

    subgraph GitHub["GitHub: jmathias686/mybudget-app (public)"]
        Main["main branch<br/>source code + docs"] -->|Actions: test + build| Pages["GitHub Pages<br/>jmathias686.github.io/mybudget-app"]
        Data["data branch<br/>keyring.json + *.enc.json"]
    end

    Pages -->|HTTPS: HTML/JS/CSS| UI
    Vault <-->|"REST: GET/PUT /contents?ref=data<br/>(ciphertext only)"| Data
```

## Components

| Layer | Location | Responsibility |
|---|---|---|
| UI | `src/pages`, `src/components` | Screens, forms, charts (React + Recharts) |
| State | `src/state` | Session (lock/unlock, idle auto-lock) and data store (load + mutate docs) |
| Domain | `src/domain` | Pure TypeScript: schemas, money, dates, recurrence expansion, splits, projections, balances. Unit-tested, no I/O |
| Crypto | `src/crypto` | Argon2id key derivation, AES-GCM envelopes, keyring (multi-user key slots) |
| Storage | `src/storage` | `GitHubClient` (Contents API), `EncryptedBackend` (encrypt + optimistic concurrency), `MemoryBackend` (demo mode) |

## Branch layout

| Branch | Contents | Deploys? |
|---|---|---|
| `main` | App source, docs, workflows | Yes – every push builds & deploys Pages |
| `data` | Orphan branch: `keyring.json`, `household.enc.json`, `plans/FY2027.enc.json`, `ledger/2026-07.enc.json`, … | **No** – data commits never trigger a rebuild and are never part of the Pages artifact |

Keeping data on its own orphan branch means:

* code history stays clean (no commit per transaction on `main`);
* data history can be squashed/purged independently (see [security.md](./security.md#history--retention));
* it is a drop-in step towards moving data to a separate repo or a real backend later.

## Hosting (GitHub Pages)

* **Source**: GitHub Actions workflow [`deploy.yml`](../.github/workflows/deploy.yml) –
  `npm ci → lint → test → build → upload-pages-artifact → deploy-pages` on every push to `main`.
* **URL**: `https://jmathias686.github.io/mybudget-app/` (Vite `base` is `./`, so assets resolve relative to the page).
* **Routing**: `HashRouter` (`/#/transactions`) so deep links/refreshes work without a 404 fallback.
* **HTTPS**: enforced by GitHub Pages.
* **Headers**: Pages cannot set custom headers, so a strict Content-Security-Policy is delivered via `<meta http-equiv>` in `index.html`.
* **Free plan constraint**: Pages on a Free account requires a public repo, and the Pages site is always public. This is why all data is encrypted client-side (see [security.md](./security.md)).

### Build-time configuration

| Variable | Default | Purpose |
|---|---|---|
| `VITE_GH_OWNER` | `jmathias686` | Repo owner used by the storage client |
| `VITE_GH_REPO` | `mybudget-app` | Repo name |
| `VITE_GH_DATA_BRANCH` | `data` | Branch holding encrypted data |

## Read / write flow

```mermaid
sequenceDiagram
    actor U as User
    participant App as App (browser)
    participant GH as GitHub API (data branch)
    U->>App: username + password
    App->>GH: GET keyring.json (unauthenticated)
    GH-->>App: key slots + encrypted secrets
    App->>App: Argon2id → KEK → unwrap DEK → decrypt token
    App->>GH: GET household / plan / ledger files (token)
    GH-->>App: ciphertext + blob sha
    App->>App: AES-GCM decrypt + schema-validate
    U->>App: add transaction
    App->>GH: PUT ledger/2026-12.enc.json (sha)
    alt sha conflict (partner saved first)
        GH-->>App: 409
        App->>GH: GET latest → re-apply mutation → PUT
    end
```

1. **Login** – unauthenticated `GET /repos/{owner}/{repo}/contents/keyring.json?ref=data` (public; 60 req/h/IP limit is fine for logins).
2. Argon2id(password) → key-encryption key → unwrap **DEK** → decrypt **GitHub token** (stored inside the keyring, encrypted with the DEK).
3. All further requests use the token (5,000 req/h). The app loads `household`, the selected FY `plan`, and the 12 `ledger/YYYY-MM` files of that FY.
4. **Writes** are per file via `PUT /contents/{path}` with the file's last known blob `sha` (optimistic concurrency).
   On `409/422` (someone else changed the file) the app re-reads the latest version, **re-applies the same mutation**
   (e.g. "upsert transaction X") and retries (max 3). Splitting the ledger by month keeps conflicts rare for a two-person household.

## Why not …?

| Option | Why not (for now) |
|---|---|
| Private repo + Pages | Needs GitHub Pro; the Pages site is still public, so anything deployed would still need encryption |
| Firebase / Supabase backend | Real auth & row-level security – the natural **next step** (see [roadmap.md](./roadmap.md)) but out of scope for "files in the repo" |
| Data in `main` | Every save would trigger a Pages rebuild and pollute code history |
