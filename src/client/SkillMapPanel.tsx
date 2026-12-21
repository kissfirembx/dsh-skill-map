/**
 * Skill map panel: the loaded skills as the user's own categories.
 *
 * The user owns the shape of this list. Categories are renamed, created,
 * deleted and reordered in place; skills are dragged between categories (or
 * onto Unassigned). Every mutation is persisted as one whole-map save, so the
 * file on disk and the panel can never drift.
 *
 * A skill row is one line: the name, plus its invocation string on hover
 * (clicking the row copies `/name`). Its description stays collapsed and
 * unfolds on hover, or while a search is filtering, so the list keeps its
 * rhythm at rest. The description is searched either way, so a half remembered
 * phrase finds the skill whose name the user forgot.
 *
 * Descriptions come from each skill's own SKILL.md, so they keep the language
 * its author wrote. The footer language picker switches to any translation
 * cache kept beside the map file
 * (`<dshHome>/skill-map/descriptions.<lang>.json`); a skill with no row in that
 * cache keeps its source text.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SkillMapApi } from './api.ts'
import type { CopyCoverage, DescriptionTranslations, MapCategory, MapCategoryRef, MapPayload, MapWorkspace, SaveRequest, ScopeRule, ScopeRuleKind, SkillOrigin, WorkspaceNoticeState, WorkspaceScope } from '../core/payload.ts'
import { countRuleHits, managedSkills, normalizeRule } from '../core/scope.ts'
import { originLabel, tt } from './panel-helpers.ts'
import type { SkillMapKey } from './locales.ts'
import css from './skill-map-panel.module.css'

/** Panel props: the API client the panel loads and saves through. */
export interface SkillMapPanelProps {
  api: SkillMapApi
}

/** One workspace in the panel's editable shape: a complete classification of the inventory. */
export type LocalWorkspace = MapWorkspace

/** Placements only: the part of a workspace the pure helpers rewrite. */
export type Placements = Pick<LocalWorkspace, 'categories' | 'unassigned'>

/** Local, editable shape of the map document. */
interface LocalMap {
  /** The user's workspaces, in tab order. */
  workspaces: LocalWorkspace[]
  /** Every loaded skill, name-sorted; a new workspace starts with all of them unassigned. */
  skills: string[]
  /** One-line description per skill name; absent when the inventory has none. */
  descriptions: Record<string, string>
  /** One-sentence summary per skill name, shown beside the name while the row is at rest. */
  summaries: Record<string, string>
  /** Origin per skill name, shown on the row's open line above the full description. */
  origins: Record<string, SkillOrigin>
  /** Coverage of the hand-written copy, as the host last computed it. */
  copy: CopyCoverage
  /** Translations by language tag, when the user keeps cache files. */
  translations: DescriptionTranslations
  total: number
  mapPath: string
  complete: boolean
}

/** Footer message: a copy confirmation or a failure to report. */
interface Notice {
  text: string
  kind: 'ok' | 'error'
}

/** Drop target standing for the unassigned bucket. */
export const UNASSIGNED = '__unassigned__'

/** Save debounce: several quick edits become one write. */
const SAVE_DELAY_MS = 400

/** How long a copy confirmation stays on screen. */
const NOTICE_MS = 2600

/** Language value meaning "the description the skill's own SKILL.md carries". */
export const SOURCE_LANGUAGE = 'source'

/** localStorage key holding the description-language choice. */
export const LANGUAGE_STORAGE_KEY = 'dsh-skill-map:description-language'

/** localStorage key holding the workspace the panel opens on. */
export const WORKSPACE_STORAGE_KEY = 'dsh-skill-map:active-workspace'

/** The stored language choice, or the source language when storage is unusable. */
export function readStoredLanguage(): string {
  try {
    const value = typeof localStorage !== 'undefined' ? localStorage.getItem(LANGUAGE_STORAGE_KEY) : null
    return value !== null && value !== '' ? value : SOURCE_LANGUAGE
  } catch {
    return SOURCE_LANGUAGE
  }
}

/** Persist the language choice; a storage failure still leaves the session choice. */
export function storeLanguage(language: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Private mode or a hostile storage: the in-memory choice still applies.
  }
}

/** The workspace the panel last opened, or undefined when it has no preference. */
export function readStoredWorkspace(): string | undefined {
  try {
    const value = typeof localStorage !== 'undefined' ? localStorage.getItem(WORKSPACE_STORAGE_KEY) : null
    return value !== null && value !== '' ? value : undefined
  } catch {
    return undefined
  }
}

/** Persist the active workspace; a storage failure still leaves the session choice. */
export function storeWorkspace(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WORKSPACE_STORAGE_KEY, id)
  } catch {
    // Private mode or a hostile storage: the in-memory choice still applies.
  }
}

