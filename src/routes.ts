/**
 * The /api/dsh-skill-map route family: list (the inventory plus every workspace
 * with its placements resolved), save (write the whole workspace document),
 * auto (apply the model's editing operations to one workspace), sync (write the
 * missing copy) and health.
 *
 * Every route carries the shared trust fence (loopback by default; a live
 * paired-device cookie is an extra allow path when remote-web-ui is loaded).
 * The only file this plugin ever writes is its own map file under the DSH home
 * directory — skill roots stay read-only.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { isSkillMapAllowed } from './access.ts'
import { applyOps, INSTRUCTION_LIMIT, planEdit, seedClassification, type EditOutcome, type EditPlan, type EditSkill } from './classify.ts'
import { collectSkills, findProjectRoot, type CollectOptions, type SkillRecord } from './collect.ts'
import { fingerprint } from './core/fingerprint.ts'
import { defaultWorkspaceName, languageBase, normalizeLanguageTag } from './core/language.ts'
import { assembleMap, compactDescription } from './core/map.ts'
import type { AutoResponse, MapCategoryRef, OrganizeDigest, WorkspaceNoticeState, WorkspaceSave } from './core/payload.ts'
import { MAX_WORKSPACES } from './core/payload.ts'
import { managedSkills } from './core/scope.ts'
import { readTranslations } from './description-cache.ts'
import { readJsonBody, writeJson } from './http.ts'
import { mapPath, readMapFile, sanitizeSave, writeMapFile } from './map-store.ts'
import { readSkillSources } from './skill-ledger.ts'
import { autoCopyPath, readAutoLanguage, readAutoSummaries, readSkillSummaries } from './skill-summaries.ts'
import { syncCopy, type LlmFace, type SyncTarget } from './sync.ts'

/** Route paths (the client bundle mirrors these literals; tests assert both sides). */
export const ROUTES = {
  list: '/api/dsh-skill-map/list',
  save: '/api/dsh-skill-map/save',
  health: '/api/dsh-skill-map/health',
  sync: '/api/dsh-skill-map/sync',
  auto: '/api/dsh-skill-map/workspaces/auto',
  source: '/api/dsh-skill-map/source',
} as const

/** URL query helper (first value, decoded). */
function queryParam(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name)
  return value === null ? undefined : value
}

/** Next free `wN` workspace id, so ids stay readable in the file. */
export function nextWorkspaceId(existing: Iterable<string>): string {
  const taken = new Set(existing)
  let index = 1
  while (taken.has(`w${index}`)) index += 1
  return `w${index}`
}

/** Next free `cN` category id, so ids stay readable in the file. */
export function nextCategoryId(categories: readonly MapCategoryRef[]): string {
  const taken = new Set(categories.map((category) => category.id))
  let index = 1
  while (taken.has(`c${index}`)) index += 1
  return `c${index}`
}

/** Route family dependencies (tests inject fakes). */
export interface SkillMapRoutesDeps {
  /** User dsh config root (~/.dsh). */
  dshHome: string
  /** User agents config root (~/.agents). */
  agentsHome: string
  /** Extra custom skill roots from plugin config. */
  customSkillDirs: string[]
  /** ctx.skills registry (snapshot). */
  registry: CollectOptions['registry']
  /** Active session cwd list (project root base). */
  activeSessionCwds(): string[]
  /** Harness llm service, when the profile provides one; the sync action needs it. */
  llm?: LlmFace
  /** Model route for the sync action (`provider/model`); the fallback route is used when absent. */
  syncModel?: string
  /** Logger. */
  logger: { warn(error: unknown): void }
}

/**
 * Last-resort model route, used only when neither the plugin config nor the
 * profile's agent-default-model reports one. The host prefers the profile's own
 * route: a hardcoded provider goes stale when the official one is renamed, and a
 * stale route makes model calls come back empty without an error.
 */
export const DEFAULT_SYNC_MODEL = 'deepseek-account/deepseek-flash'

/** Default process cwd fallback (overridable in tests). */
export const DEFAULT_CWD = (): string => process.cwd()

