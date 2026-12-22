/**
 * Default categories shipped with the plugin.
 *
 * These are a SEED, not the taxonomy: on first open the panel writes them into
 * the user map file and from then on the user owns the category list (rename,
 * add, delete, reorder). The map therefore never needs a code change to follow
 * how the user actually thinks about their library.
 *
 * Names are deliberately plain and short, and carry translations for the
 * languages DSH ships: only the built-in fallback follows the UI language; a
 * user's existing category names are never rewritten on a language switch.
 */

import { resolveSupportedLanguage, type SupportedLanguage } from './language.ts'

/** One seeded category. */
export interface SeedCategory {
  id: string
  name: string
}

/** One seeded placement. */
export interface SeedEntry {
  skill: string
  category: string
}

/** One row of category names across the shipped languages. */
const CATEGORY_NAMES: Record<string, Record<SupportedLanguage, string>> = {
  S0: { zh: '飞书', en: 'Feishu', ja: 'Feishu', es: 'Feishu', fr: 'Feishu', de: 'Feishu', ru: 'Feishu', pt: 'Feishu' },
  S1: { zh: 'Obsidian', en: 'Obsidian', ja: 'Obsidian', es: 'Obsidian', fr: 'Obsidian', de: 'Obsidian', ru: 'Obsidian', pt: 'Obsidian' },
  S2: { zh: '办公文件', en: 'Office files', ja: 'オフィス文書', es: 'Archivos de oficina', fr: 'Fichiers bureautiques', de: 'Office-Dateien', ru: 'Офисные файлы', pt: 'Arquivos de escritório' },
  S3: { zh: '扫描和翻译', en: 'Scan & translate', ja: 'スキャンと翻訳', es: 'Escanear y traducir', fr: 'Scanner et traduire', de: 'Scannen & übersetzen', ru: 'Сканирование и перевод', pt: 'Digitalizar e traduzir' },
  S4: { zh: '查资料', en: 'Research', ja: '調べる', es: 'Investigar', fr: 'Rechercher', de: 'Recherchieren', ru: 'Поиск информации', pt: 'Pesquisar' },
  S5: { zh: '想清楚', en: 'Think it through', ja: '考える', es: 'Pensar claro', fr: 'Réfléchir', de: 'Klar denken', ru: 'Обдумать', pt: 'Pensar bem' },
  S6: { zh: '写文章', en: 'Writing', ja: '文章を書く', es: 'Escribir', fr: 'Écrire', de: 'Schreiben', ru: 'Написать текст', pt: 'Escrever' },
  S7: { zh: '检查文章', en: 'Review writing', ja: '文章を確認', es: 'Revisar textos', fr: 'Relire', de: 'Texte prüfen', ru: 'Проверить текст', pt: 'Revisar texto' },
  S8: { zh: '做图和视频', en: 'Images & video', ja: '画像と動画', es: 'Imagen y vídeo', fr: 'Images et vidéo', de: 'Bilder & Videos', ru: 'Изображения и видео', pt: 'Imagens e vídeo' },
  S9: { zh: '做项目', en: 'Projects', ja: 'プロジェクト', es: 'Proyectos', fr: 'Projets', de: 'Projekte', ru: 'Проекты', pt: 'Projetos' },
  S10: { zh: '派活', en: 'Delegating', ja: '仕事を頼む', es: 'Delegar', fr: 'Déléguer', de: 'Delegieren', ru: 'Поручения', pt: 'Delegar' },
  S11: { zh: '学东西', en: 'Learning', ja: '学ぶ', es: 'Aprender', fr: 'Apprendre', de: 'Lernen', ru: 'Обучение', pt: 'Aprender' },
  S12: { zh: '电脑和网页', en: 'Computer & web', ja: 'パソコンとウェブ', es: 'Ordenador y web', fr: 'Ordinateur et web', de: 'Computer & Web', ru: 'Компьютер и веб', pt: 'Computador e web' },
  S13: { zh: '管 Skill', en: 'Manage skills', ja: 'Skill 管理', es: 'Gestionar skills', fr: 'Gérer les skills', de: 'Skills verwalten', ru: 'Управление навыками', pt: 'Gerenciar skills' },
  S14: { zh: '记录和存档', en: 'Notes & archive', ja: '記録と保存', es: 'Notas y archivo', fr: 'Notes et archives', de: 'Notizen & Archiv', ru: 'Заметки и архив', pt: 'Notas e arquivo' },
}