/** Human name of a language tag, falling back to the tag itself. */
export function languageLabel(tag: string): string {
  try {
    const ui = typeof navigator !== 'undefined' && navigator.language !== '' ? navigator.language : 'en'
    return new Intl.DisplayNames([ui], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** Copy a workspace scope so local edits never share rule objects with the payload. */
function cloneScope(scope: WorkspaceScope | undefined): WorkspaceScope | undefined {
  if (scope === undefined) return undefined
  return {
    include: scope.include.map((rule) => ({ ...rule })),
    exclude: scope.exclude.map((rule) => ({ ...rule })),
  }
}

/** Copy the stored notice state so local edits never share nested objects with the payload. */
export function cloneNotice(notice: WorkspaceNoticeState | undefined): WorkspaceNoticeState | undefined {
  if (notice === undefined) return undefined
  return {
    known: [...notice.known],
    ...(notice.organize === undefined ? {} : { organize: { ...notice.organize } }),
  }
}

/** Payload to local shape. */
function toLocal(payload: MapPayload): LocalMap {
  return {
    workspaces: payload.workspaces.map((workspace) => {
      const scope = cloneScope(workspace.scope)
      const notice = cloneNotice(workspace.notice) ?? {
        known: [...workspace.categories.flatMap((category) => category.skills), ...workspace.unassigned]
          .sort((a, b) => a.localeCompare(b)),
      }
      return {
        id: workspace.id,
        name: workspace.name,
        categories: workspace.categories.map((category) => ({ ...category, skills: [...category.skills] })),
        unassigned: [...workspace.unassigned],
        ...(scope === undefined ? {} : { scope }),
        ...(workspace.hiddenAssignments === undefined ? {} : { hiddenAssignments: { ...workspace.hiddenAssignments } }),
        notice,
        ...(workspace.changes === undefined ? {} : { changes: workspace.changes }),
      }
    }),
    skills: [...payload.skills],
    descriptions: { ...payload.descriptions },
    summaries: { ...payload.summaries },
    origins: { ...payload.origins },
    copy: payload.copy ?? { missing: [], stale: [], changed: [], fingerprints: {} },
    translations: { ...payload.translations },
    total: payload.total,
    mapPath: payload.mapPath,
    complete: payload.complete,
  }
}

/** Local shape to the save request: one document with every workspace. */
export function toRequest(map: LocalMap): SaveRequest {
  return {
    workspaces: map.workspaces.map((workspace) => {
      const assignments: Record<string, string> = {}
      const liveCategories = new Set(workspace.categories.map((category) => category.id))
      // Hidden out-of-scope placements survive the round-trip while their
      // category exists; deleting a category drops them back to unassigned.
      for (const [skill, category] of Object.entries(workspace.hiddenAssignments ?? {})) {
        if (liveCategories.has(category)) assignments[skill] = category
      }
      for (const category of workspace.categories) {
        for (const skill of category.skills) assignments[skill] = category.id
      }
      const scope = cloneScope(workspace.scope)
      const notice = cloneNotice(workspace.notice)
      return {
        id: workspace.id,
        name: workspace.name,
        categories: workspace.categories.map((category) => ({ id: category.id, name: category.name })),
        assignments,
        ...(scope === undefined ? {} : { scope }),
        ...(notice === undefined ? {} : { notice }),
      }
    }),
  }
}

/** First free generated category id, so ids stay readable in the file. */
export function nextCategoryId(existing: Iterable<string>): string {
  const taken = new Set(existing)
  let index = 1
  while (taken.has(`c${index}`)) index += 1
  return `c${index}`
}

/** First free generated workspace id. */
export function nextWorkspaceId(existing: Iterable<string>): string {
  const taken = new Set(existing)
  let index = 1
  while (taken.has(`w${index}`)) index += 1
  return `w${index}`
}

/** A blank workspace: every loaded skill starts in the unassigned bucket. */
export function newWorkspace(id: string, name: string, skills: readonly string[]): LocalWorkspace {
  const sorted = skills.slice().sort((a, b) => a.localeCompare(b))
  return {
    id,
    name,
    categories: [],
    unassigned: sorted,
    notice: { known: sorted },
  }
}

/**
 * Apply one mutation to one workspace, leaving the other tabs untouched.
 * @returns the same map when the id names no workspace, so renderers can skip work.
 */
export function updateWorkspace(
  map: LocalMap,
  id: string,
  mutate: (workspace: LocalWorkspace) => LocalWorkspace,
): LocalMap {
  const index = map.workspaces.findIndex((workspace) => workspace.id === id)
  if (index < 0) return map
  const current = map.workspaces[index]!
  const next = mutate(current)
  if (next === current) return map
  const workspaces = [...map.workspaces]
  workspaces[index] = next
  return { ...map, workspaces }
}

/**
 * Whether a skill belongs in the current result set: its name or its
 * description contains the query (already lower-cased).
 * @param name - skill name.
 * @param description - served description, when the inventory has one.
 * @param query - lower-cased trimmed query; empty matches everything.
 */
export function matchesSkill(name: string, description: string | undefined, query: string): boolean {
  if (query === '') return true
  if (name.toLowerCase().includes(query)) return true
  return description !== undefined && description.toLowerCase().includes(query)
}

/** Move one skill into a category (or into the unassigned bucket). */
export function moveSkill(map: Placements, skill: string, toId: string): Placements {
  const categories = map.categories.map((category) => ({
    ...category,
    skills: category.skills.filter((name) => name !== skill),
  }))
  if (toId === UNASSIGNED) {
    return {
      categories,
      unassigned: [...map.unassigned.filter((name) => name !== skill), skill].sort((a, b) => a.localeCompare(b)),
    }
  }
  const target = categories.find((category) => category.id === toId)
  if (target === undefined) return map
  target.skills = [...target.skills, skill].sort((a, b) => a.localeCompare(b))
  return {
    categories,
    unassigned: map.unassigned.filter((name) => name !== skill),
  }
}

/**
 * Delete one category, returning its members to the unassigned bucket. Deleting
 * a category never deletes skills: the members are file placements, and the file
 * only stores placements that name a category that exists.
 */
export function removeCategory(map: Placements, id: string): Placements {
  const category = map.categories.find((entry) => entry.id === id)
  if (category === undefined) return map
  return {
    categories: map.categories.filter((entry) => entry.id !== id),
    unassigned: [...map.unassigned, ...category.skills].sort((a, b) => a.localeCompare(b)),
  }
}

/** Reorder one category to another's position. */
function reorderCategories(map: Placements, fromId: string, toId: string): Placements {
  const from = map.categories.findIndex((category) => category.id === fromId)
  const to = map.categories.findIndex((category) => category.id === toId)
  if (from < 0 || to < 0 || from === to) return map
  const categories = [...map.categories]
  const [moved] = categories.splice(from, 1)
  if (moved === undefined) return map
  categories.splice(to, 0, moved)
  return { ...map, categories }
}

/** The invocation string a skill row copies. */
export function invocationOf(name: string): string {
  return `/${name}`
}

/**
 * Copy text to the clipboard, falling back to a hidden textarea selection when
 * the async clipboard API is unavailable (jsdom, insecure contexts).
 * @param text - the string to copy.
 * @returns whether the copy is expected to have landed.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the selection fallback.
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    area.remove()
    return copied
  } catch {
    return false
  }
}

/** The disclosure chevron: rotated a quarter turn while the category is open. */
function CaretIcon({ open }: { open: boolean }): React.JSX.Element {
  return (
    <svg
      className={css.caretIcon}
      data-open={open}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Rename action glyph. */
function RenameIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M11.4 2.6a1.7 1.7 0 0 1 2.4 2.4L5.9 12.9l-3.3.8.8-3.3z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Delete action glyph. */
function RemoveIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.6 8.5h4.8l.6-8.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Back-arrow glyph for subview headers. */
function BackIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <path d="M9.5 3.5 5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Close glyph for a workspace tab. */
function CloseIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" focusable="false">
      <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** Plus glyph for the new-workspace tab. */
function PlusIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
      <path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** Three-dot glyph opening the overflow menu. */
function MoreIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="8" r="1.2" fill="currentColor" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.2" fill="currentColor" />
    </svg>
  )
}

/** Funnel glyph for the scope filter button. */
function FilterIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path d="M2.5 3.5h11L9.5 8v4.2l-3 1.3V8z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const SCOPE_KINDS: readonly ScopeRuleKind[] = ['repo', 'source', 'name', 'skill']

function scopeKindLabel(kind: ScopeRuleKind): string {
  return tt(`scope.kind.${kind}` as SkillMapKey)
}

/** Readable label for one canonical scope source value. */
function scopeSourceLabel(value: string): string {
  const colon = value.indexOf(':')
  const base = colon < 0 ? value : value.slice(0, colon)
  const target = colon < 0 ? undefined : value.slice(colon + 1)
  if (base === 'bundled') return tt('origin.bundled')
  if (base === 'runtime') return tt('origin.runtime')
  if (base === 'global') return tt('origin.global')
  if (base === 'project') return target === undefined ? tt('origin.project') : `${tt('origin.project')} · ${target}`
  if (base === 'custom') return target === undefined ? tt('origin.custom') : `${tt('origin.custom')} · ${target}`
  if (base === 'provider') return tt('scope.provider', { name: target ?? '' })
  return value
}

function scopeValueLabel(rule: ScopeRule): string {
  return rule.kind === 'source' ? scopeSourceLabel(rule.value) : rule.value
}

/**
 * The in-panel scope editor: include and exclude rule lists with live hit
 * counts and a footer preview of how many skills the workspace will manage.
 */
function ScopeView({
  workspace,
  map,
  initialKind,
  onMutate,
  onClose,
}: {
  workspace: LocalWorkspace
  map: LocalMap
  initialKind: ScopeRuleKind
  onMutate: (mutate: (workspace: LocalWorkspace) => LocalWorkspace) => void
  onClose: () => void
}): React.JSX.Element {
  const [kind, setKind] = useState<ScopeRuleKind>(initialKind)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const scope = workspace.scope ?? { include: [], exclude: [] }
  const scopeSkills = useMemo(() => map.skills.map((name) => {
    const origin = map.origins[name]
    return {
      name,
      ...(origin?.level !== undefined && origin.level !== '' ? { level: origin.level } : {}),
      ...(origin?.project !== undefined && origin.project !== '' ? { project: origin.project } : {}),
      ...(origin?.provider !== undefined && origin.provider !== '' ? { provider: origin.provider } : {}),
      ...(origin?.repo !== undefined && origin.repo !== '' ? { repo: origin.repo } : {}),
    }
  }), [map])
  const hits = useMemo(() => countRuleHits(workspace.scope, scopeSkills), [workspace.scope, scopeSkills])
  const managed = useMemo(() => managedSkills(workspace.scope, scopeSkills).length, [workspace.scope, scopeSkills])
  const hasRules = scope.include.length > 0 || scope.exclude.length > 0

  const repos = useMemo(() => {
    const unique = new Set<string>()
    for (const name of map.skills) {
      const repo = map.origins[name]?.repo
      if (repo !== undefined && repo !== '') unique.add(repo)
    }
    return [...unique].sort((a, b) => a.localeCompare(b))
  }, [map])

  const sourceOptions = useMemo(() => {
    const unique = new Set<string>()
    for (const name of map.skills) {
      const origin = map.origins[name]
      if (origin === undefined) continue
      const level = origin.level ?? ''
      if (level === 'bundled') unique.add('bundled')
      else if (level === 'runtime') unique.add('runtime')
      else if (level.startsWith('user-')) unique.add('global')
      else if (level.startsWith('project-')) {
        unique.add('project')
        if (origin.project !== undefined && origin.project !== '') unique.add(`project:${origin.project}`)
      } else if (level === 'custom') {
        unique.add('custom')
        if (origin.project !== undefined && origin.project !== '') unique.add(`custom:${origin.project}`)
      }
      if (origin.provider !== undefined && origin.provider !== '') unique.add(`provider:${origin.provider}`)
    }
    return [...unique].sort((a, b) => a.localeCompare(b))
  }, [map])

  const changeKind = (next: ScopeRuleKind): void => {
    setKind(next)
    setValue('')
    setError(undefined)
  }

  const addRule = (group: 'include' | 'exclude'): void => {
    const rule = normalizeRule({ kind, value })
    if (rule === undefined) {
      setError(tt('scope.invalid'))
      return
    }
    const list = scope[group]
    if (list.some((entry) => entry.kind === rule.kind && entry.value === rule.value)) {
      setError(tt('scope.dup'))
      return
    }
    onMutate((current) => {
      const next = cloneScope(current.scope) ?? { include: [], exclude: [] }
      next[group] = [...next[group], rule]
      return { ...current, scope: next }
    })
    setValue('')
    setError(undefined)
  }

  const removeRule = (group: 'include' | 'exclude', index: number): void => {
    onMutate((current) => {
      const next = cloneScope(current.scope)
      if (next === undefined) return current
      next[group] = next[group].filter((_, position) => position !== index)
      if (next.include.length === 0 && next.exclude.length === 0) {
        const { scope: _drop, ...rest } = current
        return rest
      }
      return { ...current, scope: next }
    })
  }

  const renderAdder = (group: 'include' | 'exclude'): React.JSX.Element => (
    <div className={css.scopeAddRow}>
      <select
        className={css.scopeSelect}
        aria-label={tt('scope.kind')}
        value={kind}
        onChange={(event) => { changeKind(event.target.value as ScopeRuleKind) }}
      >
        {SCOPE_KINDS.map((entry) => (
          <option key={entry} value={entry}>{scopeKindLabel(entry)}</option>
        ))}
      </select>
      {kind === 'source'
        ? (
            <select
              className={css.scopeSelect}
              aria-label={tt('scope.pickSource')}
              value={value}
              onChange={(event) => { setValue(event.target.value) }}
            >
              <option value="">{tt('scope.pickSource')}</option>
              {sourceOptions.map((entry) => (
                <option key={entry} value={entry}>{scopeSourceLabel(entry)}</option>
              ))}
            </select>
          )
        : kind === 'skill'
          ? (
              <select
                className={css.scopeSelect}
                aria-label={tt('scope.pickSkill')}
                value={value}
                onChange={(event) => { setValue(event.target.value) }}
              >
                <option value="">{tt('scope.pickSkill')}</option>
                {map.skills.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            )
          : (
              <input
                className={css.scopeInput}
                type="text"
                spellCheck={false}
                list={kind === 'repo' ? 'skill-map-repo-options' : undefined}
                aria-label={scopeKindLabel(kind)}
                placeholder={kind === 'repo' ? tt('scope.placeholder.repo') : tt('scope.placeholder.name')}
                value={value}
                onChange={(event) => { setValue(event.target.value) }}
                onKeyDown={(event) => { if (event.key === 'Enter') addRule(group) }}
              />
            )}
      <button
        type="button"
        className={css.secondaryAction}
        disabled={value.trim() === ''}
        onClick={() => { addRule(group) }}
      >
        {tt('scope.add')}
      </button>
    </div>
  )

  const renderGroup = (group: 'include' | 'exclude'): React.JSX.Element => (
    <section className={css.scopeSection}>
      <header className={css.scopeSectionHead}>
        <h3 className={css.scopeSectionTitle}>{group === 'include' ? tt('scope.include') : tt('scope.exclude')}</h3>
        <span className={css.scopeSectionHint}>{group === 'include' ? tt('scope.includeHint') : tt('scope.excludeHint')}</span>
      </header>
      {scope[group].length === 0
        ? <p className={css.scopeEmpty}>{tt('scope.emptyRules')}</p>
        : (
            <div className={css.scopeRules}>
              {scope[group].map((rule, index) => (
                <div key={`${rule.kind}:${rule.value}`} className={css.scopeRule} data-kind={rule.kind}>
                  <span className={css.scopeRuleKind}>{scopeKindLabel(rule.kind)}</span>
                  <span className={css.scopeRuleValue} title={rule.value}>{scopeValueLabel(rule)}</span>
                  <span className={css.scopeRuleHits}>{tt('scope.hits', { count: hits[group][index] ?? 0 })}</span>
                  <button
                    type="button"
                    className={css.iconAction}
                    title={tt('scope.removeRule')}
                    aria-label={`${tt('scope.removeRule')} ${scopeValueLabel(rule)}`}
                    onClick={() => { removeRule(group, index) }}
                  >
                    <CloseIcon />
                  </button>
                </div>
              ))}
            </div>
          )}
      {renderAdder(group)}
    </section>
  )

  return (
    <div className={css.pane} data-dsh-skillmap-view="" data-dsh-plugin="skill-map" data-dsh-view="scope">
      <header className={css.head} data-dsh-part="head">
        <button
          type="button"
          className={css.iconButton}
          title={tt('scope.back')}
          aria-label={tt('scope.back')}
          onClick={onClose}
        >
          <BackIcon />
        </button>
        <span className={css.title}>{tt('scope.title')}</span>
      </header>
      <div className={css.scopeBody} data-dsh-part="scope">
        {workspace.categories.length === 0 && <p className={css.scopeOnboarding}>{tt('scope.onboarding')}</p>}
        <p className={css.scopeHint}>{tt('scope.ruleEditHint')}</p>
        {error !== undefined && <p className={css.error}>{error}</p>}
        {renderGroup('include')}
        {renderGroup('exclude')}
        <datalist id="skill-map-repo-options">
          {repos.map((repo) => <option key={repo} value={repo} />)}
        </datalist>
      </div>
      <footer className={css.scopeFoot} data-dsh-part="scope-footer">
        <span className={css.scopePreviewText}>
          {hasRules ? tt('scope.preview', { count: managed }) : tt('scope.previewAll', { count: managed })}
        </span>
        <button type="button" className={css.secondaryAction} onClick={onClose}>{tt('scope.done')}</button>
      </footer>
    </div>
  )
}

/**
 * The panel's own settings view. Every option the map grows belongs in one of
 * these groups, so adding a setting never means finding room in the list head.
 */
function SettingsView({
  language,
  languages,
  mapPath,
  onLanguage,
  onClose,
}: {
  language: string
  languages: string[]
  mapPath: string
  onLanguage: (next: string) => void
  onClose: () => void
}): React.JSX.Element {
  const dir = mapPath.replace(/map\.json$/, '')
  return (
    <div className={css.pane} data-dsh-skillmap-view="" data-dsh-plugin="skill-map" data-dsh-view="settings">
      <header className={css.head} data-dsh-part="head">
        <button
          type="button"
          className={css.iconButton}
          title={tt('settings.back')}
          aria-label={tt('settings.back')}
          onClick={onClose}
        >
          <BackIcon />
        </button>
        <span className={css.title}>{tt('settings.title')}</span>
      </header>
      <div className={css.settings} data-dsh-part="settings">
        <section className={css.settingGroup}>
          <h3 className={css.settingGroupTitle}>{tt('settings.display')}</h3>
          <label className={css.settingRow}>
            <span className={css.settingLabel}>{tt('desc.language')}</span>
            <select
              className={css.langSelect}
              value={language}
              aria-label={tt('desc.language')}
              onChange={(event) => { onLanguage(event.target.value) }}
            >
              <option value={SOURCE_LANGUAGE}>{tt('desc.source')}</option>
              {languages.map((tag) => (
                <option key={tag} value={tag}>{languageLabel(tag)}</option>
              ))}
            </select>
          </label>
          <p className={css.settingHint}>{tt('settings.descHint')}</p>
        </section>
        <section className={css.settingGroup}>
          <h3 className={css.settingGroupTitle}>{tt('settings.data')}</h3>
          <dl className={css.settingList}>
            <dt>{tt('settings.mapFile')}</dt>
            <dd title={mapPath}>{mapPath}</dd>
            {languages.length === 0
              ? (
                  <Fragment>
                    <dt>{tt('settings.cache')}</dt>
                    <dd>{tt('settings.noCache')}</dd>
                  </Fragment>
                )
              : languages.map((tag) => (
                  <Fragment key={tag}>
                    <dt>{tt('settings.cacheFile', { language: languageLabel(tag) })}</dt>
                    <dd title={`${dir}descriptions.${tag}.json`}>{`descriptions.${tag}.json`}</dd>
                  </Fragment>
                ))}
          </dl>
        </section>
      </div>
    </div>
  )
}

/**
 * One skill row: the name with a one-sentence summary beside it at rest. Opening
 * the row (hover, keyboard focus, or an active search) swaps the summary for the
 * skill's origin and its fuller description; while it is open, a category picker
 * sits under the description, so re-filing a skill never requires dragging it
 * across a collapsed list. The picker belongs to the open state only — a row at
 * rest stays one line, and a search that merely reveals the description does not
 * unfold the picker.
 */
function SkillRow({
  skill,
  description,
  summary,
  origin,
  categoryId,
  categories,
  dragging,
  reveal,
  isNew,
  onCopy,
  onDragSkill,
  onPickCategory,
}: {
  skill: string
  description: string | undefined
  /** One-sentence summary shown beside the name at rest. */
  summary: string | undefined
  /** Origin line shown beside the name at rest. */
  origin: string | undefined
  /** The category the row is filed under right now; UNASSIGNED for the remainder bucket. */
  categoryId: string
  /** Every placement the picker offers, in the user's category order. */
  categories: readonly MapCategoryRef[]
  dragging: boolean
  /** True while a search is filtering: the row shows its description without hover. */
  reveal: boolean
  /** True when this skill entered the scope since the last acknowledgement. */
  isNew?: boolean
  onCopy: (skill: string) => void
  onDragSkill: (skill: string | undefined) => void
  onPickCategory: (skill: string, categoryId: string) => void
}): React.JSX.Element {
  // A mousedown on the picker must not start dragging the row: the dropdown would
  // never open. The flag is per row, so a drag from anywhere else still works.
  const pickerDown = useRef(false)
  return (
    <div
      className={css.skill}
      data-dsh-part="skill"
      data-dragging={dragging}
      data-reveal={reveal}
      data-new={isNew === true}
      tabIndex={0}
      aria-label={`${skill} — ${tt('skill.copy')}`}
      draggable
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onCopy(skill)
        }
      }}
      onMouseDown={(event) => {
        pickerDown.current = (event.target as HTMLElement | null)?.closest('select') !== null
      }}
      onDragStart={(event) => {
        if (pickerDown.current) {
          event.preventDefault()
          return
        }
        event.dataTransfer.setData('text/plain', skill)
        event.dataTransfer.effectAllowed = 'move'
        onDragSkill(skill)
      }}
      onDragEnd={() => { onDragSkill(undefined) }}
      onClick={() => { onCopy(skill) }}
    >
      <span className={css.skillHead}>
        <span className={css.skillName} title={skill}>{skill}</span>
        {isNew === true && <span className={css.newBadge}>{tt('changes.newCount', { count: 1 })}</span>}
        {origin !== undefined && <span className={css.skillOrigin} title={origin}>{origin}</span>}
      </span>
      {summary !== undefined && <span className={css.skillSummary} title={summary}>{summary}</span>}
      {description !== undefined && <span className={css.skillDesc} title={description}>{description}</span>}
      <span className={css.skillActions} onClick={(event) => { event.stopPropagation() }}>
        <label className={css.skillCategory}>
          {tt('skill.category')}
          <select
            className={css.skillCategorySelect}
            value={categoryId}
            onChange={(event) => { onPickCategory(skill, event.target.value) }}
          >
            {categories.map((category) => (
              <option key={category.id} value={category.id}>{category.name}</option>
            ))}
            <option value={UNASSIGNED}>{tt('list.unassigned')}</option>
          </select>
        </label>
      </span>
    </div>
  )
}

/** One category row: caret, name, count, actions, plus its members when open. */
function CategoryRow({
  category,
  depth,
  expanded,
  renaming,
  confirming,
  draft,
  over,
  dragging,
  describe,
  summarize,
  originOf,
  categories,
  onToggle,
  onDraft,
  onCommitRename,
  onStartRename,
  onAskRemove,
  onCancelRemove,
  onRemove,
  onCopySkill,
  onDragSkill,
  onPickCategory,
  query,
  dragHandlers,
}: {
  category: MapCategory
  depth: number
  expanded: boolean
  renaming: boolean
  /** True while the delete bar is open for this category. */
  confirming: boolean
  draft: string
  over: boolean
  dragging: string | undefined
  describe: (name: string) => string | undefined
  summarize: (name: string) => string | undefined
  originOf: (name: string) => string | undefined
  /** Every category, so each member row can offer the placement picker. */
  categories: readonly MapCategoryRef[]
  onToggle: () => void
  onDraft: (value: string) => void
  onCommitRename: () => void
  onStartRename: () => void
  /** Arm the delete confirmation; nothing is removed yet. */
  onAskRemove: () => void
  /** Disarm it. */
  onCancelRemove: () => void
  /** Remove the category for real. */
  onRemove: () => void
  onCopySkill: (skill: string) => void
  onDragSkill: (skill: string | undefined) => void
  onPickCategory: (skill: string, categoryId: string) => void
  query: string
  dragHandlers: {
    onDragStart: (event: React.DragEvent) => void
    onDragOver: (event: React.DragEvent) => void
    onDragLeave: () => void
    onDrop: (event: React.DragEvent) => void
    onDragEnd: () => void
  }
}): React.JSX.Element {
  const members = category.skills.filter((skill) => matchesSkill(skill, describe(skill), query))
  const open = query !== '' ? members.length > 0 : expanded

  return (
    <section className={css.category} data-dsh-part="category" data-category={category.id}>
      <div
        className={css.categoryRow}
        data-depth={depth}
        data-over={over}
        draggable={query === ''}
        {...dragHandlers}
      >
        <button
          type="button"
          className={css.caret}
          aria-expanded={open}
          aria-label={category.name}
          onClick={onToggle}
        >
          <CaretIcon open={open} />
        </button>
        {renaming ? (
          <input
            className={css.nameInput}
            value={draft}
            autoFocus
            spellCheck={false}
            placeholder={tt('category.namePlaceholder')}
            onChange={(event) => { onDraft(event.target.value) }}
            onBlur={onCommitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onCommitRename()
              if (event.key === 'Escape') onDraft(category.name)
            }}
          />
        ) : (
          <button
            type="button"
            className={css.categoryName}
            title={category.name}
            onClick={onToggle}
            onDoubleClick={onStartRename}
          >
            {category.name}
          </button>
        )}
        <span className={css.count}>{tt('list.count', { count: members.length })}</span>
        <span className={css.rowActions}>
          <button
            type="button"
            className={css.iconAction}
            title={tt('action.rename')}
            aria-label={tt('action.rename')}
            onClick={onStartRename}
          >
            <RenameIcon />
          </button>
          <button
            type="button"
            className={css.iconAction}
            title={tt('action.removeHint')}
            aria-label={tt('action.remove')}
            onClick={onAskRemove}
          >
            <RemoveIcon />
          </button>
        </span>
      </div>
      {confirming && (
        <div className={css.confirmBar} data-dsh-part="remove-confirm">
          <span className={css.confirmText}>
            {tt('remove.confirmText', { name: category.name, count: category.skills.length })}
          </span>
          <button
            type="button"
            className={css.confirmDelete}
            onClick={onRemove}
          >
            {tt('action.removeConfirm')}
          </button>
          <button
            type="button"
            className={css.confirmCancel}
            onClick={onCancelRemove}
          >
            {tt('action.cancel')}
          </button>
        </div>
      )}
      {open && members.map((skill) => (
        <SkillRow
          key={skill}
          skill={skill}
          description={describe(skill)}
          summary={summarize(skill)}
          origin={originOf(skill)}
          categoryId={category.id}
          categories={categories}
          dragging={dragging === skill}
          reveal={query !== ''}
          onCopy={onCopySkill}
          onDragSkill={onDragSkill}
          onPickCategory={onPickCategory}
        />
      ))}
      {members.length === 0 && category.skills.length > 0 && (
        <p className={css.hint}>{tt('list.noMatch')}</p>
      )}
    </section>
  )
}

