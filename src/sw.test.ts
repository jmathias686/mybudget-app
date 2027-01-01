import { describe, expect, it } from 'vitest'
import template from '../service-worker/sw.template.js?raw'

type Handler = (event: unknown) => void

/** Runs the service-worker template against a tiny fake of the worker globals. */
function load(online: boolean, precache = ['./', './index.html', './assets/app.js']) {
  const source = template
    .replace('__VERSION__', 'test')
    .replace('__PRECACHE__', JSON.stringify(precache))
  const store = new Map<string, Map<string, string>>()
  const handlers: Record<string, Handler> = {}
  const fetched: string[] = []
  const caches = {
    open: async (name: string) => {
      const c = store.get(name) ?? new Map<string, string>()
      store.set(name, c)
      return {
        addAll: async (urls: string[]) => urls.forEach((u) => c.set(u, `cached:${u}`)),
        put: async (req: string | { url: string }, res: { body: string }) => c.set(typeof req === 'string' ? req : new URL(req.url).pathname, res.body),
      }
    },
    match: async (req: string | { url: string }) => {
      const key = typeof req === 'string' ? req : new URL(req.url).pathname
      for (const c of store.values()) if (c.has(key)) return { body: c.get(key) }
      return undefined
    },
    keys: async () => [...store.keys()],
    delete: async (k: string) => store.delete(k),
  }
  const self = { location: { origin: 'https://me.github.io' }, addEventListener: (t: string, h: Handler) => (handlers[t] = h), skipWaiting: async () => {}, clients: { claim: async () => {} } }
  const fetchFn = async (req: { url: string }) => {
    fetched.push(req.url)
    if (!online) throw new Error('offline')
    const res = { ok: true, body: `net:${new URL(req.url).pathname}`, clone: () => res }
    return res
  }
  new Function('self', 'caches', 'fetch', source)(self, caches, fetchFn)
  const run = async (handler: string, event: Record<string, unknown>) => {
    let done: Promise<unknown> = Promise.resolve()
    handlers[handler]({ ...event, waitUntil: (p: Promise<unknown>) => (done = p), respondWith: (p: Promise<unknown>) => (done = Promise.resolve(p)) })
    return done
  }
  return { run, store, fetched, caches }
}

const req = (path: string, mode = 'cors', origin = 'https://me.github.io') => ({ method: 'GET', mode, url: `${origin}${path}` })

describe('service worker', () => {
  it('saves the app on install and removes old versions on activate', async () => {
    const sw = load(true)
    sw.store.set('mybudget-old', new Map())
    sw.store.set('other-app', new Map())
    await sw.run('install', {})
    expect([...sw.store.get('mybudget-test')!.keys()]).toEqual(['./', './index.html', './assets/app.js'])
    await sw.run('activate', {})
    expect([...sw.store.keys()].sort()).toEqual(['mybudget-test', 'other-app'])
  })

  it('opens the saved app when offline, but prefers the network when online', async () => {
    const offline = load(false)
    await offline.run('install', {})
    expect(await offline.run('fetch', { request: req('/', 'navigate') })).toEqual({ body: 'cached:./index.html' })

    const online = load(true)
    await online.run('install', {})
    expect(await online.run('fetch', { request: req('/', 'navigate') })).toMatchObject({ body: 'net:/' })
  })

  it('serves scripts from the saved copy first and never touches other origins or writes', async () => {
    const sw = load(true)
    await sw.run('install', {})
    sw.store.get('mybudget-test')!.set('/assets/app.js', 'saved-script')
    expect(await sw.run('fetch', { request: req('/assets/app.js') })).toEqual({ body: 'saved-script' })
    expect(sw.fetched).toEqual([])

    let responded = false
    const handler = (event: Record<string, unknown>) => sw.run('fetch', { ...event, respondWith: () => (responded = true) })
    await handler({ request: req('/repos/x', 'cors', 'https://api.github.com') })
    await handler({ request: { ...req('/assets/app.js'), method: 'PUT' } })
    expect(responded).toBe(false)
  })
})
