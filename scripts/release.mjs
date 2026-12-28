#!/usr/bin/env node
/**
 * 一条命令完成一次发布：前置检查 -> typecheck / test / build -> 发 npm ->
 * 打包两个 tgz -> 建 GitHub Release -> 逐个上传 -> 验证。
 *
 * 用法（在仓库根目录）：
 *   pnpm release          真正发布。会改动 npm 与 GitHub，必须先得到用户明确同意。
 *   pnpm release:dry      只做前置检查并打印将要执行的步骤，不发布任何东西。
 *
 * 发布脚本只在人显式运行它时才动作；git push、CI 都不会触发发布。
 */
import { spawnSync } from 'node:child_process'
import { setDefaultResultOrder } from 'node:dns'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const REGISTRY = 'https://registry.npmjs.org/'
const IS_WIN = process.platform === 'win32'
const DRY_RUN = process.argv.includes('--dry-run')
const HELP = process.argv.includes('--help') || process.argv.includes('-h')
const SLEEP = (ms) => new Promise((done) => setTimeout(done, ms))

// 有机器解析 npm 域名时先拿到 IPv6 而超时（本机踩过），优先走 IPv4
setDefaultResultOrder('ipv4first')

class ReleaseError extends Error {}

function log(message) {
  console.log(`[release] ${message}`)
}

/** 抛出让顶层统一打印并以非零码退出，不在有挂起连接时硬调 process.exit。 */
function fail(message) {
  throw new ReleaseError(message)
}

/** Windows 的 cmd.exe 需要自己给带空格或特殊符号的参数加引号。 */
function quoteArg(arg) {
  if (!IS_WIN) return arg
  return /[\s"&|<>^()]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg
}

function run(cmd, args = [], { capture = false, allowFailure = false } = {}) {
  const options = {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  }
  const result = IS_WIN
    ? spawnSync([cmd, ...args].map(quoteArg).join(' '), { ...options, shell: true })
    : spawnSync(cmd, args, options)
  if (result.error) fail(`无法运行 ${cmd}：${result.error.message}`)
  const ok = result.status === 0
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  if (!ok && !allowFailure) {
    const detail = capture ? `\n${(stderr || stdout).trim()}` : ''
    fail(`${cmd} ${args.join(' ')} 失败（退出码 ${result.status}）${detail}`)
  }
  return { ok, stdout, stderr, status: result.status }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 从 package.json 的 repository.url 里取出 owner/repo。 */
function repoSlug(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url
  const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url ?? '')
  if (!match) fail(`无法从 package.json 的 repository 解析出 GitHub 仓库：${url}`)
  return match[1]
}

/** 取 CHANGELOG.md 里这一版的正文（`## [x.y.z]` 到下一个 `## ` 之间）。 */
function readChangelogSection(version) {
  const file = join(ROOT, 'CHANGELOG.md')
  if (!existsSync(file)) return null
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  const heading = new RegExp(`^##\\s+\\[?${escapeRegExp(version)}\\]?(?:\\s|$)`)
  const start = lines.findIndex((line) => heading.test(line))
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) {
      end = i
      break
    }
  }
  const body = lines.slice(start + 1, end).join('\n').trim()
  return body || null
}

function usage() {
  console.log(`用法：
  pnpm release       发布当前 package.json 的版本到 npm 和 GitHub Release
  pnpm release:dry   只检查、不发布
  node scripts/release.mjs --help

发布前必须确认：
  - 工作区干净，位于 main，且与 origin/main 同步
  - package.json 的 version 没有在 npm 和 GitHub 上出现过
  - CHANGELOG.md 里有这一版的条目（会当作 GitHub Release 的说明）`)
}

