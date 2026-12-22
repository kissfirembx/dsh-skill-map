import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY_TIP_DISMISSED_KEY, EXPANDED_CATEGORIES_KEY, SkillMapPanel, UNASSIGNED } from '../src/client/SkillMapPanel.tsx'
import { setPreferredLanguage } from '../src/client/panel-helpers.ts'
import type { SkillMapApi } from '../src/client/api.ts'
import type { MapPayload, MapWorkspace } from '../src/core/payload.ts'

/**
 * Render-level smoke tests for the workspace shell: the first-run prompt,
 * panel switcher, copy hint, icon actions, category picker, detail sheet,
 * search row, scope sheet, organize sheet and change bar.
 */

function payload(workspaces: MapWorkspace[]): MapPayload {
  return {
    cwd: 'c',
    complete: true,
    total: 2,
    skills: ['alpha', 'zeta'],
    workspaces,
    descriptions: { alpha: 'A', zeta: 'Z' },
    summaries: { alpha: 'A', zeta: 'Z' },
    mapPath: '/tmp/skill-map/map.json',
  }
}

/** A workspace fixture with one category holding alpha and zeta unassigned. */
function workspace(id: string, name: string, category: string): MapWorkspace {
  return {
    id,
    name,
    categories: [{ id: 'c1', name: category, skills: ['alpha'] }],
    unassigned: ['zeta'],
    notice: { known: ['alpha', 'zeta'] },
  }
}

function fakeApi(listPayload: MapPayload): SkillMapApi {
  return {
    list: vi.fn(async () => listPayload),
    save: vi.fn(async () => ({ ok: true, mapPath: '/tmp/skill-map/map.json', dropped: 0 })),
    health: vi.fn(),
    sync: vi.fn(),
    source: vi.fn(async () => ({ ok: true as const, source: '# alpha' })),
    auto: vi.fn(async () => ({
      ok: true,
      workspaceId: 'w1',
      name: '我的分类',
      changed: true,
      created: 0,
      renamed: 0,
      deleted: 0,
      reordered: 0,
      moved: 1,
      skipped: 0,
      total: 2,
      categories: 1,
      source: 'model' as const,
      reply: '已调整',
    })),
  } as unknown as SkillMapApi
}

/** Find a button by its visible label. */
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')]
    .find((candidate) => candidate.textContent === label)
  if (found === undefined) throw new Error(`button not found: ${label}`)
  return found as HTMLButtonElement
}

/** Type into a controlled input/textarea the way a user would. */
async function type(input: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  await act(async () => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    setter?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}


/** Click an element and let React flush. */
async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** Let queued promises and short async chains settle inside act. */
async function flush(ms = 10): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
}

/** Seed persisted expanded groups before mounting. */
function seedExpanded(ids: string[]): void {
  localStorage.setItem(EXPANDED_CATEGORIES_KEY, JSON.stringify({ w1: ids }))
}

let container: HTMLDivElement
let root: Root
let writeText: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  writeText = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  setPreferredLanguage('auto')
  container.remove()
})

/** Mount the panel and let its list promise settle. */
async function mount(api: SkillMapApi): Promise<void> {
  await act(async () => {
    root.render(<SkillMapPanel api={api} />)
  })
}

