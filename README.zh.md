# dsh-skill-map

[English](README.md) | 中文

**它把你装的一堆 skill 分好类，找起来快得多。**

在 DSH 里装了很多 skill 以后，光看名字，常常想不起哪个才是要用的。这个插件（就是给 DSH 加功能的小程序）把它们摆到右边的一页里，让你自己分。按「写代码、写文档、处理表格」分可以，按「常用、不常用」分也可以。

分好的结果存在你自己的电脑上，插件换新版本也不会丢。

## 它能做什么

- 右边多一页，专门放 skill。
- 一个工作区就是一套分法。点顶栏的面板名称可以切换、新建或重命名面板；删除当前面板收在「⋯」菜单里（会先问你一句）。
- 每个工作区可以单独设置管理范围：点搜索图标旁的筛选按钮打开精简的范围面板，草稿态编辑包含／排除规则——内联输入名称通配规则，或在可搜索的技能／仓库勾选列表里直接勾选（已有的来源规则仍以规则标签展示）。点「保存更改」才写入，带未保存改动退出会先确认。排除规则优先于包含规则；范围外 skill 不展示、不计数，已有归属会隐藏保留，范围放宽后自动恢复。
- 点列表工具条里的「AI 整理」，用一句话（或点一条快捷建议）说想怎么改：新建、改名、删除、排序分组，把某个 skill 移到别的分组或未归类，按项目或用途重新整理。整理结果会直接写回当前面板。模型只能看到并改动当前工作区范围内的 skill，只执行你提到的改动；没提到的分类和 skill 保持原样。操作会逐条校验，名字对不上或会冲突的操作会跳过并说明；新建同名分组会复用已有分组。
- 分类能改名、拖着换位置、能删掉；skill 用鼠标拖一下就换分类。
- 每个 skill 是一张紧凑卡片：名字加一句话说明它是干什么的。点一下卡片会复制 `/skill-name`，首次使用的提示条可以关掉。鼠标停上去或键盘聚焦时，右侧露出两个图标按钮：标签图标直接打开分类选择浮层，文档图标直接打开详情抽屉。
- 详情抽屉分「概览 / 原文」两页：概览显示简介、来源与分类；原文按需读取这个 skill 的 `SKILL.md`。底栏按钮可以直接复制斜杠命令。
- 搜索平时不占位置：点搜索图标或按 Cmd/Ctrl+K 才展开搜索行，按名字和简介过滤。
- 暂时没想好放哪的，先扔进「未归类」收件箱，它一直在列表最下面。
- 新装并进入范围的 skill、卸载或离开范围的 skill，以及 AI 整理的结果，会在列表底部的次要提示条里汇总；展开能看明细，点「去分类」直接打开未归类，点「知道了」按工作区记住已读。
- 分类首次打开时默认全部折叠；展开或折叠任意分组会按工作区记在 localStorage 里，切到其他会话或重新打开面板后仍保持上次的状态。「⋯」菜单只放展开／折叠全部分类、更新简介（让 AI 补写缺失简介，不会盖掉你手写的那条）和删除当前面板。

## 怎么装

先在电脑上装好 DSH（需要 0.3.0-rc.2 或更新版本），然后在命令行里粘贴这一行，回车：

```sh
dsh plugin --profile web add @kissfire/dsh-skill-map
```

装完重启 `dsh web`，右边的标签栏里就多一个「技能地图」。

上面的装不上，还可以直接下装好的包。这个地址是固定的，永远指向最新版：

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

## 许可证

本项目基于 [MIT 许可证](LICENSE) 发布。

## 想看得更细

下面是给会用的人看的，点开折叠块。

<details>
<summary>它出现在哪里、文件存在哪、怎么换语言</summary>

- 装了 `dsh-better-sidebar`，它是那个侧栏里的一个页签；没装，就是官方右侧栏（`@deepseek-ai/dsh-client-ui-sidebar-right`）里的页签，第一次加载时自动打开一次。
- 两个右侧栏都不在跑的时候，它会退到中央面板，并在侧栏的面板列表里放一个图标，总之一定有入口。
- 分好的结果存在 `$DSH_HOME/skill-map/map.json`（工作区文档 v4，含每个工作区的范围规则与变更提示已读状态）。文件缺失或者被改坏了，就退回「还没有工作区」的空白状态，不会替你塞一套你没点过头的分类。
- 面板切换浮层底部会在存在译文缓存时出现描述语言选择：切换 skill 自己写的原文，或 `$DSH_HOME/skill-map/descriptions.<lang>.json` 里的译文。某个 skill 没有译文就显示原文。

</details>

<details>
<summary>配置</summary>

| 键 | 类型 | 含义 |
| --- | --- | --- |
| `enabled` | boolean | 宿主路由总开关。 |
| `customSkillDirs` | string[] | 官方根之外的额外 skill 扫描根。 |
| `dshHome` | string | DSH 主目录覆盖项，工作区文档放在它下面。 |
| `agentsHome` | string | Agents 主目录覆盖项（`~/.agents`）。 |
| `syncModel` | string | 补文案与 AI 调整用的模型路由（`provider/model`），默认用当前 agent 的模型。 |

</details>

<details>
<summary>接口</summary>

| 路由 | 方法 | 含义 |
| --- | --- | --- |
| `/api/dsh-skill-map/list` | GET | 全部 skill，以及每个工作区解析后的分类、未归类、范围规则产生的未读变更。 |
| `/api/dsh-skill-map/save` | POST | 写入整份工作区文档（含范围规则与已读状态）。 |
| `/api/dsh-skill-map/workspaces/auto` | POST | 把工作区现状、当前范围内的 skill 及其描述与来源、一句自然语言请求（`instruction`）交给模型，由模型返回一组编辑操作（建组／改名／删除／排序／移动 skill／改工作区名），host 只校验并改动范围内的 skill，范围外归属保持不变（除非所属分类被删除）。 |
| `/api/dsh-skill-map/health` | GET | 健康检查，带 skill 与工作区数量。 |
| `/api/dsh-skill-map/sync` | POST | 让模型补写缺失和变更的文案。 |
| `/api/dsh-skill-map/source` | GET | 按需读取单个 skill 的 `SKILL.md` 原文（`name`，可选 `cwd`），供详情抽屉的「原文」页使用。 |

</details>

<details>
<summary>安全与限制</summary>

- 最多 20 个工作区，每个最多 200 个分类；分类是平铺的，不支持嵌套。
- 每个工作区最多 100 条包含规则与 100 条排除规则；工作区文档原子写入、容错解析，坏文件退回空白态。
- 所有路由只认 loopback（或已配对设备），skill 目录只读；插件只写 DSH 主目录下自己的文件。
- 「更新简介」和「AI 整理」需要 profile 里有 `llm` 服务；没有时报告不可用，只有空白工作区的首次分类会退回内置分类表。
- 浏览器半区每天发一次匿名安装心跳（随机 id 加包名），实现见 [src/client/telemetry.ts](src/client/telemetry.ts)。

</details>

<details>
<summary>开发与发布</summary>

```sh
pnpm install && pnpm typecheck && pnpm test && pnpm build
```

发布：升 `package.json` 的 `version`，跑 `pnpm publish:npm`，再把 `npm pack` 的产物附到 GitHub Release。

</details>