async function main() {
  if (HELP) {
    usage()
    return
  }

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const version = pkg.version
  const tag = `v${version}`
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? '')) {
    fail(`package.json 的 version 不是合法的版本号：${version}`)
  }
  const slug = repoSlug(pkg.repository)
  // npm pack 对带 scope 的包输出 @scope/name -> scope-name-version.tgz
  const baseName = pkg.name.replace(/^@/, '').replace('/', '-')
  const versionedFile = `${baseName}-${version}.tgz`
  const unversionedFile = `${baseName}.tgz`
  const releaseDir = join(ROOT, 'local', 'release')

  log(`版本：${pkg.name}@${version}（tag ${tag}，仓库 ${slug}）`)
  if (DRY_RUN) log('干跑模式：只检查，不发布任何东西')

  // 1. git 状态：干净、在 main、与 origin/main 同步
  const status = run('git', ['status', '--porcelain'], { capture: true })
  if (status.stdout.trim()) {
    fail('工作区有未提交的改动。先提交并推送，再发布。')
  }
  const branch = run('git', ['branch', '--show-current'], { capture: true }).stdout.trim()
  if (branch !== 'main') {
    fail(`当前分支是 ${branch || '（游离 HEAD）'}，发布必须在 main 上进行。`)
  }
  const fetched = run('git', ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { capture: true, allowFailure: true })
  if (!fetched.ok) {
    fail(`无法拉取 origin/main：${(fetched.stderr || fetched.stdout).trim()}\n检查网络与远端配置后再试。`)
  }
  const head = run('git', ['rev-parse', 'HEAD'], { capture: true }).stdout.trim()
  const remote = run('git', ['rev-parse', 'origin/main'], { capture: true }).stdout.trim()
  if (head !== remote) {
    fail('本地 main 与 origin/main 不一致。先 git push（或 git pull）对齐，再发布。')
  }

  // 2. npm 上不能已经有这个版本；直接查官方 registry，绕开本机 .npmrc 的镜像
  const npmUrl = `${REGISTRY}${pkg.name.replace('/', '%2F')}`
  let npmMeta
  try {
    const response = await fetch(npmUrl, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    })
    if (response.status === 404) npmMeta = { versions: {} }
    else if (!response.ok) throw new Error(`HTTP ${response.status}`)
    else npmMeta = await response.json()
  } catch (error) {
    fail(`无法查询 npm registry：${error.message}`)
  }
  if (npmMeta.versions?.[version]) {
    fail(`npm 上已经存在 ${pkg.name}@${version}。升 package.json 的 version 后再发布。`)
  }

  // 3. GitHub 上不能已经有同名 tag 或 Release
  const tagOnRemote = run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { capture: true })
  if (tagOnRemote.stdout.trim()) {
    fail(`远端已经存在 tag ${tag}。升 package.json 的 version 后再发布。`)
  }
  const releaseCheck = run('gh', ['api', `repos/${slug}/releases/tags/${tag}`], { capture: true, allowFailure: true })
  if (releaseCheck.ok) {
    fail(`GitHub 上已经存在 ${tag} 的 Release。升 package.json 的 version 后再发布。`)
  }
  if (!/HTTP 404|Not Found/i.test(`${releaseCheck.stderr}\n${releaseCheck.stdout}`)) {
    fail(`无法确认 GitHub Release 是否已存在：${(releaseCheck.stderr || releaseCheck.stdout).trim()}`)
  }

  // 4. CHANGELOG 里必须有这一版的条目，当作 Release 说明
  const notes = readChangelogSection(version)
  if (!notes) {
    fail(`CHANGELOG.md 里找不到 ${version} 的条目。先在文件顶部补上 \`## [${version}] - 日期\` 一节再发布。`)
  }

  if (DRY_RUN) {
    log('前置检查全部通过。真正发布会依次执行：')
    log('  pnpm typecheck && pnpm test && pnpm build')
    log(`  npm publish --ignore-scripts --access public --registry=${REGISTRY}`)
    log(`  npm pack --ignore-scripts --pack-destination local/release（同时生成 ${versionedFile} 与 ${unversionedFile} 两份）`)
    log(`  gh release create ${tag} --title ${tag} --notes-file <CHANGELOG 中 ${version} 的条目>`)
    log(`  gh release upload ${tag} ${versionedFile}`)
    log(`  gh release upload ${tag} ${unversionedFile}`)
    log('  验证 npm 版本与 Release 的两个资源')
    return
  }

  // 5. 本地检查与构建
  log('类型检查...')
  run('pnpm', ['typecheck'])
  log('测试...')
  run('pnpm', ['test'])
  log('构建...')
  run('pnpm', ['build'])

  // 6. 发 npm。脚本里显式指定官方 registry：本机 .npmrc 指向 npmmirror（只读镜像）。
  log(`发布到 npm：${pkg.name}@${version}...`)
  run('npm', ['publish', '--ignore-scripts', '--access', 'public', `--registry=${REGISTRY}`])
  log('npm 已接受发布（成功的 PUT 返回 202）。registry 可能要过几分钟才能查到新版本，这是正常的，不要重发。')

  // 7. 打包两个 tgz 到 local/release/
  log('打包压缩包...')
  mkdirSync(releaseDir, { recursive: true })
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', releaseDir])
  const versionedPath = join(releaseDir, versionedFile)
  const unversionedPath = join(releaseDir, unversionedFile)
  if (!existsSync(versionedPath)) {
    fail(`npm pack 之后没找到 ${versionedPath}`)
  }
  // 不带版本号的那份是 GitHub 固定链接 releases/latest/download/<name>.tgz 的目标
  copyFileSync(versionedPath, unversionedPath)

  // 8. 建 GitHub Release：先建空 Release，再逐个上传资源
  //    （两个资源一起传，遇到一次 408 会整单回滚）
  log(`创建 GitHub Release ${tag}...`)
  const scratch = mkdtempSync(join(tmpdir(), 'dsh-skill-map-release-'))
  const notesFile = join(scratch, 'notes.md')
  writeFileSync(notesFile, `${notes}\n`, 'utf8')
  try {
    run('gh', ['release', 'create', tag, '--repo', slug, '--title', tag, '--notes-file', notesFile])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  for (const file of [versionedFile, unversionedFile]) {
    log(`上传 ${file}...`)
    run('gh', ['release', 'upload', tag, join(releaseDir, file), '--repo', slug, '--clobber'])
  }

  // 9. 验证：Release 的两个资源都在；npm 官方 registry 能查到这一版
  log('验证 GitHub Release 资源...')
  const view = run('gh', ['release', 'view', tag, '--repo', slug, '--json', 'assets', '--jq', '.assets[].name'], { capture: true })
  const assets = view.stdout.trim().split(/\r?\n/).filter(Boolean)
  const missing = [versionedFile, unversionedFile].filter((name) => !assets.includes(name))
  if (missing.length) fail(`${tag} 缺少资源：${missing.join('、')}（已上传的：${assets.join('、') || '无'}）`)
  log(`GitHub Release ${tag} 资源齐全：${versionedFile}、${unversionedFile}`)

  log('验证 npm 版本（官方 registry，刚发布可能要等几分钟）...')
  let npmVisible = false
  let latest = null
  for (let attempt = 1; attempt <= 8 && !npmVisible; attempt++) {
    try {
      const response = await fetch(npmUrl, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(15000),
      })
      if (response.ok) {
        const meta = await response.json()
        npmVisible = Boolean(meta.versions?.[version])
        latest = meta['dist-tags']?.latest ?? null
      }
    } catch {
      // 网络抖动不算失败，继续等下一轮
    }
    if (!npmVisible && attempt < 8) await SLEEP(15000)
  }
  if (!npmVisible) {
    log(`npm 已接受 ${version}，但官方 registry 还没查到。通常 1–3 分钟后生效，稍后手动复查：${npmUrl}`)
  } else {
    log(`npm 已可查到 ${version}，dist-tags.latest = ${latest}`)
  }

  log('发布完成。两个下载地址：')
  log(`  https://github.com/${slug}/releases/download/${tag}/${versionedFile}`)
  log(`  https://github.com/${slug}/releases/download/${tag}/${unversionedFile}`)
  log(`  固定链接（永远指向最新版）：https://github.com/${slug}/releases/latest/download/${unversionedFile}`)
}

main().catch((error) => {
  if (error instanceof ReleaseError) {
    console.error(`\n[release] 失败：${error.message}`)
  } else {
    console.error(error?.stack ?? String(error))
  }
  process.exitCode = 1
})
