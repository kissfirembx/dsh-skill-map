# dsh-skill-map

[中文](README.md) | English

**Sort your skills into groups, and find the one you need at a glance.**

When DSH has a lot of skills, their names alone do not tell you what they do. This plugin adds a "Skill Map" page to the right sidebar: every skill in one place, grouped your way. Your groups stay on your own computer and survive upgrades.

![Skill Map demo](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/demo-en.gif)

## What it does

- **Make your own groups**: create, rename and drag groups; drag a skill into another group too.
- **Click to copy**: click a card to copy `/skill-name`. Hover over it for two small buttons: change group, open details.
- **Find it fast**: click the magnifier or press Ctrl/Cmd+K to search; click the funnel to pick which skills this panel manages.
- **Let AI tidy up**: in "AI Organize", just say how you want things grouped. It only touches skills in the current panel and leaves the rest alone.
- **Remembers what was open**: groups start collapsed; what you expanded stays that way after you switch sessions.
- **Plain words**: each card has a one-line explanation; click the document icon for the full description and the raw `SKILL.md`.

## Install

Install DSH first (0.3.0-rc.2 or newer).

**Recommended: let your Agent install it.** Copy this to your Agent:

> Install the DSH plugin `@kissfire/dsh-skill-map` for me: run `dsh plugin --profile web add @kissfire/dsh-skill-map` in a terminal, then restart DSH.

When it finishes, a "Skill Map" tab appears in the right sidebar.

**Do it yourself**: open DSH, click "Plugins" on the left → "Add plugin" at the top right → type `@kissfire/dsh-skill-map`, leave the source as it is → click "Install". Restart DSH if it asks.

**If npm is unreachable, or you want a fixed version**, use the ready-built file from GitHub:

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

Restart DSH after it finishes. No "Skill Map" tab? Make sure DSH is new enough, then fully close and reopen DSH.

Latest version: [npm page](https://www.npmjs.com/package/@kissfire/dsh-skill-map).

## Screenshots

![Skill Map panel](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-panel-en.png)

![Skill details](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-detail-en.png)

[Play the full demo video (MP4)](https://github.com/kissfirembx/dsh-skill-map/blob/main/assets/demo-en.mp4)

> All skills in the images and video are fake demo data. No real user information is included.

## Where data lives

Groups and settings live in `$DSH_HOME/skill-map/map.json`; descriptions live next to it in `summaries.json`. The plugin only reads your skill files and never changes them.

## For engineers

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