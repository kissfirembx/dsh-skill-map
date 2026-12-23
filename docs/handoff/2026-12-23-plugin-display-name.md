# 插件显示名修正交接文档（0.7.1）

| 项目 | 内容 |
| --- | --- |
| 日期 | 2026-12-23 |
| 仓库 | [kissfirembx/dsh-skill-map](https://github.com/kissfirembx/dsh-skill-map) |
| 版本 | 0.7.1 |
| 状态 | 0.7.1 已发布到 npm 与 GitHub Release |
| 范围 | DSH 插件列表与详情页的显示名从 `@kissfire/dsh-skill-map` 改为 `dsh-skill-map`，说明跟随界面语言 |

## 原因

DSH 插件管理器通过包的 `locale/<lang>.json` 中的 `meta.title` / `meta.description` 读取插件显示文案（实现见 DSH 安装包内 `dsh-app-boot/src/package-meta.ts` 的 `readPluginMeta`）。包原先没有 `locale/` 元数据，标题按回退规则显示了 npm 包名 `@kissfire/dsh-skill-map`。npm 包名本身不能去掉 `@kissfire/` scope，否则无法持续发布。

## 改动

- 新增 `locale/{zh,en,ja,es,fr,de,ru,pt}.json`，每份含 `meta.title = "dsh-skill-map"` 与当前语言的 `meta.description`。`en.json` 是 DSH 读取其它语言词典的入口文件。
- `package.json`：`exports` 增加 `"./locale/*.json": "./locale/*.json"`，`files` 增加 `"locale/*.json"`，版本升至 `0.7.1`。
- 新增 `tests/plugin-meta.spec.ts`：守护 locale 导出声明的存在，以及 8 种语言的标题都是 `dsh-skill-map`、说明非空。

## 验证记录

| 检查项 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm exec vitest run --maxWorkers=2` | 20 个测试文件、245 项测试全部通过 |
| `pnpm build` | 通过，产物大小与 0.7.0 一致 |
| tarball 检查 | `kissfire-dsh-skill-map-0.7.1.tgz` 含 `package/locale/` 下 8 个 JSON；Node 解析器可解析 `@kissfire/dsh-skill-map/locale/<lang>.json` 并读出标题 `dsh-skill-map` |
| npm 发布验证 | 官方 registry 版本端点 200，`dist-tags.latest` 为 `0.7.1` |
| GitHub Release 验证 | `v0.7.1` 含 `kissfire-dsh-skill-map-0.7.1.tgz` 与 `kissfire-dsh-skill-map.tgz`，两个下载地址均返回 200 |

## 说明

- 发布时本机 `NPM_CONFIG_USERCONFIG` 被运行时指向沙箱内的 `.npmrc`，需要临时设置 `$env:NPM_CONFIG_USERCONFIG = "$env:USERPROFILE\.npmrc"` 再运行 `pnpm publish:npm`，否则报 `ENEEDAUTH`。
- 以后若改插件显示名或描述，只改 `locale/*.json`，不要改 npm 包名。

## 0.7.2 追加

- 插件说明去掉「还能用你自己的语言」，`package.json` 与 8 个 `locale/*.json` 的 `description` 同步精简；README 功能列表删除语言条目（多语言细节仍在工程师折叠块内保留）。
- 中英文 README 安装章节改为：首推把一段话复制给 Agent，让它运行 `dsh plugin --profile web add @kissfire/dsh-skill-map` 并重启 DSH；之后是自己动手在插件页安装，最后是 GitHub 打包文件备用。
- 验证：类型检查、`tests/plugin-meta.spec.ts` 与 `tests/design.spec.ts` 通过，构建与打包通过；npm 官方 registry `dist-tags.latest` 为 `0.7.2`；GitHub Release `v0.7.2` 两个 `.tgz` 下载均返回 200。