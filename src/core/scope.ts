/**
 * Workspace scope: which skills a workspace manages.
 *
 * Pure logic shared by the host half and the browser half, so it must not reach
 * for node APIs. Rules are either dynamic (repo, source, name — re-evaluated
 * against the live inventory on every list) or static (skill — one exact stored
 * name). An empty include list means every skill, and an exclude rule always
 * wins over an include rule.
 */

import type { ScopeRule, ScopeRuleKind, WorkspaceScope } from './payload.ts'

/** Skill name pattern accepted from the panel. */
export const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/

/** Upper bound on rules per include/exclude list (guards a runaway client). */
export const MAX_SCOPE_RULES = 100

/** Longest accepted rule value, in characters. */
export const MAX_RULE_VALUE = 120

/** Longest accepted name-rule value, in characters. */
export const MAX_NAME_RULE = 100

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

const SOURCE_BASES: ReadonlySet<string> = new Set(['bundled', 'runtime', 'global', 'project', 'custom'])

/** One skill visible to the scope predicates. */
export interface ScopeSkill {
  name: string
  /** Source level key from the inventory (bundled, project-dsh, user-agents, …). */
  level?: string
  /** Owning project or custom-root display name. */
  project?: string
  /** Registry provider; the filesystem scan reports `filesystem`. */
  provider?: string
  /** GitHub project the skill was installed from (`owner/repo`). */
  repo?: string
}

/** Rule hit counts, in the same order as the scope's include/exclude arrays. */
export interface ScopeRuleHits {
  include: number[]
  exclude: number[]
}

interface ParsedSource {
  base: 'bundled' | 'runtime' | 'global' | 'project' | 'custom' | 'provider'
  target?: string
}

/**
 * Parse a source rule value. Accepted forms: `bundled`, `runtime`, `global`,
 * `project`, `project:<name>`, `custom`, `custom:<name>`, `provider:<name>`.
 * @param value - raw rule value.
 * @returns the parsed shape, or undefined when the value is not a source rule.
 */
function parseSourceValue(value: string): ParsedSource | undefined {
  const lower = value.toLowerCase()
  if (lower === 'bundled' || lower === 'runtime' || lower === 'global') {
    return { base: lower }
  }
  if (lower === 'project' || lower === 'custom') {
    return { base: lower }
  }
  const colon = lower.indexOf(':')
  if (colon <= 0) return undefined
  const base = lower.slice(0, colon)
  const target = value.slice(colon + 1).trim().toLowerCase()
  if (target === '') return undefined
  if (base === 'project' || base === 'custom' || base === 'provider') {
    return { base, target }
  }
  return undefined
}

/** Canonical wire form of one scope rule. */
function canonicalSource(parsed: ParsedSource): string {
  return parsed.target === undefined ? parsed.base : `${parsed.base}:${parsed.target}`
}

/**
 * Validate and normalise one scope rule from untrusted input.
 * @param value - candidate rule object.
 * @returns the canonical rule, or undefined when it is malformed.
 */
export function normalizeRule(value: unknown): ScopeRule | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.kind !== 'string' || typeof raw.value !== 'string') return undefined
  const kind = raw.kind as ScopeRuleKind
  const trimmed = raw.value.trim()
  if (trimmed === '' || trimmed.length > MAX_RULE_VALUE) return undefined

  if (kind === 'repo') {
    const normalized = trimmed
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '')
      .toLowerCase()
    if (!REPO_PATTERN.test(normalized)) return undefined
    return { kind, value: normalized }
  }
  if (kind === 'source') {
    const parsed = parseSourceValue(trimmed)
    if (parsed === undefined) return undefined
    return { kind, value: canonicalSource(parsed) }
  }
  if (kind === 'name') {
    if (trimmed.length > MAX_NAME_RULE) return undefined
    return { kind, value: trimmed }
  }
  if (kind === 'skill') {
    if (!SKILL_NAME_PATTERN.test(trimmed)) return undefined
    return { kind, value: trimmed }
  }
  return undefined
}

function ruleKey(rule: ScopeRule): string {
  return `${rule.kind}\u0000${rule.value}`
}

/**
 * Leniently parse a stored scope: malformed rules are dropped, duplicates are
 * collapsed, and a scope with no surviving rules becomes undefined (all skills).
 * @param value - raw `scope` field from the map file.
 * @returns the readable scope, or undefined when there is none.
 */
export function readScope(value: unknown): WorkspaceScope | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const include = readRuleList(raw.include)
  const exclude = readRuleList(raw.exclude)
  if (include.length === 0 && exclude.length === 0) return undefined
  return { include, exclude }
}

