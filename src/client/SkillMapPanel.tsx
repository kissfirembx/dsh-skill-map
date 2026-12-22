/**
 * Skill map panel: the loaded skills as the user's own categories.
 *
 * The user owns the shape of this list. Categories are renamed, created,
 * deleted and reordered in place; skills are dragged between categories (or
 * onto Unassigned). Every mutation is persisted as one whole-map save, so the
 * file on disk and the panel can never drift.
 *
 * A skill row is one click target: clicking it copies `/name`; hovering reveals
 * two quiet icon actions (move to category, open detail). The description sits
 * on one clamped line and swaps to the copy hint on hover, or while a search is
 * filtering, so the list keeps its rhythm at rest. The description is searched
 * either way, so a half remembered phrase finds the skill whose name the user
 * forgot.
 *
 * The detail sheet has two tabs: a sparse overview and the raw SKILL.md text,
 * fetched lazily through the host's `source` route so the list payload stays
 * small. Descriptions come from each skill's own SKILL.md; a translation cache
 * kept beside the map file can be selected from the overflow menu.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { SkillMapApi } from './api.ts'
import type { CopyCoverage, DescriptionTranslations, LocalizedSummaries, MapPayload, MapWorkspace, SaveRequest, ScopeRule, ScopeRuleKind, SkillOrigin, SkillSummaryEntry, WorkspaceNoticeState, WorkspaceScope } from '../core/payload.ts'
import { AUTO_LANGUAGE, SUPPORTED_LANGUAGE_IDS, languageBase } from '../core/language.ts'
import { MAX_WORKSPACES } from '../core/payload.ts'
import { countRuleHits, managedSkills, normalizeRule, ruleMatches } from '../core/scope.ts'
import type { ScopeSkill } from '../core/scope.ts'
import {
  getEffectiveLanguage,
  getLanguageVersion,
  getPreferredLanguage,
  languageLabel,
  originLabel,
  setPreferredLanguage,
  subscribeLanguage,
  tt,
} from './panel-helpers.ts'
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
  /** Per-language generated brief/detail copy. */
  localizedSummaries?: LocalizedSummaries
  /** Legacy translated descriptions by language tag. */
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

/** Language value meaning "follow the DSH UI language". */
export const AUTO_LANGUAGE_VALUE = AUTO_LANGUAGE

/** Deleted legacy constant kept as an alias for callers that still import it. */
export const SOURCE_LANGUAGE = AUTO_LANGUAGE

/** localStorage key holding the single language choice. */
export const LANGUAGE_STORAGE_KEY = 'dsh-skill-map:language'

/** localStorage key holding the workspace the panel opens on. */
export const WORKSPACE_STORAGE_KEY = 'dsh-skill-map:active-workspace'

/** The stored language choice, or follow-DSH when storage is unusable. */
export function readStoredLanguage(): string {
  return getPreferredLanguage()
}

/** Persist a language choice. */
export function storeLanguage(language: string): void {
  setPreferredLanguage(language)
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
    localizedSummaries: { ...payload.localizedSummaries },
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

/** localStorage key: the first-use copy hint was dismissed or already used. */
export const COPY_TIP_DISMISSED_KEY = 'dsh-skill-map:copy-tip-dismissed'

function readCopyTipDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(COPY_TIP_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

function storeCopyTipDismissed(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(COPY_TIP_DISMISSED_KEY, '1')
  } catch {
    // Private mode: the in-memory dismissal still holds for this session.
  }
}

/** localStorage key: expanded category ids per workspace (absent = all collapsed). */
export const EXPANDED_CATEGORIES_KEY = 'dsh-skill-map:expanded-categories'

type ExpandedStore = Record<string, string[]>

function readExpandedStore(): ExpandedStore {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(EXPANDED_CATEGORIES_KEY)
    if (raw === null) return {}
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const store: ExpandedStore = {}
    for (const [workspaceId, ids] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(ids)) continue
      const clean = Array.from(new Set(ids.filter((id): id is string => typeof id === 'string'))).slice(0, 1000)
      if (clean.length > 0) store[workspaceId] = clean
    }
    return store
  } catch {
    return {}
  }
}

function storeExpandedStore(store: ExpandedStore): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(EXPANDED_CATEGORIES_KEY, JSON.stringify(store))
  } catch {
    // Private mode: keep the in-memory expansion state for this mount.
  }
}

/* ---------- icons (stroke follows currentColor; no external assets) ---------- */

function BrandIcon(): React.JSX.Element {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 21c-3.3-3.8-6.5-7.1-6.5-10.8a6.5 6.5 0 0 1 13 0C18.5 13.9 15.3 17.2 12 21Z" />
      <path d="M9.4 9.9h5.2M9.4 12.6h3.4" />
    </svg>
  )
}

