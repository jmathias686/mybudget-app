# MyBudget encrypted data

This branch holds **client-side encrypted** data for the MyBudget app.
Every `*.enc.json` file is AES-256-GCM ciphertext; `keyring.json` holds per-user key slots
wrapped with Argon2id-derived keys. See docs/security.md on the main branch.

Do not edit these files by hand.
