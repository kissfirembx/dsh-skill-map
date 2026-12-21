import { describe, expect, it } from 'vitest'
import type { WorkspaceScope } from '../src/core/payload.ts'
import {
  MAX_SCOPE_RULES,
  countRuleHits,
  hasScopeRules,
  isSkillInScope,
  managedSkills,
  normalizeRule,
  readScope,
  ruleMatches,
  sanitizeScope,
  type ScopeSkill,
} from '../src/core/scope.ts'

function skill(name: string, extra: Partial<ScopeSkill> = {}): ScopeSkill {
  return { name, ...extra }
}

describe('normalizeRule', () => {
  it('normalises repo rules: URLs, .git suffix and case are folded', () => {
    expect(normalizeRule({ kind: 'repo', value: ' https://github.com/Org/Repo.git ' })).toEqual({ kind: 'repo', value: 'org/repo' })
    expect(normalizeRule({ kind: 'repo', value: 'Owner/Name' })).toEqual({ kind: 'repo', value: 'owner/name' })
  })

  it('rejects malformed repo values', () => {
    expect(normalizeRule({ kind: 'repo', value: 'not-a-repo' })).toBeUndefined()
    expect(normalizeRule({ kind: 'repo', value: 'a/b/c' })).toBeUndefined()
    expect(normalizeRule({ kind: 'repo', value: ' ' })).toBeUndefined()
  })

  it('canonicalises source rules', () => {
    expect(normalizeRule({ kind: 'source', value: 'Bundled' })).toEqual({ kind: 'source', value: 'bundled' })
    expect(normalizeRule({ kind: 'source', value: 'Project:MyApp' })).toEqual({ kind: 'source', value: 'project:myapp' })
    expect(normalizeRule({ kind: 'source', value: 'custom:my dir' })).toEqual({ kind: 'source', value: 'custom:my dir' })
    expect(normalizeRule({ kind: 'source', value: 'provider:Acme' })).toEqual({ kind: 'source', value: 'provider:acme' })
  })

  it('rejects malformed source rules', () => {
    expect(normalizeRule({ kind: 'source', value: 'project:' })).toBeUndefined()
    expect(normalizeRule({ kind: 'source', value: 'bundled:extra' })).toBeUndefined()
    expect(normalizeRule({ kind: 'source', value: 'unknown' })).toBeUndefined()
    expect(normalizeRule({ kind: 'source', value: 'provider' })).toBeUndefined()
    expect(normalizeRule({ kind: 'source', value: 'provider:' })).toBeUndefined()
  })

  it('keeps name rules with wildcards and enforces the length bound', () => {
    expect(normalizeRule({ kind: 'name', value: ' dbs-* ' })).toEqual({ kind: 'name', value: 'dbs-*' })
    expect(normalizeRule({ kind: 'name', value: 'x'.repeat(101) })).toBeUndefined()
    expect(normalizeRule({ kind: 'name', value: '   ' })).toBeUndefined()
  })

  it('validates exact skill rules against the inventory name pattern', () => {
    expect(normalizeRule({ kind: 'skill', value: 'dbs-goal' })).toEqual({ kind: 'skill', value: 'dbs-goal' })
    expect(normalizeRule({ kind: 'skill', value: 'Bad Name' })).toBeUndefined()
  })

  it('rejects unknown kinds and malformed shapes', () => {
    expect(normalizeRule({ kind: 'tag', value: 'x' })).toBeUndefined()
    expect(normalizeRule({ kind: 'repo' })).toBeUndefined()
    expect(normalizeRule('repo:owner/name')).toBeUndefined()
    expect(normalizeRule(null)).toBeUndefined()
  })
})

describe('readScope (lenient)', () => {
  it('drops malformed and duplicate rules while keeping the valid ones', () => {
    const scope = readScope({
      include: [
        { kind: 'repo', value: 'Org/Repo' },
        { kind: 'repo', value: 'org/repo' },
        { kind: 'name', value: 'dbs-*' },
        { kind: 'repo', value: 'bad' },
      ],
      exclude: [
        { kind: 'skill', value: 'dbs-goal' },
        'not an object',
      ],
    })
    expect(scope).toEqual({
      include: [
        { kind: 'repo', value: 'org/repo' },
        { kind: 'name', value: 'dbs-*' },
      ],
      exclude: [{ kind: 'skill', value: 'dbs-goal' }],
    })
  })

  it('returns undefined when nothing usable survives or the value is not an object', () => {
    expect(readScope(undefined)).toBeUndefined()
    expect(readScope('nope')).toBeUndefined()
    expect(readScope([])).toBeUndefined()
    expect(readScope({ include: [{ kind: 'bad', value: 'x' }], exclude: [] })).toBeUndefined()
    expect(readScope({ include: [], exclude: [] })).toBeUndefined()
  })
})

