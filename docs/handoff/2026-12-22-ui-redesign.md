# DSH Skill Map UI 重构交接文档

| 项目 | 内容 |
| --- | --- |
| 日期 | 2026-12-22 |
| 仓库 | [kissfirembx/dsh-skill-map](https://github.com/kissfirembx/dsh-skill-map) |
| 版本 | 0.5.2 |
| 状态 | UI 重构已完成，0.5.2 已发布到 npm 与 GitHub Release，进入维护与后续迭代 |
| 范围 | DSH Web GUI 插件「技能地图」的界面重构、交互补齐、发布与稳定性修复 |

## 1. 摘要

本次重构把技能地图面板统一为极简工具台风格，并补齐范围草稿编辑、按需读取 `SKILL.md` 原文、悬停复制提示样式和分组展开状态持久化。0.5.2 已发布到 npm 与 GitHub Release，并同步更新脱敏截图、新演示动画和中英文安装说明。功能行为与存储契约以根目录 README 和仓库内测试为准，本文只记录接手所需的决策、文件、验证结果和注意事项。

## 2. 交付内容

### 2.1 主面板与交互

- 重写 `src/client/SkillMapPanel.tsx` 与 `src/client/skill-map-panel.module.css`，对齐定稿原型：顶栏、搜索、筛选、更多菜单、列表工具条、紧凑技能卡片、详情抽屉、范围编辑器、AI 整理抽屉和底部变更条。
- 字体层级明确区分分类与技能：分类标题 13px / 600，技能名 12px / 500，说明 11px / 400；`tests/design.spec.ts` 守护分类标题的字号和字重都高于技能名。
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

### 2.5 公开素材、安装说明与 0.5.2 发布

- 重新生成脱敏主面板与详情截图（`assets/skill-map-panel.png`、`assets/skill-map-detail.png`），并替换新演示动画（`assets/demo.gif`、`assets/demo.mp4`）；全部素材只使用虚构 skill 与工作区数据。
- 中英文 README 安装说明统一为三步顺序：优先在 DSH 应用内「插件 → 添加插件」安装插件；其次给 `dsh web` 用户使用终端命令安装；最后才使用 GitHub Release 固定地址的 tarball 兜底。后面附安装确认与页签不出现时的处理方法。
- 0.5.2 已同时发布到 npm（`latest` 为 `0.5.2`）和 [GitHub Release v0.5.2](https://github.com/kissfirembx/dsh-skill-map/releases/tag/v0.5.2)，Release 资源包含带版本号与不带版本号的两个 `.tgz`。
- 相关提交：`0d47de2`（字体层级与演示动画）、`590c0b4`（补充 npm 安装说明）、`53d087b`（把 DSH 应用内安装调整为推荐方式）。
- 版本说明遵循面向普通用户的写法：短句、先说看得见的变化、不贴内部文件名或实现细节。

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
| [README.zh.md](../../README.zh.md) / [README.md](../../README.md) | 成对的产品介绍、安装说明、截图与新演示动画引用 |
| `assets/` | 脱敏界面截图与新演示动画（GIF、MP4） |

更细的架构契约、存储格式、安全语义与发布流程见 [README.zh.md](../../README.zh.md) 与 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 4. 验证记录

| 检查项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm exec vitest run --maxWorkers=2` | 通过，19 个测试文件、235 项测试 |
| `pnpm build` | 通过，产出 `lib/index.js` 与 `lib/client.js` |
| 真实 DSH Web 验证 | 首次打开分组全部折叠；展开状态刷新后保持；悬停 `/daily-plan` 为蓝色胶囊；范围编辑器保存、放弃确认、仓库页签均正常；无控制台错误 |
| npm 发布验证 | 官方 registry 的 `dist-tags.latest` 为 `0.5.2`；下载 tarball 内 `package.json` 版本为 `0.5.2` |
| GitHub Release 验证 | `v0.5.2` 已创建，`kissfire-dsh-skill-map-0.5.2.tgz` 与 `kissfire-dsh-skill-map.tgz` 均已上传；仓库 `assets/` 已更新 |
| 文档改动验证 | 修改 `README.md` 与 `README.zh.md` 后 `pnpm typecheck` 通过 |

说明：

- Windows 本机直接运行 `pnpm test` 可能因并发 worker 启动超时；优先使用 `pnpm exec vitest run --maxWorkers=2`。CI 使用标准 `pnpm test`。
- 视觉对照稿只保存在设计工作目录，不随仓库发布，也不作为仓库依赖。

## 5. 约束与注意事项

- **CSS 注入**：桌面端热重载或插件重挂载会保留旧的 `<style data-plugin-css="...">`，必须更新其 `textContent`，不能跳过，否则面板会显示为裸 HTML。
- **主题覆盖**：第三方插件 `dsh-claude-style` 会用 `body[data-dsh-claude-style] code:not(pre code)` 覆盖所有行内 `code`；悬停复制提示必须保留 `.skill .descHover code` 的高特异度选择器。
- **路由同步**：`src/routes.ts` 的 `ROUTES` 与 `src/client/api.ts` 的 `API` 是两处手工镜像，新增或改动路由时必须同步两处。
- **工作区文档**：`$DSH_HOME/skill-map/map.json` 是 v4 工作区文档；写入走 `map-store.ts` 的严格校验，不要绕过它直接写文件。
- **设计门禁**：`tests/design.spec.ts` 要求无颜色字面量与阴影、字重仅 400/500/600、保留 `prefers-reduced-motion`、中英文文案键对齐。
- **文档同步**：`README.md` 与 `README.zh.md` 是成对文件，修改一份时同步另一份；安装说明必须优先写 DSH 应用内的安装步骤，不能只写终端命令。
- **公开素材**：截图和演示视频只能使用虚构演示数据，不得出现本机绝对路径、账号、token、真实 skill 列表、真实会话名或真实工作区名。
- **发布两条线**：npm 与 GitHub Release 必须都到位；GitHub Release 要同时上传带版本号与不带版本号的两个 `.tgz`，且逐个上传避免并发回滚。npm 发布后版本信息可能延迟几分钟才可查询，不要因短暂 404 重发同一版本。

## 6. 后续接手

1. 阅读根目录 [README.zh.md](../../README.zh.md) 与 [CONTRIBUTING.md](../../CONTRIBUTING.md)。
2. 修改后运行 `pnpm typecheck`、`pnpm exec vitest run --maxWorkers=2`、`pnpm build`。
3. 若继续调整 UI，先对照仓库 `assets/` 中的最新界面截图与 `tests/design.spec.ts` 约束。