# Security Design

## Context & threat model

* The repo **and** the GitHub Pages site are **public** (GitHub Free). Anyone can download the app code,
  `keyring.json` and every `*.enc.json` file, including their full git history.
* Two household members log in with **username + password**. The partner does not have a GitHub account.
* There is no server, so **all access control is cryptographic**: if you can't derive the key, you can't read the data,
  and you can't obtain the token needed to write.

| Asset | Threat | Control |
|---|---|---|
| Financial data | Public download of files | AES-256-GCM encryption with a random 256-bit data key (DEK) |
| DEK | Offline password guessing against public `keyring.json` | Argon2id (64 MiB, t=3) per-user key slots + passphrase policy |
| GitHub write token | Theft → vandalise data / code | Token stored only inside the keyring, encrypted with the DEK; fine-grained, single-repo, `Contents` only, expiring |
| Session | Shoulder-surfing / unattended device | Auto-lock on idle, manual lock; reload-resume stores only a non-extractable key with an expiry |
| App code | XSS / supply chain → steal passwords | Strict CSP, React escaping, no third-party CDNs, lockfile + Dependabot, pinned Actions |
| Data integrity | Tampering / swapping files | GCM authentication tag + AAD binding each ciphertext to household + file path |

## Key hierarchy (envelope encryption)

```mermaid
flowchart TD
    P1["Alex's password"] -->|"Argon2id(salt₁)"| K1["KEK₁"]
    P2["Sam's password"] -->|"Argon2id(salt₂)"| K2["KEK₂"]
    K1 -->|"AES-GCM unwrap slot₁"| DEK["Data Encryption Key<br/>(random 256-bit, never stored in plaintext)"]
    K2 -->|"AES-GCM unwrap slot₂"| DEK
    DEK --> F1["household.enc.json"]
    DEK --> F2["plans/FY2027.enc.json"]
    DEK --> F3["ledger/YYYY-MM.enc.json"]
    DEK --> S["keyring.secrets<br/>(GitHub fine-grained token)"]
```

* **One DEK per household** encrypts every data file. Each person has a **key slot** containing the DEK wrapped with a
  key derived from *their* password. Changing a password only re-wraps that person's slot – no data re-encryption.
* **KDF**: Argon2id via `hash-wasm` – `m = 64 MiB, t = 3, p = 1`, 16-byte random salt, 32-byte output
  (stronger than the OWASP minimum of 19 MiB/t=2). Parameters are stored per slot so they can be raised later.
* **Cipher**: AES-256-GCM via WebCrypto, fresh 96-bit random IV per encryption.
* **AAD** (additional authenticated data): `mybudget:v1:{householdId}:{path}` – a ciphertext copied to another path or household fails to decrypt.
* **In memory**, the DEK is imported as a **non-extractable** `CryptoKey`. Operations that need to wrap the DEK again
  (change password, add member, rotate token) **require re-entering the current password**.

### `keyring.json` (public, on the `data` branch)

```jsonc
{
  "v": 1,
  "householdId": "6f1c…",
  "dekId": "dek-1",
  "slots": [
    {
      "id": "slot-uuid",
      "lookup": "base64(SHA-256(householdId + ':' + lower(username)))", // hides usernames from casual viewing (not a secret)
      "kdf": { "alg": "argon2id", "memoryKiB": 65536, "iterations": 3, "parallelism": 1, "salt": "base64" },
      "wrappedDek": { "iv": "base64", "ct": "base64" },               // AAD = "slot:{id}"
      "mustChangePassword": false,
      "createdAt": "…", "updatedAt": "…"
    }
  ],
  "secrets": { "v": 1, "alg": "A256GCM", "kid": "dek-1", "iv": "…", "ct": "…" } // { githubToken, tokenExpiresOn } encrypted with DEK
}
```

### Encrypted file envelope (`*.enc.json`)

```json
{ "v": 1, "alg": "A256GCM", "kid": "dek-1", "iv": "base64", "ct": "base64" }
```

The plaintext inside is the JSON document validated by Zod after decryption.

## Authentication flows

### First-time setup (owner, once)

1. Owner creates a **fine-grained personal access token** on `jmathias686`:
   *Settings → Developer settings → Fine-grained tokens → Generate*
   * Repository access: **Only select repositories → `mybudget-app`**
   * Permissions: **Contents → Read and write** (Metadata read-only is added automatically). Nothing else.
   * Expiration: 90–366 days (the app shows a reminder before expiry).
