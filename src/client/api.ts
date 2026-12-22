/**
 * Skill map API client (browser half). Talks to the host route family over
 * same-origin fetch; the host enforces the trust fence on its side.
 */

import type { AutoRequest, AutoResponse, MapPayload, SaveRequest, SaveResponse } from '../core/payload.ts'

/** Route paths mirrored from the host (src/routes.ts ROUTES). */
const API = {
  list: '/api/dsh-skill-map/list',
  save: '/api/dsh-skill-map/save',
  health: '/api/dsh-skill-map/health',
  sync: '/api/dsh-skill-map/sync',
  auto: '/api/dsh-skill-map/workspaces/auto',
  source: '/api/dsh-skill-map/source',
} as const

/** Body of GET /api/dsh-skill-map/source. */
export interface SkillSourceResponse {
  ok: true
  /** The skill's SKILL.md text, or null when the skill has no readable file. */
  source: string | null
}

/** Body of POST /api/dsh-skill-map/sync. */
export interface SyncResponse {
  ok: true
  /** Language the copy was generated in. */
  language?: string
  /** Skills in the inventory the sync pass looked at. */
  total: number
  /** How many of them needed copy (no row at all, or a row whose skill changed). */
  targets: number
  /** Targets the model answered for. */
  updated: number
  /** Targets it skipped or answered unusably. */
  failed: number
}

/** Body of GET /api/dsh-skill-map/health. */
export interface HealthPayload {
  ok: true
  plugin: 'skill-map'
  skills: number
  workspaces: number
  mapPath: string
}

/** One thrown API error with the host-provided message. */
export class ApiError extends Error {}

/** Skill map API client. */
export class SkillMapApi {
  /** Fetch the map payload (categories with their members, plus the remainder). */
  async list(cwd?: string): Promise<MapPayload> {
    const url = typeof cwd === 'string' && cwd.trim() !== ''
      ? `${API.list}?cwd=${encodeURIComponent(cwd)}`
      : API.list
    return this.request<MapPayload>(url)
  }

  /** Persist the whole workspace document (every tab plus its placements). */
  async save(request: SaveRequest): Promise<SaveResponse> {
    return this.request<SaveResponse>(API.save, { method: 'POST', body: request })
  }

  /** Read the route-family health (skill and workspace counts, map file path). */
  async health(): Promise<HealthPayload> {
    return this.request<HealthPayload>(API.health)
  }

  /** Ask the host to write copy for every skill that needs it in one language. */
  async sync(language?: string): Promise<SyncResponse> {
    return this.request<SyncResponse>(API.sync, {
      method: 'POST',
      body: language === undefined || language === '' ? {} : { language },
    })
  }

  /** Read one skill's SKILL.md text on demand (the list payload stays small). */
  async source(name: string, cwd?: string): Promise<SkillSourceResponse> {
    const params = new URLSearchParams({ name })
    if (typeof cwd === 'string' && cwd.trim() !== '') params.set('cwd', cwd)
    return this.request<SkillSourceResponse>(`${API.source}?${params.toString()}`)
  }

  /**
   * Ask the host's AI editor to run the user's request. With no workspace id it
   * creates the first workspace; with one it edits that workspace. The model
   * returns operations (create, rename, delete or reorder categories; move
   * skills; rename the workspace), and `instruction` is the user's own request.
   * Empty means the first-run sort for a blank workspace.
   */
  async auto(workspaceId?: string, options: { instruction?: string; language?: string } = {}): Promise<AutoResponse> {
    const request: AutoRequest = {
      ...(workspaceId === undefined ? {} : { workspaceId }),
      ...(options.instruction === undefined || options.instruction === '' ? {} : { instruction: options.instruction }),
      ...(options.language === undefined || options.language === '' ? {} : { language: options.language }),
    }
    return this.request<AutoResponse>(API.auto, { method: 'POST', body: request })
  }

  private async request<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
    const response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
    let body: unknown
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    if (!response.ok) {
      const message = typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `HTTP ${response.status}`
      throw new ApiError(message)
    }
    return body as T
  }
}
