# Contributing

Thanks for taking the time to help. This is a small plugin; keep changes focused and the codebase stays easy to follow.

## Report a bug

Open an issue and include the DSH version, this plugin's version, your OS, and the steps that reproduce the problem. A screenshot of the panel helps.

## Set up

Node 24+ and pnpm 10.

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

CI runs the same four commands on every push and pull request, so a pull request has to pass them.

## Open a pull request

- One topic per pull request.
- Behaviour changes come with tests under `tests/`; keep them next to the module they cover.
- `README.md` (Chinese) and `README.en.md` (English) are a pair — change one, change the other.
- User-facing strings live in `src/client/locales.ts`; add the Chinese and English text together.
- Style: official theme tokens only (`--dsw-*`), no colour literals, no emoji in UI copy or comments.

## Releasing

A release is for code, user-visible behaviour, or the plugin description in `locale/*.json`. Docs, README, screenshots and the GitHub repository description do not need one: commit and push them without touching the version or npm.

Maintainers release in one step:

1. Bump `version` in `package.json`, and add a section for that version at the top of `CHANGELOG.md` in plain language (it becomes the GitHub Release notes).
2. Commit and push to `main`.
3. Run `pnpm release`. The script checks that the tree is clean and in sync with `origin/main`, that the version is unused on npm and GitHub, and that `CHANGELOG.md` has the entry; then it runs typecheck, test and build, publishes to npm, packs both tarballs (`name-version.tgz` and `name.tgz`) into `local/release/`, creates the GitHub Release and uploads the two assets one at a time, then verifies both.

`pnpm release:dry` runs the checks and prints the steps without publishing. Do not run `npm publish` directly: the script keeps `git tag`, `package.json`, npm `latest` and the GitHub Release on the same version.

## License

Anything you submit is published under the [MIT License](LICENSE).

---

# 贡献说明

## 报告问题

开 issue 时写清 DSH 版本、本插件版本、系统，以及复现步骤。能附面板截图更好。

## 本地开发

Node 24+ 与 pnpm 10。

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

CI 每次推送和 PR 都跑这四条，PR 必须全绿。

## 提 PR

- 一个 PR 只做一件事。
- 改行为要带测试，测试放 `tests/`，跟着模块走。
- `README.md`（中文）与 `README.en.md`（英文）是一对，改一份就要同步另一份。
- 界面文案在 `src/client/locales.ts`，中文和英文一起补。
- 样式只用官方主题 token（`--dsw-*`），不写颜色字面量；界面文案与注释不用 emoji。

## 发布

只有改代码、改用户能看到的行为，或改 `locale/*.json` 里的插件简介时才需要发版。README、文档、截图和 GitHub 仓库简介都不用发版，直接提交推送即可，不碰版本号也不碰 npm。

维护者发版只走一条命令：

1. 升 `package.json` 的 `version`，并在 `CHANGELOG.md` 顶部用大白话补上这一版的一节（它会直接成为 GitHub Release 的说明）。
2. 提交并推送到 `main`。
3. 运行 `pnpm release`。脚本会先检查：工作区干净并与 `origin/main` 同步、这个版本号在 npm 和 GitHub 上都没出现过、`CHANGELOG.md` 里有这一版的条目；然后依次跑 typecheck、test、build，发布到 npm，把两个压缩包（`name-version.tgz` 与 `name.tgz`）打进 `local/release/`，建 GitHub Release 并逐个上传两个资源，最后验证两边都能查到。

`pnpm release:dry` 只做检查并打印将要执行的步骤，不发布。不要直接运行 `npm publish`：这个脚本保证 git tag、`package.json`、npm 的 `latest` 和 GitHub Release 四处版本一致。

## 许可证

提交的内容按 [MIT 许可证](LICENSE) 发布。
