/**
 * Skill copy: the one-line brief beside the name, and the plain paragraph
 * shown on hover.
 *
 * Two kinds of files live beside the map:
 *
 * - `<dshHome>/skill-map/summaries.json` is the user's own copy and is kept
 *   as the source-language fallback.
 * - `<dshHome>/skill-map/summaries.auto.<lang>.json` is what the panel's sync
 *   action generated for one language. The old single-language
 *   `summaries.auto.json` is still read as Chinese, so existing installs keep
 *   their copy.
 *
 * An entry is either the brief alone (a bare string) or both lines plus the
 * description fingerprint they were written from. Tolerant read: a missing,
 * truncated or reshaped file falls back to the description, never to an empty
 * row. The host only writes the machine-generated files; the hand-written file
 * stays user-owned.
 */

import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { SkillSummaryEntry } from './core/payload.ts'
import { LANGUAGE_TAG_PATTERN } from './core/language.ts'

export type { SkillSummaryEntry }

/** Directory under the DSH home holding the map and its side files. */
const STORE_DIR = 'skill-map'

/** File names: the hand-written copy and the legacy single auto file. */
const SUMMARIES_FILES = {
  hand: 'summaries.json',
  auto: 'summaries.auto.json',
} as const

/** Which legacy copy file to read. */
export type SummaryKind = keyof typeof SUMMARIES_FILES

/** Per-language auto copy file name. */
const AUTO_LANGUAGE_PATTERN = /^summaries\.auto\.([A-Za-z0-9-]+)\.json$/

/** Absolute path of one language's generated copy file. */
export function autoCopyPath(dshHome: string, language: string): string {
  return join(dshHome, STORE_DIR, `summaries.auto.${language}.json`)
}

/** Fold whitespace to one line; undefined for anything that is not a usable string. */
function line(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\s+/g, ' ').trim()
  return text === '' ? undefined : text
}

/** Parse one copy document already read from disk. */
export function parseSkillSummaries(text: string): Record<string, SkillSummaryEntry> {
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return {}
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return {}
  const out: Record<string, SkillSummaryEntry> = {}
  for (const [name, value] of Object.entries(doc as Record<string, unknown>)) {
    // A bare string is the brief-only shorthand.
    const bare = line(value)
    if (bare !== undefined) {
      out[name] = { brief: bare }
      continue
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    const brief = line((value as { brief?: unknown }).brief)
    const detail = line((value as { detail?: unknown }).detail)
    const from = line((value as { from?: unknown }).from)
    if (brief === undefined && detail === undefined) continue
    out[name] = {
      ...(brief !== undefined ? { brief } : {}),
      ...(detail !== undefined ? { detail } : {}),
      ...(from !== undefined ? { from } : {}),
    }
  }
  return out
}

/** Read one copy file by absolute path. */
async function readFileEntries(path: string): Promise<Record<string, SkillSummaryEntry>> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return {}
  }
  return parseSkillSummaries(text)
}

/**
 * Read one legacy copy file.
 * @param dshHome - the DSH config root (`~/.dsh`).
 * @param kind - `hand` for the user's own file, `auto` for the legacy auto file.
 * @returns skill name to entry; empty when the file is absent or unreadable.
 */
export async function readSkillSummaries(dshHome: string, kind: SummaryKind = 'hand'): Promise<Record<string, SkillSummaryEntry>> {
  return readFileEntries(join(dshHome, STORE_DIR, SUMMARIES_FILES[kind]))
}

/** Read one language's generated copy, falling back to the legacy auto file for Chinese. */
export async function readAutoLanguage(dshHome: string, language: string): Promise<Record<string, SkillSummaryEntry>> {
  const exact = await readFileEntries(autoCopyPath(dshHome, language))
  if (Object.keys(exact).length > 0) return exact
  if (language.toLowerCase().split('-')[0] === 'zh') {
    return readSkillSummaries(dshHome, 'auto')
  }
  return {}
}

/**
 * Read every per-language generated copy file beside the map.
 * @param dshHome - the DSH config root (`~/.dsh`).
 * @returns language tag → (skill name → entry), language-sorted. The legacy
 * `summaries.auto.json` fills Chinese when no `summaries.auto.zh.json` exists.
 */
export async function readAutoSummaries(dshHome: string): Promise<Record<string, Record<string, SkillSummaryEntry>>> {
  const dir = join(dshHome, STORE_DIR)
  const found: Record<string, Record<string, SkillSummaryEntry>> = {}
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return found
  }
  for (const entry of entries) {
    const match = AUTO_LANGUAGE_PATTERN.exec(entry)
    const language = match?.[1]
    if (language === undefined || !LANGUAGE_TAG_PATTERN.test(language)) continue
    const rows = await readFileEntries(join(dir, entry))
    if (Object.keys(rows).length > 0) found[language] = rows
  }
  if (found.zh === undefined) {
    const legacy = await readFileEntries(join(dir, SUMMARIES_FILES.auto))
    if (Object.keys(legacy).length > 0) found.zh = legacy
  }
  const out: Record<string, Record<string, SkillSummaryEntry>> = {}
  for (const language of Object.keys(found).sort()) {
    const rows = found[language]
    if (rows !== undefined) out[language] = rows
  }
  return out
}