/** The skill map body (the host tab owns the pane around it). */
export function SkillMapPanel({ api }: SkillMapPanelProps): React.JSX.Element {
  const [map, setMap] = useState<LocalMap | undefined>(undefined)
  const [activeId, setActiveId] = useState<string | undefined>(readStoredWorkspace)
  const [error, setError] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [unassignedOpen, setUnassignedOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | undefined>(undefined)
  const [confirmingId, setConfirmingId] = useState<string | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [overId, setOverId] = useState<string | undefined>(undefined)
  const [draggingSkill, setDraggingSkill] = useState<string | undefined>(undefined)
  const [language, setLanguage] = useState<string>(readStoredLanguage)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [scopeOpen, setScopeOpen] = useState(false)
  const [scopeInitialKind, setScopeInitialKind] = useState<ScopeRuleKind>('repo')
  const [menuOpen, setMenuOpen] = useState(false)
  const [changesOpen, setChangesOpen] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [classifying, setClassifying] = useState(false)
  /** Whether the one-line AI request row is open. */
  const [aiOpen, setAiOpen] = useState(false)
  /** What the user wants the model to do; empty means "use your judgement". */
  const [aiDraft, setAiDraft] = useState('')
  const [renamingWsId, setRenamingWsId] = useState<string | undefined>(undefined)
  const [wsDraft, setWsDraft] = useState('')
  const [pendingDeleteWs, setPendingDeleteWs] = useState<string | undefined>(undefined)
  const loadSeq = useRef(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dragCategory = useRef<string | undefined>(undefined)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  /**
   * Adopt a freshly loaded payload, keeping the currently open workspace when it
   * still exists and falling back to the first one (or to none) when it does not.
   */
  const adopt = useCallback((payload: MapPayload, preferred?: string): LocalMap => {
    const next = toLocal(payload)
    setMap(next)
    const ids = new Set(next.workspaces.map((workspace) => workspace.id))
    const pick = preferred !== undefined && ids.has(preferred) ? preferred : next.workspaces[0]?.id
    setActiveId(pick)
    if (pick !== undefined) storeWorkspace(pick)
    return next
  }, [])

  useEffect(() => {
    const seq = ++loadSeq.current
    void (async () => {
      try {
        const payload = await api.list()
        if (seq !== loadSeq.current) return
        const next = adopt(payload, readStoredWorkspace())
        // Workspaces saved before notice tracking existed get their baseline
        // written once, so skills installed later show up as new.
        if (payload.workspaces.some((workspace) => workspace.notice === undefined)) {
          void api.save(toRequest(next)).catch(() => {})
        }
        setError(undefined)
      } catch (err) {
        if (seq !== loadSeq.current) return
        setError(tt('list.loadFailed', { error: err instanceof Error ? err.message : String(err) }))
      }
    })()
  }, [api, adopt])

  useEffect(() => () => {
    if (saveTimer.current !== undefined) clearTimeout(saveTimer.current)
  }, [])

  useEffect(() => {
    if (notice === undefined) return
    // A failure needs longer on screen than a copy confirmation.
    const timer = setTimeout(() => { setNotice(undefined) }, notice.kind === 'error' ? NOTICE_MS * 2.5 : NOTICE_MS)
    return () => { clearTimeout(timer) }
  }, [notice])

  /** Persist the whole map, debounced, keeping the panel responsive. */
  const persist = useCallback((next: LocalMap): void => {
    if (saveTimer.current !== undefined) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      void api.save(toRequest(next))
        .then(() => { setNotice(undefined) })
        .catch((err: unknown) => {
          setNotice({ text: tt('save.failed', { error: err instanceof Error ? err.message : String(err) }), kind: 'error' })
        })
    }, SAVE_DELAY_MS)
  }, [api])

  /** Apply one mutation locally and schedule its save. */
  const apply = useCallback((mutate: (current: LocalMap) => LocalMap): void => {
    setMap((current) => {
      if (current === undefined) return current
      const next = mutate(current)
      if (next === current) return current
      persist(next)
      return next
    })
  }, [persist])

  const trimmed = query.trim().toLowerCase()

  /** The workspace the panel is showing; undefined when the user has none yet. */
  const active = useMemo(() => {
    if (map === undefined) return undefined
    return map.workspaces.find((workspace) => workspace.id === activeId) ?? map.workspaces[0]
  }, [map, activeId])

  /** The description this row shows: the chosen language when it has a row, else the source. */
  const describe = useCallback((name: string): string | undefined => {
    if (map === undefined) return undefined
    if (language !== SOURCE_LANGUAGE) {
      const translated = map.translations[language]?.[name]
      if (translated !== undefined && translated !== '') return translated
    }
    return map.descriptions[name]
  }, [map, language])

  /** The one-sentence summary for a row; absent until the inventory carries one. */
  const summaryOf = useCallback((name: string): string | undefined => map?.summaries[name], [map])

  /** The row's origin line, already composed for the active language. */
  const originOf = useCallback((name: string): string | undefined => originLabel(map?.origins[name]), [map])

  const languages = useMemo(() => (map === undefined ? [] : Object.keys(map.translations).sort()), [map])

  // A cache file can disappear between loads; drop back to the source text
  // rather than leaving the picker on a value no option carries.
  useEffect(() => {
    if (language !== SOURCE_LANGUAGE && map !== undefined && map.translations[language] === undefined) {
      setLanguage(SOURCE_LANGUAGE)
    }
  }, [language, map])

  const chooseLanguage = useCallback((next: string): void => {
    storeLanguage(next)
    setLanguage(next)
  }, [])

  const visible = useMemo(() => {
    if (active === undefined) return undefined
    if (trimmed === '') return active.categories
    return active.categories.filter((category) =>
      category.skills.some((skill) => matchesSkill(skill, describe(skill), trimmed)))
  }, [active, trimmed, describe])

  const unassignedVisible = useMemo(() => {
    if (active === undefined) return []
    if (trimmed === '') return active.unassigned
    return active.unassigned.filter((skill) => matchesSkill(skill, describe(skill), trimmed))
  }, [active, trimmed, describe])

  // The unassigned bucket is a band pinned under the list: collapsed by default,
  // opened by the user, and forced open while a search is filtering so matches
  // there are not hidden behind a closed band.
  const unassignedExpanded = trimmed !== '' ? unassignedVisible.length > 0 : unassignedOpen

  const managedCount = active === undefined
    ? 0
    : active.categories.reduce((sum, category) => sum + category.skills.length, 0) + active.unassigned.length
  const scopeRuleCount = active?.scope === undefined
    ? 0
    : active.scope.include.length + active.scope.exclude.length
  const newSkills = useMemo(() => new Set(active?.changes?.added ?? []), [active])

  const allOpen = active !== undefined
    && active.categories.length > 0
    && active.categories.every((category) => expanded[category.id] === true)
    && unassignedOpen

  /**
   * Apply one change to the workspace the panel is showing and schedule the
   * document save. The other tabs are carried through untouched.
   */
  const mutateActive = useCallback((mutate: (workspace: LocalWorkspace) => LocalWorkspace): void => {
    apply((current) => {
      const id = current.workspaces.some((workspace) => workspace.id === activeId)
        ? activeId
        : current.workspaces[0]?.id
      return id === undefined ? current : updateWorkspace(current, id, mutate)
    })
  }, [apply, activeId])

  const selectWorkspace = useCallback((id: string): void => {
    setActiveId(id)
    storeWorkspace(id)
    // Per-tab editing state must not leak into the next tab. Category ids are
    // only unique inside a workspace, so the expansion map is cleared too.
    setQuery('')
    setAdding(false)
    setConfirmingId(undefined)
    setPendingDeleteWs(undefined)
    setRenamingWsId(undefined)
    setExpanded({})
    setUnassignedOpen(false)
    setOverId(undefined)
    setChangesOpen(false)
    setScopeOpen(false)
    setMenuOpen(false)
  }, [])

  const openScope = useCallback((kind: ScopeRuleKind = 'repo'): void => {
    setScopeInitialKind(kind)
    setScopeOpen(true)
    setMenuOpen(false)
    setAiOpen(false)
  }, [])

  /** Leave the scope editor: flush its pending save, then reload so change notices reflect new rules. */
  const closeScope = useCallback((): void => {
    setScopeOpen(false)
    if (map === undefined) return
    if (saveTimer.current !== undefined) {
      clearTimeout(saveTimer.current)
      saveTimer.current = undefined
    }
    void api.save(toRequest(map))
      .then(() => api.list())
      .then((payload) => { adopt(payload, activeId) })
      .catch((err: unknown) => {
        setNotice({ text: tt('save.failed', { error: err instanceof Error ? err.message : String(err) }), kind: 'error' })
      })
  }, [activeId, adopt, api, map])

  /** Mark the active workspace's current managed list as seen and clear its unread bar. */
  const acknowledgeChanges = useCallback((openUnassigned = false): void => {
    if (active === undefined) return
    const managed = [...active.categories.flatMap((category) => category.skills), ...active.unassigned]
      .sort((a, b) => a.localeCompare(b))
    mutateActive((workspace) => {
      const { changes: _seen, ...rest } = workspace
      return { ...rest, notice: { known: managed } }
    })
    setChangesOpen(false)
    if (openUnassigned) {
      setQuery('')
      setUnassignedOpen(true)
      setTimeout(() => {
        const target = typeof document === 'undefined' ? null : document.querySelector('[data-dsh-part="unassigned"]')
        if (target !== null && typeof (target as HTMLElement).scrollIntoView === 'function') {
          (target as HTMLElement).scrollIntoView({ block: 'nearest' })
        }
      }, 0)
    }
  }, [active, mutateActive])

  const createWorkspace = useCallback((): void => {
    if (map === undefined) return
    const id = nextWorkspaceId(map.workspaces.map((workspace) => workspace.id))
    const name = tt('workspace.defaultName', { index: map.workspaces.length + 1 })
    apply((current) => ({
      ...current,
      workspaces: [...current.workspaces, newWorkspace(id, name, current.skills)],
    }))
    selectWorkspace(id)
  }, [apply, map, selectWorkspace])

  const removeWorkspace = useCallback((id: string): void => {
    if (map === undefined) return
    const index = map.workspaces.findIndex((workspace) => workspace.id === id)
    const target = map.workspaces[index]
    apply((current) => ({ ...current, workspaces: current.workspaces.filter((workspace) => workspace.id !== id) }))
    setPendingDeleteWs(undefined)
    if (activeId === id) {
      const next = map.workspaces[index + 1] ?? map.workspaces[index - 1]
      if (next !== undefined) selectWorkspace(next.id)
      else setActiveId(undefined)
    }
    if (target !== undefined) {
      setNotice({ text: tt('notice.workspaceRemoved', { name: target.name }), kind: 'ok' })
    }
  }, [apply, activeId, map, selectWorkspace])

  /**
   * Ask the host's AI editor to run the user's request. With no workspace the
   * host creates the first one; with one, the model reads the workspace, the
   * skill inventory and the request, then returns operations: create, rename,
   * delete or reorder categories, move skills, rename the workspace. The host
   * applies only what the model names, so everything else stays where it is.
   * An empty request on an existing workspace asks the user for one; a blank
   * workspace runs the first-run sort.
   */
  const classify = useCallback((workspaceId?: string, instruction?: string): void => {
    if (classifying || map === undefined) return
    const request = instruction?.trim() ?? ''
    const targetWorkspace = workspaceId === undefined
      ? undefined
      : map.workspaces.find((workspace) => workspace.id === workspaceId)
    if (request === '' && targetWorkspace !== undefined && targetWorkspace.categories.length > 0) {
      setNotice({ text: tt('notice.needInstruction'), kind: 'error' })
      return
    }
    setClassifying(true)
    setNotice(undefined)
    // Persist first: a tab created a moment ago may still be sitting in the save
    // debounce, and the host cannot edit a workspace it has not seen yet.
    void api.save(toRequest(map))
      .then(() => api.auto(workspaceId, request === '' ? {} : { instruction: request }))
      .then(async (result) => {
        const payload = await api.list()
        adopt(payload, result.workspaceId)
        if (result.source === 'seed') {
          const warning = result.warning === undefined ? '' : result.warning.slice(0, 80)
          setNotice({
            text: warning === ''
              ? tt('notice.classifiedSeed', { count: result.moved })
              : tt('notice.classifiedSeedReason', { count: result.moved, reason: warning }),
            kind: 'ok',
          })
        } else {
          const base = result.reply !== undefined && result.reply !== ''
            ? tt('notice.aiReply', { reply: result.reply })
            : result.changed
              ? tt('notice.edited')
              : tt('notice.noChange')
          const skipped = result.skipped > 0 ? tt('notice.skipped', { count: result.skipped }) : ''
          setNotice({ text: `${base}${skipped}`, kind: 'ok' })
        }
        setAiDraft('')
        setAiOpen(false)
      })
      .catch((error: unknown) => {
        setNotice({
          text: tt('notice.editFailed', { error: error instanceof Error ? error.message : String(error) }),
          kind: 'error',
        })
      })
      .finally(() => { setClassifying(false) })
  }, [adopt, api, classifying, map])

  /**
   * The one-line AI request row, shared by the first-run panel and the list
   * toolbar. Enter runs it, Escape closes it.
   */
  const renderAiBar = (run: () => void): React.JSX.Element => (
    <div className={css.aiBar} data-dsh-part="ai-bar">
      <input
        className={css.aiInput}
        type="text"
        autoFocus
        spellCheck={false}
        value={aiDraft}
        placeholder={tt('ai.placeholder')}
        onChange={(event) => { setAiDraft(event.target.value) }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') run()
          if (event.key === 'Escape') setAiOpen(false)
        }}
      />
      <button type="button" className={css.aiAction} disabled={classifying} onClick={run}>
        {classifying ? tt('workspace.classifying') : tt('ai.run')}
      </button>
      <button
        type="button"
        className={css.aiClose}
        aria-label={tt('ai.close')}
        onClick={() => { setAiOpen(false) }}
      >
        ×
      </button>
    </div>
  )

  const copySkill = useCallback((skill: string): void => {
    void copyText(invocationOf(skill)).then((ok) => {
      setNotice({
        text: ok
          ? tt('notice.copied', { name: invocationOf(skill) })
          : tt('notice.copyFailed', { name: invocationOf(skill) }),
        kind: ok ? 'ok' : 'error',
      })
    })
  }, [])

  const moveSkillTo = useCallback((skill: string, toId: string): void => {
    mutateActive((workspace) => ({ ...workspace, ...moveSkill(workspace, skill, toId) }))
  }, [mutateActive])

  /**
   * Re-file a skill from the picker inside its open row. The target category may
   * be collapsed, so the footer names the destination instead of letting the row
   * vanish without a trace.
   */
  const pickCategory = useCallback((skill: string, toId: string): void => {
    mutateActive((workspace) => ({ ...workspace, ...moveSkill(workspace, skill, toId) }))
    const name = toId === UNASSIGNED
      ? tt('list.unassigned')
      : active?.categories.find((category) => category.id === toId)?.name
    if (name !== undefined && name !== '') {
      setNotice({ text: tt('notice.moved', { name }), kind: 'ok' })
    }
  }, [mutateActive, active])

  /**
   * Run one sync pass: the host asks the model for the copy every unwritten or
   * changed skill is missing, writes it beside the hand-written file, and this
   * reloads so the new lines render without a second click.
   */
  const runSync = useCallback((): void => {
    if (syncing) return
    setSyncing(true)
    setNotice(undefined)
    void api.sync()
      .then(async (result) => {
        const payload = await api.list()
        adopt(payload, activeId)
        setNotice({
          // "Nothing to do" is `targets === 0`; an update that wrote nothing while
          // targets existed is a failure, and saying "everything is current" there
          // would leave the footer's missing count unexplained.
          text: result.targets === 0
            ? tt('notice.syncCurrent')
            : result.updated === 0
              ? tt('notice.syncNothing', { failed: result.failed })
              : result.failed > 0
                ? tt('notice.syncPartial', { count: result.updated, failed: result.failed })
                : tt('notice.synced', { count: result.updated }),
          kind: result.failed > 0 || result.updated === 0 ? 'error' : 'ok',
        })
      })
      .catch((error: unknown) => {
        setNotice({
          text: tt('notice.syncFailed', { error: error instanceof Error ? error.message : String(error) }),
          kind: 'error',
        })
      })
      .finally(() => { setSyncing(false) })
  }, [adopt, activeId, api, syncing])

  if (map === undefined) {
    return (
      <div className={css.pane} data-dsh-skillmap-view="" data-dsh-plugin="skill-map">
        <p className={css.status}>{error ?? tt('list.loading')}</p>
      </div>
    )
  }

  // The scope editor replaces the list in place, like settings.
  if (scopeOpen && active !== undefined) {
    return (
      <ScopeView
        key={active.id}
        workspace={active}
        map={map}
        initialKind={scopeInitialKind}
        onMutate={mutateActive}
        onClose={closeScope}
      />
    )
  }

  // The settings view replaces the list in place: the sidebar is too narrow for
  // a dialog, and the tab keeps its own chrome either way.
  if (settingsOpen) {
    return (
      <SettingsView
        language={language}
        languages={languages}
        mapPath={map.mapPath}
        onLanguage={chooseLanguage}
        onClose={() => { setSettingsOpen(false) }}
      />
    )
  }

  const total = map.total
  // Only what the update action can actually fill is surfaced: a skill with no
  // copy in either layer. The rest of the coverage record (changed, stale) stays
  // in the payload and the files, unrendered — the footer nudges one update click
  // instead of showing a to-do list the user has to read.
  const pendingCopy = map.copy?.missing.length ?? 0
  const pendingWs = pendingDeleteWs === undefined
    ? undefined
    : map.workspaces.find((workspace) => workspace.id === pendingDeleteWs)

  /** Commit an inline tab rename; an empty name keeps the old one. */
  const commitWorkspaceRename = (): void => {
    const id = renamingWsId
    if (id === undefined) return
    const name = wsDraft.trim()
    if (name !== '') {
      apply((current) => updateWorkspace(current, id, (workspace) => ({ ...workspace, name })))
    }
    setRenamingWsId(undefined)
  }

  /** Compact name list for the collapsed change bar. */
