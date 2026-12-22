/**
 * Shared panel helpers: the active language setting, dictionary lookup and the
 * tiny {name} interpolator. All copy stays in locales.ts.
 */
import {
  AUTO_LANGUAGE,
  LANGUAGE_LABELS,
  LANGUAGE_TAG_PATTERN,
  languageBase,
  resolveSupportedLanguage,
  type SupportedLanguage,
} from '../core/language.ts'
import { DICTIONARIES, en, type SkillMapKey } from './locales.ts'
import type { SkillOrigin } from '../core/payload.ts'

/** Template values accepted by the interpolator. */
export type TranslateValues = Record<string, string | number>

/** localStorage key holding the plugin's single language setting. */
export const LANGUAGE_STORAGE_KEY = 'dsh-skill-map:language'

/** Pre-0.6 key kept only for a one-time migration. */
const LEGACY_LANGUAGE_STORAGE_KEY = 'dsh-skill-map:description-language'

function readStoredPreference(): string {
  try {
    if (typeof localStorage === 'undefined') return AUTO_LANGUAGE
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (stored !== null && (stored === AUTO_LANGUAGE || LANGUAGE_TAG_PATTERN.test(stored))) return stored
    const legacy = localStorage.getItem(LEGACY_LANGUAGE_STORAGE_KEY)
    if (legacy === 'source') return AUTO_LANGUAGE
    if (legacy !== null && LANGUAGE_TAG_PATTERN.test(legacy)) return legacy
  } catch {
    // Private mode or hostile storage: follow DSH for the session.
  }
  return AUTO_LANGUAGE
}

let preferredLanguage: string = readStoredPreference()
let runtimeLocale: string = typeof document !== 'undefined' && document.documentElement.lang !== ''
  ? document.documentElement.lang
  : 'zh'
let languageVersion = 0
const languageListeners = new Set<() => void>()

function notifyLanguage(): void {
  languageVersion += 1
  for (const listener of [...languageListeners]) listener()
}

/** Subscribe to language changes (DSH locale or plugin picker). */
export function subscribeLanguage(listener: () => void): () => void {
  languageListeners.add(listener)
  return () => { languageListeners.delete(listener) }
}

/** Monotonic counter usable with useSyncExternalStore. */
export function getLanguageVersion(): number {
  return languageVersion
}

/** Track the DSH locale (called by the browser apply and locale subscription). */
export function setRuntimeLocale(locale: string): void {
  if (locale === runtimeLocale) return
  runtimeLocale = locale
  notifyLanguage()
}

/** The plugin's own choice: `auto` or a pinned language tag. */
export function getPreferredLanguage(): string {
  return preferredLanguage
}

/** Persist and apply a plugin language choice. */
export function setPreferredLanguage(next: string): void {
  const normalized = next === AUTO_LANGUAGE
    ? AUTO_LANGUAGE
    : LANGUAGE_TAG_PATTERN.test(next) ? next : AUTO_LANGUAGE
  if (normalized === preferredLanguage) return
  preferredLanguage = normalized
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized)
  } catch {
    // The in-memory choice still applies.
  }
  notifyLanguage()
}

/** The concrete language used for UI copy and skill copy right now. */
export function getEffectiveLanguage(): string {
  if (preferredLanguage !== AUTO_LANGUAGE) return preferredLanguage
  return runtimeLocale
}

/** Current dictionary with English fallback for partially translated languages. */
export function dictionary(language = getEffectiveLanguage()): Record<string, string> {
  const supported: SupportedLanguage = resolveSupportedLanguage(language)
  return { ...en, ...DICTIONARIES[supported] }
}

/** Native display label for a language tag. */
export function languageLabel(tag: string): string {
  const supported = resolveSupportedLanguage(tag)
  if ((Object.keys(LANGUAGE_LABELS) as string[]).includes(languageBase(tag))) {
    return LANGUAGE_LABELS[supported]
  }
  try {
    const ui = typeof navigator !== 'undefined' && navigator.language !== '' ? navigator.language : 'en'
    return new Intl.DisplayNames([ui], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** Translate a key with optional {name} template params (current language). */
export function tt(key: SkillMapKey, values?: TranslateValues): string {
  let text: string = dictionary()[key] ?? key
  if (values !== undefined) {
    for (const [name, value] of Object.entries(values)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

/** Source level key to its display label (an unknown level renders as itself). */
function levelLabel(level: string): string {
  if (level === 'bundled') return tt('origin.bundled')
  if (level === 'runtime') return tt('origin.runtime')
  if (level === 'custom') return tt('origin.custom')
  if (level.startsWith('project-')) return tt('origin.project')
  if (level.startsWith('user-')) return tt('origin.global')
  if (level.startsWith('other:')) return level.slice(6)
  return level
}

/**
 * The row's origin line: where a skill came from, as one readable phrase.
 *
 * The level is the base. A project-scoped skill names the project (or custom
 * root) that owns it; a registry-provided skill falls back to the plugin package
 * that registered it. The filesystem scan reports provider `filesystem`, which
 * carries no information and is therefore dropped.
 * @param origin - served origin record, when the payload carries one for this skill.
 * @returns the display text, or undefined when there is nothing to show.
 */
export function originLabel(origin: SkillOrigin | undefined): string | undefined {
  if (origin === undefined) return undefined
  // The install ledger answers "where did this come from" exactly, so it wins
  // over the level label, which only says where the file happens to live.
  if (origin.repo !== undefined && origin.repo !== '') return origin.repo
  if (origin.level === undefined || origin.level === '') return undefined
  const parts = [levelLabel(origin.level)]
  if (origin.project !== undefined && origin.project !== '') parts.push(origin.project)
  else if (origin.provider !== undefined && origin.provider !== '' && origin.provider !== 'filesystem') parts.push(origin.provider)
  return parts.join(' · ')
}