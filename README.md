# dsh-skill-map

中文 | [English](README.en.md)

**把装好的 skill 分好类，想用哪个一眼就找到。**

DSH 里的 skill 多了，光看名字不知道它是干什么的。这个插件在右边栏加一页「技能地图」：所有 skill 摆在一起，按你的习惯分组。分好的结果存在你自己的电脑里，升级不会丢。

![技能地图演示](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/demo.gif)

## 能做什么

- **自己分组**：新建、改名、拖动分类；skill 也能拖到别的分类。
- **点一下就复制**：点卡片复制 `/skill-name`。鼠标放上去会出现两个小按钮：换分类、看详情。
- **找得快**：点放大镜或按 Ctrl/Cmd+K 搜索；点漏斗决定这个面板管哪些 skill。
- **AI 帮忙分**：在「AI 整理」里说一句你想怎么分。它只动当前面板里的 skill，没提到的不管。
- **状态记得住**：分类默认折叠；你展开过哪些，换个会话回来还是原样。
- **一句大白话**：卡片上有一句说明；点文档图标能看完整说明和 `SKILL.md` 原文。

## 怎么装

先装好 DSH（0.3.0-rc.2 或更新）。

**最推荐：让 Agent 帮你装。** 把下面这句话复制给你的 Agent：

> 帮我安装 DSH 插件 `@kissfire/dsh-skill-map`。

装好后，右边栏会出现「技能地图」。

![装好后在右侧栏找到技能地图](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/sidebar-tab.gif)

**自己动手**：打开 DSH，左边点「插件」→ 右上角「添加插件」→ 填 `@kissfire/dsh-skill-map`，安装源不用改 → 点「安装」。

**npm 连不上，或想装固定版本**，用 GitHub 上打包好的文件：

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

没看到「技能地图」？先确认 DSH 版本够新，再把 DSH 完全关掉重开一次。

最新版本见 [npm 页面](https://www.npmjs.com/package/@kissfire/dsh-skill-map)。

## 看看界面

![技能地图主面板](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-panel.png)

![技能详情](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-detail.png)

[播放完整演示视频（MP4）](https://github.com/kissfirembx/dsh-skill-map/blob/main/assets/demo.mp4)

> 图片和视频里都是虚构的演示数据，没有真实用户信息。

## 数据放在哪

分类和设置存在 `$DSH_HOME/skill-map/map.json`，简介存在同目录的 `summaries.json`。插件只读你的 skill 文件，不会改它们。

## 给工程师看

<details>
<summary>显示位置与数据文件</summary>

- 装了 `dsh-better-sidebar` 时，它是那个侧栏里的一个页签；没装时，是官方右侧栏（`@deepseek-ai/dsh-client-ui-sidebar-right`）里的页签，第一次加载会自动打开一次。
- 两个右侧栏都没有运行时，会退到中央面板，并在侧栏面板列表放一个图标，保证总入口可用。
- 分类、范围规则和提示已读状态都在 `$DSH_HOME/skill-map/map.json`（工作区文档 v4）。文件缺失或损坏时回到「还没有工作区」的空白状态，不会自动写入未确认的分类。
- 界面和 skill 文案共用同一个语言设置：`auto` 跟随 `ctx.locale`，手动选择存在 localStorage 的 `dsh-skill-map:language`（旧键 `dsh-skill-map:description-language` 会自动迁移）。界面词典覆盖 `zh`、`en`、`ja`、`es`、`fr`、`de`、`ru`、`pt`；其他 DSH 语言的界面文字回退英文。
- AI 文案读写在 `$DSH_HOME/skill-map/summaries.auto.<lang>.json`；旧的 `summaries.auto.json` 按中文读取，旧的 `descriptions.<lang>.json` 只作为详情回退。当前语言缺少简介时显示 `data-dsh-part="copy-missing"` 提示条，等用户点按钮才触发同步，不自动调用模型。
- 用户自己的分类名和工作区名永不翻译；种子分类、默认工作区名以及 AI 新建或改名的分组跟随当前语言。`sync` 和 `workspaces/auto` 接受 BCP 47 的 `language` 字段（默认 `zh`，格式错误返回 400）。

</details>

<details>
<summary>配置</summary>

| 键 | 类型 | 含义 |
| --- | --- | --- |
| `enabled` | boolean | 宿主路由总开关。 |
| `customSkillDirs` | string[] | 官方根之外额外扫描的 skill 目录。 |
| `dshHome` | string | DSH 主目录覆盖项，工作区文档放在它下面。 |
| `agentsHome` | string | Agents 主目录覆盖项（`~/.agents`）。 |
| `syncModel` | string | 补写简介和 AI 整理使用的模型路由（`provider/model`），默认跟随当前 agent 的模型。 |

</details>

<details>
<summary>接口</summary>

| 路由 | 方法 | 含义 |
| --- | --- | --- |
| `/api/dsh-skill-map/list` | GET | 全部 skill，以及每个工作区解析后的分类、未归类、范围规则、未读变更和各语言生成简介。 |
| `/api/dsh-skill-map/save` | POST | 写入整份工作区文档（含范围规则与已读状态）。 |
| `/api/dsh-skill-map/workspaces/auto` | POST | 把当前工作区范围内的 skill、描述、来源、当前 `language` 和一句自然语言请求交给模型，模型返回编辑操作；宿主只允许改动范围内的 skill，范围外的归属保持不变（所属分类被删除除外）。 |
| `/api/dsh-skill-map/health` | GET | 健康检查，带 skill 与工作区数量。 |
| `/api/dsh-skill-map/sync` | POST | 让模型按请求的 `language`（BCP 47，默认 `zh`）补写缺失和变更的简介。 |
| `/api/dsh-skill-map/source` | GET | 按需读取单个 skill 的 `SKILL.md` 原文（`name`，可选 `cwd`），供详情抽屉的「原文」页使用。 |

</details>

<details>
<summary>安全与限制</summary>

- 最多 20 个工作区，每个工作区最多 200 个分类；分类平铺，不支持嵌套。
- 每个工作区最多 100 条包含规则和 100 条排除规则；工作区文档原子写入、容错解析，坏文件退回空白态。
- 所有路由仅接受 loopback 或已配对设备；skill 目录只读；插件只写 DSH 主目录下自己的文件。
- 「更新简介」和「AI 整理」需要 profile 里有 `llm` 服务；没有时会报告不可用，只有空白工作区的首次分类会退回内置分类表。
- 浏览器半区每天发送一次匿名安装心跳（随机 id 加包名），实现见 [src/client/telemetry.ts](src/client/telemetry.ts)。

</details>

<details>
<summary>开发与发布</summary>

```sh
pnpm install && pnpm typecheck && pnpm test && pnpm build
```

发布：升级 `package.json` 的 `version`，运行 `pnpm publish:npm`，再把 `npm pack` 的产物附到 GitHub Release。需要同时有带版本号和不带版本号的两个 `.tgz` 文件。

</details>

## 许可证

本项目基于 [MIT 许可证](LICENSE) 发布。