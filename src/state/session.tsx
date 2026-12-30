import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { repoConfig } from '../config'
import * as kr from '../crypto/keyring'
import { buildDemoData } from '../domain/demo'
import { docPath } from '../domain/schema'
import type { Backend } from '../storage/backend'
import type { GitHubClient } from '../storage/github'
import { MemoryBackend } from '../storage/memoryBackend'
import { clearSession, extendSession, loadSession, saveSession } from '../storage/sessionStore'
import { login as vaultLogin, mutateKeyring, resume, type UnlockedVault } from '../storage/vault'
import { savePrefs } from './prefs'

export type SessionState =
  | { status: 'resuming' }
  | { status: 'locked'; reason?: 'idle' | 'manual' }
  | {
      status: 'unlocked'
      mode: 'github' | 'demo'
      backend: Backend
      username: string
      slotId: string
      mustChangePassword: boolean
      memberCount: number
      tokenExpiresOn?: string
      /** "Remember this device": no idle auto-lock, survives reloads for 30 days. */
      remember?: boolean
    }

interface SessionApi {
  session: SessionState
  login(username: string, password: string, remember?: boolean): Promise<void>
  startDemo(): void
  lock(reason?: 'idle' | 'manual'): void
  changePassword(currentPassword: string, newPassword: string): Promise<void>
  /** Creates a login (key slot) for a new member. Returns the slot id to link to a Person. */
  addMember(currentPassword: string, username: string, temporaryPassword: string): Promise<string>
  rotateToken(password: string, token: string, expiresOn?: string): Promise<void>
  setAutoLockMinutes(minutes: number): void
}

const SessionContext = createContext<SessionApi | null>(null)

const DEMO_ONLY = 'Not available in demo mode'
const REMEMBER_MS = 30 * 24 * 60 * 60_000

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: 'resuming' })
  // Vault internals stay out of React state so they're never rendered or serialised.
  const vault = useRef<{ gh: GitHubClient; keyring: kr.Keyring; sha: string } | null>(null)
  const [autoLockMinutes, setAutoLockMinutes] = useState(15)

  const lock = useCallback((reason: 'idle' | 'manual' = 'manual') => {
    vault.current = null
    void clearSession()
    setSession({ status: 'locked', reason })
  }, [])

  const enter = useCallback((v: UnlockedVault, username: string, remember: boolean) => {
    vault.current = { gh: v.gh, keyring: v.keyring, sha: v.keyringSha }
    setSession({
      status: 'unlocked',
      mode: 'github',
      backend: v.backend,
      username,
      slotId: v.slotId,
      mustChangePassword: v.mustChangePassword,
      memberCount: v.keyring.slots.length,
      tokenExpiresOn: v.secrets.tokenExpiresOn,
      remember,
    })
  }, [])

  const login = useCallback(
    async (username: string, password: string, remember = false) => {
      const v = await vaultLogin(repoConfig, username, password)
      const name = kr.normaliseUsername(username)
      savePrefs({ lastUsername: username.trim() })
      await saveSession({
        dek: v.dek,
        householdId: v.keyring.householdId,
        slotId: v.slotId,
        username: name,
        remember,
        expiresAt: Date.now() + (remember ? REMEMBER_MS : autoLockMinutes * 60_000),
      })
      enter(v, name, remember)
    },
    [enter, autoLockMinutes],
  )

  // Resume after a page reload.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const saved = await loadSession()
      const v = saved ? await resume(repoConfig, saved).catch(() => null) : null
      if (cancelled) return
      if (saved && v) enter(v, saved.username, saved.remember)
      else {
        if (saved) await clearSession()
        setSession({ status: 'locked' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enter])

  const startDemo = useCallback(() => {
    const demo = buildDemoData()
    const seed: Record<string, unknown> = {
      [docPath.household]: demo.household,
      [docPath.plan(demo.plan.fy)]: demo.plan,
      [docPath.snapshots]: demo.snapshots,
    }
    for (const [month, ledger] of Object.entries(demo.ledgers)) seed[docPath.ledger(month)] = ledger
    vault.current = null
    setSession({
      status: 'unlocked',
      mode: 'demo',
      backend: new MemoryBackend(seed),
      username: 'demo',
      slotId: 'demo',
      mustChangePassword: false,
      memberCount: 2,
    })
  }, [])

  const updateKeyring = useCallback(async (change: (k: kr.Keyring) => Promise<kr.Keyring>) => {
    const v = vault.current
    if (!v) throw new Error(DEMO_ONLY)
    const next = await mutateKeyring(v.gh, { keyring: v.keyring, sha: v.sha }, change)
    vault.current = { gh: v.gh, keyring: next.keyring, sha: next.sha }
    return next.keyring
  }, [])

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (session.status !== 'unlocked') return
      const username = session.username
      await updateKeyring((k) => kr.changePassword(k, username, currentPassword, newPassword))
      setSession((s) => (s.status === 'unlocked' ? { ...s, mustChangePassword: false } : s))
    },
    [session, updateKeyring],
  )

  const addMember = useCallback(
    async (currentPassword: string, username: string, temporaryPassword: string) => {
      if (session.status !== 'unlocked') throw new Error('Locked')
      let slotId = ''
      const next = await updateKeyring(async (k) => {
        const res = await kr.addMember(
          k,
          { username: session.username, password: currentPassword },
          { username, password: temporaryPassword, mustChangePassword: true },
        )
        slotId = res.slotId
        return res.keyring
      })
      setSession((s) => (s.status === 'unlocked' ? { ...s, memberCount: next.slots.length } : s))
      return slotId
    },
    [session, updateKeyring],
  )

  const rotateToken = useCallback(
    async (password: string, token: string, expiresOn?: string) => {
      if (session.status !== 'unlocked') return
      const username = session.username
      await updateKeyring((k) =>
        kr.updateSecrets(k, username, password, {
          githubToken: token.trim(),
          ...(expiresOn ? { tokenExpiresOn: expiresOn } : {}),
        }),
      )
      // The running session keeps using its existing client; the new token is used from the next login.
      setSession((s) => (s.status === 'unlocked' ? { ...s, tokenExpiresOn: expiresOn } : s))
    },
    [session, updateKeyring],
  )

  // Idle auto-lock (sliding: activity keeps the reload-resume window open).
  const lastActivity = useRef(0)
  const idleLocks = session.status === 'unlocked' && !session.remember
  const persists = session.status === 'unlocked' && session.mode === 'github'
  useEffect(() => {
    if (!idleLocks) return
    lastActivity.current = Date.now()
    const bump = () => {
      lastActivity.current = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const timer = window.setInterval(() => {
      if (Date.now() - lastActivity.current > autoLockMinutes * 60_000) lock('idle')
      else if (persists) void extendSession(lastActivity.current + autoLockMinutes * 60_000)
    }, 15_000)
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump))
      window.clearInterval(timer)
    }
  }, [idleLocks, persists, autoLockMinutes, lock])

  const api = useMemo<SessionApi>(
    () => ({ session, login, startDemo, lock, changePassword, addMember, rotateToken, setAutoLockMinutes }),
    [session, login, startDemo, lock, changePassword, addMember, rotateToken],
  )
  return <SessionContext.Provider value={api}>{children}</SessionContext.Provider>
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('useSession must be used inside SessionProvider')
  return ctx
}

export function useUnlocked() {
  const { session } = useSession()
  if (session.status !== 'unlocked') throw new Error('Session is locked')
  return session
}
