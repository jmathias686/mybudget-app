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
