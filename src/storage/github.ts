import { fromBase64, toBase64, utf8Decode, utf8Encode } from '../crypto/encoding'

const API = 'https://api.github.com'

export interface RepoConfig {
  owner: string
  repo: string
  branch: string
}

export interface RemoteFile {
  text: string
  sha: string
}

/** Latest commit on the data branch and its root tree. */
export interface Head {
  commit: string
  tree: string
}

/** Git's blob id for a file's text (sha1 of "blob <bytes>\0<content>") – lets us know a file's sha without asking GitHub. */
export async function gitBlobSha(text: string): Promise<string> {
  const body = utf8Encode(text)
  const header = utf8Encode(`blob ${body.length}\0`)
  const all = new Uint8Array(header.length + body.length)
  all.set(header)
  all.set(body, header.length)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', all))
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export class GitHubError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'GitHubError'
    this.status = status
  }
}

/** The file changed on GitHub since we last read it (optimistic concurrency failure). */
export class ConflictError extends GitHubError {
  constructor(status: number) {
    super(status, 'The file was changed by someone else')
    this.name = 'ConflictError'
  }
}

async function toError(res: Response): Promise<GitHubError> {
  let detail = ''
  try {
    detail = ((await res.json()) as { message?: string }).message ?? ''
  } catch {
    // non-JSON body
  }
  if (res.status === 401) return new GitHubError(401, 'GitHub token is invalid or has expired')
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
    return new GitHubError(403, 'GitHub rate limit reached – please try again in a few minutes')
  if (res.status === 403 || (res.status === 404 && detail === 'Not Found'))
    return new GitHubError(
      res.status,
      'GitHub refused the request – the token needs "Contents: Read and write" access to this repository',
    )
  return new GitHubError(res.status, `GitHub error ${res.status}${detail ? `: ${detail}` : ''}`)
}

/** Minimal GitHub REST client for reading/writing files on one branch. Token is optional for public reads. */
export class GitHubClient {
  readonly config: RepoConfig
  readonly #token: string | undefined

  constructor(config: RepoConfig, token?: string) {
    this.config = config
    this.#token = token
  }

  withToken(token: string): GitHubClient {
    return new GitHubClient(this.config, token)
  }