/** Seeded categories in display order (Chinese names, the legacy default). */
export const SEED_CATEGORIES: SeedCategory[] = [
  { id: 'S0', name: '飞书' },
  { id: 'S1', name: 'Obsidian' },
  { id: 'S2', name: '办公文件' },
  { id: 'S3', name: '扫描和翻译' },
  { id: 'S4', name: '查资料' },
  { id: 'S5', name: '想清楚' },
  { id: 'S6', name: '写文章' },
  { id: 'S7', name: '检查文章' },
  { id: 'S8', name: '做图和视频' },
  { id: 'S9', name: '做项目' },
  { id: 'S10', name: '派活' },
  { id: 'S11', name: '学东西' },
  { id: 'S12', name: '电脑和网页' },
  { id: 'S13', name: '管 Skill' },
  { id: 'S14', name: '记录和存档' },
]

/** Seeded categories in one language (unsupported languages fall back to English). */
export function seedCategories(language = 'zh'): SeedCategory[] {
  const lang = resolveSupportedLanguage(language)
  return SEED_CATEGORIES.map((category) => ({
    id: category.id,
    name: CATEGORY_NAMES[category.id]?.[lang] ?? category.name,
  }))
}

/** Seeded placements: which category each known skill starts in. */
export const SEED_ENTRIES: SeedEntry[] = [
  // 飞书
  { skill: 'lark-base', category: 'S0' },
  { skill: 'lark-contact', category: 'S0' },
  { skill: 'lark-doc', category: 'S0' },
  { skill: 'lark-im', category: 'S0' },
  { skill: 'lark-shared', category: 'S0' },
  { skill: 'lark-sheets', category: 'S0' },

  // Obsidian
  { skill: 'defuddle', category: 'S1' },
  { skill: 'json-canvas', category: 'S1' },
  { skill: 'knap', category: 'S1' },
  { skill: 'obsidian-bases', category: 'S1' },
  { skill: 'obsidian-cli', category: 'S1' },
  { skill: 'obsidian-markdown', category: 'S1' },

  // 办公文件
  { skill: 'docx', category: 'S2' },
  { skill: 'office', category: 'S2' },
  { skill: 'office-docx', category: 'S2' },
  { skill: 'office-export-pdf', category: 'S2' },
  { skill: 'office-pptx', category: 'S2' },
  { skill: 'office-recalculate', category: 'S2' },
  { skill: 'office-render', category: 'S2' },
  { skill: 'office-xlsx', category: 'S2' },
  { skill: 'pdf', category: 'S2' },
  { skill: 'pptx', category: 'S2' },
  { skill: 'xlsx', category: 'S2' },

  // 扫描和翻译
  { skill: 'mbx-book-translation', category: 'S3' },
  { skill: 'paddleocr-doc-parsing', category: 'S3' },
  { skill: 'paddleocr-text-recognition', category: 'S3' },

  // 查资料
  { skill: 'agent-reach', category: 'S4' },
  { skill: 'dbs-benchmark', category: 'S4' },
  { skill: 'dbs-standard-answer', category: 'S4' },
  { skill: 'dbs-theory-grounding', category: 'S4' },
  { skill: 'discernment-nudge', category: 'S4' },
  { skill: 'research', category: 'S4' },
  { skill: 'smart-search', category: 'S4' },

  // 想清楚
  { skill: 'dbs', category: 'S5' },
  { skill: 'dbs-action', category: 'S5' },
  { skill: 'dbs-chatroom', category: 'S5' },
  { skill: 'dbs-chatroom-austrian', category: 'S5' },
  { skill: 'dbs-deconstruct', category: 'S5' },
  { skill: 'dbs-diagnosis', category: 'S5' },
  { skill: 'dbs-goal', category: 'S5' },
  { skill: 'dbs-good-question', category: 'S5' },
  { skill: 'dbs-jtbd', category: 'S5' },
  { skill: 'grill-me', category: 'S5' },
  { skill: 'grill-with-docs', category: 'S5' },
  { skill: 'grilling', category: 'S5' },
  { skill: 'to-questionnaire', category: 'S5' },
  { skill: 'wait-what', category: 'S5' },

  // 写文章
  { skill: 'dbs-content', category: 'S6' },
  { skill: 'dbs-hook', category: 'S6' },
  { skill: 'dbs-plain-writing', category: 'S6' },
  { skill: 'dbs-title-cover-intro', category: 'S6' },
  { skill: 'dbs-wechat-html', category: 'S6' },
  { skill: 'dbs-xhs-title', category: 'S6' },
  { skill: 'mbx-repitch', category: 'S6' },
  { skill: 'mbx-simplify', category: 'S6' },
  { skill: 'tech-doc-style-chinese', category: 'S6' },

  // 检查文章
  { skill: 'dbs-ai-check', category: 'S7' },
  { skill: 'dbs-content-risk-check', category: 'S7' },
  { skill: 'dbs-content-value', category: 'S7' },
  { skill: 'dbs-resonate', category: 'S7' },
  { skill: 'dbs-script-flow', category: 'S7' },
  { skill: 'dbs-spread', category: 'S7' },

  // 做图和视频
  { skill: 'canvas-design', category: 'S8' },
  { skill: 'chatcut', category: 'S8' },
  { skill: 'dbs-video-extract', category: 'S8' },
  { skill: 'dbs-video-navigation', category: 'S8' },
  { skill: 'theme-factory', category: 'S8' },

  // 做项目
  { skill: 'doc-coauthoring', category: 'S9' },
  { skill: 'domain-modeling', category: 'S9' },
  { skill: 'gh', category: 'S9' },
  { skill: 'loop-me', category: 'S9' },
  { skill: 'retro', category: 'S9' },
  { skill: 'to-spec', category: 'S9' },
  { skill: 'to-tickets', category: 'S9' },
  { skill: 'wayfinder', category: 'S9' },

  // 派活
  { skill: 'chief-of-staff', category: 'S10' },
  { skill: 'dbs-human-dispatch', category: 'S10' },

  // 学东西
  { skill: 'dbs-learning', category: 'S11' },
  { skill: 'teach', category: 'S11' },

  // 电脑和网页
  { skill: 'diagnose-windows-sandbox-acl', category: 'S12' },
  { skill: 'ego-browser', category: 'S12' },
  { skill: 'opencli-adapter-author', category: 'S12' },
  { skill: 'opencli-autofix', category: 'S12' },
  { skill: 'opencli-browser', category: 'S12' },
  { skill: 'opencli-usage', category: 'S12' },

  // 管 Skill
  { skill: 'dbs-agent-migration', category: 'S13' },
  { skill: 'dbs-skill-maker', category: 'S13' },
  { skill: 'find-skills', category: 'S13' },
  { skill: 'mbx-find-skills', category: 'S13' },
  { skill: 'mbx-skill-butler', category: 'S13' },
  { skill: 'writing-for-agents', category: 'S13' },

  // 记录和存档
  { skill: 'dbs-content-system', category: 'S14' },
  { skill: 'dbs-decision', category: 'S14' },
  { skill: 'dbs-knowledge', category: 'S14' },
  { skill: 'dbs-report', category: 'S14' },
  { skill: 'dbs-restore', category: 'S14' },
  { skill: 'dbs-save', category: 'S14' },
  { skill: 'handoff', category: 'S14' },
]
