import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DICTIONARIES, en, zh, type SkillMapKey } from '../src/client/locales.ts'
import { SUPPORTED_LANGUAGE_IDS } from '../src/core/language.ts'

const cssPath = join(process.cwd(), 'src', 'client', 'skill-map-panel.module.css')

/**
 * Design-system guardrails: token-only colour,
 * no shadows, three font weights, reduced-motion coverage and key parity.
 */
describe('quiet workbench design constraints', () => {
  it('uses no colour literals or shadows in the panel stylesheet', async () => {
    const css = await readFile(cssPath, 'utf8')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\(/)
    expect(css).not.toMatch(/\bhsla?\(/)
    expect(css).not.toMatch(/box-shadow\s*:/)
  })

  it('caps font weight at 600 and ships a reduced-motion block', async () => {
    const css = await readFile(cssPath, 'utf8')
    const weights = [...css.matchAll(/font-weight\s*:\s*(\d+)/g)].map((match) => Number(match[1]))
    expect(weights.length).toBeGreaterThan(0)
    expect(weights.every((weight) => weight === 400 || weight === 500 || weight === 600)).toBe(true)
    expect(css).toContain('prefers-reduced-motion: reduce')
  })

  it('keeps category headings larger and bolder than skill names', async () => {
    const css = await readFile(cssPath, 'utf8')
    const rule = (selector: string): string => {
      const match = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`))
      return match?.[1] ?? ''
    }
    const size = (body: string): number => Number(body.match(/font-size\s*:\s*([\d.]+)px/)?.[1])
    const weight = (body: string): number => Number(body.match(/font-weight\s*:\s*(\d+)/)?.[1])
    const heading = rule('catToggle')
    const skill = rule('skillName')
    expect(size(heading)).toBeGreaterThan(size(skill))
    expect(weight(heading)).toBeGreaterThan(weight(skill))
  })

  it('keeps the zh and en dictionaries aligned', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })

  it('ships complete dictionaries with the same placeholders for every DSH language', () => {
    const keys = Object.keys(zh).sort() as SkillMapKey[]
    const placeholders = (text: string): string[] => [...text.matchAll(/\{[a-zA-Z]+\}/g)].map((match) => match[0]).sort()
    for (const language of SUPPORTED_LANGUAGE_IDS) {
      const dict = DICTIONARIES[language]
      expect(Object.keys(dict).sort()).toEqual(keys)
      for (const key of keys) {
        expect(placeholders(dict[key] ?? '')).toEqual(placeholders(zh[key]))
      }
    }
  })
})