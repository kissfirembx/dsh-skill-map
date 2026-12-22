# dsh-skill-map

[中文](README.md) | English

**Sort all your skills into groups, so you can find the one you need fast.**

When you install a lot of skills in DSH, their names no longer tell you what they do. This plugin adds one page called "Skill Map" to the right sidebar. It shows every skill in one place and lets you group them your own way: often-used ones together, writing ones together, planning ones together.

Your groups are saved on your own computer, so upgrading the plugin will not wipe them.

![Skill Map demo](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/demo-en.gif)

## What it can do

- **Make your own groups**: create, rename and drag groups. You can also drag a skill into another group.
- **Click to copy**: click a skill card to copy `/skill-name`. Hover over a card to see two small buttons: one changes its group, the other opens details.
- **Find things fast**: click the magnifier or press Ctrl/Cmd+K to search. Click the funnel to choose which skills this panel manages.
- **Ask AI to tidy up**: tell "AI Organize" how you want things grouped. It only changes skills inside the current panel and leaves everything you did not mention alone.
- **Remember what was open**: groups start collapsed. When you expand or collapse groups, that state is remembered after switching sessions or reopening the panel.
- **See details**: each card shows a one-line explanation. Click the document icon to read the full description and the raw `SKILL.md`.
- **Work in your language**: the panel and skill explanations follow the DSH language, and you can choose another language inside the panel.

## Languages

The panel works in many languages, not just Chinese and English. It comes with Chinese, English, Japanese, Spanish, French, German, Russian and Portuguese. By default it follows the language of DSH. You can also click "More" at the top right, then click "Language" to pick one yourself.

The same language setting is used for the one-line and full descriptions of skills. If a skill has no description in the chosen language yet, the panel still shows its original text and offers a "Let AI fill in" button. It only asks AI when you click that button.

Your own group names and panel names stay as you wrote them. Only the starter groups and new text made by AI follow the chosen language. If DSH uses a language outside the eight above, the panel buttons fall back to English, and AI-written descriptions still follow that DSH language.

## Install

Install DSH first, version 0.3.0-rc.2 or newer.

### Option 1: Install inside DSH (recommended)

No terminal needed. Just click a few times:

1. Open DSH.
2. Click "Plugins" on the left.
3. Click "Add plugin" in the top-right corner.
4. Type the package name `@kissfire/dsh-skill-map` into the box. Leave the install source as it is.
5. Click "Install". After it finishes, go back to the plugin list and make sure its switch is on. If DSH asks you to restart, restart it.

Then look at the DSH right sidebar: there is a new "Skill Map" tab. Open it and you are ready.