function readRuleList(value: unknown): ScopeRule[] {
  if (!Array.isArray(value)) return []
  const rules: ScopeRule[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (rules.length >= MAX_SCOPE_RULES) break
    const rule = normalizeRule(entry)
    if (rule === undefined) continue
    const key = ruleKey(rule)
    if (seen.has(key)) continue
    seen.add(key)
    rules.push(rule)
  }
  return rules
}

/**
 * Strictly validate a scope from a save request. Unlike `readScope`, any
 * malformed rule, duplicate or over-cap list rejects the whole scope.
 * @param value - raw `scope` field from the save body.
 * @returns the canonical scope (possibly with empty lists), or undefined when invalid.
 */
export function sanitizeScope(value: unknown): WorkspaceScope | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (!Array.isArray(raw.include) || !Array.isArray(raw.exclude)) return undefined
  if (raw.include.length > MAX_SCOPE_RULES || raw.exclude.length > MAX_SCOPE_RULES) return undefined
  const include = sanitizeRuleList(raw.include)
  const exclude = sanitizeRuleList(raw.exclude)
  if (include === undefined || exclude === undefined) return undefined
  return { include, exclude }
}

function sanitizeRuleList(value: unknown[]): ScopeRule[] | undefined {
  const rules: ScopeRule[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    const rule = normalizeRule(entry)
    if (rule === undefined) return undefined
    const key = ruleKey(rule)
    if (seen.has(key)) return undefined
    seen.add(key)
    rules.push(rule)
  }
  return rules
}

/** True when at least one rule is configured. */
export function hasScopeRules(scope: WorkspaceScope | undefined): boolean {
  return scope !== undefined && (scope.include.length > 0 || scope.exclude.length > 0)
}

function normalizeRepo(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase()
}

function globMatch(pattern: string, name: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i').test(name)
}

function matchesSource(parsed: ParsedSource, skill: ScopeSkill): boolean {
  const level = skill.level ?? ''
  const provider = skill.provider ?? ''
  if (provider !== '' && provider !== 'filesystem' && parsed.base === 'provider') {
    return parsed.target === undefined || provider.toLowerCase() === parsed.target
  }
  switch (parsed.base) {
    case 'bundled':
      return level === 'bundled'
    case 'runtime':
      return level === 'runtime'
    case 'global':
      return level.startsWith('user-')
    case 'project':
      if (!level.startsWith('project-')) return false
      return parsed.target === undefined || (skill.project ?? '').toLowerCase() === parsed.target
    case 'custom':
      if (level !== 'custom') return false
      return parsed.target === undefined || (skill.project ?? '').toLowerCase() === parsed.target
    case 'provider':
      return false
  }
}

/**
 * Test one rule against one skill.
 * @param rule - canonical scope rule.
 * @param skill - candidate skill with its origin metadata.
 * @returns whether the rule matches.
 */
export function ruleMatches(rule: ScopeRule, skill: ScopeSkill): boolean {
  switch (rule.kind) {
    case 'repo':
      return skill.repo !== undefined && skill.repo !== '' && normalizeRepo(skill.repo) === rule.value.toLowerCase()
    case 'source': {
      const parsed = parseSourceValue(rule.value)
      return parsed !== undefined && matchesSource(parsed, skill)
    }
    case 'name':
      return globMatch(rule.value, skill.name)
    case 'skill':
      return skill.name === rule.value
  }
}

/**
 * Test whether a skill belongs to a workspace's managed set.
 * @param scope - workspace scope; undefined means all skills.
 * @param skill - candidate skill.
 * @returns true when the skill is managed by the workspace.
 */
export function isSkillInScope(scope: WorkspaceScope | undefined, skill: ScopeSkill): boolean {
  if (scope === undefined) return true
  const included = scope.include.length === 0 || scope.include.some((rule) => ruleMatches(rule, skill))
  if (!included) return false
  return !scope.exclude.some((rule) => ruleMatches(rule, skill))
}

/**
 * Filter a skill list down to the workspace's managed set, preserving order.
 * @param scope - workspace scope; undefined means all skills.
 * @param skills - candidate skills.
 * @returns the managed skills.
 */
export function managedSkills<T extends ScopeSkill>(scope: WorkspaceScope | undefined, skills: readonly T[]): T[] {
  return skills.filter((skill) => isSkillInScope(scope, skill))
}

/** Count how many of the given skills each rule matches (raw hits, before combining). */
export function countRuleHits(scope: WorkspaceScope | undefined, skills: readonly ScopeSkill[]): ScopeRuleHits {
  if (scope === undefined) return { include: [], exclude: [] }
  return {
    include: scope.include.map((rule) => skills.filter((skill) => ruleMatches(rule, skill)).length),
    exclude: scope.exclude.map((rule) => skills.filter((skill) => ruleMatches(rule, skill)).length),
  }
}