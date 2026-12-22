# DSH Skill Map UI 重构交接文档

| 项目 | 内容 |
| --- | --- |
| 日期 | 2026-12-22 |
| 仓库 | [kissfirembx/dsh-skill-map](https://github.com/kissfirembx/dsh-skill-map) |
| 版本 | 0.5.0 |
| 状态 | UI 重构已完成，进入维护与后续迭代 |
| 范围 | DSH Web GUI 插件「技能地图」的界面重构、交互补齐与稳定性修复 |

## 1. 摘要

本次重构把技能地图面板统一为极简工具台风格，并补齐范围草稿编辑、按需读取 `SKILL.md` 原文、悬停复制提示样式和分组展开状态持久化。功能行为与存储契约以根目录 README 和仓库内测试为准，本文只记录接手所需的决策、文件、验证结果和注意事项。

## 2. 交付内容

### 2.1 主面板与交互

- 重写 `src/client/SkillMapPanel.tsx` 与 `src/client/skill-map-panel.module.css`，对齐定稿原型：顶栏、搜索、筛选、更多菜单、列表工具条、紧凑技能卡片、详情抽屉、范围编辑器、AI 整理抽屉和底部变更条。
- 搜索默认收起，支持 Cmd/Ctrl+K 或点击展开；按名称与简介过滤。
- 技能卡片悬停或聚焦时显示两个纯图标操作：分类选择与技能详情。
- 分组首次打开默认全部折叠；展开状态按工作区保存到 localStorage 键 `dsh-skill-map:expanded-categories`，数据格式为 `{ workspaceId: string[] }`，`__unassigned__` 与分类 id 同列。切换工作区、切会话重挂载或刷新后保留各自状态。

### 2.2 详情抽屉与原文路由

- 新增 `/api/dsh-skill-map/source` 路由，按 `name`（必填）与可选 `cwd` 读取单个 `SKILL.md` 原文。
- 详情抽屉的「原文」页打开时懒加载并缓存原文，避免把全部原文放入 list payload。

### 2.3 范围编辑器

- 改为草稿态编辑：包含／排除规则 chips、单行规则添加器、技能／仓库分段勾选列表、实时预览管理数量。
- 点「保存更改」才写入；带未保存改动退出时弹出确认。
- 排除规则优先于包含规则；范围外 skill 不展示、不计数，已有归属隐藏保留，放宽范围后恢复。

### 2.4 样式修复

- 强调色改用 `var(--dsw-alias-trajectory-accent, var(--dsw-static-blue-500))`，避免 `--dsw-alias-state-business-primary` 在当前主题下解析为陶土橙。
- 使用 `.skill .descHover code` 提升选择器特异度，覆盖 `dsh-claude-style` 对行内 `code` 的全局样式，使悬停时的 `/skill-name` 保持蓝色胶囊效果。
- 修复桌面端热重载后新 JSX 配旧 CSS 的裸 HTML 问题：`build/tsdown.client.ts` 遇到同 `data-plugin-css` id 的旧 `<style>` 时刷新 `textContent`，而不是跳过。

## 3. 关键文件

| 文件 | 作用 |
| --- | --- |
| [src/client/SkillMapPanel.tsx](../../src/client/SkillMapPanel.tsx) | 主面板、详情抽屉、范围编辑器、AI 整理与展开状态持久化 |
| [src/client/skill-map-panel.module.css](../../src/client/skill-map-panel.module.css) | 面板样式与主题 token 映射 |
| [src/client/locales.ts](../../src/client/locales.ts) | 中英文文案，中文为 key 源 |
| [src/client/api.ts](../../src/client/api.ts) | 客户端 API，包含新增的 `source(name, cwd?)` |
| [src/routes.ts](../../src/routes.ts) | host 路由，包含新增的 `ROUTES.source` GET handler |
| [build/tsdown.client.ts](../../build/tsdown.client.ts) | 浏览器闭包构建与 CSS 注入 |
| [tests/panel-render.spec.tsx](../../tests/panel-render.spec.tsx) | 面板渲染、折叠持久化、范围草稿保存／放弃测试 |
| [tests/routes.spec.ts](../../tests/routes.spec.ts) | 路由测试，包含 source 路由 |

更细的架构契约、存储格式、安全语义与发布流程见本地维护文件 `AGENTS.md`（未纳入版本控制）与 [README.zh.md](../../README.zh.md)。

## 4. 验证记录

| 检查项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm exec vitest run --maxWorkers=2` | 通过，19 个测试文件、234 项测试 |
| `pnpm build` | 通过，产出 `lib/index.js` 与 `lib/client.js` |
| 真实 DSH Web 验证 | 首次打开分组全部折叠；展开状态刷新后保持；悬停 `/dbs` 为蓝色胶囊；范围编辑器保存、放弃确认、仓库页签均正常；无控制台错误 |

说明：

- Windows 本机直接运行 `pnpm test` 可能因并发 worker 启动超时；优先使用 `pnpm exec vitest run --maxWorkers=2`。CI 使用标准 `pnpm test`。
- 视觉对照原型保存在本机 `local/prototype/`（被 `.gitignore` 忽略），不作为仓库依赖。

## 5. 约束与注意事项

- **CSS 注入**：桌面端热重载或插件重挂载会保留旧的 `<style data-plugin-css="...">`，必须更新其 `textContent`，不能跳过，否则面板会显示为裸 HTML。
- **主题覆盖**：第三方插件 `dsh-claude-style` 会用 `body[data-dsh-claude-style] code:not(pre code)` 覆盖所有行内 `code`；悬停复制提示必须保留 `.skill .descHover code` 的高特异度选择器。
- **路由同步**：`src/routes.ts` 的 `ROUTES` 与 `src/client/api.ts` 的 `API` 是两处手工镜像，新增或改动路由时必须同步两处。
- **工作区文档**：`$DSH_HOME/skill-map/map.json` 是 v4 工作区文档；写入走 `map-store.ts` 的严格校验，不要绕过它直接写文件。
- **设计门禁**：`tests/design.spec.ts` 要求无颜色字面量与阴影、字重仅 400/500/600、保留 `prefers-reduced-motion`、中英文文案键对齐。
- **文档同步**：`README.md` 与 `README.zh.md` 是成对文件，修改一份时同步另一份。

## 6. 后续接手

1. 阅读根目录 [README.zh.md](../../README.zh.md)、[CONTRIBUTING.md](../../CONTRIBUTING.md) 与本地 `AGENTS.md`。
2. 修改后运行 `pnpm typecheck`、`pnpm exec vitest run --maxWorkers=2`、`pnpm build`。
3. 若继续调整 UI，先核对 `local/prototype/` 的定稿原型与 `tests/design.spec.ts` 约束。
4. 若需要查看原始会话过程，可再次调用 `handoff` 或查阅本机对话记录；本文只保留可公开交接的必要信息。

## 7. Suggested skills

- `handoff`：需要再次压缩当前会话并生成交接文档时调用。
- `writing-for-agents`：需要修改 `AGENTS.md`、`CLAUDE.md` 或其他给 Agent 读取的规则文档时调用。
- 常规开发不需要额外业务 Skill，按仓库脚本与 `AGENTS.md` 执行即可。