describe('sanitizeScope (strict)', () => {
  it('accepts empty lists and normalises rules', () => {
    expect(sanitizeScope({ include: [], exclude: [] })).toEqual({ include: [], exclude: [] })
    expect(sanitizeScope({
      include: [{ kind: 'repo', value: 'Org/Repo' }],
      exclude: [{ kind: 'name', value: 'tmp-*' }],
    })).toEqual({
      include: [{ kind: 'repo', value: 'org/repo' }],
      exclude: [{ kind: 'name', value: 'tmp-*' }],
    })
  })

  it('rejects malformed shapes, invalid rules and duplicate rules', () => {
    expect(sanitizeScope(undefined)).toBeUndefined()
    expect(sanitizeScope(null)).toBeUndefined()
    expect(sanitizeScope({ include: [] })).toBeUndefined()
    expect(sanitizeScope({ include: 'nope', exclude: [] })).toBeUndefined()
    expect(sanitizeScope({ include: [{ kind: 'repo', value: 'bad' }], exclude: [] })).toBeUndefined()
    expect(sanitizeScope({
      include: [{ kind: 'repo', value: 'Org/Repo' }, { kind: 'repo', value: 'org/repo' }],
      exclude: [],
    })).toBeUndefined()
  })

  it('rejects lists over the cap', () => {
    const tooMany = Array.from({ length: MAX_SCOPE_RULES + 1 }, (_, i) => ({ kind: 'name', value: `skill-${i}` }))
    expect(sanitizeScope({ include: tooMany, exclude: [] })).toBeUndefined()
  })
})

describe('ruleMatches', () => {
  it('matches repo rules against the install ledger project, case-insensitively', () => {
    const rule = { kind: 'repo' as const, value: 'dontbesilent2025/dbskill' }
    expect(ruleMatches(rule, skill('dbs-goal', { repo: 'DontBesilent2025/DBSkill' }))).toBe(true)
    expect(ruleMatches(rule, skill('other', { repo: 'someone/else' }))).toBe(false)
    expect(ruleMatches(rule, skill('local', { level: 'project-dsh' }))).toBe(false)
  })

  it('matches source groups across all supported forms', () => {
    const bundled = skill('a', { level: 'bundled' })
    const runtime = skill('b', { level: 'runtime' })
    const globalDsh = skill('c', { level: 'user-dsh' })
    const globalAgents = skill('d', { level: 'user-agents' })
    const projectAlpha = skill('e', { level: 'project-dsh', project: 'Alpha' })
    const projectBeta = skill('f', { level: 'project-agents', project: 'Beta' })
    const customDir = skill('g', { level: 'custom', project: 'my-dir' })
    const provided = skill('h', { level: 'bundled', provider: 'acme-plugin' })
    const filesystemProvided = skill('i', { level: 'project-dsh', provider: 'filesystem' })

    const match = (value: string, candidate: ScopeSkill): boolean =>
      ruleMatches({ kind: 'source', value }, candidate)

    expect(match('bundled', bundled)).toBe(true)
    expect(match('bundled', runtime)).toBe(false)
    expect(match('runtime', runtime)).toBe(true)
    expect(match('global', globalDsh)).toBe(true)
    expect(match('global', globalAgents)).toBe(true)
    expect(match('global', bundled)).toBe(false)
    expect(match('project', projectAlpha)).toBe(true)
    expect(match('project', projectBeta)).toBe(true)
    expect(match('project', customDir)).toBe(false)
    expect(match('project:alpha', projectAlpha)).toBe(true)
    expect(match('project:alpha', projectBeta)).toBe(false)
    expect(match('custom', customDir)).toBe(true)
    expect(match('custom', projectAlpha)).toBe(false)
    expect(match('custom:my-dir', customDir)).toBe(true)
    expect(match('custom:other', customDir)).toBe(false)
    expect(match('provider:acme-plugin', provided)).toBe(true)
    expect(match('provider:other', provided)).toBe(false)
    expect(match('provider:filesystem', filesystemProvided)).toBe(false)
  })

  it('matches name rules as case-insensitive globs', () => {
    const rule = { kind: 'name' as const, value: 'dbs-*' }
    expect(ruleMatches(rule, skill('dbs-goal'))).toBe(true)
    expect(ruleMatches(rule, skill('DBS-GOAL'))).toBe(true)
    expect(ruleMatches(rule, skill('my-dbs-goal'))).toBe(false)
    expect(ruleMatches({ kind: 'name', value: 'dbs' }, skill('dbs-goal'))).toBe(false)
    expect(ruleMatches({ kind: 'name', value: 'dbs' }, skill('dbs'))).toBe(true)
    expect(ruleMatches({ kind: 'name', value: '*' }, skill('anything'))).toBe(true)
  })

  it('treats regex characters in name rules literally', () => {
    expect(ruleMatches({ kind: 'name', value: 'a.b' }, skill('a.b'))).toBe(true)
    expect(ruleMatches({ kind: 'name', value: 'a.b' }, skill('axb'))).toBe(false)
    expect(ruleMatches({ kind: 'name', value: 'foo+bar' }, skill('foo+bar'))).toBe(true)
  })

  it('matches exact skill rules by name only', () => {
    const rule = { kind: 'skill' as const, value: 'dbs-goal' }
    expect(ruleMatches(rule, skill('dbs-goal', { repo: 'x/y' }))).toBe(true)
    expect(ruleMatches(rule, skill('dbs-goal-2'))).toBe(false)
  })
})