  get #repoUrl(): string {
    return `${API}/repos/${encodeURIComponent(this.config.owner)}/${encodeURIComponent(this.config.repo)}`
  }

  #contentsUrl(path: string): string {
    return `${this.#repoUrl}/contents/${path.split('/').map(encodeURIComponent).join('/')}`
  }

  async #request(method: string, url: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }
    if (this.#token) headers.Authorization = `Bearer ${this.#token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    try {
      return await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      })
    } catch {
      throw new GitHubError(0, 'Network error – check your internet connection')
    }
  }

  /** Returns null when the file (or branch) does not exist. */
  async getFile(path: string): Promise<RemoteFile | null> {
    const res = await this.#request('GET', `${this.#contentsUrl(path)}?ref=${encodeURIComponent(this.config.branch)}`)
    if (res.status === 404) return null
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { sha: string; content?: string; encoding?: string }
    if (json.encoding === 'base64' && json.content !== undefined) {
      return { text: utf8Decode(fromBase64(json.content)), sha: json.sha }
    }
    // Files > 1 MB: content is omitted, fetch the blob instead.
    const blobRes = await this.#request('GET', `${this.#repoUrl}/git/blobs/${json.sha}`)
    if (!blobRes.ok) throw await toError(blobRes)
    const blob = (await blobRes.json()) as { content: string }
    return { text: utf8Decode(fromBase64(blob.content)), sha: json.sha }
  }

  /** Creates or updates a file. `sha` must be the current blob sha when updating. Returns the new sha. */
  async putFile(path: string, text: string, sha: string | undefined, message: string): Promise<string> {
    const res = await this.#request('PUT', this.#contentsUrl(path), {
      message,
      content: toBase64(utf8Encode(text)),
      branch: this.config.branch,
      ...(sha ? { sha } : {}),
    })
    if (res.status === 409) throw new ConflictError(409)
    if (res.status === 422) {
      const err = await toError(res)
      if (/sha/i.test(err.message)) throw new ConflictError(422)
      throw err
    }
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { content: { sha: string } }
    return json.content.sha
  }

  /** Names of the files directly inside a directory (empty when it doesn't exist). */
  async listDir(path: string): Promise<string[]> {
    const res = await this.#request('GET', `${this.#contentsUrl(path)}?ref=${encodeURIComponent(this.config.branch)}`)
    if (res.status === 404) return []
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as Array<{ name: string; type: string }> | { type: string }
    return Array.isArray(json) ? json.filter((e) => e.type === 'file').map((e) => e.name) : []
  }

  /** Latest commit and tree of the branch (one request). */
  async getHead(): Promise<Head> {
    const res = await this.#request('GET', `${this.#repoUrl}/branches/${encodeURIComponent(this.config.branch)}`)
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { commit: { sha: string; commit: { tree: { sha: string } } } }
    return { commit: json.commit.sha, tree: json.commit.commit.tree.sha }
  }

  /** Every file in a tree (path → blob sha), recursively, in one request. */
  async listTree(treeSha: string): Promise<Map<string, string>> {
    const res = await this.#request('GET', `${this.#repoUrl}/git/trees/${treeSha}?recursive=1`)
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { tree: Array<{ path: string; type: string; sha: string }>; truncated?: boolean }
    if (json.truncated) throw new GitHubError(0, 'The data branch has too many files to list at once')
    return new Map(json.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
  }

  async getBlob(sha: string): Promise<string> {
    const res = await this.#request('GET', `${this.#repoUrl}/git/blobs/${sha}`)
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { content: string }
    return utf8Decode(fromBase64(json.content.replace(/\n/g, '')))
  }

  /**
   * Writes several files in ONE commit on top of `head` and moves the branch to it (fast-forward only), so either every file
   * changes or none does. Throws ConflictError if the branch moved since `head` was read. Returns each file's new blob sha.
   */
  async commitFiles(head: Head, files: Array<{ path: string; text: string }>, message: string): Promise<Record<string, string>> {
    const post = async (path: string, body: unknown) => {
      const res = await this.#request('POST', `${this.#repoUrl}${path}`, body)
      if (!res.ok) throw await toError(res)
      return (await res.json()) as { sha: string }
    }
    const tree = await post('/git/trees', {
      base_tree: head.tree,
      tree: files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.text })),
    })
    const commit = await post('/git/commits', { message, tree: tree.sha, parents: [head.commit] })
    const res = await this.#request('PATCH', `${this.#repoUrl}/git/refs/heads/${encodeURIComponent(this.config.branch)}`, {
      sha: commit.sha,
      force: false,
    })
    if (res.status === 409 || res.status === 422) throw new ConflictError(res.status)
    if (!res.ok) throw await toError(res)
    const shas = await Promise.all(files.map((f) => gitBlobSha(f.text)))
    return Object.fromEntries(files.map((f, i) => [f.path, shas[i]]))
  }

  /** Current blob sha of a file without downloading/decoding it, or null if missing. */
  async getSha(path: string): Promise<string | null> {
    return (await this.getFile(path))?.sha ?? null
  }

  /** Verifies the token can see the repo and (according to GitHub) push to it. */
  async checkAccess(): Promise<{ canPush: boolean }> {
    const res = await this.#request('GET', this.#repoUrl)
    if (!res.ok) throw await toError(res)
    const json = (await res.json()) as { permissions?: { push?: boolean } }
    return { canPush: json.permissions?.push === true }
  }

  async branchExists(): Promise<boolean> {
    const res = await this.#request('GET', `${this.#repoUrl}/branches/${encodeURIComponent(this.config.branch)}`)
    if (res.status === 404) return false
    if (!res.ok) throw await toError(res)
    return true
  }

  /** Creates the data branch as an orphan commit containing a README. */
  async createOrphanBranch(readme: string): Promise<void> {
    const post = async (path: string, body: unknown) => {
      const res = await this.#request('POST', `${this.#repoUrl}${path}`, body)
      if (!res.ok) throw await toError(res)
      return (await res.json()) as { sha: string }
    }
    const tree = await post('/git/trees', {
      tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: readme }],
    })
    const commit = await post('/git/commits', { message: 'Initialise encrypted data branch', tree: tree.sha, parents: [] })
    await post('/git/refs', { ref: `refs/heads/${this.config.branch}`, sha: commit.sha })
  }
}
