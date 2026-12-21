import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en, zh } from '../src/client/locales.ts'

const cssPath = join(process.cwd(), 'src', 'client', 'skill-map-panel.module.css')

/**
 * Design-system guardrails from local/notes/design-spec.md: token-only colour,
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

  it('keeps the zh and en dictionaries aligned', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})