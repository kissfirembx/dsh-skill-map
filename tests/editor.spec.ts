import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { afterEach, describe, expect, it } from 'vitest'
import { applyOps, readEditPlan } from '../src/classify.ts'
import { DEFAULT_WORKSPACE_NAME } from '../src/core/payload.ts'
import { mapPath } from '../src/map-store.ts'
import { ROUTES, makeRoutes, type SkillMapRoutesDeps } from '../src/routes.ts'
import { fakeRequest, fakeResponse, makeTempDir, writeSkill } from './helpers.ts'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** Fixture: a project with the named skills plus an empty DSH home. */
async function fixture(
  llm?: SkillMapRoutesDeps['llm'],
  names: readonly string[] = ['alpha', 'zeta'],
): Promise<{ project: string; dshHome: string; agentsHome: string; routes: WebRoute[] }> {
  const base = await makeTempDir()
  tempDirs.push(base)
  const project = join(base, 'project')
  const dshHome = join(base, 'home', '.dsh')
  const agentsHome = join(base, 'home', '.agents')
  await mkdir(join(project, '.git'), { recursive: true })
  await mkdir(agentsHome, { recursive: true })
  for (const name of names) {
    await writeSkill(join(project, '.dsh', 'skills'), name, { name, description: `${name} 的说明` })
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

/** A model stub with a script of replies and a call counter. */
function llmScript(replies: readonly string[]): { llm: SkillMapRoutesDeps['llm']; calls: () => number } {
  let index = 0
  return {
    llm: {
      stream: () => (async function* () {
        const reply = replies[Math.min(index, replies.length - 1)] ?? ''
        index += 1
        yield { type: 'text-delta', text: reply }
      })(),
    },
    calls: () => index,
  }
}

/** Invoke one route by exact path. */
async function call(routes: WebRoute[], path: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const route = routes.find((candidate) => candidate.path === path)
  if (route === undefined) throw new Error(`route not registered: ${path}`)
  await (route.handler as (req: IncomingMessage, res: ServerResponse) => Promise<void>)(req, res)
}

/** GET list for a project. */
async function list(routes: WebRoute[], project: string): Promise<Record<string, unknown>> {
  const { res, captured } = fakeResponse()
  await call(routes, ROUTES.list, fakeRequest({ method: 'GET', url: `${ROUTES.list}?cwd=${encodeURIComponent(project)}` }), res)
  return captured.body as Record<string, unknown>
}

/** POST one save body. */
async function save(routes: WebRoute[], body: unknown): Promise<{ status: number }> {
  const { res, captured } = fakeResponse()
  await call(routes, ROUTES.save, fakeRequest({ method: 'POST', url: ROUTES.save, body }), res)
  return { status: captured.status }
}

/** POST the auto-edit route. */
async function auto(routes: WebRoute[], body: unknown = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const { res, captured } = fakeResponse()
  await call(routes, ROUTES.auto, fakeRequest({ method: 'POST', url: ROUTES.auto, body }), res)
  return { status: captured.status, body: captured.body as Record<string, unknown> }
}

/** Store a workspace so the edit route has something to work on. */
async function seedWorkspace(routes: WebRoute[], assignments: Record<string, string> = {}): Promise<void> {
  const status = await save(routes, {
    workspaces: [{
      id: 'w1',
      name: '我的分类',
      categories: [{ id: 'mine', name: '甲类' }, { id: 'other', name: '乙类' }],
      assignments,
    }],
  })
  expect(status.status).toBe(200)
}

/** Read the stored workspace. */
async function stored(dshHome: string): Promise<{ name: string; categories: Array<{ id: string; name: string }>; assignments: Record<string, string> }> {
  const doc = JSON.parse(await readFile(mapPath(dshHome), 'utf8'))
  return doc.workspaces[0]
}

describe('AI workspace editor', () => {
  it('builds the first workspace from operations', async () => {
    const reply = JSON.stringify({
      reply: '分好两组',
      operations: [
        { op: 'createCategory', name: '甲类' },
        { op: 'moveSkills', skills: ['alpha', 'zeta'], to: '甲类' },
      ],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    const { status, body } = await auto(routes)
    expect(status).toBe(200)
    expect(body).toMatchObject({
      ok: true,
      workspaceId: 'w1',
      name: DEFAULT_WORKSPACE_NAME,
      changed: true,
      created: 1,
      moved: 2,
      skipped: 0,
      total: 2,
      categories: 1,
      source: 'model',
    })
    const workspace = await stored(dshHome)
    expect(workspace.categories).toEqual([{ id: 'c1', name: '甲类' }])
    expect(workspace.assignments).toEqual({ alpha: 'c1', zeta: 'c1' })
    const doc = JSON.parse(await readFile(mapPath(dshHome), 'utf8')).workspaces[0]
    expect(doc.notice).toMatchObject({
      known: ['alpha', 'zeta'],
      organize: {
        created: 1,
        renamed: 0,
        deleted: 0,
        reordered: 0,
        moved: 2,
        unassigned: 0,
        skipped: 0,
        source: 'model',
        reply: '分好两组',
      },
    })
  })

  it('creates, renames, reorders, deletes, moves and renames the workspace in one pass', async () => {
    const reply = JSON.stringify({
      reply: '按你的要求调整好了',
      operations: [
        { op: 'createCategory', name: '新组', index: 0 },
        { op: 'renameCategory', name: '甲类', to: '甲' },
        { op: 'deleteCategory', name: '乙类' },
        { op: 'moveSkills', skills: ['alpha'], to: '新组' },
        { op: 'renameWorkspace', name: '工作台' },
      ],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await seedWorkspace(routes, { alpha: 'mine', zeta: 'other' })
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '整理一下' })
    expect(status).toBe(200)
    expect(body).toMatchObject({
      changed: true,
      created: 1,
      renamed: 1,
      deleted: 1,
      moved: 1,
      categories: 2,
      name: '工作台',
    })
    const workspace = await stored(dshHome)
    expect(workspace.name).toBe('工作台')
    expect(workspace.categories).toEqual([
      { id: 'c1', name: '新组' },
      { id: 'mine', name: '甲' },
    ])
    // alpha moved to the new group; zeta's category was deleted, so it is unassigned now.
    expect(workspace.assignments).toEqual({ alpha: 'c1' })
  })

  it('reorders categories with orderCategories, keeping unlisted ones after', async () => {
    const reply = JSON.stringify({
      operations: [{ op: 'orderCategories', order: ['乙类', '甲类'] }],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await save(routes, {
      workspaces: [{
        id: 'w1',
        name: '我的分类',
        categories: [
          { id: 'a', name: '甲类' },
          { id: 'b', name: '乙类' },
          { id: 'c', name: '丙类' },
        ],
        assignments: {},
      }],
    })
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '把乙类排到最前面' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ reordered: 1 })
    const workspace = await stored(dshHome)
    expect(workspace.categories.map((category) => category.name)).toEqual(['乙类', '甲类', '丙类'])
  })

  it('moves skills between categories and back to unassigned', async () => {
    const reply = JSON.stringify({
      operations: [
        { op: 'moveSkills', skills: ['alpha'], to: null },
        { op: 'moveSkills', skills: ['zeta'], to: '甲类' },
      ],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await seedWorkspace(routes, { alpha: 'mine' })
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '对调一下' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ moved: 2 })
    const workspace = await stored(dshHome)
    expect(workspace.assignments).toEqual({ zeta: 'mine' })
  })

  it('refuses a plan whose names do not exist and writes nothing', async () => {
    const reply = JSON.stringify({
      operations: [
        { op: 'moveSkills', skills: ['ghost'], to: '甲类' },
        { op: 'moveSkills', skills: ['alpha'], to: '不存在的分类' },
      ],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await seedWorkspace(routes, { alpha: 'mine' })
    const before = await readFile(mapPath(dshHome), 'utf8')
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '整理一下' })
    expect(status).toBe(409)
    expect(String(body.error)).toContain('没有生效')
    expect(await readFile(mapPath(dshHome), 'utf8')).toBe(before)
  })

  it('reports a model explanation when it proposes no operation', async () => {
    const reply = JSON.stringify({ reply: '工作区已经是你要的样子', operations: [] })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await seedWorkspace(routes, { alpha: 'mine' })
    const before = await readFile(mapPath(dshHome), 'utf8')
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '检查一下' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ changed: false, reply: '工作区已经是你要的样子' })
    expect(await readFile(mapPath(dshHome), 'utf8')).toBe(before)
  })

  it('retries an empty reply and reports failure after the second one', async () => {
    const script = llmScript(['', ''])
    const { routes } = await fixture(script.llm)
    await seedWorkspace(routes, { alpha: 'mine' })
    const { status } = await auto(routes, { workspaceId: 'w1', instruction: '整理一下' })
    expect(status).toBe(503)
    expect(script.calls()).toBe(2)
  })

  it('asks for an instruction instead of calling the model on an existing workspace', async () => {
    const script = llmScript([JSON.stringify({ operations: [] })])
    const { routes } = await fixture(script.llm)
    await seedWorkspace(routes, { alpha: 'mine' })
    const { status } = await auto(routes, { workspaceId: 'w1' })
    expect(status).toBe(409)
    expect(script.calls()).toBe(0)
  })

  it('falls back to the built-in table when a fresh workspace has no model', async () => {
    const { routes, dshHome } = await fixture(undefined, ['dbs', 'pdf'])
    const { status, body } = await auto(routes)
    expect(status).toBe(200)
    expect(body).toMatchObject({ source: 'seed', changed: true, moved: 2 })
    const workspace = await stored(dshHome)
    expect(workspace.categories.length).toBeGreaterThan(1)
    expect(Object.keys(workspace.assignments).sort()).toEqual(['dbs', 'pdf'])
  })

  it('seeds a fresh workspace in the requested language', async () => {
    const { routes, dshHome } = await fixture(undefined, ['dbs', 'pdf'])
    const { status, body } = await auto(routes, { language: 'en' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ source: 'seed', name: 'Categories', changed: true, moved: 2 })
    const workspace = await stored(dshHome)
    expect(workspace.categories.map((category) => category.name)).toContain('Manage skills')
    expect(workspace.categories.map((category) => category.name)).toContain('Office files')
  })

  it('falls back to the built-in table when the first-run model returns nothing', async () => {
    const script = llmScript(['', ''])
    const { routes } = await fixture(script.llm, ['dbs', 'pdf'])
    const { status, body } = await auto(routes)
    expect(status).toBe(200)
    expect(body).toMatchObject({ source: 'seed' })
    expect(script.calls()).toBe(2)
  })

  it('lets an explicit first-run instruction build only what it asks for', async () => {
    const reply = JSON.stringify({
      operations: [
        { op: 'createCategory', name: '只放 dbs' },
        { op: 'moveSkills', skills: ['dbs'], to: '只放 dbs' },
      ],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply), ['dbs', 'pdf'])
    const { status, body } = await auto(routes, { instruction: '只建一个分类，把 dbs 放进去' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ source: 'model', created: 1, moved: 1, categories: 1 })
    const workspace = await stored(dshHome)
    expect(workspace.categories).toEqual([{ id: 'c1', name: '只放 dbs' }])
    expect(workspace.assignments).toEqual({ dbs: 'c1' })
  })

  it('passes the request, each skill home and its origin to the model', async () => {
    let prompt = ''
    const llm: SkillMapRoutesDeps['llm'] = {
      stream: (options) => {
        prompt = options.messages[0]?.content[0]?.text ?? ''
        return (async function* () {
          yield { type: 'text-delta', text: JSON.stringify({ reply: '知道了', operations: [] }) }
        })()
      },
    }
    const { routes, agentsHome } = await fixture(llm)
    await writeFile(join(agentsHome, '.skill-lock.json'), JSON.stringify({
      skills: { alpha: { source: 'owner/repo', sourceType: 'github' } },
    }), 'utf8')
    await seedWorkspace(routes, { alpha: 'mine' })
    await auto(routes, { workspaceId: 'w1', instruction: '按来源整理' })
    expect(prompt).toContain('用户的指令')
    expect(prompt).toContain('按来源整理')
    expect(prompt).toContain('已归类：甲类')
    expect(prompt).toContain('来源：owner/repo')
    expect(prompt).toContain('来源：项目 project')
  })

  it('rejects an unknown workspace and a non-string instruction', async () => {
    const { routes } = await fixture(llmReplying(JSON.stringify({ operations: [] })))
    expect((await auto(routes, { workspaceId: 'nope' })).status).toBe(404)
    expect((await auto(routes, { instruction: 42 })).status).toBe(400)
  })

  it('only feeds and edits skills inside the workspace scope', async () => {
    let prompt = ''
    const llm: SkillMapRoutesDeps['llm'] = {
      stream: (options) => {
        prompt = options.messages[0]?.content[0]?.text ?? ''
        return (async function* () {
          yield {
            type: 'text-delta',
            text: JSON.stringify({
              reply: '移过去了',
              operations: [{ op: 'moveSkills', skills: ['alpha', 'zeta'], to: '乙类' }],
            }),
          }
        })()
      },
    }
    const { routes, dshHome } = await fixture(llm)
    const saved = await save(routes, {
      workspaces: [{
        id: 'w1',
        name: '我的分类',
        categories: [{ id: 'mine', name: '甲类' }, { id: 'other', name: '乙类' }],
        assignments: { alpha: 'mine', zeta: 'mine' },
        scope: { include: [{ kind: 'name', value: 'alpha' }], exclude: [] },
      }],
    })
    expect(saved.status).toBe(200)
    const { status, body } = await auto(routes, { workspaceId: 'w1', instruction: '整理一下' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ total: 1, moved: 1, changed: true })
    expect(prompt).toContain('alpha')
    expect(prompt).not.toContain('zeta')
    const raw = JSON.parse(await readFile(mapPath(dshHome), 'utf8')).workspaces[0]
    expect(raw.assignments).toEqual({ alpha: 'other', zeta: 'mine' })
    expect(raw.scope).toEqual({ include: [{ kind: 'name', value: 'alpha' }], exclude: [] })
  })

  it('drops a hidden placement when its category is deleted', async () => {
    const reply = JSON.stringify({
      reply: '删掉乙类',
      operations: [{ op: 'deleteCategory', name: '乙类' }],
    })
    const { routes, dshHome } = await fixture(llmReplying(reply))
    await save(routes, {
      workspaces: [{
        id: 'w1',
        name: '我的分类',
        categories: [{ id: 'mine', name: '甲类' }, { id: 'other', name: '乙类' }],
        assignments: { alpha: 'mine', zeta: 'other' },
        scope: { include: [{ kind: 'name', value: 'alpha' }], exclude: [] },
      }],
    })
    const { status } = await auto(routes, { workspaceId: 'w1', instruction: '删掉乙类' })
    expect(status).toBe(200)
    const workspace = await stored(dshHome)
    expect(workspace.categories.map((category) => category.name)).toEqual(['甲类'])
    expect(workspace.assignments).toEqual({ alpha: 'mine' })
  })

  it('refuses to run the editor when the scope manages no skills', async () => {
    const script = llmScript([JSON.stringify({ operations: [] })])
    const { routes } = await fixture(script.llm)
    await save(routes, {
      workspaces: [{
        id: 'w1',
        name: '空面板',
        categories: [],
        assignments: {},
        scope: { include: [{ kind: 'name', value: 'ghost' }], exclude: [] },
      }],
    })
    const { status, body } = await auto(routes, { workspaceId: 'w1' })
    expect(status).toBe(409)
    expect(String(body.error)).toContain('没有可管理的 skill')
    expect(script.calls()).toBe(0)
  })

  it('keeps the list route consistent with an edited workspace', async () => {
    const reply = JSON.stringify({
      operations: [
        { op: 'createCategory', name: '新组' },
        { op: 'moveSkills', skills: ['zeta'], to: '新组' },
      ],
    })
    const { project, routes } = await fixture(llmReplying(reply))
    await seedWorkspace(routes, { alpha: 'mine' })
    await auto(routes, { workspaceId: 'w1', instruction: '把 zeta 放新组' })
    const payload = await list(routes, project)
    const workspace = (payload.workspaces as Array<{ categories: Array<{ name: string; skills: string[] }>; unassigned: string[] }>)[0]
    expect(workspace?.categories.map((category) => category.name)).toEqual(['甲类', '乙类', '新组'])
    expect(workspace?.unassigned).toEqual([])
  })
})

describe('operation parsing and application', () => {
  it('drops malformed rows and keeps the recognized operations', () => {
    const plan = readEditPlan(JSON.stringify({
      reply: '  ok  ',
      operations: [
        { op: 'createCategory', name: '新组' },
        { op: 'moveSkills', skills: ['alpha'], to: null },
        { op: 'bogus' },
        { op: 'renameCategory', name: '甲类' },
      ],
    }))
    expect(plan.reply).toBe('ok')
    expect(plan.ops).toEqual([
      { op: 'createCategory', name: '新组' },
      { op: 'moveSkills', skills: ['alpha'], to: null },
    ])
  })

  it('applies operations without touching unnamed placements', () => {
    const outcome = applyOps({
      name: '我的分类',
      categories: [{ id: 'a', name: '甲类' }, { id: 'b', name: '乙类' }],
      assignments: { alpha: 'a', zeta: 'b' },
    }, [
      { op: 'moveSkills', skills: ['zeta'], to: '甲类' },
      { op: 'deleteCategory', name: '乙类' },
    ], new Set(['alpha', 'zeta']))
    expect(outcome.assignments).toEqual({ alpha: 'a', zeta: 'a' })
    expect(outcome.categories).toEqual([{ id: 'a', name: '甲类' }])
    expect(outcome.moved).toBe(1)
    expect(outcome.deleted).toBe(1)
    expect(outcome.changed).toBe(true)
  })

  it('reuses an existing category name instead of creating a duplicate', () => {
    const outcome = applyOps({
      name: '我的分类',
      categories: [{ id: 'a', name: '甲类' }],
      assignments: { alpha: 'a' },
    }, [
      { op: 'createCategory', name: '甲类' },
      { op: 'moveSkills', skills: ['zeta'], to: '甲类' },
    ], new Set(['alpha', 'zeta']))
    expect(outcome.categories).toEqual([{ id: 'a', name: '甲类' }])
    expect(outcome.assignments).toEqual({ alpha: 'a', zeta: 'a' })
    expect(outcome.created).toBe(0)
    expect(outcome.skipped).toBe(0)
    expect(outcome.changed).toBe(true)
  })

  it('moves one category to a new position', () => {
    const outcome = applyOps({
      name: '我的分类',
      categories: [
        { id: 'a', name: '甲类' },
        { id: 'b', name: '乙类' },
        { id: 'c', name: '丙类' },
      ],
      assignments: {},
    }, [{ op: 'moveCategory', name: '丙类', index: 0 }], new Set())
    expect(outcome.categories.map((category) => category.name)).toEqual(['丙类', '甲类', '乙类'])
    expect(outcome.reordered).toBe(1)
    expect(outcome.changed).toBe(true)
  })

  it('reports no change when every operation is a no-op', () => {
    const outcome = applyOps({
      name: '我的分类',
      categories: [{ id: 'a', name: '甲类' }],
      assignments: { alpha: 'a' },
    }, [
      { op: 'moveSkills', skills: ['alpha'], to: '甲类' },
      { op: 'renameCategory', name: '甲类', to: '甲类' },
    ], new Set(['alpha']))
    expect(outcome.changed).toBe(false)
    expect(outcome.skipped).toBe(0)
  })
})
