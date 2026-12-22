/**
 * Language helpers shared by the host and the browser half.
 *
 * DSH ships eight selectable UI languages out of the box; the plugin mirrors
 * those ids for its own dictionaries and seed category names, while accepting
 * any well-formed BCP 47 tag for generated skill copy.
 */

/** What the user chose in the plugin: follow DSH, or pin one language. */
export const AUTO_LANGUAGE = 'auto'

/** BCP 47-ish language tag accepted in cache file names and requests. */
export const LANGUAGE_TAG_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/

/** DSH's shipped selectable language ids, in display order. */
export const SUPPORTED_LANGUAGE_IDS = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

/** One of the shipped language ids above. */
export type SupportedLanguage = typeof SUPPORTED_LANGUAGE_IDS[number]

/** Native display names, so the picker reads the same in every language. */
export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  zh: '中文',
  en: 'English',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  ru: 'Русский',
  pt: 'Português',
}

/** Normalize a requested language tag, rejecting malformed values. */
export function normalizeLanguageTag(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined
  const tag = input.trim()
  if (!LANGUAGE_TAG_PATTERN.test(tag)) return undefined
  return tag
}

/** Primary language subtag (e.g. `zh-Hans` -> `zh`). */
export function languageBase(tag: string): string {
  return tag.toLowerCase().split('-')[0] ?? ''
}

/** The nearest shipped language id, falling back to English. */
export function resolveSupportedLanguage(tag: string): SupportedLanguage {
  const base = languageBase(tag)
  return (SUPPORTED_LANGUAGE_IDS as readonly string[]).includes(base)
    ? base as SupportedLanguage
    : 'en'
}

/** Human-readable language name for prompts and labels. */
export function languageDisplayName(tag: string): string {
  if (tag === AUTO_LANGUAGE) return 'DSH language'
  const base = resolveSupportedLanguage(tag)
  if ((SUPPORTED_LANGUAGE_IDS as readonly string[]).includes(languageBase(tag))) {
    return LANGUAGE_LABELS[base]
  }
  try {
    return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** Default workspace name, localized for newly created workspaces. */
export function defaultWorkspaceName(tag: string): string {
  switch (resolveSupportedLanguage(tag)) {
    case 'zh': return '默认分类'
    case 'ja': return 'デフォルト分類'
    case 'es': return 'Categorías'
    case 'fr': return 'Catégories'
    case 'de': return 'Kategorien'
    case 'ru': return 'Категории'
    case 'pt': return 'Categorias'
    default: return 'Categories'
  }
}