2. Open the site → **Set up household** (only offered when `keyring.json` doesn't exist).
   Enter the token, household name, your name, username, password, and optionally the partner's name, username and a **temporary password**.
3. The app verifies the token can push, generates the DEK + slots, encrypts the token into `keyring.secrets`,
   seeds the household and FY plan, and writes everything to the `data` branch.
4. Give the partner their username + temporary password out-of-band. On first login they are **forced to change it**.

### Login

1. `GET keyring.json` (unauthenticated) → find slot by `lookup`.
2. Argon2id(password, slot salt) → KEK → AES-GCM decrypt `wrappedDek`. Any failure → generic *"Incorrect username or password"*.
3. Decrypt `secrets` → GitHub token (kept in memory only) → load data.

### Lock / logout

* Manual **Lock** button and **auto-lock** after `settings.autoLockMinutes` (default 15) without interaction.
* **Surviving a refresh**: after login the data key is stored in IndexedDB as a **non-extractable `CryptoKey`** – the browser can
  use it to decrypt, but its bytes can never be read or exported. Stored alongside: household id, key-slot id, username and an expiry.
  The password and the GitHub token are **never** stored; on reload the token is re-decrypted from the public keyring with the key.
  * Default: the expiry slides with activity by the auto-lock time, so a refresh within that window resumes the session.
  * **Remember this device (30 days)** (opt-in on the login page): fixed 30-day expiry and no idle auto-lock. Use only on your own devices.
  * Resume is refused if the key slot was removed or the data key rotated. **Lock** deletes the stored key immediately.
  * Residual risk: someone with access to the unlocked browser profile (or an XSS bug) can *use* the key until expiry, though not export it.
* Nothing sensitive is written to `localStorage`/`sessionStorage` (only non-secret UI preferences and the last username).
* **Offline copy**: the app keeps the *encrypted* data files (and the public keyring) in a separate IndexedDB database
  (`mybudget-files`) so reloads are fast and a signed-in device can open offline. It holds ciphertext identical to what is public on
  the `data` branch – no keys, passwords, tokens or decrypted data – so it adds no exposure beyond the public repo. It is kept
  across Lock (it is just a cache); clear site data to remove it. Opening offline still needs the session key (or a password login
  once the keyring is cached), and decryption happens only in memory.
* The service worker only serves same-origin app files; it never sees or stores GitHub API traffic (CSP `connect-src` is unchanged).

### Password change / members

| Action | Effect |
|---|---|
| Change password | Re-wrap DEK into your slot with a new salt; `mustChangePassword = false` |
| Add member | New slot (temporary password, `mustChangePassword = true`) + `Person` record |
| Remove member | Delete slot **and rotate DEK + token** (roadmap: one-click rotation) because they could have kept the old DEK |
| Rotate GitHub token | Re-encrypt `secrets` with a new token; revoke the old token on GitHub |

## Password policy

Because `keyring.json` is public, an attacker can attempt **offline** guessing with no rate limit.
Argon2id makes each guess expensive (~64 MiB RAM, ~0.5–1 s in a browser), but only a strong password truly protects the data.

* Minimum **12 characters**; the UI recommends a **4+ random-word passphrase** (e.g. `copper-violin-tundra-mosaic`).
* Reject passwords that contain the username or household name; show a strength hint.
* Never reuse a password used elsewhere.

## Write-token risk & hardening

The fine-grained token can write **any file in this repo** (GitHub tokens can't be restricted per branch).
Anyone who can log in could therefore also push code to `main`. Mitigations, in order of effort:

1. ✅ Token is never stored in plaintext, never logged, scoped to one repo with `Contents` only.
2. ✅ Pages deploys only from `main` via Actions; data commits go to `data`.
3. 🔜 **Ruleset on `main`**: block force-pushes and deletion; optionally require pull requests (then the token can't push code to `main` directly).
4. 🔜 **Split repos**: move `data` to a separate repo (e.g. `mybudget-data`) so the token has *no* access to app code. Zero app changes beyond config.
5. 🔜 Move to a real backend with server-side auth (see [roadmap.md](./roadmap.md)).

## Browser hardening

* **CSP** (meta tag): `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src https://api.github.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'`.
  `wasm-unsafe-eval` is required for the Argon2id WebAssembly module; no `unsafe-eval`, no third-party script origins.
* `referrer` policy `no-referrer`.
* No `dangerouslySetInnerHTML`; all user text rendered via React.
* All dependencies bundled (no CDNs). `package-lock.json` committed, Dependabot weekly, GitHub Actions pinned to major versions.
* Clipboard/console: tokens and keys are never logged.

## History & retention

Git history on the `data` branch keeps **every old ciphertext and old key slot** forever (it's public).

* Old slots are wrapped with **old passwords** – if an old password leaks, the DEK in history is exposed.
  ⇒ After a suspected compromise: **rotate the DEK** (re-encrypt all files) *and* the token, then **squash the `data`
  branch** to a single commit (`git checkout --orphan`, force-push) to drop old ciphertexts from the branch.
  (Forks/clones made before the purge can't be recalled.)
* Metadata that is visible by design: file names (which months have activity), file sizes, commit times, number of key slots.

## Residual risks (accepted for v1)

* Strength of the system ≈ strength of the weakest member password.
* A compromised device/browser (malware, malicious extension) can read decrypted data while unlocked.
* Both members share one GitHub identity for writes (commits show as `jmathias686`); in-app audit fields record *who* changed what.
* No server-side rate limiting or account lockout (impossible without a server).
