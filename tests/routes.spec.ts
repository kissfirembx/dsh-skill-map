import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { afterEach, describe, expect, it } from 'vitest'
import { mapPath } from '../src/map-store.ts'
import { ROUTES, makeRoutes, type SkillMapRoutesDeps } from '../src/routes.ts'
import { fakeRequest, fakeResponse, makeTempDir, writeSkill } from './helpers.ts'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** Fixture: two project skills plus an empty user home (extra skills for partial-fill cases). */
async function fixture(
  llm?: SkillMapRoutesDeps['llm'],
  extraSkills = 0,
  names: readonly [string, string] = ['alpha', 'zeta'],
): Promise<{ project: string; dshHome: string; agentsHome: string; routes: WebRoute[] }> {
  const base = await makeTempDir()
  tempDirs.push(base)
  const project = join(base, 'project')
  const dshHome = join(base, 'home', '.dsh')
  const agentsHome = join(base, 'home', '.agents')
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(agentsHome, { recursive: true })
  await writeSkill(join(project, '.dsh', 'skills'), names[0], { name: names[0], description: 'A' })
  await writeSkill(join(project, '.dsh', 'skills'), names[1], { name: names[1], description: 'Z' })
  for (let index = 1; index <= extraSkills; index += 1) {
    const name = `extra${index}`
    await writeSkill(join(project, '.dsh', 'skills'), name, { name, description: name })
  }

  const deps: SkillMapRoutesDeps = {
    dshHome,
    agentsHome,
    customSkillDirs: [],
    registry: { snapshot: async () => ({ skills: [], complete: true }) },
    activeSessionCwds: () => [project],
    ...(llm !== undefined ? { llm } : {}),
    logger: { warn: () => {} },
  }
  return { project, dshHome, agentsHome, routes: makeRoutes({} as Context, deps) }
}

/** A model stub that answers with one fixed reply. */
function llmReplying(reply: string): SkillMapRoutesDeps['llm'] {
  return {
    stream: () => (async function* () {
      yield { type: 'text-delta', text: reply }
    })(),
  }
}

/** Invoke one route by exact path. */
async function call(routes: WebRoute[], path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const route = routes.find((candidate) => candidate.path === path)
  if (route === undefined) throw new Error(`route not registered: ${path}`)
  await (route.handler as (req: IncomingMessage, res: ServerResponse) => Promise<void>)(req, res)
}

/** GET list for a workspace. */
async function list(routes: WebRoute[], project: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const { res, captured } = fakeResponse()
  await call(routes, ROUTES.list, fakeRequest({ method: 'GET', url: `${ROUTES.list}?cwd=${encodeURIComponent(project)}` }), res)
  return { status: captured.status, body: captured.body as Record<string, unknown> }
}

/** POST one save body. */
async function save(routes: WebRoute[], body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const { res, captured } = fakeResponse()
  await call(routes, ROUTES.save, fakeRequest({ method: 'POST', url: ROUTES.save, body }), res)
  return { status: captured.status, body: captured.body as Record<string, unknown> }
}

/** The workspaces array the list route served, narrowed for assertions. */
function workspacesOf(body: Record<string, unknown>): Array<{
  id: string
  name: string
  categories: Array<{ id: string; name: string; skills: string[] }>
  unassigned: string[]
  scope?: unknown
  hiddenAssignments?: Record<string, string>
}> {
  return body.workspaces as Array<{
    id: string
    name: string
    categories: Array<{ id: string; name: string; skills: string[] }>
    unassigned: string[]
    scope?: unknown
    hiddenAssignments?: Record<string, string>
  }>
}

