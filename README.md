# dsh-skill-map

中文 | [English](README.en.md)

**把装好的 skill 分好类，一眼找到要用的那个。**

DSH 里的 skill 变多以后，光看名字常常想不起它是做什么的。这个插件给 DSH 的右边栏加一页「技能地图」：把全部 skill 摆出来，按你自己的习惯分组。常用的放一起，写东西的放一起，做计划的放一起。

分好的结果存在你自己的电脑里，升级插件不会丢。

![技能地图演示](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/demo.gif)

## 它有什么用

- **自己分类**：新建、改名、拖动分类；skill 也能拖到别的分类。
- **点一下复制**：点 skill 卡片就复制 `/skill-name`。鼠标停上去会出现两个小按钮，可以换分类，也可以看详情。
- **找得快**：点放大镜或按 Ctrl/Cmd+K 搜索；点漏斗设置这个面板管理哪些 skill。
- **AI 帮忙整理**：在「AI 整理」里说一句你想怎么分。它只改你当前面板里的 skill，没提到的不会乱动。
- **状态记得住**：分类默认全部折叠；你展开或折叠过哪些分组，切到别的会话再回来也会保持原样。
- **看详情**：卡片下面有一句大白话说明；点文档图标能看完整说明和 `SKILL.md` 原文。
- **用你自己的语言**：面板和 skill 说明默认跟着 DSH 的语言走，也可以在面板里换成别的语言。

## 支持哪些语言

这个面板支持很多种语言，不只是中文和英文。它自带中文、English、日本語、Español、Français、Deutsch、Русский 和 Português 八种语言。默认跟着 DSH 的语言走；也可以点右上角「⋯ 更多」，再点「语言」自己选一种。

面板文字和 skill 的一句话说明、详细说明都用同一个语言设置。如果某个 skill 还没有当前语言的说明，面板会先显示原文，并给出一个「让 AI 补写」按钮；你不点，它就不会去叫 AI。

你自己写的分类名和面板名不会被翻译。只有默认的分类、默认的面板名，以及 AI 新建或改名的内容会跟着语言走。如果 DSH 用的是上面八种以外的语言，面板按钮会先用英文显示，AI 写的 skill 说明仍然跟着那个语言走。

## 怎么安装

先装好 DSH，版本要 0.3.0-rc.2 或更新。

### 方法一：在 DSH 里安装（推荐）

不用打开终端，点几下就行：

1. 打开 DSH。
2. 在左边点「插件」。
3. 点右上角的「添加插件」。
4. 在输入框里填上包名 `@kissfire/dsh-skill-map`，安装源那项不用改。
5. 点「安装」。装好后回到插件列表，确认这个插件的开关是开着的。如果 DSH 提示要重启，就重启一下。

然后看 DSH 的右边栏，会多出一个「技能地图」页签。点开就能用了。

想看看它最新是什么版本，可以打开 [npm 上的插件页面](https://www.npmjs.com/package/@kissfire/dsh-skill-map)。

### 方法二：用终端安装（给 `dsh web` 用户）

如果你是开 `dsh web` 用的，也可以打开终端，粘贴这一行并回车：

```sh
dsh plugin --profile web add @kissfire/dsh-skill-map
```

等它跑完，再重启 `dsh web`。右边栏里就会出现「技能地图」。

### 方法三：安装 GitHub 上打包好的文件

如果前面两种都装不上（比如连不上 npm，或者想装某一个固定版本），可以直接下载 GitHub 上打包好的文件。下面这个地址永远指向最新版：

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

装好以后，同样重启 `dsh web`。

### 装好以后怎么确认

1. 看 DSH 的右边栏有没有「技能地图」。
2. 点开能看到 skill 和分类，就装好了。还没分类的话，可以先自己建，或者点「AI 整理」让它帮你分。

如果没看到，先确认 DSH 版本够新，再把 DSH 完全关掉，重新打开一次。

## 看看界面

![技能地图主面板](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-panel.png)

![技能详情](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-detail.png)

[播放完整演示视频（MP4）](https://github.com/kissfirembx/dsh-skill-map/blob/main/assets/demo.mp4)

> 图片和视频里的 skill 都是演示用的虚构数据，不包含任何真实用户信息。

## 数据放在哪里

- 分类和面板设置放在 `$DSH_HOME/skill-map/map.json`。
- 简介和一句话说明放在 `$DSH_HOME/skill-map/summaries.json`；AI 为各语言写的说明放在旁边的 `summaries.auto.<lang>.json`。
- 插件不会修改你的 skill 文件，只会读取它们。

## 给工程师看

面向维护者的配置、接口、安全规则和开发命令都折叠在下面。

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