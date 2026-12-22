# DSH Skill Map UI 重构与多语言交接文档

| 项目 | 内容 |
| --- | --- |
| 日期 | 2026-12-22 |
| 仓库 | [kissfirembx/dsh-skill-map](https://github.com/kissfirembx/dsh-skill-map) |
| 版本 | 0.7.0 |
| 状态 | 0.7.0 已发布到 npm 与 GitHub Release |
| 范围 | 界面重构、统一语言设置与多语言简介、插件图标、标题栏清理、语言入口迁移、默认中文 README 与公开素材更新 |

## 1. 摘要

本项目是独立的 DSH Web GUI 插件，在右侧栏提供「技能地图」页签。0.5.2 完成了极简工具台界面、范围草稿编辑、按需读取 `SKILL.md` 原文、悬停复制提示样式和分组展开状态持久化；0.6.0 在此基础上加入统一语言设置：

- 一个语言开关同时控制插件界面和 skill 的 brief / detail 简介；
- 默认跟随 DSH 语言（`auto`），也可以点右上角「更多」→「语言」手动选择；
- 自带 `zh/en/ja/es/fr/de/ru/pt` 八种界面词典，其他 DSH 语言界面回退英文，AI 生成内容仍跟随实际语言标签；
- 当前语言缺少简介时显示原文与「让 AI 补写」按钮，不自动调用模型；
- 已有用户分类名和面板名不翻译，只有默认种子分类、默认工作区名与 AI 新建内容跟随语言。

0.7.0 在此前基础上新增插件图标（`icon.svg`），移除标题栏左侧多余品牌立方体，把语言选择器从面板切换浮层迁到「更多」菜单下的独立语言选择层，并将 GitHub 默认 `README.md` 改为中文（英文版为 `README.en.md`）。

功能行为、配置、路由与安全规则以根目录 `README.md`（中文） / `README.en.md`（英文）和仓库内测试为准，本文只记录接手所需的决策、关键文件、验证结果和注意事项。

## 2. 交付内容

### 2.1 主面板与交互（0.5.2 定稿）

- 重写 `src/client/SkillMapPanel.tsx` 与 `src/client/skill-map-panel.module.css`，对齐定稿原型：顶栏、搜索、筛选、更多菜单、列表工具条、紧凑技能卡片、详情抽屉、范围编辑器、AI 整理抽屉和底部变更条。
- 字体层级明确区分分类与技能：分类标题 13px / 600，技能名 12px / 500，说明 11px / 400；`tests/design.spec.ts` 守护分类标题的字号和字重都高于技能名。
- 搜索默认收起，支持 Cmd/Ctrl+K 或点击展开；按名称与简介过滤。
- 技能卡片悬停或聚焦时显示两个纯图标操作：分类选择与技能详情。
- 分组首次打开默认全部折叠；展开状态按工作区保存到 localStorage 键 `dsh-skill-map:expanded-categories`，切换工作区、切会话重挂载或刷新后保留各自状态。

### 2.2 详情抽屉与原文路由

- `/api/dsh-skill-map/source` 按 `name`（必填）与可选 `cwd` 读取单个 `SKILL.md` 原文。
- 详情抽屉的「原文」页打开时懒加载并缓存原文，避免把全部原文放入 list payload。

### 2.3 范围编辑器

- 草稿态编辑：包含／排除规则 chips、单行规则添加器、技能／仓库分段勾选列表、实时预览管理数量。
- 点「保存更改」才写入；带未保存改动退出时弹出确认。
- 排除规则优先于包含规则；范围外 skill 不展示、不计数，已有归属隐藏保留，放宽范围后恢复。

### 2.4 样式修复

- 强调色改用 `var(--dsw-alias-trajectory-accent, var(--dsw-static-blue-500))`，避免 `--dsw-alias-state-business-primary` 在当前主题下解析为陶土橙。
- 使用 `.skill .descHover code` 提升选择器特异度，覆盖 `dsh-claude-style` 对行内 `code` 的全局样式，使悬停时的 `/skill-name` 保持蓝色胶囊效果。
- `build/tsdown.client.ts` 遇到同 `data-plugin-css` 的旧 `<style>` 时刷新 `textContent`，避免桌面端热重载后旧 class hash 配新 classMap 导致裸 HTML。

### 2.5 统一语言与技能简介多语言（0.6.0）

- **语言核心**：[src/core/language.ts](../../src/core/language.ts) 定义 8 个 DSH 内置语言、`AUTO_LANGUAGE='auto'`、BCP 47 校验、语言显示名和默认工作区名。
- **统一设置**：localStorage 键 `dsh-skill-map:language`；旧键 `dsh-skill-map:description-language` 自动迁移，`source` 迁为 `auto`。`src/client/panel-helpers.ts` 订阅 DSH locale 与手动选择，`SkillMapPanel.tsx` 通过 `useSyncExternalStore` 同步刷新界面文案和技能简介。
- **八种界面词典**：`src/client/locales.ts` 与 `locales.ja.ts / es / fr / de / ru / pt`，每种 244 个 key 与中文 key 源完全对齐；`src/client/index.ts` 注册全部 8 个 locale 并订阅 `ctx.locale`。未知语言界面回退英文。
- **技能文案**：机器生成内容按语言写入 `$DSH_HOME/skill-map/summaries.auto.<lang>.json`；旧 `summaries.auto.json` 作为中文回退读取；旧 `descriptions.<lang>.json` 只作 detail 回退。`sync` 和 `workspaces/auto` 接受 `language`（默认 `zh`，非法值 400）。当前语言缺简介时显示 `data-dsh-part="copy-missing"` 提示条，点击才调用 `api.sync(language)`。
- **内容跟随语言**：`taxonomy.ts` 的 15 个种子分类有 8 种语言名称；`seedMapState`、`seedClassification`、AI organize prompt 与默认工作区名跟随语言。已有分类名、面板名永不翻译。
- **语言选择器**：右上角「更多」菜单中的 `[data-menu="language"]`，点击打开 `[data-dsh-view="language"]` 底部 sheet；选项为「跟随 DSH」加 8 种语言（`[data-language-option]`，共 9 项）。面板切换浮层只保留工作区切换、重命名和新建面板，不再包含语言选择。

### 2.6 文档与公开素材

- 中英文 README 成对更新：`README.md` 为默认中文，`README.en.md` 为英文；说明支持多语言且不止中英文，默认跟随 DSH，可在右上角「更多」→「语言」切换；缺少当前语言简介时显示「让 AI 补写」按钮；用户自建分类不翻译。
- 公开素材全部虚构数据：
  - 中文 README 使用 `assets/demo.gif`、`assets/demo.mp4`、`assets/skill-map-panel.png`、`assets/skill-map-detail.png`；
  - 英文 README 使用 `assets/demo-en.gif`、`assets/demo-en.mp4`、`assets/skill-map-panel-en.png`、`assets/skill-map-detail-en.png`；
  - 视频只展示虚构的 15 个 skill、英文演示分类与英文 UI，舞台遮盖真实 DSH 页面，不出现本机路径、账号、token 或真实数据。
- `package.json` 的 `description` 与 GitHub 仓库简介同步为中文：`把 DSH 里的 skill 分好类，一眼找到要用的那个，还能用你自己的语言。`
- 版本说明使用三年级小孩能看懂的短句，只讲用户能看到的变化，不贴内部文件名或实现细节。
- 代码提交：`72d9866 feat: add unified multi-language support`；0.6.0 已发布到 npm 与 [GitHub Release v0.6.0](https://github.com/kissfirembx/dsh-skill-map/releases/tag/v0.6.0)。
- 0.7.0 提交：`2bda98b feat: add plugin icon and move language picker to more menu`；已发布到 npm 与 [GitHub Release v0.7.0](https://github.com/kissfirembx/dsh-skill-map/releases/tag/v0.7.0)。

## 3. 关键文件

| 文件 | 作用 |
| --- | --- |
| [src/core/language.ts](../../src/core/language.ts) | 语言常量、BCP 47 校验、显示名和默认工作区名 |
| [src/client/SkillMapPanel.tsx](../../src/client/SkillMapPanel.tsx) | 主面板、详情、范围、AI 整理、语言切换与缺失简介提示条 |
| [src/client/skill-map-panel.module.css](../../src/client/skill-map-panel.module.css) | 面板样式与主题 token 映射 |
| [src/client/locales.ts](../../src/client/locales.ts) | 中文 key 源、英文及六种额外语言词典导出 |
| [src/client/panel-helpers.ts](../../src/client/panel-helpers.ts) | 语言状态、localStorage 迁移、字典与翻译插值 |
| [src/skill-summaries.ts](../../src/skill-summaries.ts) | 手写与多语言机器简介读写 |
| [src/routes.ts](../../src/routes.ts) | host 路由：list / save / auto / sync / source / health |
| [src/core/taxonomy.ts](../../src/core/taxonomy.ts) | 多语言种子分类 |
| [src/classify.ts](../../src/classify.ts) / [src/sync.ts](../../src/sync.ts) | 语言感知的 AI 整理与简介补写 prompt |
| [README.md](../../README.md) / [README.en.md](../../README.en.md) | 成对的产品介绍、安装说明、截图与视频引用；`README.md` 为 GitHub 默认中文 |
| [icon.svg](../../icon.svg) | 插件图标（36×36 渐变定位针加三条列表线），通过 `package.json` 的 `icon` / `exports["./icon"]` / `files` 暴露 |
| `assets/` | 中英文脱敏截图与演示动画（GIF、MP4） |

更细的架构契约、存储格式、安全语义与发布流程见 [README.md](../../README.md)、[README.en.md](../../README.en.md) 与 [CONTRIBUTING.md](../../CONTRIBUTING.md)。

## 4. 验证记录

| 检查项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过；0.7.0 再次通过 |
| `pnpm exec vitest run ...` | 2026-12-22 分批运行 19 个测试文件、243 项测试全部通过（Windows 本机并发 worker 可能挂起，分成 3 + 14 + 2 个文件运行）；`tests/design.spec.ts` 校验 8 种语言 244 个 key 对齐 |
| `pnpm build` | 通过，产出 `lib/index.js` 与 `lib/client.js`；0.7.0 产物约 124.20 kB / 314.53 kB |
| 真实 DSH Web 多语言验证 | 英文切换后 UI 文案为英文、技能简介读 `localizedSummaries.en`；0.7.0 验证切换面板浮层无语言选择器、语言选择层 9 个选项、选择英文后 UI 立即切换，控制台无错误 |
| 插件图标验证 | 重启 DSH Web 后「插件 → 已安装」中 `@kissfire/dsh-skill-map` 显示新渐变定位针图标；面板标题栏不再显示立方体 |
| 公开素材检查 | 中英文截图已按 0.7.0 界面重新生成（无标题栏立方体）；英文截图与视频使用虚构数据 |
| npm 发布验证 | 0.6.0 与 0.7.0 均验证官方 registry：0.7.0 版本端点 200、`dist-tags.latest` 为 `0.7.0`；包描述与 GitHub 仓库描述一致为中文 |
| GitHub Release 验证 | `v0.7.0` 含 `kissfire-dsh-skill-map-0.7.0.tgz` 与 `kissfire-dsh-skill-map.tgz`；两个下载地址均返回 200；默认 `README.md` 与 `README.en.md` 可访问 |

说明：

- Windows 本机直接运行 `pnpm test` 可能因并发 worker 启动超时；优先使用 `pnpm exec vitest run --maxWorkers=2`。CI 使用标准 `pnpm test`。
- DSH Web 启动后插件注册需要数秒；自动化脚本应等待入口按钮出现，不能固定 2–4 秒就断言失败。

## 5. 约束与注意事项

- **语言一致性**：界面与技能简介共用 `dsh-skill-map:language`；新增语言时需同步 `language.ts` 的 `SUPPORTED_LANGUAGE_IDS`、`LANGUAGE_LABELS`、新词典文件与 `DICTIONARIES`，并保持与中文 key 源完全对齐。
- **内容回退顺序**：中文下手写 `summaries.json` 优先于生成副本和原文；非中文下当前语言生成副本优先，之后回退手写或原文。缺失当前语言简介时不得自动调用模型，必须等用户点「让 AI 补写」。
- **不翻译用户数据**：已有分类名和面板名保持原样；只有种子分类、默认工作区名和 AI 新建内容跟随语言。
- **CSS 注入**：桌面端热重载或插件重挂载会保留旧的 `<style data-plugin-css="...">`，必须更新其 `textContent`，不能跳过，否则面板会显示为裸 HTML。
- **主题覆盖**：第三方插件 `dsh-claude-style` 会用 `body[data-dsh-claude-style] code:not(pre code)` 覆盖所有行内 `code`；悬停复制提示必须保留 `.skill .descHover code` 的高特异度选择器。
- **路由同步**：`src/routes.ts` 的 `ROUTES` 与 `src/client/api.ts` 的 `API` 是两处手工镜像，新增或改动路由时必须同步两处。
- **工作区文档**：`$DSH_HOME/skill-map/map.json` 是 v4 工作区文档；写入走 `map-store.ts` 的严格校验，不要绕过它直接写文件。
- **设计门禁**：`tests/design.spec.ts` 要求无颜色字面量与阴影、字重仅 400/500/600、保留 `prefers-reduced-motion`、八种语言文案键与占位符对齐。
- **文档同步**：`README.md`（中文，GitHub 默认）与 `README.en.md`（英文）成对同步；英文 README 配英文视频和英文截图，中文 README 配中文视频和中文截图；两者都要写明支持不止中英文的多语言能力。`README.zh.md` 已移除。
- **公开素材**：截图和演示视频只能使用虚构演示数据，不得出现本机绝对路径、账号、token、真实 skill 列表、真实会话名或真实工作区名。
- **发布两条线**：npm 与 GitHub Release 必须都到位；GitHub Release 同时上传带版本号与不带版本号的两个 `.tgz`，逐个上传避免并发回滚。npm 发布后版本信息可能延迟几分钟才可查询，不要因短暂 404 重发同一版本。

## 6. 后续接手

1. 阅读根目录 [README.md](../../README.md)（默认中文）、[README.en.md](../../README.en.md) 与 [CONTRIBUTING.md](../../CONTRIBUTING.md)。
2. 修改后运行 `pnpm typecheck`、`pnpm exec vitest run --maxWorkers=2`、`pnpm build`。
3. 若继续调整 UI 或多语言，先对照 `assets/` 中最新中英文界面截图、`tests/design.spec.ts` 与 `src/core/language.ts` 的约束。