describe('SkillMapPanel workspaces', () => {
  it('shows the first-run prompt when the document has no workspace', async () => {
    await mount(fakeApi(payload([])))
    expect(container.textContent).toContain('还没有工作区')
    expect(container.querySelector('[data-dsh-part="blank-workspace"]')).not.toBeNull()
    expect(button('AI 先分一版')).toBeDefined()
    expect(button('新建空白面板')).toBeDefined()
  })

  it('renders the active panel name and classification, without old tabs', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类'), workspace('w2', '第二套', '乙类')])))
    expect(container.querySelector('[data-dsh-part="workspaces"]')).toBeNull()
    expect(container.querySelector('[data-open-switch]')?.textContent).toContain('默认分类')
    expect(container.textContent).toContain('甲类')
    expect(container.textContent).not.toContain('乙类')
  })

  it('switches the panel from the title switcher', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类'), workspace('w2', '第二套', '乙类')])))
    await click(container.querySelector('[data-open-switch]') as HTMLButtonElement)
    const pop = container.querySelector('[data-popover="switch"]')
    expect(pop?.textContent).toContain('第二套')
    await click(container.querySelector('[data-ws="w2"]') as HTMLButtonElement)
    expect(container.textContent).toContain('乙类')
    expect(container.textContent).not.toContain('甲类')
  })

  it('creates a blank panel from the switcher modal', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类')])))
    await click(container.querySelector('[data-open-switch]') as HTMLButtonElement)
    await click(button('新建面板'))
    const input = container.querySelector('input[placeholder*="例如"]') as HTMLInputElement
    expect(input).not.toBeNull()
    await type(input, '新面板')
    await click(button('创建面板'))
    expect(container.querySelector('[data-open-switch]')?.textContent).toContain('新面板')
    expect(container.textContent).toContain('这个面板还没有分类')
  })

  it('opens the organize sheet from the list toolbar', async () => {
    await mount(fakeApi(payload([workspace('w1', '我的分类', '甲类')])))
    expect(container.querySelector('[data-dsh-view="organize"]')).toBeNull()
    await click(button('AI 整理'))
    expect(container.querySelector('[data-dsh-view="organize"]')).not.toBeNull()
    expect(container.querySelector('textarea')).not.toBeNull()
  })

  it('sends the typed request with the AI pass', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    await click(button('AI 整理'))
    const input = container.querySelector<HTMLTextAreaElement>('textarea')
    expect(input).not.toBeNull()
    await type(input as HTMLTextAreaElement, '把 alpha 移到乙类')
    await click(button('开始整理'))
    await flush()
    expect(api.save).toHaveBeenCalled()
    expect(api.auto).toHaveBeenCalledWith('w1', { instruction: '把 alpha 移到乙类', language: 'zh' })
  })

  it('asks for an instruction instead of spending a call on an empty request', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    await click(button('AI 整理'))
    await click(button('开始整理'))
    expect(api.auto).not.toHaveBeenCalled()
    expect(container.textContent).toContain('先说一句要调整什么')
  })

  it('creates the first workspace with the first-run AI button when none exists', async () => {
    const api = fakeApi(payload([]))
    await mount(api)
    await click(button('AI 先分一版'))
    await flush()
    expect(api.auto).toHaveBeenCalledWith(undefined, { language: 'zh' })
  })

  it('opens the panel contents sheet, edits in a draft and saves on demand', async () => {
    const api = fakeApi(payload([{
      ...workspace('w1', '我的分类', '甲类'),
      categories: [{ id: 'c1', name: '甲类', skills: ['alpha'] }],
      unassigned: ['zeta'],
    }]))
    await mount(api)
    await click(container.querySelector('button[aria-label="调整面板内容"]') as HTMLButtonElement)
    const sheet = container.querySelector('[data-dsh-view="scope"]')
    expect(sheet).not.toBeNull()
    expect(sheet?.textContent).toContain('将管理 2 / 2 个技能')
    expect(sheet?.textContent).toContain('全部技能')
    expect(button('完成')).toBeTruthy()

    const input = container.querySelector('input[aria-label="名称规则"]') as HTMLInputElement
    await type(input, 'alpha*')
    expect(sheet?.textContent).toContain('添加 · 1')
    await click(button('添加 · 1'))
    expect(sheet?.textContent).toContain('将管理 1 / 2 个技能')
    expect(container.querySelector('[data-dsh-part="scope-dirty"]')?.textContent).toBe('未保存')
    await flush(450)
    expect(api.save).not.toHaveBeenCalled()

    await click(button('保存更改'))
    await flush()
    const calls = (api.save as unknown as { mock: { calls: unknown[][] } }).mock.calls
    const request = calls[0]?.[0] as { workspaces: Array<{ id: string; scope?: unknown }> }
    expect(request.workspaces[0]?.scope).toEqual({ include: [{ kind: 'name', value: 'alpha*' }], exclude: [] })
    expect(container.querySelector('[data-dsh-view="scope"]')).toBeNull()
  })

  it('toggles skills in the picker and asks before discarding a dirty draft', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    await click(container.querySelector('button[aria-label="调整面板内容"]') as HTMLButtonElement)
    const alpha = container.querySelector('[data-pick-skill="alpha"]') as HTMLElement
    expect(alpha.getAttribute('data-checked')).toBe('true')
    await click(alpha)
    expect(alpha.getAttribute('data-excluded')).toBe('true')
    expect(container.querySelector('[data-dsh-view="scope"]')?.textContent).toContain('将管理 1 / 2 个技能')

    await click(container.querySelector('[data-dsh-view="scope"] button[aria-label="返回技能地图"]') as HTMLButtonElement)
    expect(container.querySelector('[data-dsh-view="scope-discard"]')).not.toBeNull()
    await click(button('继续编辑'))
    expect(container.querySelector('[data-dsh-view="scope-discard"]')).toBeNull()
    expect(container.querySelector('[data-dsh-view="scope"]')).not.toBeNull()

    await click(container.querySelector('[data-dsh-view="scope"] button[aria-label="返回技能地图"]') as HTMLButtonElement)
    await click(button('放弃并返回'))
    expect(container.querySelector('[data-dsh-view="scope"]')).toBeNull()
    expect(api.save).not.toHaveBeenCalled()
  })

  it('shows the change bar, expands details and acknowledges it', async () => {
    const api = fakeApi(payload([{
      ...workspace('w1', '我的分类', '甲类'),
      notice: { known: ['alpha'] },
      changes: {
        added: ['zeta'],
        removed: ['gone'],
        organize: {
          created: 1,
          renamed: 2,
          deleted: 0,
          reordered: 0,
          moved: 1,
          unassigned: 1,
          skipped: 0,
          source: 'model',
          reply: '整理好了',
        },
      },
    }]))
    await mount(api)
    const bar = container.querySelector('[data-dsh-part="changes"]')
    expect(bar).not.toBeNull()
    expect(bar?.textContent).toContain('1 个新技能进入范围')
    expect(bar?.textContent).toContain('1 个技能离开范围')
    await click(button('展开明细'))
    expect(container.textContent).toContain('gone')
    await click(button('知道了'))
    expect(container.querySelector('[data-dsh-part="changes"]')).toBeNull()
    await click(container.querySelector('[data-toggle-cat="__unassigned__"]') as HTMLButtonElement)
    expect(container.querySelector('[data-dsh-part="unassigned"]')?.textContent).toContain('zeta')
  })

  it('starts with every group collapsed and remembers expansion across remounts', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    expect(container.querySelector('[data-toggle-cat="c1"]')?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('[data-skill="alpha"]')).toBeNull()
    expect(container.querySelector('[data-skill="zeta"]')).toBeNull()
    expect(container.querySelector('[data-toggle-cat="__unassigned__"]')?.getAttribute('aria-expanded')).toBe('false')

    await click(container.querySelector('[data-toggle-cat="c1"]') as HTMLButtonElement)
    expect(container.querySelector('[data-skill="alpha"]')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem(EXPANDED_CATEGORIES_KEY) ?? '{}')).toEqual({ w1: ['c1'] })

    // Remounting simulates switching to another session and reopening the panel.
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await mount(api)
    expect(container.querySelector('[data-skill="alpha"]')).not.toBeNull()
    expect(container.querySelector('[data-toggle-cat="c1"]')?.getAttribute('aria-expanded')).toBe('true')

    await click(container.querySelector('[data-toggle-cat="c1"]') as HTMLButtonElement)
    expect(container.querySelector('[data-skill="alpha"]')).toBeNull()
    expect(JSON.parse(localStorage.getItem(EXPANDED_CATEGORIES_KEY) ?? '{}')).toEqual({ w1: [] })
  })

  it('copies /name on row click and dismisses the first-use hint', async () => {
    seedExpanded(['c1', UNASSIGNED])
    await mount(fakeApi(payload([workspace('w1', '我的分类', '甲类')])))
    expect(container.querySelector('[data-dsh-part="copy-tip"]')).not.toBeNull()
    await click(container.querySelector('[data-skill="alpha"]') as HTMLElement)
    await flush()
    expect(writeText).toHaveBeenCalledWith('/alpha')
    expect(container.textContent).toContain('已复制 /alpha')
    expect(container.querySelector('[data-dsh-part="copy-tip"]')).toBeNull()
    expect(localStorage.getItem(COPY_TIP_DISMISSED_KEY)).toBe('1')
  })

  it('moves a skill through the category popover from the tag icon', async () => {
    seedExpanded(['c1', 'c2'])
    const two = workspace('w1', '我的分类', '甲类')
    two.categories = [
      { id: 'c1', name: '甲类', skills: ['alpha'] },
      { id: 'c2', name: '乙类', skills: [] },
    ]
    await mount(fakeApi(payload([two])))
    const catButton = container.querySelector('[data-open-cat="alpha"]') as HTMLButtonElement
    await click(catButton)
    expect(container.querySelector('[data-popover="cat"]')).not.toBeNull()
    await act(async () => {
      catButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('[data-popover="cat"]')).toBeNull()
    await click(catButton)
    await click(container.querySelector('[data-pick-cat="c2"]') as HTMLButtonElement)
    expect(container.querySelector('[data-popover="cat"]')).toBeNull()
    expect(container.querySelector('[data-cat="c2"]')?.textContent).toContain('alpha')
    expect(container.textContent).toContain('已移到「乙类」')
  })

  it('opens the detail sheet, fetches SKILL.md lazily and copies from the footer', async () => {
    seedExpanded(['c1', UNASSIGNED])
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    const detailButton = container.querySelector('[data-open-skill="alpha"]') as HTMLButtonElement
    await click(detailButton)
    const sheet = container.querySelector('[data-dsh-view="detail"]')
    expect(sheet).not.toBeNull()
    expect(sheet?.textContent).toContain('alpha')
    expect(sheet?.textContent).toContain('分类 · 甲类')
    expect(api.source).toHaveBeenCalledWith('alpha')
    await click(button('原文'))
    await flush()
    expect(sheet?.textContent).toContain('# alpha')
    expect(sheet?.textContent).toContain('SKILL.md')
    await click(button('复制 /alpha'))
    await flush()
    expect(writeText).toHaveBeenCalledWith('/alpha')
    await act(async () => {
      detailButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('[data-dsh-view="detail"]')).toBeNull()
  })

  it('opens the search row on demand and filters rows by description', async () => {
    seedExpanded(['c1', UNASSIGNED])
    await mount(fakeApi(payload([workspace('w1', '我的分类', '甲类')])))
    expect(container.querySelector('[data-dsh-part="search-row"]')).toBeNull()
    await click(container.querySelector('[data-dsh-part="search"]') as HTMLButtonElement)
    const row = container.querySelector('[data-dsh-part="search-row"]')
    expect(row).not.toBeNull()
    const input = row?.querySelector('input') as HTMLInputElement
    await type(input, 'Z')
    expect(container.querySelector('[data-skill="zeta"]')).not.toBeNull()
    expect(container.querySelector('[data-skill="alpha"]')).toBeNull()
    await click(button('取消'))
    expect(container.querySelector('[data-dsh-part="search-row"]')).toBeNull()
    expect(container.querySelector('[data-skill="alpha"]')).not.toBeNull()
  })

  it('switches the whole plugin and skill copy to the picked language from the more menu', async () => {
    seedExpanded(['c1', UNASSIGNED])
    const data = payload([workspace('w1', '我的分类', '甲类')])
    data.localizedSummaries = {
      en: { alpha: { brief: 'English line', detail: 'English detail' } },
    }
    const api = fakeApi(data)
    ;(api.sync as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true, language: 'en', total: 2, targets: 1, updated: 1, failed: 0,
    })
    await mount(api)
    await click(container.querySelector('[data-open-switch]') as HTMLButtonElement)
    expect(container.querySelector('[data-popover="switch"] [data-dsh-part="language"]')).toBeNull()
    await click(container.querySelector('[data-open-menu]') as HTMLButtonElement)
    await click(container.querySelector('[data-menu="language"]') as HTMLButtonElement)
    expect(container.querySelector('[data-dsh-view="language"]')).not.toBeNull()
    expect(container.querySelector('[data-dsh-view="language"]')?.textContent).toContain('跟随 DSH')
    expect(container.querySelector('[data-language-option="auto"]')?.getAttribute('aria-checked')).toBe('true')
    await click(container.querySelector('[data-language-option="en"]') as HTMLButtonElement)
    expect(container.querySelector('[data-dsh-view="language"]')).toBeNull()
    expect(container.textContent).toContain('New category')
    expect(container.querySelector('[data-skill="alpha"]')?.textContent).toContain('English line')
    expect(container.querySelector('[data-dsh-part="copy-missing"]')?.textContent).toContain('1 skills')
    await click(button('Write with AI'))
    await flush()
    expect(api.sync).toHaveBeenCalledWith('en')
  })

  it('exposes the overflow menu actions and deletes the current panel with confirmation', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类'), workspace('w2', '第二套', '乙类')]))
    await mount(api)
    await click(container.querySelector('[data-dsh-part="menu"]') as HTMLButtonElement)
    const pop = container.querySelector('[data-popover="menu"]')
    expect(pop?.textContent).toContain('更新简介')
    expect(pop?.textContent).toContain('语言')
    expect(pop?.textContent).toContain('删除当前面板')
    expect(pop?.textContent).not.toContain('设置')
    await click(button('删除当前面板'))
    expect(container.textContent).toContain('删除后，这个面板里的分类与归类会一并移除')
    await click(button('删除面板'))
    expect(container.querySelector('[data-open-switch]')?.textContent).toContain('第二套')
  })
})