function ChevIcon({ open = true }: { open?: boolean }): React.JSX.Element {
  return (
    <svg className={open ? css.chev : `${css.chev} ${css.chevClosed}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function SearchIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </svg>
  )
}

function FilterIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </svg>
  )
}

function MoreIcon(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </svg>
  )
}

function PlusIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function CopyIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </svg>
  )
}

function CheckIcon(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12 4.5 4.5L19 7" />
    </svg>
  )
}

function CloseIcon(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

function EditIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="m13.5 8 3 3" />
    </svg>
  )
}

function RepoIcon(): React.JSX.Element {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 4.5h11a3 3 0 0 1 3 3V20H7a3 3 0 0 1-3-3V6.5a2 2 0 0 1 1-2Z" />
      <path d="M5 17.5h14" />
    </svg>
  )
}

function DocIcon(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 3.5h7.5l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5Z" />
      <path d="M14 3.5V8h4.5" />
      <path d="M8.5 12.5h7M8.5 16h5" />
    </svg>
  )
}

function TagIcon(): React.JSX.Element {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5.5v5.2a2 2 0 0 0 .6 1.4l7.1 7.1a2 2 0 0 0 2.8 0l4.2-4.2a2 2 0 0 0 0-2.8l-7.1-7.1a2 2 0 0 0-1.4-.6H5a1 1 0 0 0-1 1Z" />
      <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  )
}

function BackIcon(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

function SparkIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5 13.7 9l5.3 1.7-5.3 1.7L12 17.9l-1.7-5.5L5 10.7 10.3 9 12 3.5Z" />
      <path d="M18.5 15.5 19.3 18l2.2.8-2.2.8-.8 2.4-.8-2.4-2.2-.8 2.2-.8.8-2.5Z" />
    </svg>
  )
}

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

function sameScopeRule(a: ScopeRule, b: ScopeRule): boolean {
  return a.kind === b.kind && a.value === b.value
}

function addScopeRule(list: readonly ScopeRule[], rule: ScopeRule): ScopeRule[] {
  return list.some((entry) => sameScopeRule(entry, rule)) ? [...list] : [...list, rule]
}

function removeScopeRule(list: readonly ScopeRule[], rule: ScopeRule): ScopeRule[] {
  return list.filter((entry) => !sameScopeRule(entry, rule))
}

interface ScopePickState {
  checked: boolean
  excluded: boolean
  byRule: boolean
  manual: boolean
  excludedBy: ScopeRule[]
}

/** One skill row: click to copy, hover reveals the two quiet icon actions. */
function SkillRow({
  name,
  summary,
  description,
  categoryLabel,
  isNew,
  catMenuOpen,
  dragging,
  onCopy,
  onOpenCat,
  onOpenDetail,
  onDragStartSkill,
  onDragEndSkill,
}: {
  name: string
  summary: string
  description: string
  categoryLabel: string
  isNew: boolean
  catMenuOpen: boolean
  dragging: boolean
  onCopy: (name: string) => void
  onOpenCat: (name: string, button: HTMLElement) => void
  onOpenDetail: (name: string) => void
  onDragStartSkill: (name: string) => void
  onDragEndSkill: () => void
}): React.JSX.Element {
  const rest = summary !== '' ? summary : description
  const moveTitle = tt('skill.moveTo', { category: categoryLabel })
  return (
    <div
      className={`${css.skill}${catMenuOpen ? ` ${css.hasCatMenu}` : ''}${dragging ? ` ${css.isDragging}` : ''}`}
      data-skill={name}
      role="button"
      tabIndex={0}
      draggable
      onClick={() => { onCopy(name) }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onCopy(name)
        }
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', name)
        event.dataTransfer.effectAllowed = 'move'
        onDragStartSkill(name)
      }}
      onDragEnd={() => { onDragEndSkill() }}
    >
      <div className={css.skillMain}>
        <div className={css.skillTop}>
          <span className={css.skillName}>{name}</span>
          {isNew && <span className={css.newDot}>{tt('changes.new')}</span>}
        </div>
        <div className={css.skillDesc}>
          <span className={css.descRest}>{rest}</span>
          <span className={css.descHover}>
            {tt('skill.hoverCopy')} <code>{invocationOf(name)}</code>
          </span>
        </div>
      </div>
      <div className={css.skillActions}>
        <button
          type="button"
          className={css.rowActionBtn}
          data-open-cat={name}
          aria-label={moveTitle}
          title={moveTitle}
          aria-haspopup="menu"
          aria-expanded={catMenuOpen}
          onClick={(event) => {
            event.stopPropagation()
            onOpenCat(name, event.currentTarget)
          }}
        >
          <TagIcon />
        </button>
        <button
          type="button"
          className={css.rowActionBtn}
          data-open-skill={name}
          aria-label={tt('skill.viewDetail', { name })}
          title={tt('skill.detailHint')}
          onClick={(event) => {
            event.stopPropagation()
            onOpenDetail(name)
          }}
        >
          <DocIcon />
        </button>
      </div>
    </div>
  )
}

/**
 * The panel contents sheet: rule chips, a compact name-rule adder, and a
 * searchable skill/repo picker. Edits stay in a local draft until saved;
 * leaving with unsaved edits asks before discarding them.
 */
function ScopeView({
  workspace,
  map,
  onSave,
  onClose,
}: {
  workspace: LocalWorkspace
  map: LocalMap
  onSave: (scope: WorkspaceScope | undefined) => void
  onClose: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState<WorkspaceScope>(() => cloneScope(workspace.scope) ?? { include: [], exclude: [] })
  const [snapshot] = useState(() => JSON.stringify(cloneScope(workspace.scope) ?? { include: [], exclude: [] }))
  const [tab, setTab] = useState<'skills' | 'repos'>('skills')
  const [pickQuery, setPickQuery] = useState('')
  const [ruleMode, setRuleMode] = useState<'include' | 'exclude'>('include')
  const [ruleInput, setRuleInput] = useState('')
  const [error, setError] = useState<string | undefined>(undefined)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  const dirty = JSON.stringify(draft) !== snapshot
  const isAll = draft.include.length === 0
  const pickQueryLower = pickQuery.trim().toLowerCase()

  const scopeSkills = useMemo<ScopeSkill[]>(() => map.skills.map((name) => {
    const origin = map.origins[name]
    return {
      name,
      ...(origin?.level !== undefined && origin.level !== '' ? { level: origin.level } : {}),
      ...(origin?.project !== undefined && origin.project !== '' ? { project: origin.project } : {}),
      ...(origin?.provider !== undefined && origin.provider !== '' ? { provider: origin.provider } : {}),
      ...(origin?.repo !== undefined && origin.repo !== '' ? { repo: origin.repo } : {}),
    }
  }), [map])

  const skillByName = useMemo(
    () => new Map(scopeSkills.map((skill) => [skill.name, skill])),
    [scopeSkills],
  )
  const managedSet = useMemo(
    () => new Set(managedSkills(draft, scopeSkills).map((skill) => skill.name)),
    [draft, scopeSkills],
  )
  const newSkills = useMemo(() => new Set(workspace.changes?.added ?? []), [workspace.changes])

  const ruleDraft = useMemo(() => normalizeRule({ kind: 'name', value: ruleInput }), [ruleInput])
  const ruleHits = useMemo(() => {
    if (ruleDraft === undefined) return 0
    const hits = countRuleHits({ include: [ruleDraft], exclude: [] }, scopeSkills)
    return hits.include[0] ?? 0
  }, [ruleDraft, scopeSkills])

  const stateOf = (name: string): ScopePickState => {
    const skill = skillByName.get(name)
    const inc = skill === undefined ? [] : draft.include.filter((rule) => ruleMatches(rule, skill))
    const exc = skill === undefined ? [] : draft.exclude.filter((rule) => ruleMatches(rule, skill))
    const checked = exc.length === 0 && (isAll || inc.length > 0)
    return {
      checked,
      excluded: exc.length > 0,
      byRule: inc.some((rule) => rule.kind !== 'skill'),
      manual: inc.some((rule) => rule.kind === 'skill'),
      excludedBy: exc,
    }
  }

  const skillRows = useMemo(() => {
    const filtered = map.skills.filter((name) => {
      if (pickQueryLower === '') return true
      const repo = map.origins[name]?.repo ?? ''
      const text = `${name} ${repo} ${map.summaries[name] ?? ''} ${map.descriptions[name] ?? ''}`.toLowerCase()
      return text.includes(pickQueryLower)
    })
    return filtered.sort((a, b) => (
      Number(managedSet.has(b)) - Number(managedSet.has(a)) || a.localeCompare(b)
    ))
  }, [map, pickQueryLower, managedSet])

  const repoRows = useMemo(() => {
    const groups = new Map<string, string[]>()
    for (const name of map.skills) {
      const raw = map.origins[name]?.repo?.trim() ?? ''
      if (raw === '') continue
      const key = raw.toLowerCase()
      const list = groups.get(key)
      if (list === undefined) groups.set(key, [name])
      else list.push(name)
    }
    return [...groups.entries()]
      .map(([key, names]) => ({ key, names }))
      .filter((group) => (
        pickQueryLower === ''
        || group.key.includes(pickQueryLower)
        || group.names.some((name) => name.toLowerCase().includes(pickQueryLower))
      ))
      .sort((a, b) => b.names.length - a.names.length || a.key.localeCompare(b.key))
  }, [map, pickQueryLower])

  const requestClose = (): void => {
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (confirmDiscard) {
        setConfirmDiscard(false)
        return
      }
      if (dirty) setConfirmDiscard(true)
      else onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [confirmDiscard, dirty, onClose])

  const addNameRule = (): void => {
    const raw = ruleInput.trim()
    if (raw === '') return
    if (raw === '*' || raw === '**') {
      setError(tt('scope.nameTooBroad'))
      return
    }
    const rule = normalizeRule({ kind: 'name', value: raw })
    if (rule === undefined) {
      setError(tt('scope.invalid'))
      return
    }
    if (draft[ruleMode].some((entry) => sameScopeRule(entry, rule))) {
      setError(tt('scope.dup'))
      return
    }
    setDraft({ ...draft, [ruleMode]: [...draft[ruleMode], rule] })
    setRuleInput('')
    setError(undefined)
  }

  const toggleSkill = (name: string): void => {
    const st = stateOf(name)
    const skillRule: ScopeRule = { kind: 'skill', value: name }
    setError(undefined)
    if (!st.checked && !st.excluded) {
      setDraft({ ...draft, include: addScopeRule(draft.include, skillRule) })
      return
    }
    if (!st.checked && st.excluded) {
      const single = st.excludedBy.find((rule) => rule.kind === 'skill')
      if (single === undefined) {
        const blocker = st.excludedBy[0]
        setError(blocker === undefined
          ? tt('scope.blockedByRule')
          : tt('scope.blockedBy', { kind: scopeKindLabel(blocker.kind), value: scopeValueLabel(blocker) }))
        return
      }
      setDraft({ ...draft, exclude: removeScopeRule(draft.exclude, skillRule) })
      return
    }
    if (st.manual && !st.byRule) {
      setDraft({ ...draft, include: removeScopeRule(draft.include, skillRule) })
      return
    }
    setDraft({ ...draft, exclude: addScopeRule(draft.exclude, skillRule) })
  }

  const toggleRepo = (key: string): void => {
    const rule: ScopeRule = { kind: 'repo', value: key }
    const included = draft.include.some((entry) => entry.kind === 'repo' && entry.value === key)
    const excluded = draft.exclude.some((entry) => entry.kind === 'repo' && entry.value === key)
    setError(undefined)
    if (isAll) {
      if (excluded) setDraft({ ...draft, exclude: removeScopeRule(draft.exclude, rule) })
      else setDraft({ ...draft, include: addScopeRule(draft.include, rule) })
      return
    }
    if (included) {
      setDraft({ ...draft, include: removeScopeRule(draft.include, rule) })
      return
    }
    setDraft({
      ...draft,
      include: addScopeRule(draft.include, rule),
      exclude: removeScopeRule(draft.exclude, rule),
    })
  }

  const save = (): void => {
    if (!dirty) {
      onClose()
      return
    }
    const empty = draft.include.length === 0 && draft.exclude.length === 0
    onSave(empty ? undefined : draft)
  }

  const chip = (rule: ScopeRule, group: 'include' | 'exclude'): React.JSX.Element => (
    <span className={css.ruleChip} key={`${group}:${rule.kind}:${rule.value}`} data-rule-chip={`${group}:${rule.kind}:${rule.value}`}>
      <span className={css.rcType}>{scopeKindLabel(rule.kind)}</span>
      <span className={css.rcVal} title={scopeValueLabel(rule)}>{scopeValueLabel(rule)}</span>
      <button
        type="button"
        className={css.rcRemove}
        aria-label={`${tt('scope.removeRule')} ${scopeValueLabel(rule)}`}
        onClick={() => {
          setDraft({ ...draft, [group]: removeScopeRule(draft[group], rule) })
          setError(undefined)
        }}
      >
        <CloseIcon />
      </button>
    </span>
  )

  const onPickKey = (event: React.KeyboardEvent, action: () => void): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    action()
  }

  return (
    <>
      <div
        className={css.backdrop}
        data-dsh-view="scope"
        data-dsh-part="scope"
        onClick={(event) => { if (event.target === event.currentTarget) requestClose() }}
      >
        <section className={css.sheet} role="dialog" aria-modal="true" aria-label={tt('scope.title')}>
          <header className={css.sheetHead}>
            <button type="button" className={css.iconBtn} aria-label={tt('scope.back')} title={tt('scope.back')} onClick={requestClose}>
              <BackIcon />
            </button>
            <span className={css.sheetTitle}>{tt('scope.title')}</span>
            {dirty && <span className={css.dirtyTag} data-dsh-part="scope-dirty">{tt('scope.dirty')}</span>}
            <span className={css.sheetSpacer} />
          </header>
          <div className={css.sheetBody}>
            <div className={css.ruleGroups}>
              <div className={css.ruleGroup} data-rule-group="include">
                <div className={css.rgHead}>
                  <span className={css.rgTitle}><i className={`${css.rgDot} ${css.rgInc}`} />{tt('scope.include')}</span>
                  <span className={css.rgHint}>{tt('scope.includeHintShort')}</span>
                </div>
                <div className={css.ruleChips} title={tt('scope.includeHint')}>
                  {draft.include.length === 0
                    ? (
                        <span className={css.ruleChip} data-rule-chip="include:all:all">
                          <span className={css.rcVal}>{tt('scope.allChip')}</span>
                        </span>
                      )
                    : draft.include.map((rule) => chip(rule, 'include'))}
                </div>
              </div>
              {draft.exclude.length > 0 && (
                <div className={css.ruleGroup} data-rule-group="exclude">
                  <div className={css.rgHead}>
                    <span className={css.rgTitle}><i className={`${css.rgDot} ${css.rgExc}`} />{tt('scope.exclude')}</span>
                    <span className={css.rgHint}>{tt('scope.excludeHintShort')}</span>
                  </div>
                  <div className={css.ruleChips} title={tt('scope.excludeHint')}>
                    {draft.exclude.map((rule) => chip(rule, 'exclude'))}
                  </div>
                </div>
              )}
            </div>

            <div className={css.ruleAddRow}>
              <select
                className={css.nrMode}
                aria-label={tt('scope.mode')}
                value={ruleMode}
                onChange={(event) => { setRuleMode(event.target.value as 'include' | 'exclude'); setError(undefined) }}
              >
                <option value="include">{tt('scope.mode.include')}</option>
                <option value="exclude">{tt('scope.mode.exclude')}</option>
              </select>
              <input
                className={css.scopeInput}
                type="text"
                autoComplete="off"
                spellCheck={false}
                aria-label={tt('scope.nameRuleInput')}
                placeholder={tt('scope.namePlaceholder')}
                title={tt('scope.placeholder.name')}
                value={ruleInput}
                onChange={(event) => { setRuleInput(event.target.value); setError(undefined) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    addNameRule()
                  }
                }}
              />
              <button type="button" className={css.scopeAdd} onClick={addNameRule}>
                {ruleInput.trim() !== '' && ruleDraft !== undefined
                  ? tt('scope.addHits', { count: ruleHits })
                  : tt('scope.add')}
              </button>
            </div>
            {error !== undefined && <p className={css.fieldError} role="alert">{error}</p>}

            <div className={css.pickToolbar}>
              <div className={css.scopeTabs} role="tablist" aria-label={tt('scope.pickTab')}>
                <button
                  type="button"
                  className={css.scopeTab}
                  role="tab"
                  data-scope-tab="skills"
                  aria-selected={tab === 'skills'}
                  onClick={() => { setTab('skills') }}
                >
                  {tt('scope.tabSkills')}
                </button>
                <button
                  type="button"
                  className={css.scopeTab}
                  role="tab"
                  data-scope-tab="repos"
                  aria-selected={tab === 'repos'}
                  onClick={() => { setTab('repos') }}
                >
                  {tt('scope.tabRepos')}
                </button>
              </div>
              <label className={css.sheetSearch}>
                <SearchIcon />
                <input
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={tab === 'skills' ? tt('scope.searchSkills') : tt('scope.searchRepos')}
                  placeholder={tab === 'skills' ? tt('scope.searchSkills') : tt('scope.searchRepos')}
                  value={pickQuery}
                  onChange={(event) => { setPickQuery(event.target.value) }}
                />
              </label>
            </div>

            <div className={css.pickList}>
              {tab === 'skills'
                ? (
                    skillRows.length === 0
                      ? (
                          <div className={css.scopeEmpty}>
                            <span className={css.scopeEmptyTitle}>{tt('scope.noSkills')}</span>
                            <span className={css.scopeEmptySub}>{tt('scope.tryAnother')}</span>
                          </div>
                        )
                      : skillRows.map((name) => {
                          const st = stateOf(name)
                          const sub = map.summaries[name] ?? map.descriptions[name] ?? ''
                          return (
                            <div
                              key={name}
                              className={css.pickRow}
                              role="checkbox"
                              aria-checked={st.checked}
                              tabIndex={0}
                              data-pick-skill={name}
                              data-checked={st.checked ? 'true' : 'false'}
                              data-excluded={st.excluded ? 'true' : 'false'}
                              onClick={() => { toggleSkill(name) }}
                              onKeyDown={(event) => { onPickKey(event, () => { toggleSkill(name) }) }}
                            >
                              <span className={css.pickCheck}><CheckIcon /></span>
                              <div className={css.pickMain}>
                                <div className={css.pickName}>
                                  {name}
                                  {newSkills.has(name) && <span className={css.newDot}>{tt('changes.new')}</span>}
                                </div>
                                {sub !== '' && <div className={css.pickSub}>{sub}</div>}
                              </div>
                              {st.excluded && <span className={`${css.pickTag} ${css.pickTagExcl}`}>{tt('scope.excludedTag')}</span>}
                            </div>
                          )
                        })
                  )
                : (
                    repoRows.length === 0
                      ? (
                          <div className={css.scopeEmpty}>
                            <span className={css.scopeEmptyTitle}>{tt('scope.noRepos')}</span>
                            <span className={css.scopeEmptySub}>{tt('scope.tryAnother')}</span>
                          </div>
                        )
                      : repoRows.map((group) => {
                          const repoRule: ScopeRule = { kind: 'repo', value: group.key }
                          const excluded = draft.exclude.some((rule) => sameScopeRule(rule, repoRule))
                          const included = draft.include.some((rule) => sameScopeRule(rule, repoRule))
                          const checked = !excluded && included
                          return (
                            <div
                              key={group.key}
                              className={`${css.pickRow} ${css.pickRepo}`}
                              role="checkbox"
                              aria-checked={checked}
                              tabIndex={0}
                              data-pick-repo={group.key}
                              data-checked={checked ? 'true' : 'false'}
                              data-excluded={excluded ? 'true' : 'false'}
                              onClick={() => { toggleRepo(group.key) }}
                              onKeyDown={(event) => { onPickKey(event, () => { toggleRepo(group.key) }) }}
                            >
                              <span className={css.pickCheck}><CheckIcon /></span>
                              <span className={css.repoMark}><RepoIcon /></span>
                              <div className={css.pickMain}>
                                <div className={css.pickName}>{group.key}</div>
                                <div className={css.pickSub}>{tt('scope.skillCount', { count: group.names.length })}</div>
                              </div>
                              {excluded && <span className={`${css.pickTag} ${css.pickTagExcl}`}>{tt('scope.excludedTag')}</span>}
                            </div>
                          )
                        })
                  )}
            </div>
          </div>
          <footer className={css.sheetFoot}>
            <span className={css.preview}>
              {tt('scope.preview', { count: managedSet.size, total: map.total })}
            </span>
            <button type="button" className={css.primaryBtn} data-dsh-part="scope-save" onClick={save}>
              {dirty ? tt('scope.saveChanges') : tt('scope.done')}
            </button>
          </footer>
        </section>
      </div>

      {confirmDiscard && (
        <div
          className={css.modalBackdrop}
          data-dsh-view="scope-discard"
          onClick={(event) => { if (event.target === event.currentTarget) setConfirmDiscard(false) }}
        >
          <div className={css.modal} role="dialog" aria-modal="true" aria-label={tt('scope.discardTitle')}>
            <div className={css.modalTitle}>{tt('scope.discardTitle')}</div>
            <div className={css.modalSub}>{tt('scope.discardSub')}</div>
            <div className={css.modalActions}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setConfirmDiscard(false) }}>
                {tt('scope.discardKeep')}
              </button>
              <button type="button" className={css.dangerBtn} onClick={() => { setConfirmDiscard(false); onClose() }}>
                {tt('scope.discardConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

/** The skill map body (the host tab owns the pane around it). */
export function SkillMapPanel({ api }: SkillMapPanelProps): React.JSX.Element {
  const [map, setMap] = useState<LocalMap | undefined>(undefined)
  const [activeId, setActiveId] = useState<string | undefined>(readStoredWorkspace)
  const [error, setError] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState<Notice | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [copyTipDismissed, setCopyTipDismissed] = useState<boolean>(readCopyTipDismissed)
  const [expandedStore, setExpandedStore] = useState<ExpandedStore>(readExpandedStore)
  const [renamingId, setRenamingId] = useState<string | undefined>(undefined)
  const [confirmingId, setConfirmingId] = useState<string | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [adding, setAdding] = useState(false)
  const [quickCat, setQuickCat] = useState('')
  const [overId, setOverId] = useState<string | undefined>(undefined)
  const [draggingSkill, setDraggingSkill] = useState<string | undefined>(undefined)
  useSyncExternalStore(subscribeLanguage, getLanguageVersion, getLanguageVersion)
  const language = getEffectiveLanguage()
  const preferredLanguage = getPreferredLanguage()
  const [scopeOpen, setScopeOpen] = useState(false)
  const [languageOpen, setLanguageOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiDraft, setAiDraft] = useState('')
  const [classifying, setClassifying] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [switchOpen, setSwitchOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [catMenu, setCatMenu] = useState<string | undefined>(undefined)
  const [catPos, setCatPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 })
  const [wsModal, setWsModal] = useState<{ mode: 'new' | 'rename'; id?: string; value: string } | undefined>(undefined)
  const [pendingDeleteWs, setPendingDeleteWs] = useState<string | undefined>(undefined)
  const [changesOpen, setChangesOpen] = useState(false)
  const [detailSkill, setDetailSkill] = useState<string | undefined>(undefined)
  const [detailTab, setDetailTab] = useState<'overview' | 'source'>('overview')
  const [sourceCache, setSourceCache] = useState<Record<string, string | null>>({})
  const [sourceLoading, setSourceLoading] = useState(false)
  const loadSeq = useRef(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const paneRef = useRef<HTMLDivElement | null>(null)
  const switchPopRef = useRef<HTMLDivElement | null>(null)
  const menuPopRef = useRef<HTMLDivElement | null>(null)
  const catPopRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)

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
    setSaveState('saved')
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
    storeExpandedStore(expandedStore)
  }, [expandedStore])

  useEffect(() => {
    if (notice === undefined) return
    const timer = setTimeout(() => { setNotice(undefined) }, notice.kind === 'error' ? NOTICE_MS * 2.5 : NOTICE_MS)
    return () => { clearTimeout(timer) }
  }, [notice])

  useEffect(() => {
    if (!searchOpen) return
    const input = searchInputRef.current
    if (input !== null) {
      input.focus()
      input.select()
    }
  }, [searchOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
        setSwitchOpen(false)
        setMenuOpen(false)
        setLanguageOpen(false)
        setCatMenu(undefined)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [])

  /** Persist the whole map, debounced, keeping the panel responsive. */
  const persist = useCallback((next: LocalMap): void => {
    if (saveTimer.current !== undefined) clearTimeout(saveTimer.current)
    setSaveState('saving')
    saveTimer.current = setTimeout(() => {
      void api.save(toRequest(next))
        .then(() => { setSaveState('saved'); setNotice(undefined) })
        .catch((err: unknown) => {
          setSaveState('error')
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

  const expandedIds = new Set(active === undefined ? [] : (expandedStore[active.id] ?? []))
  const activeWorkspaceId = active?.id

  /** Flip one category or the unassigned bucket, persisting the workspace's set. */
  const setOneExpanded = useCallback((id: string, next: boolean): void => {
    if (activeWorkspaceId === undefined) return
    setExpandedStore((current) => {
      const ids = new Set(current[activeWorkspaceId] ?? [])
      if (next) ids.add(id)
      else ids.delete(id)
      return { ...current, [activeWorkspaceId]: [...ids] }
    })
  }, [activeWorkspaceId])

  /** Replace the active workspace's expanded set (expand / collapse all). */
  const setAllExpanded = useCallback((ids: string[]): void => {
    if (activeWorkspaceId === undefined) return
    setExpandedStore((current) => ({ ...current, [activeWorkspaceId]: ids }))
  }, [activeWorkspaceId])

  /** Localized copy rows for the active language, when any generated copy exists. */
  const localizedRows = useMemo((): Record<string, SkillSummaryEntry> | undefined => {
    if (map === undefined) return undefined
    const rows = map.localizedSummaries ?? {}
    const exact = Object.keys(rows).find((key) => key.toLowerCase() === language.toLowerCase())
    if (exact !== undefined) return rows[exact]
    const base = languageBase(language)
    const near = Object.keys(rows).find((key) => languageBase(key) === base)
    return near === undefined ? undefined : rows[near]
  }, [map, language])

  const isChinese = languageBase(language) === 'zh'

  /** Whether the hand-written file covers this skill. */
  const handCovered = useCallback((name: string): boolean => {
    if (map === undefined) return false
    return !map.copy.missing.includes(name)
  }, [map])

  /** The detailed description in the active language, else the source text. */
  const describe = useCallback((name: string): string | undefined => {
    if (map === undefined) return undefined
    if (isChinese && handCovered(name)) return map.descriptions[name]
    const entry = localizedRows?.[name]
    if (entry?.detail !== undefined && entry.detail !== '') return entry.detail
    const legacy = map.translations[language]?.[name]
      ?? map.translations[languageBase(language)]?.[name]
    if (legacy !== undefined && legacy !== '') return legacy
    return map.descriptions[name]
  }, [map, language, localizedRows, isChinese, handCovered])

  /** The one-sentence summary for a row in the active language. */
  const summaryOf = useCallback((name: string): string | undefined => {
    if (map === undefined) return undefined
    if (isChinese && handCovered(name)) return map.summaries[name]
    const entry = localizedRows?.[name]
    if (entry?.brief !== undefined && entry.brief !== '') return entry.brief
    return map.summaries[name]
  }, [map, localizedRows, isChinese, handCovered])

  /** Skills still lacking both copy lines in the active language. */
  const missingCopyCount = useMemo(() => {
    if (map === undefined) return 0
    return map.skills.filter((name) => {
      if (isChinese && handCovered(name)) return false
      const entry = localizedRows?.[name]
      return !(entry?.brief !== undefined && entry.brief !== '' && entry.detail !== undefined && entry.detail !== '')
    }).length
  }, [map, localizedRows, isChinese, handCovered])

  const matches = useCallback((name: string): boolean => {
    if (trimmed === '') return true
    const repo = map?.origins[name]?.repo ?? ''
    const hay = `${name} ${summaryOf(name) ?? ''} ${describe(name) ?? ''} ${repo}`.toLowerCase()
    return hay.includes(trimmed)
  }, [map, trimmed, summaryOf, describe])

  const visible = useMemo(() => {
    if (active === undefined) return []
    if (trimmed === '') return active.categories
    return active.categories
      .map((category) => ({ ...category, skills: category.skills.filter((name) => matches(name)) }))
      .filter((category) => category.skills.length > 0)
  }, [active, trimmed, matches])

  const unassignedVisible = useMemo(() => {
    if (active === undefined) return []
    if (trimmed === '') return active.unassigned
    return active.unassigned.filter((name) => matches(name))
  }, [active, trimmed, matches])
  const unassignedExpanded = trimmed !== '' ? true : expandedIds.has(UNASSIGNED)

  const managedCount = active === undefined
    ? 0
    : active.categories.reduce((sum, category) => sum + category.skills.length, 0) + active.unassigned.length
  const includeRules = active?.scope?.include ?? []
  const excludeRules = active?.scope?.exclude ?? []
  const scopeRuleCount = includeRules.length + excludeRules.length
  const newSkills = useMemo(() => new Set(active?.changes?.added ?? []), [active])

  const applyAndRefresh = useCallback((next: LocalMap, preferred?: string): Promise<void> => {
    if (saveTimer.current !== undefined) {
      clearTimeout(saveTimer.current)
      saveTimer.current = undefined
    }
    setSaveState('saving')
    return api.save(toRequest(next))
      .then(() => {
        setSaveState('saved')
        return api.list()
      })
      .then((payload) => { adopt(payload, preferred) })
      .catch((err: unknown) => {
        setSaveState('error')
        setNotice({ text: tt('save.failed', { error: err instanceof Error ? err.message : String(err) }), kind: 'error' })
      })
  }, [adopt, api])

  /** Leave the scope editor without saving the draft. */
  const closeScope = useCallback((): void => {
    setScopeOpen(false)
  }, [])

  /** Write the edited scope, then reload so scope changes show up at once. */
  const saveScope = useCallback((scope: WorkspaceScope | undefined): void => {
    setScopeOpen(false)
    if (map === undefined || active === undefined) return
    const next = updateWorkspace(map, active.id, (workspace) => {
      if (scope === undefined) {
        const { scope: _drop, ...rest } = workspace
        return rest
      }
      return {
        ...workspace,
        scope: {
          include: scope.include.map((rule) => ({ ...rule })),
          exclude: scope.exclude.map((rule) => ({ ...rule })),
        },
      }
    })
    void applyAndRefresh(next, active.id)
  }, [applyAndRefresh, active, map])

  /** Apply one change to the workspace the panel is showing and schedule a save. */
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
    setQuery('')
    setSearchOpen(false)
    setAdding(false)
    setQuickCat('')
    setRenamingId(undefined)
    setConfirmingId(undefined)
    setOverId(undefined)
    setDraggingSkill(undefined)
    setChangesOpen(false)
    setScopeOpen(false)
    setAiOpen(false)
    setAiDraft('')
    setSwitchOpen(false)
    setMenuOpen(false)
    setLanguageOpen(false)
    setCatMenu(undefined)
    setDetailSkill(undefined)
    setPendingDeleteWs(undefined)
    setWsModal(undefined)
  }, [])

  const openScope = useCallback((): void => {
    setScopeOpen(true)
    setSwitchOpen(false)
    setMenuOpen(false)
    setLanguageOpen(false)
    setAiOpen(false)
    setCatMenu(undefined)
  }, [])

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
      setOneExpanded(UNASSIGNED, true)
    }
  }, [active, mutateActive, setOneExpanded])

  const openWsModal = useCallback((mode: 'new' | 'rename', workspace?: LocalWorkspace): void => {
    setSwitchOpen(false)
    setMenuOpen(false)
    setLanguageOpen(false)
    setCatMenu(undefined)
    setWsModal({
      mode,
      ...(workspace === undefined ? {} : { id: workspace.id }),
      value: mode === 'rename' && workspace !== undefined ? workspace.name : '',
    })
  }, [])

  const confirmWsModal = useCallback((): void => {
    if (wsModal === undefined || map === undefined) return
    const name = wsModal.value.trim()
    if (name === '') return
    if (wsModal.mode === 'new') {
      if (map.workspaces.length >= MAX_WORKSPACES) {
        setNotice({ text: tt('workspace.limit', { max: MAX_WORKSPACES }), kind: 'error' })
        return
      }
      const id = nextWorkspaceId(map.workspaces.map((workspace) => workspace.id))
      const workspace = newWorkspace(id, name, map.skills)
      apply((current) => ({ ...current, workspaces: [...current.workspaces, workspace] }))
      selectWorkspace(id)
    } else if (wsModal.id !== undefined) {
      const id = wsModal.id
      apply((current) => updateWorkspace(current, id, (workspace) => ({ ...workspace, name })))
      setSwitchOpen(false)
    }
    setWsModal(undefined)
  }, [apply, map, selectWorkspace, wsModal])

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
    void api.save(toRequest(map))
      .then(() => api.auto(workspaceId, {
        ...(request === '' ? {} : { instruction: request }),
        language,
      }))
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
      .catch((err: unknown) => {
        setNotice({
          text: tt('notice.editFailed', { error: err instanceof Error ? err.message : String(err) }),
          kind: 'error',
        })
      })
      .finally(() => { setClassifying(false) })
  }, [adopt, api, classifying, map, language])

  const runSync = useCallback((): void => {
    if (syncing) return
    setSyncing(true)
    setMenuOpen(false)
    setNotice(undefined)
    void api.sync(language)
      .then(async (result) => {
        const payload = await api.list()
        adopt(payload, activeId)
        setNotice({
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
      .catch((err: unknown) => {
        setNotice({
          text: tt('notice.syncFailed', { error: err instanceof Error ? err.message : String(err) }),
          kind: 'error',
        })
      })
      .finally(() => { setSyncing(false) })
  }, [adopt, activeId, api, syncing, language])

  const dismissCopyTip = useCallback((): void => {
    setCopyTipDismissed(true)
    storeCopyTipDismissed()
  }, [])

  const copySkill = useCallback((skill: string): void => {
    dismissCopyTip()
    void copyText(invocationOf(skill)).then((ok) => {
      setNotice({
        text: ok
          ? tt('notice.copied', { name: invocationOf(skill) })
          : tt('notice.copyFailed', { name: invocationOf(skill) }),
        kind: ok ? 'ok' : 'error',
      })
    })
  }, [dismissCopyTip])

  const moveSkillTo = useCallback((skill: string, toId: string): void => {
    mutateActive((workspace) => ({ ...workspace, ...moveSkill(workspace, skill, toId) }))
  }, [mutateActive])

  const pickCategory = useCallback((skill: string, toId: string): void => {
    mutateActive((workspace) => ({ ...workspace, ...moveSkill(workspace, skill, toId) }))
    setCatMenu(undefined)
    const name = toId === UNASSIGNED
      ? tt('list.unassigned')
      : active?.categories.find((category) => category.id === toId)?.name
    if (name !== undefined && name !== '') {
      setNotice({ text: tt('notice.moved', { name }), kind: 'ok' })
    }
  }, [mutateActive, active])

  const openDetail = useCallback((name: string): void => {
    setDetailSkill(name)
    setDetailTab('overview')
    setCatMenu(undefined)
    setSwitchOpen(false)
    setMenuOpen(false)
    setLanguageOpen(false)
  }, [])

  // Fetch the source text lazily, once per opened skill (cached afterwards).
  useEffect(() => {
    if (detailSkill === undefined) return
    if (sourceCache[detailSkill] !== undefined) {
      setSourceLoading(false)
      return
    }
    let cancelled = false
    setSourceLoading(true)
    void api.source(detailSkill)
      .then((result) => {
        if (cancelled) return
        setSourceCache((current) => ({ ...current, [detailSkill]: result.source }))
      })
      .catch(() => {
        if (cancelled) return
        setSourceCache((current) => ({ ...current, [detailSkill]: null }))
      })
      .finally(() => {
        if (!cancelled) setSourceLoading(false)
      })
    return () => { cancelled = true }
  }, [api, detailSkill, sourceCache])

  // Close popovers on outside press and Escape; detail and sheets have their own handlers.
  useEffect(() => {
    if (!switchOpen && !menuOpen && catMenu === undefined) return
    const onDown = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (
        target.closest('[data-popover]') !== null
        || target.closest('[data-open-switch]') !== null
        || target.closest('[data-open-menu]') !== null
        || target.closest('[data-open-cat]') !== null
      ) return
      setSwitchOpen(false)
      setMenuOpen(false)
      setCatMenu(undefined)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setSwitchOpen(false)
        setMenuOpen(false)
        setCatMenu(undefined)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [switchOpen, menuOpen, catMenu])

  useEffect(() => {
    if (detailSkill === undefined) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setDetailSkill(undefined)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [detailSkill])

  useEffect(() => {
    if (!languageOpen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setLanguageOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [languageOpen])

  useEffect(() => {
    if (!aiOpen) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !classifying) setAiOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [aiOpen, classifying])

  useEffect(() => {
    if (wsModal === undefined && pendingDeleteWs === undefined) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setWsModal(undefined)
        setPendingDeleteWs(undefined)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [wsModal, pendingDeleteWs])

  // Anchor the category popover to the tag button that opened it.
  useLayoutEffect(() => {
    if (catMenu === undefined) return
    const pane = paneRef.current
    const pop = catPopRef.current
    if (pane === null || pop === null) return
    const buttons = [...pane.querySelectorAll<HTMLElement>('[data-open-cat]')]
    const button = buttons.find((entry) => entry.dataset.openCat === catMenu)
    if (button === undefined) return
    const pr = pane.getBoundingClientRect()
    const br = button.getBoundingClientRect()
    const pw = 188
    let left = br.right - pr.left - pw
    left = Math.max(8, Math.min(left, pr.width - pw - 8))
    let top = br.bottom - pr.top + 6
    const ph = pop.offsetHeight || 320
    if (top + ph > pr.height - 8) top = Math.max(8, br.top - pr.top - ph - 6)
    const next = { left: Math.round(left), top: Math.round(top) }
    if (next.left !== catPos.left || next.top !== catPos.top) setCatPos(next)
  }, [catMenu, active, visible, unassignedVisible, catPos.left, catPos.top])

  if (map === undefined) {
    return (
      <div className={css.pane} data-dsh-skillmap-view="" data-dsh-plugin="skill-map">
        <p className={css.status}>{error ?? tt('list.loading')}</p>
      </div>
    )
  }

  const detailData = detailSkill === undefined ? undefined : {
    name: detailSkill,
    summary: summaryOf(detailSkill) ?? '',
    detail: describe(detailSkill) ?? '',
    origin: originLabel(map.origins[detailSkill]),
    category: active?.categories.find((category) => category.skills.includes(detailSkill))?.name,
  }
  const source = detailSkill === undefined ? undefined : sourceCache[detailSkill]

  const commitRename = (id: string): void => {
    const name = draft.trim()
    if (name !== '') {
      mutateActive((workspace) => ({
        ...workspace,
        categories: workspace.categories.map((category) => (
          category.id === id ? { ...category, name } : category
        )),
      }))
    }
    setRenamingId(undefined)
    setDraft('')
  }

  const submitQuickCat = (): void => {
    if (active === undefined) return
    const name = quickCat.trim()
    if (name === '') return
    if (active.categories.some((category) => category.name === name)) {
      setNotice({ text: tt('category.duplicate'), kind: 'error' })
      return
    }
    mutateActive((workspace) => ({
      ...workspace,
      categories: [
        ...workspace.categories,
        { id: nextCategoryId(workspace.categories.map((category) => category.id)), name, skills: [] },
      ],
    }))
    setQuickCat('')
    setAdding(false)
  }

  const closePopovers = (): void => {
    setSwitchOpen(false)
    setMenuOpen(false)
    setLanguageOpen(false)
    setCatMenu(undefined)
  }

  const openAi = (): void => {
    closePopovers()
    setAiOpen(true)
  }

  const managedOf = (workspace: LocalWorkspace): number => (
    workspace.categories.reduce((sum, category) => sum + category.skills.length, 0) + workspace.unassigned.length
  )

  const footerSummary = active === undefined
    ? ''
    : scopeRuleCount === 0
      ? tt('footer.summaryAll', { total: map.total })
      : tt('footer.summaryRules', {
        managed: managedCount,
        total: map.total,
        include: includeRules.length,
        exclude: excludeRules.length === 0 ? '' : tt('footer.excludeCount', { count: excludeRules.length }),
      })

  const changeParts: string[] = []
  if (active?.changes !== undefined) {
    if (active.changes.added.length > 0) {
      changeParts.push(tt('changes.addedShort', { count: active.changes.added.length }))
    }
    if (active.changes.removed.length > 0) {
      changeParts.push(tt('changes.removedShort', { count: active.changes.removed.length }))
    }
  }
  if (active?.changes?.organize !== undefined) {
    changeParts.push(tt('changes.organizeShort'))
  }
  const showChanges = active?.changes !== undefined && changeParts.length > 0
  const organize = active?.changes?.organize

  const renderHeader = (): React.JSX.Element => (
    <header className={css.titlebar}>
      {active === undefined
        ? <span className={css.panelTitleStatic}>{tt('entry.label')}</span>
        : (
            <button
              type="button"
              className={css.panelSwitch}
              data-open-switch=""
              aria-haspopup="menu"
              aria-expanded={switchOpen}
              onClick={() => {
                setSwitchOpen((open) => !open)
                setMenuOpen(false)
                setCatMenu(undefined)
              }}
            >
              <span className={css.panelName}>{active.name}</span>
              <ChevIcon />
            </button>
          )}
      {active !== undefined && (
        <div className={css.titleRight}>
          <button
            type="button"
            className={`${css.iconBtn}${searchOpen ? ` ${css.iconBtnActive}` : ''}`}
            data-dsh-part="search"
            aria-label={tt('search.open')}
            aria-expanded={searchOpen}
            title={tt('search.openTitle')}
            onClick={() => {
              if (searchOpen) {
                setSearchOpen(false)
                setQuery('')
              } else {
                setSearchOpen(true)
                closePopovers()
              }
            }}
          >
            <SearchIcon />
          </button>
          <button
            type="button"
            className={`${css.iconBtn} ${css.filterBtn}`}
            data-dsh-part="filter"
            title={scopeRuleCount > 0 ? tt('action.filterWithCount', { count: scopeRuleCount }) : tt('action.filter')}
            aria-label={scopeRuleCount > 0 ? tt('action.filterWithCount', { count: scopeRuleCount }) : tt('action.filter')}
            onClick={openScope}
          >
            <FilterIcon />
            {scopeRuleCount > 0 && <span className={css.filterBadge}>{scopeRuleCount}</span>}
          </button>
          <button
            type="button"
            className={css.iconBtn}
            data-open-menu=""
            data-dsh-part="menu"
            aria-label={tt('action.more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => {
              setMenuOpen((open) => !open)
              setSwitchOpen(false)
              setCatMenu(undefined)
            }}
          >
            <MoreIcon />
          </button>
        </div>
      )}
    </header>
  )

  if (active === undefined) {
    return (
      <div className={css.pane} ref={paneRef} data-dsh-skillmap-view="" data-dsh-plugin="skill-map">
        {renderHeader()}
        <main className={css.content}>
          {error !== undefined && <p className={css.fieldError}>{error}</p>}
          <div className={css.onboarding} data-dsh-part="blank-workspace">
            <span className={css.obIcon}><BrandIcon /></span>
            <div className={css.obTitle}>{tt('workspace.emptyTitle')}</div>
            <p className={css.obBody}>{tt('workspace.emptyBody', { count: map.total })}</p>
            <div className={css.obActions}>
              <button
                type="button"
                className={css.primaryBtn}
                disabled={classifying}
                onClick={() => { classify(undefined, '') }}
              >
                {classifying ? tt('workspace.classifying') : tt('workspace.aiFirst')}
              </button>
              <button type="button" className={css.secondaryBtn} onClick={() => { openWsModal('new') }}>
                {tt('workspace.blank')}
              </button>
            </div>
          </div>
        </main>
        {wsModal !== undefined && (
          <div className={css.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="wsModalTitle">
            <div className={css.modal}>
              <div className={css.modalTitle} id="wsModalTitle">{tt('workspace.newTitle')}</div>
              <div className={css.modalSub}>{tt('workspace.newSub')}</div>
              <input
                className={css.modalInput}
                type="text"
                maxLength={40}
                autoFocus
                spellCheck={false}
                value={wsModal.value}
                placeholder={tt('workspace.newPlaceholder')}
                onChange={(event) => { setWsModal({ ...wsModal, value: event.target.value }) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') confirmWsModal()
                }}
              />
              <div className={css.modalActions}>
                <button type="button" className={css.secondaryBtn} onClick={() => { setWsModal(undefined) }}>{tt('action.cancel')}</button>
                <button type="button" className={css.primaryBtn} disabled={wsModal.value.trim() === ''} onClick={confirmWsModal}>{tt('workspace.newConfirm')}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={css.pane} ref={paneRef} data-dsh-skillmap-view="" data-dsh-plugin="skill-map">
      {renderHeader()}

      {searchOpen && (
        <div className={css.searchRow} data-dsh-part="search-row">
          <label className={css.searchBox}>
            <SearchIcon />
            <input
              ref={searchInputRef}
              type="search"
              autoComplete="off"
              spellCheck={false}
              placeholder={tt('search.placeholder')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setCatMenu(undefined)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearchOpen(false)
                  setQuery('')
                }
              }}
            />
          </label>
          <button
            type="button"
            className={css.searchCancel}
            onClick={() => {
              setSearchOpen(false)
              setQuery('')
            }}
          >
            {tt('search.cancel')}
          </button>
        </div>
      )}

      <div className={css.listbar} data-dsh-part="listbar">
        <span className={css.listbarTitle}>{tt('skill.category')}</span>
        <span className={css.catTotal}>{active.categories.length}</span>
        <span className={css.spacer} />
        <button
          type="button"
          className={css.quickCatBtn}
          data-dsh-part="new-category"
          title={tt('action.newCategory')}
          onClick={() => {
            setAdding(true)
            setQuickCat('')
            setQuery('')
          }}
        >
          <PlusIcon />
          <span>{tt('action.newCategory')}</span>
        </button>
        <button
          type="button"
          className={css.organizeBtn}
          title={tt('organize.openTitle')}
          onClick={openAi}
        >
          <SparkIcon />
          <span>{tt('ai.open')}</span>
        </button>
      </div>

      {!copyTipDismissed && map.total > 0 && (
        <div className={css.copyTip} data-dsh-part="copy-tip">
          <CopyIcon />
          <span className={css.ctText}>{tt('copyTip.prefix')} <code>{tt('copyTip.code')}</code></span>
          <button type="button" className={css.ctClose} aria-label={tt('copyTip.dismiss')} title={tt('copyTip.close')} onClick={dismissCopyTip}>
            <CloseIcon />
          </button>
        </div>
      )}

      {missingCopyCount > 0 && (
        <div className={css.copyMissing} data-dsh-part="copy-missing">
          <span className={css.cmText}>{tt('copy.missingLanguage', { count: missingCopyCount })}</span>
          <button type="button" className={css.cmBtn} disabled={syncing} onClick={runSync}>
            {syncing ? tt('copy.filling') : tt('copy.fill')}
          </button>
        </div>
      )}

      <main
        className={css.content}
        data-dsh-part="list"
        onScroll={() => { if (catMenu !== undefined) setCatMenu(undefined) }}
      >
        {error !== undefined && <p className={css.fieldError}>{error}</p>}
        {map.complete !== true && <p className={css.fieldHint}>{tt('list.incomplete')}</p>}

        {adding && (
          <div className={css.quickCatRow}>
            <input
              autoFocus
              maxLength={40}
              autoComplete="off"
              spellCheck={false}
              placeholder={tt('category.namePlaceholder')}
              value={quickCat}
              onChange={(event) => { setQuickCat(event.target.value) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitQuickCat()
                if (event.key === 'Escape') { setQuickCat(''); setAdding(false) }
              }}
            />
            <button type="button" className={css.quickCatSubmit} onClick={submitQuickCat}>{tt('scope.add')}</button>
            <button type="button" className={css.iconBtnSm} aria-label={tt('action.cancel')} onClick={() => { setQuickCat(''); setAdding(false) }}>
              <CloseIcon />
            </button>
          </div>
        )}

        {trimmed !== '' && (
          <div className={css.flatHead}>
            <span className={css.flatTitle}>{tt('list.searchTitle')}</span>
            <span className={css.flatSub}>{tt('list.searchCount', { count: visible.reduce((sum, category) => sum + category.skills.length, 0) + unassignedVisible.length })}</span>
          </div>
        )}

        {visible.length === 0 && unassignedVisible.length === 0 && !adding && (
          <div className={css.empty}>
            <span className={css.emIcon}><SearchIcon /></span>
            <span className={css.emTitle}>{trimmed === '' ? tt('list.blankTitle') : tt('list.noneTitle')}</span>
            <span className={css.emSub}>{trimmed === '' ? tt('list.blankSub') : tt('list.noneSub')}</span>
          </div>
        )}

        {active.categories.length === 0 && trimmed === '' && unassignedVisible.length > 0 && !adding && (
          <div className={css.blankHint} data-dsh-part="blank-workspace">
            <p>{tt('workspace.blankHint')}</p>
            <div className={css.blankActions}>
              <button type="button" className={css.primaryBtn} disabled={classifying} onClick={openAi}>
                {classifying ? tt('workspace.classifying') : tt('ai.open')}
              </button>
              <button type="button" className={css.ghostBtn} onClick={() => { setAdding(true); setQuickCat('') }}>
                {tt('action.newCategory')}
              </button>
            </div>
          </div>
        )}

        {visible.map((category) => {
          const open = trimmed !== '' ? true : expandedIds.has(category.id)
          const renaming = renamingId === category.id
          const confirming = confirmingId === category.id
          return (
            <section
              key={category.id}
              className={`${css.cat}${!open ? ` ${css.isCollapsed}` : ''}${overId === category.id ? ` ${css.dropTarget}` : ''}`}
              data-cat={category.id}
              onDragOver={(event) => {
                if (draggingSkill === undefined) return
                event.preventDefault()
                setOverId(category.id)
              }}
              onDragLeave={() => { if (overId === category.id) setOverId(undefined) }}
              onDrop={(event) => {
                event.preventDefault()
                setOverId(undefined)
                setDraggingSkill(undefined)
                const skill = event.dataTransfer.getData('text/plain')
                if (skill !== '') moveSkillTo(skill, category.id)
              }}
            >
              <div className={css.catHead}>
                {renaming
                  ? (
                      <>
                        <input
                          className={css.catRenameInput}
                          autoFocus
                          maxLength={40}
                          spellCheck={false}
                          value={draft}
                          onChange={(event) => { setDraft(event.target.value) }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') commitRename(category.id)
                            if (event.key === 'Escape') { setRenamingId(undefined); setDraft('') }
                          }}
                        />
                        <button type="button" className={css.iconBtnSm} aria-label={tt('action.saveName')} title={tt('action.saveName')} onClick={() => { commitRename(category.id) }}>
                          <CheckIcon />
                        </button>
                        <button type="button" className={css.iconBtnSm} aria-label={tt('action.cancel')} title={tt('action.cancel')} onClick={() => { setRenamingId(undefined); setDraft('') }}>
                          <CloseIcon />
                        </button>
                      </>
                    )
                  : confirming
                    ? (
                        <div className={css.catConfirm}>
                          <span className={css.catConfirmText}>{tt('category.deleteConfirm', { name: category.name })}</span>
                          <button
                            type="button"
                            className={css.dangerGhost}
                            onClick={() => {
                              mutateActive((workspace) => ({ ...workspace, ...removeCategory(workspace, category.id) }))
                              setConfirmingId(undefined)
                              setNotice({ text: tt('notice.removed', { name: category.name }), kind: 'ok' })
                            }}
                          >
                            {tt('action.removeConfirm')}
                          </button>
                          <button type="button" className={css.ghostBtn} onClick={() => { setConfirmingId(undefined) }}>
                            {tt('action.cancel')}
                          </button>
                        </div>
                      )
                    : (
                        <>
                          <button
                            type="button"
                            className={css.catToggle}
                            data-toggle-cat={category.id}
                            aria-expanded={open}
                            onClick={() => { setOneExpanded(category.id, !open) }}
                          >
                            <ChevIcon open={open} />
                            <span>{category.name}</span>
                            <span className={css.catCount}>{category.skills.length}</span>
                          </button>
                          <div className={css.catActions}>
                            <button
                              type="button"
                              className={css.iconBtnSm}
                              data-rename-cat={category.id}
                              aria-label={`${tt('action.rename')} ${category.name}`}
                              title={tt('action.rename')}
                              onClick={() => {
                                setRenamingId(category.id)
                                setDraft(category.name)
                                setConfirmingId(undefined)
                              }}
                            >
                              <EditIcon />
                            </button>
                            <button
                              type="button"
                              className={css.iconBtnSm}
                              data-delete-cat={category.id}
                              aria-label={`${tt('action.removeHint')} ${category.name}`}
                              title={tt('action.removeHint')}
                              onClick={() => { setConfirmingId(category.id) }}
                            >
                              <CloseIcon />
                            </button>
                          </div>
                        </>
                      )}
              </div>
              {open && (
                <div className={css.skills}>
                  {category.skills.map((name) => (
                    <SkillRow
                      key={name}
                      name={name}
                      summary={summaryOf(name) ?? ''}
                      description={describe(name) ?? ''}
                      categoryLabel={category.name}
                      isNew={newSkills.has(name)}
                      catMenuOpen={catMenu === name}
                      dragging={draggingSkill === name}
                      onCopy={copySkill}
                      onOpenCat={(skill) => { setCatMenu((current) => (current === skill ? undefined : skill)) }}
                      onOpenDetail={openDetail}
                      onDragStartSkill={setDraggingSkill}
                      onDragEndSkill={() => { setDraggingSkill(undefined); setOverId(undefined) }}
                    />
                  ))}
                </div>
              )}
            </section>
          )
        })}

        {unassignedVisible.length > 0 && (
          <section
            id="unassignedSection"
            className={`${css.cat} ${css.unassignedGroup}${overId === UNASSIGNED ? ` ${css.dropTarget}` : ''}`}
            data-cat={UNASSIGNED}
            data-dsh-part="unassigned"
            onDragOver={(event) => {
              if (draggingSkill === undefined) return
              event.preventDefault()
              setOverId(UNASSIGNED)
            }}
            onDragLeave={() => { if (overId === UNASSIGNED) setOverId(undefined) }}
            onDrop={(event) => {
              event.preventDefault()
              setOverId(undefined)
              setDraggingSkill(undefined)
              const skill = event.dataTransfer.getData('text/plain')
              if (skill !== '') moveSkillTo(skill, UNASSIGNED)
            }}
          >
            <div className={css.catHead}>
              <button
                type="button"
                className={css.catToggle}
                data-toggle-cat={UNASSIGNED}
                aria-expanded={unassignedExpanded}
                onClick={() => { setOneExpanded(UNASSIGNED, !unassignedExpanded) }}
              >
                <ChevIcon open={unassignedExpanded} />
                <span>{tt('list.unassigned')}</span>
                <span className={css.catCount}>{unassignedVisible.length}</span>
                {unassignedVisible.filter((name) => newSkills.has(name)).length > 0 && (
                  <span className={css.newDot}>{tt('changes.newCount', { count: unassignedVisible.filter((name) => newSkills.has(name)).length })}</span>
                )}
              </button>
            </div>
            {(trimmed !== '' ? true : unassignedExpanded) && (
              <div className={css.skills}>
                {unassignedVisible.map((name) => (
                  <SkillRow
                    key={name}
                    name={name}
                    summary={summaryOf(name) ?? ''}
                    description={describe(name) ?? ''}
                    categoryLabel={tt('list.unassigned')}
                    isNew={newSkills.has(name)}
                    catMenuOpen={catMenu === name}
                    dragging={draggingSkill === name}
                    onCopy={copySkill}
                    onOpenCat={(skill) => { setCatMenu((current) => (current === skill ? undefined : skill)) }}
                    onOpenDetail={openDetail}
                    onDragStartSkill={setDraggingSkill}
                    onDragEndSkill={() => { setDraggingSkill(undefined); setOverId(undefined) }}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {showChanges && (
        <div className={css.changeBar} data-dsh-part="changes" data-open={changesOpen}>
          <div className={css.changeMain}>
            <span className={css.changeDot} />
            <span className={css.changeText}>{changeParts.join(' · ')}</span>
            <button type="button" className={css.changeLink} onClick={() => { setChangesOpen((open) => !open) }}>
              {changesOpen ? tt('changes.collapse') : tt('changes.expand')}
            </button>
            <button type="button" className={`${css.changeLink} ${css.changePrimary}`} onClick={() => { acknowledgeChanges(false) }}>
              {tt('changes.ack')}
            </button>
          </div>
          {changesOpen && (
            <div className={css.changeDetail}>
              {active.changes !== undefined && active.changes.added.length > 0 && (
                <div>{tt('changes.addedList')}：{active.changes.added.join('、')}</div>
              )}
              {active.changes !== undefined && active.changes.removed.length > 0 && (
                <div>{tt('changes.removedList')}：{active.changes.removed.join('、')}</div>
              )}
              {organize !== undefined && (
                <div>
                  {tt('changes.organizeDetails', {
                    created: organize.created,
                    renamed: organize.renamed,
                    deleted: organize.deleted,
                    reordered: organize.reordered,
                    moved: organize.moved,
                    unassigned: organize.unassigned,
                    skipped: organize.skipped,
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <footer className={css.foot}>
        <span>{footerSummary}</span>
        <span className={css.spacer} />
        <span className={css.sync} data-state={saveState}>
          <i className={css.syncDot} />
          {saveState === 'saving' ? tt('footer.saving') : saveState === 'error' ? tt('footer.saveFailed') : tt('footer.saved')}
        </span>
      </footer>

      {switchOpen && (
        <div className={css.popover} ref={switchPopRef} data-popover="switch" role="menu" aria-label={tt('workspace.switchTitle')}>
          <div className={css.popLabel}>{tt('workspace.switchTitle')}</div>
          {map.workspaces.map((workspace) => {
            const current = workspace.id === active.id
            return (
              <div className={css.wsRow} key={workspace.id}>
                <button
                  type="button"
                  className={`${css.popItem} ${css.wsMain}`}
                  data-ws={workspace.id}
                  role="menuitem"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => { selectWorkspace(workspace.id) }}
                >
                  <span className={css.wsLabel}>{workspace.name}</span>
                  {current
                    ? <span className={css.popCheck}><CheckIcon /></span>
                    : <span className={css.popMeta}>{managedOf(workspace)}</span>}
                </button>
                <button
                  type="button"
                  className={css.wsEdit}
                  data-rename-ws={workspace.id}
                  aria-label={tt('workspace.renameLabel', { name: workspace.name })}
                  title={tt('action.rename')}
                  onClick={() => { openWsModal('rename', workspace) }}
                >
                  <EditIcon />
                </button>
              </div>
            )
          })}
          <div className={css.popSep} />
          <button type="button" className={css.popItem} data-dsh-part="new-panel" onClick={() => { openWsModal('new') }}>
            <PlusIcon />
            {tt('workspace.add')}
          </button>
        </div>
      )}

      {menuOpen && (
        <div className={`${css.popover} ${css.popoverRight}`} ref={menuPopRef} data-popover="menu" role="menu" aria-label={tt('action.more')}>
          <button
            type="button"
            className={css.popItem}
            data-menu="expand"
            onClick={() => {
              setAllExpanded([UNASSIGNED, ...active.categories.map((category) => category.id)])
              setMenuOpen(false)
            }}
          >
            {tt('action.expandAll')}
          </button>
          <button
            type="button"
            className={css.popItem}
            data-menu="collapse"
            onClick={() => {
              setAllExpanded([])
              setMenuOpen(false)
            }}
          >
            {tt('action.collapseAll')}
          </button>
          <div className={css.popSep} />
          <button
            type="button"
            className={css.popItem}
            data-menu="sync"
            disabled={syncing}
            onClick={runSync}
          >
            {syncing ? tt('action.syncing') : tt('action.sync')}
          </button>
          <div className={css.popSep} />
          <button
            type="button"
            className={css.popItem}
            data-menu="language"
            onClick={() => {
              setMenuOpen(false)
              setLanguageOpen(true)
            }}
          >
            {tt('language.label')}
            <span className={css.popMeta}>
              {preferredLanguage === AUTO_LANGUAGE ? tt('language.auto') : languageLabel(preferredLanguage)}
            </span>
          </button>
          <div className={css.popSep} />
          <button
            type="button"
            className={`${css.popItem} ${css.popDanger}`}
            data-menu="deletePanel"
            onClick={() => {
              setMenuOpen(false)
              if (map.workspaces.length <= 1) {
                setNotice({ text: tt('workspace.keepOne'), kind: 'error' })
                return
              }
              setPendingDeleteWs(active.id)
            }}
          >
            {tt('menu.deletePanel')}
          </button>
        </div>
      )}

      {catMenu !== undefined && (
        <div
          className={`${css.popover} ${css.catPop}`}
          ref={catPopRef}
          data-popover="cat"
          role="menu"
          aria-label={tt('skill.moveTo', { category: '' })}
          style={{ left: catPos.left, top: catPos.top }}
        >
          <div className={css.popLabel}>{tt('skill.moveMenu')}</div>
          <div className={css.catMenuList}>
            {active.categories.map((category) => {
              const checked = category.skills.includes(catMenu)
              return (
                <button
                  key={category.id}
                  type="button"
                  className={`${css.popItem} ${css.catPickItem}`}
                  role="menuitemradio"
                  aria-checked={checked}
                  data-pick-cat={category.id}
                  onClick={() => { pickCategory(catMenu, category.id) }}
                >
                  <span className={css.cpName}>{category.name}</span>
                  {checked && <span className={css.popCheck}><CheckIcon /></span>}
                </button>
              )
            })}
            {active.categories.length > 0 && <div className={css.popSep} />}
            {(() => {
              const checked = active.unassigned.includes(catMenu)
              return (
                <button
                  type="button"
                  className={`${css.popItem} ${css.catPickItem}`}
                  role="menuitemradio"
                  aria-checked={checked}
                  data-pick-cat=""
                  onClick={() => { pickCategory(catMenu, UNASSIGNED) }}
                >
                  <span className={css.cpName}>{tt('list.unassigned')}</span>
                  {checked && <span className={css.popCheck}><CheckIcon /></span>}
                </button>
              )
            })()}
          </div>
        </div>
      )}

      {languageOpen && (
        <div
          className={css.backdrop}
          data-dsh-view="language"
          onClick={(event) => { if (event.target === event.currentTarget) setLanguageOpen(false) }}
        >
          <section className={css.sheet} role="dialog" aria-modal="true" aria-label={tt('language.label')}>
            <header className={css.sheetHead}>
              <button type="button" className={css.iconBtn} aria-label={tt('scope.back')} title={tt('scope.back')} onClick={() => { setLanguageOpen(false) }}>
                <BackIcon />
              </button>
              <span className={css.sheetTitle}>{tt('language.label')}</span>
            </header>
            <div className={css.sheetBody}>
              <p className={css.langHint}>{tt('language.sub')}</p>
              <div className={css.langList} role="radiogroup" aria-label={tt('language.label')}>
                {[AUTO_LANGUAGE, ...SUPPORTED_LANGUAGE_IDS].map((tag) => {
                  const selected = preferredLanguage === tag
                  const label = tag === AUTO_LANGUAGE ? tt('language.auto') : languageLabel(tag)
                  return (
                    <button
                      key={tag}
                      type="button"
                      className={css.langOption}
                      role="radio"
                      aria-checked={selected}
                      data-language-option={tag}
                      onClick={() => {
                        setPreferredLanguage(tag)
                        setLanguageOpen(false)
                      }}
                    >
                      <span className={css.langName}>{label}</span>
                      {selected && <span className={css.langCheck}><CheckIcon /></span>}
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        </div>
      )}

      {scopeOpen && (
        <ScopeView
          workspace={active}
          map={map}
          onSave={saveScope}
          onClose={closeScope}
        />
      )}

      {aiOpen && (
        <div className={css.backdrop} data-dsh-view="organize" onClick={(event) => { if (event.target === event.currentTarget && !classifying) setAiOpen(false) }}>
          <section className={css.sheet} role="dialog" aria-modal="true" aria-label={tt('organize.title')}>
            <header className={css.sheetHead}>
              <button type="button" className={css.iconBtn} aria-label={tt('scope.back')} title={tt('scope.back')} onClick={() => { if (!classifying) setAiOpen(false) }}>
                <BackIcon />
              </button>
              <span className={css.sheetTitle}>{tt('organize.title')}</span>
              <span className={css.spacer} />
              <button type="button" className={css.secondaryBtn} disabled={classifying} onClick={() => { setAiOpen(false) }}>
                {tt('action.cancel')}
              </button>
            </header>
            <div className={css.organizeBody}>
              <div className={css.organizeHero}>
                <div className={css.ohTitle}>{tt('organize.heroTitle')}</div>
                <div className={css.ohSub}>{tt('organize.sub')}</div>
                <div className={css.ohScope}><i />{tt('organize.scope', { name: active.name, count: managedCount })}</div>
              </div>
              <div className={css.promptBox}>
                <textarea
                  value={aiDraft}
                  placeholder={tt('ai.placeholder')}
                  onChange={(event) => { setAiDraft(event.target.value) }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !classifying) classify(active.id, aiDraft)
                  }}
                />
                <div className={css.pbFoot}>
                  <span className={css.pbHint}>{active.categories.length === 0 ? tt('organize.hintBlank') : tt('organize.hintExisting')}</span>
                  <button
                    type="button"
                    className={css.primaryBtn}
                    disabled={classifying}
                    onClick={() => { classify(active.id, aiDraft) }}
                  >
                    {classifying ? tt('organize.running') : tt('organize.run')}
                  </button>
                </div>
              </div>
              <div className={css.suggestions}>
                {(['organize.s1', 'organize.s2', 'organize.s3'] as SkillMapKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={css.suggestion}
                    onClick={() => { setAiDraft(tt(key)) }}
                  >
                    {tt(key)}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {detailData !== undefined && (
        <div
          className={css.backdrop}
          data-dsh-view="detail"
          onClick={(event) => { if (event.target === event.currentTarget) setDetailSkill(undefined) }}
        >
          <section className={css.sheet} role="dialog" aria-modal="true" aria-label={tt('detail.tabs')}>
            <header className={`${css.sheetHead} ${css.detailHead}`}>
              <button type="button" className={css.iconBtn} aria-label={tt('scope.back')} title={tt('scope.back')} onClick={() => { setDetailSkill(undefined) }}>
                <BackIcon />
              </button>
              <span className={css.detailTitle} title={detailData.name}>{detailData.name}</span>
              <div className={css.detailTabs} role="tablist" aria-label={tt('detail.tabs')}>
                <button
                  type="button"
                  className={css.detailTab}
                  role="tab"
                  aria-selected={detailTab === 'overview'}
                  onClick={() => { setDetailTab('overview') }}
                >
                  {tt('detail.overview')}
                </button>
                <button
                  type="button"
                  className={css.detailTab}
                  role="tab"
                  aria-selected={detailTab === 'source'}
                  title={tt('detail.sourceHint')}
                  onClick={() => { setDetailTab('source') }}
                >
                  {tt('detail.source')}
                </button>
              </div>
            </header>
            <div className={`${css.sheetBody} ${css.detailBody}`}>
              {detailTab === 'overview'
                ? (
                    <div className={css.overview}>
                      {(detailData.summary !== '' || detailData.detail !== '') && (
                        <p className={css.sdLead}>{detailData.summary !== '' ? detailData.summary : detailData.detail}</p>
                      )}
                      {(detailData.origin !== undefined || detailData.category !== undefined) && (
                        <div className={css.sdMeta}>
                          {detailData.origin !== undefined && (
                            <span className={css.sdRepo}><RepoIcon />{detailData.origin}</span>
                          )}
                          <span>
                            <TagIcon />
                            {detailData.category === undefined
                              ? tt('list.unassigned')
                              : tt('detail.category', { name: detailData.category })}
                          </span>
                        </div>
                      )}
                      {detailData.detail !== '' && detailData.detail !== detailData.summary && (
                        <>
                          <div className={css.sdRule} />
                          <p className={css.sdDetail}>{detailData.detail}</p>
                        </>
                      )}
                      {detailData.summary === '' && detailData.detail === '' && (
                        <p className={css.sdEmpty}>{tt('detail.noDescription')}</p>
                      )}
                    </div>
                  )
                : (
                    <>
                      <div className={css.sourceMeta}>
                        <span className={css.sourceFile}>SKILL.md</span>
                        {source !== undefined && source !== null && source !== '' && (
                          <span className={css.sourceLines}>{tt('detail.lines', { count: source.replace(/\n$/, '').split('\n').length })}</span>
                        )}
                      </div>
                      {sourceLoading && source === undefined
                        ? <div className={css.sourceEmpty}>{tt('detail.sourceLoading')}</div>
                        : source !== undefined && source !== null && source !== ''
                          ? <pre className={css.mdSource}><code>{source}</code></pre>
                          : <div className={css.sourceEmpty}>{tt('detail.sourceEmpty')}</div>}
                    </>
                  )}
            </div>
            <footer className={`${css.sheetFoot} ${css.detailFoot}`}>
              <button type="button" className={css.primaryBtn} onClick={() => { copySkill(detailData.name) }}>
                {tt('detail.copy', { invocation: invocationOf(detailData.name) })}
              </button>
            </footer>
          </section>
        </div>
      )}

      {wsModal !== undefined && (
        <div className={css.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="wsModalTitle">
          <div className={css.modal}>
            <div className={css.modalTitle} id="wsModalTitle">
              {wsModal.mode === 'rename' ? tt('workspace.renameTitle') : tt('workspace.newTitle')}
            </div>
            <div className={css.modalSub}>
              {wsModal.mode === 'rename' ? tt('workspace.renameSub') : tt('workspace.newSub')}
            </div>
            <input
              className={css.modalInput}
              type="text"
              maxLength={40}
              autoFocus
              spellCheck={false}
              value={wsModal.value}
              placeholder={wsModal.mode === 'rename' ? tt('workspace.namePlaceholder') : tt('workspace.newPlaceholder')}
              onChange={(event) => { setWsModal({ ...wsModal, value: event.target.value }) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') confirmWsModal()
              }}
            />
            <div className={css.modalActions}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setWsModal(undefined) }}>{tt('action.cancel')}</button>
              <button type="button" className={css.primaryBtn} disabled={wsModal.value.trim() === ''} onClick={confirmWsModal}>
                {wsModal.mode === 'rename' ? tt('workspace.renameConfirm') : tt('workspace.newConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDeleteWs !== undefined && (
        <div className={css.modalBackdrop} role="dialog" aria-modal="true" aria-labelledby="deleteWsTitle">
          <div className={css.modal}>
            <div className={css.modalTitle} id="deleteWsTitle">{tt('workspace.deleteTitle')}</div>
            <div className={css.modalSub}>{tt('workspace.deleteSub')}</div>
            <div className={css.modalActions}>
              <button type="button" className={css.secondaryBtn} onClick={() => { setPendingDeleteWs(undefined) }}>{tt('action.cancel')}</button>
              <button type="button" className={css.dangerBtn} onClick={() => { removeWorkspace(pendingDeleteWs) }}>
                {tt('workspace.deleteConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={css.toast} data-show={notice !== undefined} role="status">{notice?.text ?? ''}</div>
    </div>
  )
}