You can check the [plugin page on npm](https://www.npmjs.com/package/@kissfire/dsh-skill-map) to see the latest version.

### Option 2: Install with a terminal (for `dsh web`)

If you use `dsh web`, you can also open a terminal, paste this line, and press Enter:

```sh
dsh plugin --profile web add @kissfire/dsh-skill-map
```

When it finishes, restart `dsh web`. The right sidebar will then have a "Skill Map" tab.

### Option 3: Install the ready-made file from GitHub

If the first two options do not work (for example, npm cannot be reached, or you want one fixed version), you can download the ready-built file from GitHub. This link never changes and always points at the newest release:

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

After it finishes, restart `dsh web` the same way.

### Check that it worked

1. Look for "Skill Map" in the DSH right sidebar.
2. Open it. If you can see your skills and groups, it is ready. If there are no groups yet, make one yourself or click "AI Organize" to let AI sort them.

If the tab does not show up, first make sure your DSH version is new enough, then fully close DSH and open it again.

## Screenshots

![Skill Map panel](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-panel-en.png)

![Skill details](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-detail-en.png)

[Play the full demo video (MP4)](https://github.com/kissfirembx/dsh-skill-map/blob/main/assets/demo-en.mp4)

> All skills shown in the images and video are fake demo data. No real user information is included.

## Where data lives

- Groups and panel settings live in `$DSH_HOME/skill-map/map.json`.
- Short descriptions and one-line summaries live in `$DSH_HOME/skill-map/summaries.json`. AI-written descriptions for each language live next to it in `summaries.auto.<lang>.json`.
- The plugin never changes your skill files; it only reads them.

## For engineers

Config, routes, security rules and development commands are folded below.

<details>
<summary>Where it shows up and data files</summary>

- With `dsh-better-sidebar` installed it is a tab in that sidebar; without it, it is a tab in the official right sidebar (`@deepseek-ai/dsh-client-ui-sidebar-right`) and opens once on first load.
- When neither right sidebar is running, it falls back to a central panel and adds an icon in the sidebar panel list, so there is always an entry point.
- Groups, scope rules and notice read state live in `$DSH_HOME/skill-map/map.json` (workspace document v4). A missing or broken file falls back to the blank "no workspace yet" state instead of writing a classification you never confirmed.
- One language setting drives both the UI and skill copy: `auto` follows `ctx.locale`, and a manual pick is stored in localStorage `dsh-skill-map:language` (the old `dsh-skill-map:description-language` key migrates to it). UI dictionaries cover `zh`, `en`, `ja`, `es`, `fr`, `de`, `ru`, `pt`; any other DSH language falls back to English for UI text.
- AI copy is read from and written to `$DSH_HOME/skill-map/summaries.auto.<lang>.json`; the legacy `summaries.auto.json` is treated as Chinese, and legacy `descriptions.<lang>.json` only acts as a detail fallback. A missing current-language row shows the `data-dsh-part="copy-missing"` bar and waits for the user to run sync; it does not call the model automatically.
- User category names and workspace names are never translated. Seed categories, default workspace names, and AI-created or AI-renamed groups follow the active language. `sync` and `workspaces/auto` accept a BCP 47 `language` field (default `zh`; malformed values return 400).

</details>

<details>
<summary>Config</summary>

| Key | Type | Meaning |
| --- | --- | --- |
| `enabled` | boolean | Master switch for the host routes. |
| `customSkillDirs` | string[] | Extra skill roots to scan besides the official ones. |
| `dshHome` | string | DSH home override; the workspace document lives under it. |
| `agentsHome` | string | Agents home override (`~/.agents`). |
| `syncModel` | string | Model route (`provider/model`) used by description sync and AI organize. Defaults to the current agent model. |

</details>

<details>
<summary>Routes</summary>

| Route | Method | Meaning |
| --- | --- | --- |
| `/api/dsh-skill-map/list` | GET | Every skill, plus each workspace with its resolved categories, unassigned skills, scope rules, unread changes and per-language generated summaries. |
| `/api/dsh-skill-map/save` | POST | Writes the whole workspace document, including scope rules and notice read state. |
| `/api/dsh-skill-map/workspaces/auto` | POST | Sends in-scope skills, descriptions, origins, the active `language` and a natural-language request to the model, which returns editing operations. The host only allows edits to in-scope skills and keeps out-of-scope placements intact unless their category is deleted. |
| `/api/dsh-skill-map/health` | GET | Health check carrying skill and workspace counts. |
| `/api/dsh-skill-map/sync` | POST | Asks the model for missing and changed descriptions in the requested `language` (BCP 47, default `zh`). |
| `/api/dsh-skill-map/source` | GET | On-demand raw `SKILL.md` source for one skill (`name`, optional `cwd`), used by the detail drawer's Source tab. |

</details>

<details>
<summary>Security and limits</summary>

- At most 20 workspaces and 200 categories per workspace; categories are flat with no nesting.
- Each workspace accepts up to 100 include rules and 100 exclude rules; the workspace document is written atomically and parsed defensively, and a broken file falls back to the blank state.
- Every route is loopback-only or limited to paired devices; skill roots are read-only; the plugin only writes its own files under the DSH home directory.
- Description sync and AI organize need an `llm` service in the profile; without one they report it as unavailable, and only the first-run sort of a blank workspace falls back to the built-in table.
- The browser half sends one anonymous install heartbeat per UTC day (random id plus package name): [src/client/telemetry.ts](src/client/telemetry.ts).

</details>

<details>
<summary>Development and release</summary>

```sh
pnpm install && pnpm typecheck && pnpm test && pnpm build
```

To ship: bump `version` in `package.json`, run `pnpm publish:npm`, then attach the `npm pack` artifacts to a GitHub Release. Upload both the versioned `.tgz` and the unversioned `.tgz`.

</details>

## License

This project is licensed under the [MIT License](LICENSE).