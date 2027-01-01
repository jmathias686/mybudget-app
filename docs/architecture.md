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
3. All further requests use the token (5,000 req/h). **Fast sync**: one request reads the branch head and one lists the whole tree
   (`GET /git/trees/{sha}?recursive=1`: every file path + blob sha). Only files whose sha isn't already in the device's **encrypted
   local copy** (IndexedDB, ciphertext only – the same bytes that are public on GitHub) are downloaded (`/git/blobs/{sha}`), so a reload
   usually costs 2 requests however much history there is. Everything (all plans and ledger months) is then served from memory.
4. **Writes** to one document use `PUT /contents/{path}` with the file's last known blob `sha` (optimistic concurrency).
   On `409/422` (someone else changed the file) the app re-reads the latest version, **re-applies the same mutation**
   (e.g. "upsert transaction X") and retries (max 3). Splitting the ledger by month keeps conflicts rare for a two-person household.
5. **Atomic multi-file saves** (`backend.updateMany`): changes that touch several documents – saving a loan with its repayments,
   fixing repayments, merging categories, bulk-editing transactions – are written as ONE Git commit (blobs → tree on the current head →
   commit → fast-forward the branch ref, never forced). If the branch moved meanwhile the changes are re-applied on the latest
   documents and retried, so either every file changes or none does.
6. **Offline / installable app**: the build emits `sw.js` (every built file listed and versioned by content). It handles same-origin
   GETs only (pages network-first, assets from the saved copy); GitHub API calls are never intercepted. Offline, a signed-in device
   opens from the saved app + the saved encrypted files + the cached public keyring, read-only (saving is refused with a banner).
   `manifest.webmanifest` + icons make it installable on phones/desktops.
7. **Derived data** (account & goal balances, scheduled occurrences, filters, repayment and data-health checks) is computed once per
   data/date/person/filter change in the budget provider and shared by all widgets and pages.
8. **Forward compatibility**: every stored object schema keeps fields it doesn't know (`z.looseObject`), so an older cached copy of the
   app re-saving a document can't drop fields added by a newer version.

## Why not …?

| Option | Why not (for now) |
|---|---|
| Private repo + Pages | Needs GitHub Pro; the Pages site is still public, so anything deployed would still need encryption |
| Firebase / Supabase backend | Real auth & row-level security – the natural **next step** (see [roadmap.md](./roadmap.md)) but out of scope for "files in the repo" |
| Data in `main` | Every save would trigger a Pages rebuild and pollute code history |