describe('isSkillInScope and combining rules', () => {
  const a = skill('dbs-goal', { repo: 'org/dbs' })
  const b = skill('dbs-content', { repo: 'org/dbs' })
  const c = skill('other', { repo: 'org/other' })
  const all = [a, b, c]

  it('treats an absent or empty scope as all skills', () => {
    expect(all.filter((entry) => isSkillInScope(undefined, entry))).toEqual(all)
    expect(all.filter((entry) => isSkillInScope({ include: [], exclude: [] }, entry))).toEqual(all)
    expect(hasScopeRules(undefined)).toBe(false)
    expect(hasScopeRules({ include: [], exclude: [] })).toBe(false)
  })

  it('narrows with include rules and lets exclude win over include', () => {
    const includeOnly: WorkspaceScope = { include: [{ kind: 'repo', value: 'org/dbs' }], exclude: [] }
    expect(managedSkills(includeOnly, all).map((entry) => entry.name)).toEqual(['dbs-goal', 'dbs-content'])

    const excluded: WorkspaceScope = {
      include: [{ kind: 'repo', value: 'org/dbs' }],
      exclude: [{ kind: 'skill', value: 'dbs-content' }],
    }
    expect(managedSkills(excluded, all).map((entry) => entry.name)).toEqual(['dbs-goal'])

    const onlyExclude: WorkspaceScope = { include: [], exclude: [{ kind: 'name', value: 'dbs-*' }] }
    expect(managedSkills(onlyExclude, all).map((entry) => entry.name)).toEqual(['other'])
  })

  it('combines several include rules with OR', () => {
    const scope: WorkspaceScope = {
      include: [
        { kind: 'repo', value: 'org/dbs' },
        { kind: 'name', value: 'oth*' },
      ],
      exclude: [],
    }
    expect(managedSkills(scope, all).map((entry) => entry.name)).toEqual(['dbs-goal', 'dbs-content', 'other'])
    expect(hasScopeRules(scope)).toBe(true)
  })

  it('counts raw rule hits before include/exclude are combined', () => {
    const scope: WorkspaceScope = {
      include: [
        { kind: 'repo', value: 'org/dbs' },
        { kind: 'name', value: 'no-match-*' },
      ],
      exclude: [{ kind: 'skill', value: 'dbs-goal' }],
    }
    expect(countRuleHits(scope, all)).toEqual({ include: [2, 0], exclude: [1] })
    expect(countRuleHits(undefined, all)).toEqual({ include: [], exclude: [] })
  })
})