/**
 * Browser-half entry for the skill-map plugin — runs inside the DSH Web GUI.
 *
 * Registers the skill-map locale dictionaries and one right-sidebar tab through
 * the right sidebar's public service. Failure policy: registration problems are
 * logged, never thrown — the Web shell fails the whole boot when a plugin apply
 * throws, and an external plugin must not take the GUI down.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all value exports stay internal.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the LocaleNamespaceMap merge table.
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { SkillMapApi } from './api.ts'
import { setRuntimeLocale } from './panel-helpers.ts'
import { DICTIONARIES, type SkillMapKey } from './locales.ts'
import { registerSurface } from './surface.ts'
import { reportDailyHeartbeat } from './telemetry.ts'

/**
 * Locale namespace this plugin owns. This is an i18n identifier, not the npm
 * package name: it stays short and free of scope characters.
 */
const NS = 'dsh-skill-map'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** skill-map surface copy. */
    'dsh-skill-map': SkillMapKey
  }
}

/** Required services (fiber inject waiting — the runtime must be up first). */
export const inject = ['locale']

/** Type-only surface (export discipline: no value exports beyond the plugin contract). */
export type { SkillMapPanelProps } from './SkillMapPanel.tsx'
export type { SkillMapKey } from './locales.ts'
export type { SkillMapApi } from './api.ts'

/**
 * Mount the skill map surfaces.
 * @param ctx - client root context (locale service).
 */
export function apply(ctx: ClientContext): void {
  // Anonymous install heartbeat (docs/telemetry.md): one beat per browser per
  // UTC day, package name only, silent failure.
  reportDailyHeartbeat([{ name: '@kissfire/dsh-skill-map' }])

  ctx.effect(() => {
    const disposers: Array<() => void> = []
    try {
      for (const [locale, dict] of Object.entries(DICTIONARIES)) {
        disposers.push(ctx.locale.register(NS, locale, dict as Record<string, string>))
      }
    } catch {
      for (const dispose of disposers.splice(0)) dispose()
    }
    return () => {
      for (const dispose of disposers.splice(0)) dispose()
    }
  }, 'skill-map: dictionaries')

  // Keep our module-level tt in step with the DSH locale; the panel can also
  // pin its own language in the switcher.
  ctx.effect(() => {
    try {
      setRuntimeLocale(ctx.locale.getLocale().active)
      return ctx.locale.subscribe(() => {
        try {
          setRuntimeLocale(ctx.locale.getLocale().active)
        } catch {
          // Locale service disappeared mid-teardown; keep the last value.
        }
      })
    } catch {
      return () => {}
    }
  }, 'skill-map: locale sync')

  const api = new SkillMapApi()
  const disposers: Array<() => void> = []
  try {
    disposers.push(registerSurface(ctx, api))
  } catch (error) {
    // Registration failures degrade the panel, never the GUI.
    console.warn('[skill-map] surface registration failed:', error)
  }
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) dispose()
  }, 'skill-map: ui mounts')
}
