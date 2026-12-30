import type { RepoConfig } from './storage/github'

/** Where the encrypted data lives. Override at build time with VITE_GH_* env vars. */
export const repoConfig: RepoConfig = {
  owner: import.meta.env.VITE_GH_OWNER || 'jmathias686',
  repo: import.meta.env.VITE_GH_REPO || 'mybudget-app',
  branch: import.meta.env.VITE_GH_DATA_BRANCH || 'data',
}