describe('skill-map routes', () => {
  it('registers the documented paths', async () => {
    const { routes } = await fixture()
    expect(routes.map((route) => route.path).sort())
      .toEqual([ROUTES.list, ROUTES.save, ROUTES.health, ROUTES.sync, ROUTES.auto, ROUTES.source].sort())
  })

  it('serves one skill SKILL.md on demand and validates the name', async () => {
    const { routes, project } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.source, fakeRequest({ method: 'GET', url: `${ROUTES.source}?name=alpha&cwd=${encodeURIComponent(project)}` }), res)
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ ok: true })
    expect(String((captured.body as { source: string }).source)).toContain('# alpha')

    const missing = fakeResponse()
    await call(routes, ROUTES.source, fakeRequest({ method: 'GET', url: ROUTES.source }), missing.res)
    expect(missing.captured.status).toBe(400)

    const unknown = fakeResponse()
    await call(routes, ROUTES.source, fakeRequest({ method: 'GET', url: `${ROUTES.source}?name=nope&cwd=${encodeURIComponent(project)}` }), unknown.res)
    expect(unknown.captured.status).toBe(404)
  })

  it('refuses a non-loopback client before reading any file', async () => {
    const { routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.list, fakeRequest({ method: 'GET', url: ROUTES.list, remoteAddress: '10.0.0.7' }), res)
    expect(captured.status).toBe(403)
    expect(captured.body).toEqual({ error: 'forbidden: loopback-only' })
  })

  it('refuses a non-loopback Host header', async () => {
    const { routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.list, fakeRequest({ method: 'GET', url: ROUTES.list, host: 'evil.example.com' }), res)
    expect(captured.status).toBe(403)
  })

  it('rejects the wrong method', async () => {
    const { routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.list, fakeRequest({ method: 'POST', url: ROUTES.list }), res)
    expect(captured.status).toBe(405)
  })

  it('keeps legacy auto copy readable as Chinese and serves per-language copy', async () => {
    const { project, dshHome, routes } = await fixture()
    await mkdir(join(dshHome, 'skill-map'), { recursive: true })
    await writeFile(join(dshHome, 'skill-map', 'summaries.auto.json'), JSON.stringify({
      alpha: { brief: '旧的自动简介', detail: '旧的自动说明。' },
    }), 'utf8')
    await writeFile(join(dshHome, 'skill-map', 'summaries.auto.en.json'), JSON.stringify({
      alpha: { brief: 'Old auto line', detail: 'Old auto detail.' },
    }), 'utf8')
    const { body } = await list(routes, project)
    expect(body.localizedSummaries).toMatchObject({
      zh: { alpha: { brief: '旧的自动简介' } },
      en: { alpha: { brief: 'Old auto line' } },
    })
  })

  it('writes English copy even when Chinese hand-written copy exists', async () => {
    const reply = JSON.stringify({
      alpha: { brief: 'Alpha line', detail: 'Alpha detail.' },
      zeta: { brief: 'Zeta line', detail: 'Zeta detail.' },
    })
    const { project, dshHome, routes } = await fixture(llmReplying(reply))
    await mkdir(join(dshHome, 'skill-map'), { recursive: true })
    await writeFile(join(dshHome, 'skill-map', 'summaries.json'), JSON.stringify({
      alpha: { brief: '甲的一句话', detail: '甲的大白话说明。' },
    }), 'utf8')
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync, body: { language: 'en' } }), res)
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ ok: true, language: 'en', total: 2, targets: 2, updated: 2 })
    const auto = JSON.parse(await readFile(join(dshHome, 'skill-map', 'summaries.auto.en.json'), 'utf8'))
    expect(auto.alpha.brief).toBe('Alpha line')
    expect(auto.zeta.detail).toBe('Zeta detail.')
    const after = await list(routes, project)
    expect(after.body.localizedSummaries).toMatchObject({ en: { alpha: { brief: 'Alpha line' } } })
  })

  it('rejects a malformed sync language tag', async () => {
    const { routes } = await fixture(llmReplying('{}'))
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync, body: { language: 'not a tag' } }), res)
    expect(captured.status).toBe(400)
  })

  it('tells the model which language to write in', async () => {
    let system = ''
    const llm: SkillMapRoutesDeps['llm'] = {
      stream: (options) => {
        system = options.system ?? ''
        return (async function* () {
          yield { type: 'text-delta', text: JSON.stringify({
            alpha: { brief: 'アルファの一言', detail: 'アルファの説明。' },
            zeta: { brief: 'ゼータの一言', detail: 'ゼータの説明。' },
          }) }
        })()
      },
    }
    const { routes } = await fixture(llm)
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync, body: { language: 'ja' } }), res)
    expect(captured.status).toBe(200)
    expect(system).toContain('日本語')
  })

  it('serves an empty workspace list on a fresh home and writes no file', async () => {
    const { project, dshHome, routes } = await fixture()
    const { status, body } = await list(routes, project)
    expect(status).toBe(200)
    expect(body.total).toBe(2)
    expect(body.skills).toEqual(['alpha', 'zeta'])
    expect(body.workspaces).toEqual([])
    expect(body.mapPath).toBe(mapPath(dshHome))
    // The first workspace is created from the panel's confirm, never silently.
    expect(existsSync(mapPath(dshHome))).toBe(false)
  })

  it('serves one compacted description per inventory skill', async () => {
    const { project, routes } = await fixture()
    const { body } = await list(routes, project)
    expect(body.descriptions).toEqual({ alpha: 'A', zeta: 'Z' })
  })

  it('serves the hand-written copy kept beside the map file', async () => {
    const { project, dshHome, routes } = await fixture()
    await mkdir(join(dshHome, 'skill-map'), { recursive: true })
    await writeFile(join(dshHome, 'skill-map', 'summaries.json'), JSON.stringify({
      alpha: { brief: '甲的一句话', detail: '甲的大白话说明。' },
    }), 'utf8')
    const { body } = await list(routes, project)
    // zeta has no row, so it keeps its own description for both lines.
    expect(body.summaries).toEqual({ alpha: '甲的一句话', zeta: 'Z' })
    expect(body.descriptions).toEqual({ alpha: '甲的大白话说明。', zeta: 'Z' })
  })

  it('reports copy coverage against the live inventory', async () => {
    const { project, dshHome, routes } = await fixture()
    await mkdir(join(dshHome, 'skill-map'), { recursive: true })
    await writeFile(join(dshHome, 'skill-map', 'summaries.json'), JSON.stringify({
      zeta: { brief: 'ζ' },
      gone: { brief: '已经删掉的 skill' },
    }), 'utf8')
    const { body } = await list(routes, project)
    // alpha is served but unwritten; `gone` is written but not served.
    const copy = body.copy as { missing: string[]; stale: string[]; changed: string[] }
    expect(copy.missing).toEqual(['alpha'])
    expect(copy.stale).toEqual(['gone'])
    expect(copy.changed).toEqual([])
  })

  it('writes auto copy for every skill that needs it', async () => {
    const reply = JSON.stringify({
      alpha: { brief: '甲的话', detail: '甲的大白话说明。' },
      zeta: { brief: 'ζ的话', detail: 'ζ的大白话说明。' },
    })
    const { project, dshHome, routes } = await fixture(llmReplying(reply))
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync }), res)
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ ok: true, total: 2, targets: 2, updated: 2, failed: 0 })

    const auto = JSON.parse(await readFile(join(dshHome, 'skill-map', 'summaries.auto.zh.json'), 'utf8'))
    expect(auto.alpha.brief).toBe('甲的话')
    expect(auto.alpha.detail).toBe('甲的大白话说明。')
    // The recorded fingerprint is what keeps the next pass quiet.
    expect(typeof auto.alpha.from).toBe('string')

    // The list route serves them straight away, with no second sync needed.
    const after = await list(routes, project)
    expect(after.body.localizedSummaries).toMatchObject({ zh: { alpha: { brief: '甲的话' } } })
  })

  it('reports a reply that carries no usable copy instead of claiming success', async () => {
    // A stale model route or a malformed reply used to look like "everything is
    // current": updated 0, failed N, HTTP 200. The route now fails outright so
    // the panel can say what happened.
    const { routes, dshHome } = await fixture(llmReplying('sorry, I cannot help with that'))
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync }), res)
    expect(captured.status).toBe(500)
    expect(String((captured.body as { error: string }).error)).toContain('no usable copy')
    // Nothing was written, so the next attempt still sees the same targets.
    expect(existsSync(join(dshHome, 'skill-map', 'summaries.auto.zh.json'))).toBe(false)
  })

  it('reports the sync action unavailable when the profile has no llm service', async () => {
    const { routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.sync, fakeRequest({ method: 'POST', url: ROUTES.sync }), res)
    expect(captured.status).toBe(503)
    expect(String((captured.body as { error: string }).error)).toContain('llm service')
  })

  it('names the GitHub project each skill was installed from', async () => {
    const { project, agentsHome, routes } = await fixture()
    await writeFile(join(agentsHome, '.skill-lock.json'), JSON.stringify({
      version: 3,
      skills: { alpha: { source: 'dontbesilent2025/dbskill', sourceType: 'github' } },
    }), 'utf8')
    const { body } = await list(routes, project)
    // The fixture project directory is named "project", so both temp skills are
    // project-scoped; only alpha has a ledger row.
    expect(body.origins).toEqual({
      alpha: { level: 'project-dsh', project: 'project', repo: 'dontbesilent2025/dbskill' },
      zeta: { level: 'project-dsh', project: 'project' },
    })
  })

  it('still serves the list when the ledger is unreadable', async () => {
    const { project, agentsHome, routes } = await fixture()
    await writeFile(join(agentsHome, '.skill-lock.json'), 'not json at all', 'utf8')
    const { status, body } = await list(routes, project)
    expect(status).toBe(200)
    expect(body.origins).toEqual({
      alpha: { level: 'project-dsh', project: 'project' },
      zeta: { level: 'project-dsh', project: 'project' },
    })
  })

  it('serves the language caches kept beside the map file', async () => {
    const { project, dshHome, routes } = await fixture()
    await mkdir(join(dshHome, 'skill-map'), { recursive: true })
    await writeFile(join(dshHome, 'skill-map', 'descriptions.zh.json'), JSON.stringify({ alpha: '甲' }), 'utf8')
    const { body } = await list(routes, project)
    expect(body.translations).toEqual({ zh: { alpha: '甲' } })
  })

  it('keeps the workspace document the panel saved', async () => {
    const { project, dshHome, routes } = await fixture()
    await list(routes, project)
    const { status, body } = await save(routes, {
      workspaces: [{
        id: 'w1',
        name: '我的分类',
        categories: [{ id: 'mine', name: '我的分类' }],
        assignments: { alpha: 'mine' },
      }],
    })
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, dropped: 0 })

    const onDisk = JSON.parse(await readFile(mapPath(dshHome), 'utf8'))
    expect(onDisk).toEqual({
      version: 4,
      workspaces: [{
        id: 'w1',
        name: '我的分类',
        categories: [{ id: 'mine', name: '我的分类' }],
        assignments: { alpha: 'mine' },
      }],
    })

    const after = await list(routes, project)
    const shown = workspacesOf(after.body)[0]
    expect(shown?.categories).toEqual([{ id: 'mine', name: '我的分类', skills: ['alpha'] }])
    expect(shown?.unassigned).toEqual(['zeta'])
  })

  it('round-trips a workspace scope and serves only managed skills', async () => {
    const { project, agentsHome, dshHome, routes } = await fixture()
    await writeFile(join(agentsHome, '.skill-lock.json'), JSON.stringify({
      version: 3,
      skills: { alpha: { source: 'dontbesilent2025/dbskill', sourceType: 'github' } },
    }), 'utf8')
    const saved = await save(routes, {
      workspaces: [{
        id: 'w1',
        name: 'DBS',
        categories: [{ id: 'c1', name: '核心' }],
        assignments: { alpha: 'c1', zeta: 'c1' },
        scope: { include: [{ kind: 'repo', value: 'DontBesilent2025/DBskill' }], exclude: [] },
      }],
    })
    expect(saved.status).toBe(200)

    const { status, body } = await list(routes, project)
    expect(status).toBe(200)
    const shown = workspacesOf(body)[0]
    expect(shown?.scope).toEqual({
      include: [{ kind: 'repo', value: 'dontbesilent2025/dbskill' }],
      exclude: [],
    })
    expect(shown?.categories).toEqual([{ id: 'c1', name: '核心', skills: ['alpha'] }])
    expect(shown?.unassigned).toEqual([])
    expect(shown?.hiddenAssignments).toEqual({ zeta: 'c1' })

    const onDisk = JSON.parse(await readFile(mapPath(dshHome), 'utf8'))
    expect(onDisk.workspaces[0].scope).toEqual({
      include: [{ kind: 'repo', value: 'dontbesilent2025/dbskill' }],
      exclude: [],
    })
  })

  it('rejects a save whose scope is malformed', async () => {
    const { routes } = await fixture()
    const { status } = await save(routes, {
      workspaces: [{
        id: 'w1',
        name: 'Bad',
        categories: [],
        assignments: {},
        scope: { include: [{ kind: 'repo', value: 'not-a-repo' }], exclude: [] },
      }],
    })
    expect(status).toBe(400)
  })

  it('drops placements for skills the host does not serve and reports the count', async () => {
    const { routes } = await fixture()
    const { status, body } = await save(routes, {
      workspaces: [{
        id: 'w1',
        name: 'One',
        categories: [{ id: 'c1', name: 'One' }],
        assignments: { alpha: 'c1', ghost: 'c1' },
      }],
    })
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, dropped: 1 })
  })

  it('rejects a malformed document instead of writing it', async () => {
    const { routes, dshHome } = await fixture()
    const path = mapPath(dshHome)
    const before = existsSync(path) ? await readFile(path, 'utf8') : undefined
    const { status } = await save(routes, { workspaces: 'nope' })
    expect(status).toBe(400)
    expect(existsSync(path) ? await readFile(path, 'utf8') : undefined).toBe(before)
  })

  it('rejects a body that is not JSON', async () => {
    const { routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.save, fakeRequest({ method: 'POST', url: ROUTES.save }), res)
    expect(captured.status).toBe(400)
  })

  it('answers health with the inventory and workspace counts', async () => {
    const { project, routes } = await fixture()
    const { res, captured } = fakeResponse()
    await call(routes, ROUTES.health, fakeRequest({ method: 'GET', url: `${ROUTES.health}?cwd=${encodeURIComponent(project)}` }), res)
    expect(captured.status).toBe(200)
    expect(captured.body).toMatchObject({ ok: true, plugin: 'skill-map', skills: 2, workspaces: 0 })
  })
})
