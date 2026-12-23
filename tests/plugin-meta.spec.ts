import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SUPPORTED_LANGUAGE_IDS } from '../src/core/language.ts'

const root = process.cwd()
const localeFile = (language: string): string => join(root, 'locale', `${language}.json`)

/**
 * DSH reads a plugin's display title and description from its exported
 * `locale/<lang>.json` `meta` block. Without those files it falls back to the
 * npm package name `@kissfire/dsh-skill-map`.
 */
describe('plugin display metadata', () => {
  it('exports and publishes the locale dictionaries DSH resolves', async () => {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
      exports: Record<string, string>
      files: string[]
    }
    expect(manifest.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(manifest.files).toContain('locale/*.json')
  })

  it('shows dsh-skill-map as the title and keeps a description in every supported language', async () => {
    for (const language of SUPPORTED_LANGUAGE_IDS) {
      const parsed = JSON.parse(await readFile(localeFile(language), 'utf8')) as {
        meta?: { title?: string; description?: string }
      }
      expect(parsed.meta?.title).toBe('dsh-skill-map')
      expect(parsed.meta?.description?.trim()).not.toBe('')
    }
  })
})