/** Write the auto copy file atomically (tmp + rename), the way the map file is written. */
async function writeAutoCopy(file: string, entries: Record<string, unknown>): Promise<void> {
  // The store directory may not exist yet on a profile that never opened the panel.
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${Date.now().toString(36)}.tmp`
  await writeFile(tmp, `${JSON.stringify(entries, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

/**
 * One-line origin label for the editor prompt, so the model can tell a project
 * skill from a global one and group by where it came from when asked to.
 * @param skill - inventory record with level/provider/project.
 * @param repo - GitHub project from the installer ledger, when known.
 * @returns a short label, or undefined when nothing useful is known.
 */
function originLabel(skill: SkillRecord, repo: string | undefined): string | undefined {
  if (repo !== undefined && repo !== '') return repo
  if (skill.project !== undefined && skill.project !== '') return `项目 ${skill.project}`
  switch (skill.level) {
    case 'custom':
      return '自定义目录'
    case 'user-dsh':
    case 'user-agents':
      return '全局'
    case 'bundled':
      return skill.provider === undefined ? '内置' : `内置 ${skill.provider}`
    case 'runtime':
      return skill.provider === undefined ? '运行时' : `运行时 ${skill.provider}`
    default:
      return skill.level.startsWith('other:') ? skill.level.slice('other:'.length) : undefined
  }
}

/** The built-in seed scheme for a blank first-run workspace. */
function seedWorkspace(skills: readonly SkillRecord[], language = 'zh'): {
  categories: MapCategoryRef[]
  assignments: Record<string, string>
  moved: number
} {
  const categories: MapCategoryRef[] = []
  const assignments: Record<string, string> = {}
  const live = new Set(skills.map((skill) => skill.name))
  for (const group of seedClassification(language)) {
    const id = nextCategoryId(categories)
    categories.push({ id, name: group.name })
    for (const name of group.skills) {
      if (live.has(name)) assignments[name] = id
    }
  }
  return { categories, assignments, moved: Object.keys(assignments).length }
}

/** Managed skills left without a live category after a pass. */
function countManagedUnassigned(
  assignments: Record<string, string>,
  categoryIds: ReadonlySet<string>,
  managedNames: readonly string[],
): number {
  return managedNames.filter((name) => {
    const category = assignments[name]
    return category === undefined || !categoryIds.has(category)
  }).length
}

/** Acknowledgement state after an organize pass: keep the old baseline, record the digest. */
function nextNotice(
  base: WorkspaceNoticeState | undefined,
  managedNames: readonly string[],
  digest: OrganizeDigest,
): WorkspaceNoticeState {
  return {
    known: base?.known ?? managedNames.slice().sort((a, b) => a.localeCompare(b)),
    organize: digest,
  }
}

/**
 * Build every /api/dsh-skill-map route (exact paths).
 * @param ctx - host context; may expose remoteWebUiPairing.
 * @param deps - dshHome/agentsHome/registry/sessions.
 * @returns the route list for ctx.webServer.register.
 */
export function makeRoutes(ctx: Context, deps: SkillMapRoutesDeps): WebRoute[] {
  const { dshHome, agentsHome, customSkillDirs, registry, activeSessionCwds, logger } = deps
  const mapFile = mapPath(dshHome)

  /** Guard helper: fence + method check. */
  const guard = (req: IncomingMessage, res: ServerResponse, method: string): boolean => {
    if (!isSkillMapAllowed(ctx, req)) {
      writeJson(res, 403, { error: 'forbidden: loopback-only' })
      return false
    }
    if (req.method !== method) {
      writeJson(res, 405, { error: `method not allowed: ${req.method}` })
      return false
    }
    return true
  }

  /** Active session cwd list (degraded to [] when sessions throw). */
  const safeSessionCwds = (): string[] => {
    try {
      return activeSessionCwds()
    } catch {
      return []
    }
  }

  /** Active session project roots (degraded to [] when sessions throw). */
  const sessionProjectRoots = (): string[] => {
    try {
      return safeSessionCwds().map((sessionCwd) => findProjectRoot(sessionCwd))
    } catch {
      return []
    }
  }

  /** Collect options shared by every handler. */
  const collectOptions = (cwd: string): CollectOptions => ({
    cwd,
    projectRoots: sessionProjectRoots(),
    customSkillDirs,
    dshHome,
    agentsHome,
    registry,
  })

  /** The workspace base the panel is showing. */
  const resolveCwd = (explicit?: string): string => explicit ?? safeSessionCwds()[0] ?? DEFAULT_CWD()

  return [
    {
      kind: 'exact',
      path: ROUTES.list,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'GET')) return
        try {
          const url = new URL(req.url ?? '/', 'http://x')
          const cwd = resolveCwd(queryParam(url, 'cwd'))
          const { skills, complete } = await collectSkills(collectOptions(cwd))
          // A missing or unusable file is an empty document: the panel then shows
          // its first-run prompt instead of a classification nobody confirmed.
          const { file } = await readMapFile(mapFile)
          const [hand, localizedSummaries, translations] = await Promise.all([
            readSkillSummaries(dshHome, 'hand'),
            readAutoSummaries(dshHome).catch(() => ({})),
            readTranslations(dshHome).catch(() => ({})),
          ])
          // Language caches are user-owned files beside the map; an unreadable
          // one costs a language, never the list.
          // The installer ledger sits beside the agents skills root; a missing
          // or unreadable file costs the origin line, never the list.
          const sources = await readSkillSources(agentsHome).catch(() => ({}))
          writeJson(res, 200, assembleMap({
            cwd,
            complete,
            mapPath: mapFile,
            // The row's origin line reads level/project/provider, so those three
            // ride along; path and the invocation flags stay host-side.
            skills: skills.map((skill) => ({
              name: skill.name,
              description: skill.description,
              level: skill.level,
              ...(skill.project !== undefined ? { project: skill.project } : {}),
              ...(skill.provider !== undefined ? { provider: skill.provider } : {}),
            })),
            workspaces: file.workspaces,
            sources,
            overrides: hand,
            localizedSummaries,
            translations,
          }))
        } catch (error) {
          logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.save,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'POST')) return
        try {
          const body = await readJsonBody(req, { maxBytes: 256 * 1024, objectOnly: true })
          if (body === null) {
            writeJson(res, 400, { error: 'invalid JSON body' })
            return
          }
          // Placements are validated against a fresh inventory pass, so a
          // request can only ever describe skills this host really serves.
          const { skills } = await collectSkills(collectOptions(resolveCwd()))
          const sanitized = sanitizeSave(body, new Set(skills.map((skill) => skill.name)))
          if (sanitized === undefined) {
            writeJson(res, 400, { error: 'invalid map: expected { workspaces }' })
            return
          }
          await writeMapFile(mapFile, sanitized.file)
          writeJson(res, 200, { ok: true, mapPath: mapFile, dropped: sanitized.dropped })
        } catch (error) {
          logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.health,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'GET')) return
        try {
          const { skills } = await collectSkills(collectOptions(resolveCwd()))
          const { file } = await readMapFile(mapFile)
          writeJson(res, 200, {
            ok: true,
            plugin: 'skill-map',
            skills: skills.length,
            workspaces: file.workspaces.length,
            mapPath: mapFile,
          })
        } catch (error) {
          logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.source,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'GET')) return
        try {
          const url = new URL(req.url ?? '/', 'http://x')
          const name = (queryParam(url, 'name') ?? '').trim()
          if (name === '') {
            writeJson(res, 400, { error: 'missing skill name' })
            return
          }
          const { skills } = await collectSkills(collectOptions(resolveCwd(queryParam(url, 'cwd'))))
          const skill = skills.find((entry) => entry.name === name)
          if (skill === undefined) {
            writeJson(res, 404, { error: 'unknown skill' })
            return
          }
          let source: string | null = null
          if (skill.path !== undefined && skill.path !== '') {
            try {
              source = await readFile(skill.path, 'utf8')
            } catch {
              source = null
            }
          }
          writeJson(res, 200, { ok: true, source })
        } catch (error) {
          logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.auto,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'POST')) return
        try {
          const body = await readJsonBody(req, { maxBytes: 16 * 1024, objectOnly: true })
          if (body === null) {
            writeJson(res, 400, { error: 'invalid JSON body' })
            return
          }
          const requested = (body as { workspaceId?: unknown }).workspaceId
          if (requested !== undefined && (typeof requested !== 'string' || requested === '')) {
            writeJson(res, 400, { error: 'workspaceId must be a non-empty string' })
            return
          }
          const requestedInstruction = (body as { instruction?: unknown }).instruction
          if (requestedInstruction !== undefined && typeof requestedInstruction !== 'string') {
            writeJson(res, 400, { error: 'instruction must be a string' })
            return
          }
          const requestedLanguage = (body as { language?: unknown }).language
          const parsedLanguage = requestedLanguage === undefined ? 'zh' : normalizeLanguageTag(requestedLanguage)
          if (parsedLanguage === undefined) {
            writeJson(res, 400, { error: 'language must be a valid language tag' })
            return
          }
          const language = parsedLanguage
          const instruction = typeof requestedInstruction === 'string' ? requestedInstruction.trim().slice(0, INSTRUCTION_LIMIT) : ''
          const { file } = await readMapFile(mapFile)
          const target = requested === undefined
            ? undefined
            : file.workspaces.find((workspace) => workspace.id === requested)
          if (requested !== undefined && target === undefined) {
            writeJson(res, 404, { error: 'unknown workspace' })
            return
          }
          if (target === undefined && file.workspaces.length >= MAX_WORKSPACES) {
            writeJson(res, 409, { error: `at most ${MAX_WORKSPACES} workspaces are supported` })
            return
          }
          const { skills } = await collectSkills(collectOptions(resolveCwd()))
          if (skills.length === 0) {
            writeJson(res, 409, { error: 'no skills in the inventory' })
            return
          }

          const existingCategories = target?.categories ?? []
          const placed = target?.assignments ?? {}
          const blank = existingCategories.length === 0
          // An existing workspace with no request means the user just pressed the
          // button: there is nothing for the model to do, so ask for a request
          // instead of spending a call. A blank workspace is the first-run sort.
          if (!blank && instruction === '') {
            writeJson(res, 409, {
              error: '给 AI 一句要调整什么，例如「把 Obsidian 相关的 skill 单独放一组」',
            })
            return
          }

          const categoryNameById = new Map(existingCategories.map((category) => [category.id, category.name]))
          const sources: Record<string, string> = await readSkillSources(agentsHome).catch(() => ({}))
          // A workspace with scope rules only sees, counts and edits the skills it
          // manages. Out-of-scope placements stay in `placed` so the model cannot
          // move them and only a deleted category sends them back to unassigned.
          const scopeRecords = skills.map((skill) => ({
            name: skill.name,
            ...(skill.level !== undefined ? { level: skill.level } : {}),
            ...(skill.project !== undefined ? { project: skill.project } : {}),
            ...(skill.provider !== undefined ? { provider: skill.provider } : {}),
            ...(sources[skill.name] !== undefined ? { repo: sources[skill.name] } : {}),
          }))
          const managedNames = new Set(
            target?.scope === undefined
              ? skills.map((skill) => skill.name)
              : managedSkills(target.scope, scopeRecords).map((skill) => skill.name),
          )
          const managed = skills.filter((skill) => managedNames.has(skill.name))
          const managedList = managed.map((skill) => skill.name)
          if (managed.length === 0) {
            writeJson(res, 409, { error: '当前面板没有可管理的 skill，请先调整范围' })
            return
          }
          const editSkills: EditSkill[] = managed.map((skill) => {
            const assignedTo = placed[skill.name] === undefined ? undefined : categoryNameById.get(placed[skill.name])
            const origin = originLabel(skill, sources[skill.name])
            return {
              name: skill.name,
              description: compactDescription(skill.description),
              ...(assignedTo !== undefined ? { assignedTo } : {}),
              ...(origin !== undefined ? { origin } : {}),
            }
          })
          const id = target?.id ?? nextWorkspaceId(file.workspaces.map((workspace) => workspace.id))
          const workspaceName = target?.name ?? defaultWorkspaceName(language)
          const route = (deps.syncModel ?? DEFAULT_SYNC_MODEL).split('/')

          let plan: EditPlan
          try {
            plan = await planEdit({
              workspace: {
                name: workspaceName,
                categories: existingCategories.map((category) => category.name),
              },
              skills: editSkills,
              instruction,
              language,
              llm: deps.llm,
              provider: route[0] ?? '',
              model: route.slice(1).join('/'),
            })
          } catch (error) {
            logger.warn(error)
            const message = error instanceof Error ? error.message : String(error)
            // A blank workspace is the first-run sort: the built-in table is the
            // floor when the model is missing or unusable.
            if (blank && instruction === '') {
              const seeded = seedWorkspace(managed, language)
              const seedDigest: OrganizeDigest = {
                created: seeded.categories.length,
                renamed: 0,
                deleted: 0,
                reordered: 0,
                moved: seeded.moved,
                unassigned: countManagedUnassigned(seeded.assignments, new Set(seeded.categories.map((category) => category.id)), managedList),
                skipped: 0,
                source: 'seed',
                warning: message,
              }
              const workspace: WorkspaceSave = {
                id,
                name: workspaceName,
                categories: seeded.categories,
                assignments: seeded.assignments,
                ...(target?.scope !== undefined ? { scope: target.scope } : {}),
                notice: nextNotice(target?.notice, managedList, seedDigest),
              }
              const workspaces = target === undefined
                ? [...file.workspaces, workspace]
                : file.workspaces.map((entry) => entry.id === id ? workspace : entry)
              await writeMapFile(mapFile, { version: file.version, workspaces })
              writeJson(res, 200, {
                ok: true,
                workspaceId: id,
                name: workspaceName,
                changed: true,
                created: seeded.categories.length,
                renamed: 0,
                deleted: 0,
                reordered: 0,
                moved: seeded.moved,
                skipped: 0,
                total: managed.length,
                categories: seeded.categories.length,
                source: 'seed',
                warning: message,
              })
              return
            }
            writeJson(res, 503, { error: message })
            return
          }

          let source: AutoResponse['source'] = 'model'
          let warning: string | undefined
          let outcome: EditOutcome

          if (plan.ops.length === 0) {
            if (!(blank && instruction === '')) {
              // The model explained why it did nothing. Nothing was written, so
              // report the explanation instead of claiming a change.
              if (target !== undefined) {
                writeJson(res, 200, {
                  ok: true,
                  workspaceId: id,
                  name: target.name,
                  changed: false,
                  created: 0,
                  renamed: 0,
                  deleted: 0,
                  reordered: 0,
                  moved: 0,
                  skipped: 0,
                  total: managed.length,
                  categories: existingCategories.length,
                  source: 'model',
                  ...(plan.reply !== '' ? { reply: plan.reply } : {}),
                })
                return
              }
              writeJson(res, 409, { error: plan.reply !== '' ? plan.reply : 'AI 没有给出可执行的操作' })
              return
            }
            source = 'seed'
            warning = plan.reply !== '' ? plan.reply : '模型没有给出可执行的操作'
            const seeded = seedWorkspace(managed, language)
            outcome = {
              name: workspaceName,
              categories: seeded.categories,
              assignments: seeded.assignments,
              created: seeded.categories.length,
              renamed: 0,
              deleted: 0,
              reordered: 0,
              moved: seeded.moved,
              skipped: 0,
              workspaceRenamed: false,
              changed: seeded.categories.length > 0,
            }
          } else {
            outcome = applyOps({
              name: workspaceName,
              categories: existingCategories,
              assignments: placed,
            }, plan.ops, managedNames)
          }

          if (!outcome.changed) {
            if (blank && instruction === '') {
              source = 'seed'
              warning = '模型的操作没有产生任何改动'
              const seeded = seedWorkspace(managed, language)
              outcome = {
                name: workspaceName,
                categories: seeded.categories,
                assignments: seeded.assignments,
                created: seeded.categories.length,
                renamed: 0,
                deleted: 0,
                reordered: 0,
                moved: seeded.moved,
                skipped: 0,
                workspaceRenamed: false,
                changed: seeded.categories.length > 0,
              }
            } else if (outcome.skipped > 0) {
              writeJson(res, 409, {
                error: plan.reply !== ''
                  ? plan.reply
                  : `模型的操作没有生效（跳过了 ${outcome.skipped} 条），没有写入`,
              })
              return
            } else {
              if (target !== undefined) {
                writeJson(res, 200, {
                  ok: true,
                  workspaceId: id,
                  name: target.name,
                  changed: false,
                  created: 0,
                  renamed: 0,
                  deleted: 0,
                  reordered: 0,
                  moved: 0,
                  skipped: 0,
                  total: managed.length,
                  categories: existingCategories.length,
                  source: 'model',
                  ...(plan.reply !== '' ? { reply: plan.reply } : {}),
                })
                return
              }
              writeJson(res, 409, { error: plan.reply !== '' ? plan.reply : 'AI 没有产生任何改动' })
              return
            }
          }

          // A first-run pass that barely covers the inventory leaves a panel that
          // is worse than the shipped table: fall back rather than ship it.
          if (blank && instruction === '' && source === 'model') {
            const floor = Math.ceil(managed.length * 0.3)
            if (Object.keys(outcome.assignments).length < floor) {
              source = 'seed'
              warning = '模型分好的 skill 太少'
              const seeded = seedWorkspace(managed, language)
              outcome = {
                name: workspaceName,
                categories: seeded.categories,
                assignments: seeded.assignments,
                created: seeded.categories.length,
                renamed: 0,
                deleted: 0,
                reordered: 0,
                moved: seeded.moved,
                skipped: 0,
                workspaceRenamed: false,
                changed: seeded.categories.length > 0,
              }
            }
          }
          if (!outcome.changed) {
            writeJson(res, 502, { error: '模型和内置分类表都没有给出可用的分组，没有写入' })
            return
          }

          const digest: OrganizeDigest = {
            created: outcome.created,
            renamed: outcome.renamed,
            deleted: outcome.deleted,
            reordered: outcome.reordered,
            moved: outcome.moved,
            unassigned: countManagedUnassigned(
              outcome.assignments,
              new Set(outcome.categories.map((category) => category.id)),
              managedList,
            ),
            skipped: outcome.skipped,
            source,
            ...(plan.reply !== '' ? { reply: plan.reply } : {}),
            ...(warning !== undefined ? { warning } : {}),
          }
          const workspace: WorkspaceSave = {
            id,
            name: outcome.name,
            categories: outcome.categories,
            assignments: outcome.assignments,
            ...(target?.scope !== undefined ? { scope: target.scope } : {}),
            notice: nextNotice(target?.notice, managedList, digest),
          }
          const workspaces = target === undefined
            ? [...file.workspaces, workspace]
            : file.workspaces.map((entry) => entry.id === id ? workspace : entry)
          await writeMapFile(mapFile, { version: file.version, workspaces })

          const response: AutoResponse = {
            ok: true,
            workspaceId: id,
            name: outcome.name,
            changed: outcome.changed,
            created: outcome.created,
            renamed: outcome.renamed,
            deleted: outcome.deleted,
            reordered: outcome.reordered,
            moved: outcome.moved,
            skipped: outcome.skipped,
            total: managed.length,
            categories: outcome.categories.length,
            source,
            ...(plan.reply !== '' ? { reply: plan.reply } : {}),
            ...(warning !== undefined ? { warning } : {}),
          }
          writeJson(res, 200, response)
        } catch (error) {
          logger.warn(error)
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      },
    },
    {
      kind: 'exact',
      path: ROUTES.sync,
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (!guard(req, res, 'POST')) return
        try {
          const body = await readJsonBody(req, { maxBytes: 16 * 1024, objectOnly: true }) ?? {}
          const requestedLanguage = (body as { language?: unknown }).language
          const parsedLanguage = requestedLanguage === undefined ? 'zh' : normalizeLanguageTag(requestedLanguage)
          if (parsedLanguage === undefined) {
            writeJson(res, 400, { error: 'language must be a valid language tag' })
            return
          }
          const language = parsedLanguage
          const cwd = resolveCwd()
          const { skills } = await collectSkills(collectOptions(cwd))
          const [hand, existing] = await Promise.all([
            readSkillSummaries(dshHome, 'hand'),
            readAutoLanguage(dshHome, language),
          ])
          // The model compresses exactly what the list route serves, so the
          // fingerprint recorded here lines up with the one that route computes.
          const inventory: SyncTarget[] = skills.map((skill) => ({
            name: skill.name,
            description: compactDescription(skill.description),
          }))
          const live = new Set(inventory.map((entry) => entry.name))
          // Chinese keeps the hand-written file as its final word; every other
          // language gets its own generated copy even when hand-written copy exists.
          const handCovers = (name: string): boolean => languageBase(language) === 'zh' && hand[name] !== undefined
          const targets = inventory.filter((entry) => {
            if (handCovers(entry.name)) return false
            const override = existing[entry.name]
            if (override === undefined) return true
            if (override.brief === undefined || override.detail === undefined) return true
            return override.from !== undefined && override.from !== '' && override.from !== fingerprint(entry.description)
          })
          const route = (deps.syncModel ?? DEFAULT_SYNC_MODEL).split('/')
          const outcome = await syncCopy({
            targets,
            llm: deps.llm,
            provider: route[0] ?? '',
            model: route.slice(1).join('/'),
            existing,
            live,
            language,
            logger,
          })
          await writeAutoCopy(autoCopyPath(dshHome, language), outcome.entries)
          writeJson(res, 200, {
            ok: true,
            language,
            total: inventory.length,
            targets: targets.length,
            updated: outcome.updated,
            failed: outcome.failed,
          })
        } catch (error) {
          logger.warn(error)
          const message = error instanceof Error ? error.message : String(error)
          // A missing model service is a profile fact, not a bad request.
          writeJson(res, message.includes('llm service') ? 503 : 500, { error: message })
        }
      },
    },
  ]
}