function shortNames(names: readonly string[], limit: number): string {
  const head = names.slice(0, limit).join('、')
  return names.length > limit ? `${head}…` : head
}

  const renderChangesBar = (): React.JSX.Element | null => {
    if (active === undefined || active.changes === undefined) return null
    const changes = active.changes
    const parts: string[] = []
    if (changes.added.length > 0) {
      parts.push(tt('changes.added', { count: changes.added.length, names: shortNames(changes.added, 3) }))
    }
    if (changes.removed.length > 0) {
      parts.push(tt('changes.removed', { count: changes.removed.length, names: shortNames(changes.removed, 2) }))
    }
    if (changes.organize !== undefined) {
      parts.push(tt('changes.organize', {
        created: changes.organize.created,
        moved: changes.organize.moved,
        unassigned: changes.organize.unassigned,
      }))
    }
    const summary = parts.join(' · ')
    return (
      <section className={css.changesBar} data-dsh-part="changes" data-open={changesOpen}>
        <div className={css.changesLine}>
          <button
            type="button"
            className={css.changesToggle}
            aria-expanded={changesOpen}
            aria-label={changesOpen ? tt('changes.collapse') : tt('changes.expand')}
            onClick={() => { setChangesOpen((open) => !open) }}
          >
            <CaretIcon open={changesOpen} />
          </button>
          <span className={css.changesSummary} title={summary}>{summary}</span>
          <span className={css.changesActions}>
            {changes.added.length > 0 && (
              <button type="button" className={css.changesPrimary} onClick={() => { acknowledgeChanges(true) }}>
                {tt('changes.goClassify')}
              </button>
            )}
            <button type="button" className={css.changesAck} onClick={() => { acknowledgeChanges(false) }}>
              {tt('changes.ack')}
            </button>
          </span>
        </div>
        {changesOpen && (
          <div className={css.changesDetails}>
            {changes.added.length > 0 && (
              <p className={css.changesDetailRow}>
                <span className={css.changesDetailLabel}>{tt('changes.addedList')}</span>
                <span className={css.changesDetailValue}>{changes.added.join('、')}</span>
              </p>
            )}
            {changes.removed.length > 0 && (
              <p className={css.changesDetailRow}>
                <span className={css.changesDetailLabel}>{tt('changes.removedList')}</span>
                <span className={css.changesDetailValue}>{changes.removed.join('、')}</span>
              </p>
            )}
            {changes.organize !== undefined && (
              <div className={css.changesDetailRow}>
                <span className={css.changesDetailLabel}>
                  {`${tt('changes.organizeResult')} · ${changes.organize.source === 'seed' ? tt('changes.sourceSeed') : tt('changes.sourceModel')}`}
                </span>
                <span className={css.changesDetailValue}>
                  {tt('changes.organizeDetails', {
                    created: changes.organize.created,
                    renamed: changes.organize.renamed,
                    deleted: changes.organize.deleted,
                    reordered: changes.organize.reordered,
                    moved: changes.organize.moved,
                    unassigned: changes.organize.unassigned,
                    skipped: changes.organize.skipped,
                  })}
                </span>
                {changes.organize.reply !== undefined && (
                  <span className={css.changesDetailValue}>
                    {tt('notice.aiReply', { reply: changes.organize.reply })}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className={css.pane} data-dsh-skillmap-view="" data-dsh-plugin="skill-map">
      <header className={css.head} data-dsh-part="head">
        <span className={css.titleGroup}>
          <span className={css.title}>{tt('entry.label')}</span>
        </span>
        {active !== undefined && (
          <>
            <button
              type="button"
              className={css.scopePill}
              title={tt('scope.pillTitle')}
              onClick={() => { openScope('repo') }}
            >
              {tt('scope.pill', { managed: managedCount, total: map.total })}
            </button>
            <button
              type="button"
              className={css.primaryAction}
              data-active={aiOpen}
              disabled={map.total === 0}
              aria-expanded={aiOpen}
              onClick={() => { setAiOpen((open) => !open); setMenuOpen(false) }}
            >
              {classifying ? tt('workspace.classifying') : tt('ai.open')}
            </button>
          </>
        )}
        <div className={css.menuWrap} ref={menuRef}>
          <button
            type="button"
            className={css.iconButton}
            title={tt('action.more')}
            aria-label={tt('action.more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => { setMenuOpen((open) => !open) }}
          >
            <MoreIcon />
          </button>
          {menuOpen && (
            <div className={css.menu} role="menu">
              {active !== undefined && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className={css.menuItem}
                    onClick={() => { openScope('repo') }}
                  >
                    {tt('action.manageScope')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={css.menuItem}
                    onClick={() => {
                      setMenuOpen(false)
                      setExpanded(allOpen ? {} : Object.fromEntries(active.categories.map((category) => [category.id, true])))
                      setUnassignedOpen(!allOpen)
                    }}
                  >
                    {allOpen ? tt('action.collapseAll') : tt('action.expandAll')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={css.menuItem}
                    onClick={() => { setMenuOpen(false); setAdding(true) }}
                  >
                    {tt('action.newCategory')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={css.menuItem}
                    disabled={syncing}
                    title={tt('action.syncHint')}
                    onClick={() => { setMenuOpen(false); runSync() }}
                  >
                    {syncing ? tt('action.syncing') : tt('action.sync')}
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className={css.menuItem}
                onClick={() => { setMenuOpen(false); setSettingsOpen(true) }}
              >
                {tt('settings.open')}
              </button>
            </div>
          )}
        </div>
      </header>
      {active === undefined ? (
        <div className={css.firstRun} data-dsh-part="first-run">
          <p className={css.firstRunTitle}>{tt('workspace.emptyTitle')}</p>
          <p className={css.firstRunBody}>{tt('workspace.emptyBody', { count: map.total })}</p>
          <div className={css.firstRunActions}>
            <button
              type="button"
              className={css.primaryAction}
              disabled={classifying || map.total === 0}
              onClick={() => { setAiOpen((open) => !open) }}
            >
              {classifying ? tt('workspace.classifying') : tt('ai.open')}
            </button>
            <button type="button" className={css.ghostAction} onClick={createWorkspace}>
              {tt('workspace.blank')}
            </button>
          </div>
          {aiOpen && renderAiBar(() => { classify(undefined, aiDraft) })}
          <p className={css.firstRunHint}>{tt('workspace.emptyHint')}</p>
        </div>
      ) : (
        <>
          <div className={css.workspaceTabs} data-dsh-part="workspaces">
            {map.workspaces.map((workspace) => (
              <div key={workspace.id} className={css.workspaceTabWrap} data-active={workspace.id === active.id}>
                {renamingWsId === workspace.id ? (
                  <input
                    className={css.workspaceInput}
                    autoFocus
                    spellCheck={false}
                    value={wsDraft}
                    placeholder={tt('workspace.namePlaceholder')}
                    onChange={(event) => { setWsDraft(event.target.value) }}
                    onBlur={commitWorkspaceRename}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitWorkspaceRename()
                      if (event.key === 'Escape') setRenamingWsId(undefined)
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className={css.workspaceTab}
                    title={workspace.name}
                    onClick={() => { selectWorkspace(workspace.id) }}
                    onDoubleClick={() => { setRenamingWsId(workspace.id); setWsDraft(workspace.name) }}
                  >
                    {workspace.name}
                  </button>
                )}
                <button
                  type="button"
                  className={css.workspaceClose}
                  title={tt('workspace.remove')}
                  aria-label={`${tt('workspace.remove')} ${workspace.name}`}
                  onClick={() => { setPendingDeleteWs(workspace.id) }}
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={css.workspaceAdd}
              title={tt('workspace.addHint')}
              aria-label={tt('workspace.add')}
              onClick={createWorkspace}
            >
              <PlusIcon />
            </button>
          </div>
          {pendingWs !== undefined && (
            <div className={css.tabConfirm} data-dsh-part="workspace-remove-confirm">
              <span className={css.confirmText}>{tt('workspace.removeConfirm', { name: pendingWs.name })}</span>
              <button type="button" className={css.confirmDelete} onClick={() => { removeWorkspace(pendingWs.id) }}>
                {tt('action.removeConfirm')}
              </button>
              <button type="button" className={css.confirmCancel} onClick={() => { setPendingDeleteWs(undefined) }}>
                {tt('action.cancel')}
              </button>
            </div>
          )}
          <div className={css.searchRow} data-dsh-part="command-bar">
            <div className={css.searchWrap}>
              <input
                className={css.searchInput}
                type="text"
                value={query}
                spellCheck={false}
                placeholder={tt('search.placeholder')}
                onChange={(event) => { setQuery(event.target.value) }}
                onKeyDown={(event) => { if (event.key === 'Escape') setQuery('') }}
              />
              {query !== '' && (
                <button type="button" className={css.searchClear} onClick={() => { setQuery('') }}>
                  {tt('search.clear')}
                </button>
              )}
            </div>
            <button
              type="button"
              className={css.filterButton}
              data-active={scopeRuleCount > 0}
              title={tt('action.filter')}
              aria-label={tt('action.filter')}
              onClick={() => { openScope('repo') }}
            >
              <FilterIcon />
              {scopeRuleCount > 0 && <span className={css.filterBadge}>{scopeRuleCount}</span>}
            </button>
          </div>
          {scopeRuleCount > 0 && (
            <button
              type="button"
              className={css.scopeSummary}
              title={tt('scope.summaryHint')}
              onClick={() => { openScope('repo') }}
            >
              <span className={css.scopeSummaryText}>
                {tt('scope.summary', { managed: managedCount, hidden: Math.max(0, map.total - managedCount) })}
              </span>
              <span className={css.scopeSummaryArrow} aria-hidden="true">›</span>
            </button>
          )}
          {aiOpen && renderAiBar(() => { classify(active.id, aiDraft) })}
          {error !== undefined && <p className={css.error}>{error}</p>}
          {map.complete !== true && <p className={css.hint}>{tt('list.incomplete')}</p>}
          <div className={css.list} data-dsh-part="list">
            {adding && (
              <div className={css.categoryRow}>
                <span className={css.caret} aria-hidden="true"><CaretIcon open /></span>
                <input
                  className={css.nameInput}
                  autoFocus
                  spellCheck={false}
                  placeholder={tt('category.namePlaceholder')}
                  value={draft}
                  onChange={(event) => { setDraft(event.target.value) }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      const name = draft.trim() === '' ? tt('category.newName') : draft.trim()
                      mutateActive((workspace) => ({
                        ...workspace,
                        categories: [
                          ...workspace.categories,
                          { id: nextCategoryId(workspace.categories.map((entry) => entry.id)), name, skills: [] },
                        ],
                      }))
                      setDraft('')
                      setAdding(false)
                    }
                    if (event.key === 'Escape') { setDraft(''); setAdding(false) }
                  }}
                />
              </div>
            )}
            {visible?.length === 0 && !adding && (
              active.categories.length === 0 && trimmed === '' && map.total > 0 ? (
                <div className={css.blankState} data-dsh-part="blank-workspace">
                  <p className={css.status}>{tt('workspace.blankHint')}</p>
                  <div className={css.blankActions}>
                    <button
                      type="button"
                      className={css.primaryAction}
                      disabled={classifying}
                      onClick={() => { setAiOpen(true) }}
                    >
                      {classifying ? tt('workspace.classifying') : tt('ai.open')}
                    </button>
                    <button type="button" className={css.ghostAction} onClick={() => { setAdding(true) }}>
                      {tt('action.newCategory')}
                    </button>
                  </div>
                  <div className={css.scopeGuide} data-dsh-part="scope-guide">
                    <span className={css.scopeGuideTitle}>{tt('scope.guideTitle')}</span>
                    <div className={css.scopeGuideActions}>
                      <button
                        type="button"
                        className={css.chipAction}
                        onClick={() => {
                          mutateActive((workspace) => {
                            if (workspace.scope === undefined) return workspace
                            const { scope: _scope, ...rest } = workspace
                            return rest
                          })
                        }}
                      >
                        {tt('scope.guideAll')}
                      </button>
                      <button type="button" className={css.chipAction} onClick={() => { openScope('repo') }}>
                        {tt('scope.guideRepo')}
                      </button>
                      <button type="button" className={css.chipAction} onClick={() => { openScope('skill') }}>
                        {tt('scope.guideManual')}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className={css.status}>{trimmed === '' ? tt('list.empty') : tt('list.noMatch')}</p>
              )
            )}
            {visible?.map((category) => (
              <CategoryRow
                key={category.id}
                category={category}
                depth={0}
                expanded={expanded[category.id] === true}
                renaming={renamingId === category.id}
                confirming={confirmingId === category.id}
                draft={renamingId === category.id ? draft : category.name}
                over={overId === category.id}
                dragging={draggingSkill}
                describe={describe}
                summarize={summaryOf}
                originOf={originOf}
                categories={active.categories}
                query={trimmed}
                onToggle={() => { setExpanded((current) => ({ ...current, [category.id]: current[category.id] !== true })) }}
                onDraft={setDraft}
                onStartRename={() => { setRenamingId(category.id); setDraft(category.name) }}
                onCommitRename={() => {
                  const name = draft.trim()
                  if (name !== '' && name !== category.name) {
                    mutateActive((workspace) => ({
                      ...workspace,
                      categories: workspace.categories.map((entry) => entry.id === category.id ? { ...entry, name } : entry),
                    }))
                  }
                  setRenamingId(undefined)
                }}
                onAskRemove={() => { setConfirmingId(category.id) }}
                onCancelRemove={() => { setConfirmingId(undefined) }}
                onRemove={() => {
                  mutateActive((workspace) => ({ ...workspace, ...removeCategory(workspace, category.id) }))
                  setConfirmingId(undefined)
                  setNotice({ text: tt('notice.removed', { name: category.name }), kind: 'ok' })
                }}
                onCopySkill={copySkill}
                onDragSkill={setDraggingSkill}
                onPickCategory={pickCategory}
                dragHandlers={{
                  onDragStart: (event) => {
                    dragCategory.current = category.id
                    event.dataTransfer.setData('text/plain', '')
                    event.dataTransfer.effectAllowed = 'move'
                  },
                  onDragOver: (event) => { event.preventDefault(); setOverId(category.id) },
                  onDragLeave: () => { setOverId(undefined) },
                  onDrop: (event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setOverId(undefined)
                    setDraggingSkill(undefined)
                    // One drop target serves both gestures: a skill payload moves
                    // that skill here, an empty payload reorders the dragged
                    // category to this position.
                    const skill = event.dataTransfer.getData('text/plain')
                    if (skill !== '') {
                      dragCategory.current = undefined
                      moveSkillTo(skill, category.id)
                      return
                    }
                    const from = dragCategory.current
                    dragCategory.current = undefined
                    if (from !== undefined && from !== category.id) {
                      mutateActive((workspace) => ({ ...workspace, ...reorderCategories(workspace, from, category.id) }))
                    }
                  },
                  onDragEnd: () => {
                    dragCategory.current = undefined
                    setOverId(undefined)
                    setDraggingSkill(undefined)
                  },
                }}
              />
            ))}
          </div>
          <section className={css.unassigned} data-dsh-part="unassigned">
            <div
              className={css.categoryRow}
              data-unassigned="true"
              data-over={overId === UNASSIGNED}
              onDragOver={(event) => { event.preventDefault(); setOverId(UNASSIGNED) }}
              onDragLeave={() => { setOverId(undefined) }}
              onDrop={(event) => {
                event.preventDefault()
                setOverId(undefined)
                setDraggingSkill(undefined)
                const skill = event.dataTransfer.getData('text/plain')
                if (skill !== '') moveSkillTo(skill, UNASSIGNED)
              }}
            >
              <button
                type="button"
                className={css.caret}
                aria-expanded={unassignedExpanded}
                aria-label={tt('list.unassigned')}
                onClick={() => { setUnassignedOpen((open) => !open) }}
              >
                <CaretIcon open={unassignedExpanded} />
              </button>
              <button
                type="button"
                className={css.categoryName}
                data-static="true"
                onClick={() => { setUnassignedOpen((open) => !open) }}
              >
                {tt('list.unassigned')}
              </button>
              <span className={css.count}>{tt('list.count', { count: unassignedVisible.length })}</span>
              {active.changes !== undefined && active.changes.added.length > 0 && (
                <span className={css.newBadge}>{tt('changes.newCount', { count: active.changes.added.length })}</span>
              )}
            </div>
            {unassignedExpanded && (
              <div className={css.unassignedBody}>
                {unassignedVisible.map((skill) => (
                  <SkillRow
                    key={skill}
                    skill={skill}
                    description={describe(skill)}
                    summary={summaryOf(skill)}
                    origin={originOf(skill)}
                    categoryId={UNASSIGNED}
                    categories={active.categories}
                    dragging={draggingSkill === skill}
                    reveal={trimmed !== ''}
                    isNew={newSkills.has(skill)}
                    onCopy={copySkill}
                    onDragSkill={setDraggingSkill}
                    onPickCategory={pickCategory}
                  />
                ))}
                {unassignedVisible.length === 0 && trimmed !== '' && (
                  <p className={css.hint}>{tt('list.noMatch')}</p>
                )}
              </div>
            )}
          </section>
          {renderChangesBar()}
        </>
      )}
      <footer className={css.foot} data-dsh-part="footer">
        <span>{tt('footer.total', { total })}</span>
        {pendingCopy > 0 && active !== undefined && (
          <button
            type="button"
            className={css.footAction}
            title={tt('copy.pendingHint')}
            disabled={syncing}
            onClick={runSync}
          >
            {tt('copy.pending', { count: pendingCopy })}
          </button>
        )}
        {notice !== undefined && <span className={css.notice} data-kind={notice.kind}>{notice.text}</span>}
      </footer>
    </div>
  )
}
