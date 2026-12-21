import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SkillMapPanel } from '../src/client/SkillMapPanel.tsx'
import type { SkillMapApi } from '../src/client/api.ts'
import type { MapPayload, MapWorkspace } from '../src/core/payload.ts'

/**
 * Render-level smoke tests for the workspace shell. The panel is the one place
 * where a wrong state shape shows up as an empty screen rather than a type
 * error, so these mount it against a fake API: the first-run prompt, the tab
 * strip, and the one-line AI request row.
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

/** Type into a controlled input the way a user would (native setter + input event). */
async function type(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** Change a controlled select the way a user would. */
async function selectValue(select: HTMLSelectElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
    setter?.call(select, value)
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

/** Click an element and let React flush. */
async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => { root.unmount() })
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
    expect(container.querySelector('[data-dsh-part="workspaces"]')).toBeNull()
  })

  it('renders one tab per workspace and the active classification', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类'), workspace('w2', '第二套', '乙类')])))
    const tabs = [...container.querySelectorAll('[data-dsh-part="workspaces"] button')]
      .map((tab) => tab.textContent)
    expect(tabs).toContain('默认分类')
    expect(tabs).toContain('第二套')
    expect(container.textContent).toContain('甲类')
    expect(container.textContent).not.toContain('乙类')
  })

  it('switches the list when another tab is clicked', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类'), workspace('w2', '第二套', '乙类')])))
    const second = [...container.querySelectorAll('button')]
      .find((candidate) => candidate.textContent === '第二套')
    expect(second).toBeDefined()
    await click(second as HTMLButtonElement)
    expect(container.textContent).toContain('乙类')
    expect(container.textContent).not.toContain('甲类')
  })

  it('adds a blank workspace from the plus button', async () => {
    await mount(fakeApi(payload([workspace('w1', '默认分类', '甲类')])))
    const add = container.querySelector('button[aria-label="新建工作区"]')
    expect(add).not.toBeNull()
    await click(add as HTMLButtonElement)
    expect(container.textContent).toContain('工作区 2')
    expect(container.textContent).toContain('这个工作区还没有分类')
  })

  it('opens the one-line AI request row from the toolbar', async () => {
    await mount(fakeApi(payload([workspace('w1', '我的分类', '甲类')])))
    expect(container.querySelector('[data-dsh-part="ai-bar"]')).toBeNull()
    await click(button('AI 整理'))
    expect(container.querySelector('[data-dsh-part="ai-bar"]')).not.toBeNull()
  })

  it('sends the typed request with the AI pass', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    await click(button('AI 整理'))
    const input = container.querySelector<HTMLInputElement>('input[placeholder*="说一句"]')
    expect(input).not.toBeNull()
    await type(input!, '把 alpha 移到乙类')
    await click(button('执行'))
    // The panel persists first, then asks the host to edit.
    expect(api.save).toHaveBeenCalled()
    expect(api.auto).toHaveBeenCalledWith('w1', { instruction: '把 alpha 移到乙类' })
  })

  it('asks for an instruction instead of spending a call on an empty request', async () => {
    const api = fakeApi(payload([workspace('w1', '我的分类', '甲类')]))
    await mount(api)
    await click(button('AI 整理'))
    await click(button('执行'))
    expect(api.auto).not.toHaveBeenCalled()
    expect(container.textContent).toContain('先说一句要调整什么')
  })

  it('creates the first workspace from the AI row when none exists', async () => {
    const api = fakeApi(payload([]))
    await mount(api)
    await click(button('AI 整理'))
    expect(container.querySelector('[data-dsh-part="ai-bar"]')).not.toBeNull()
    await click(button('执行'))
    expect(api.auto).toHaveBeenCalledWith(undefined, {})
  })

  it('opens the scope editor from the filter button and previews managed skills', async () => {
    const api = fakeApi(payload([{
      ...workspace('w1', '我的分类', '甲类'),
      categories: [{ id: 'c1', name: '甲类', skills: ['alpha'] }],
      unassigned: ['zeta'],
    }]))
    await mount(api)
    await click(container.querySelector('button[aria-label="筛选范围"]') as HTMLButtonElement)
    expect(container.querySelector('[data-dsh-view="scope"]')).not.toBeNull()
    expect(container.textContent).toContain('管理全部 2 个技能')
    const kind = container.querySelector('select[aria-label="规则类型"]') as HTMLSelectElement
    await selectValue(kind, 'name')
    const input = container.querySelector('input[aria-label="名称规则"]') as HTMLInputElement
    await type(input, 'alpha*')
    await click(button('添加'))
    expect(container.textContent).toContain('将管理 1 个技能')
    expect(container.textContent).toContain('命中 1')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
    expect(api.save).toHaveBeenCalled()
  })

  it('shows the change bar, acknowledges it and expands unassigned from 去分类', async () => {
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
    expect(bar?.textContent).toContain('新增 1 个')
    expect(bar?.textContent).toContain('离开范围 1 个')
    await click(button('去分类'))
    expect(container.querySelector('[data-dsh-part="changes"]')).toBeNull()
    expect(container.querySelector('[data-dsh-part="unassigned"]')?.textContent).toContain('zeta')
  })
})
