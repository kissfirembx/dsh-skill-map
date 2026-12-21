# dsh-skill-map

English | [中文](README.zh.md)

![dsh-skill-map](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/banner.svg)

**It sorts all your skills, so you can find the right one fast.**

Once you have installed a lot of skills in DSH, the names stop telling you which one does what. This plugin (a small add-on for DSH) puts them on one page in the right sidebar, and you group them your own way. Code in one pile, docs in another, spreadsheets in a third — or often used and rarely used.

What you sort is saved on your own computer, so a new version of the plugin will not wipe it.

## What it looks like

![The skill map panel: workspace tabs on top, skills sorted into categories, Unassigned and the total at the bottom](https://raw.githubusercontent.com/kissfirembx/dsh-skill-map/main/assets/skill-map-panel.png)

## What it does

- One more page in the right sidebar, just for skills.
- One workspace is one way of sorting. Click the little tab on top to switch to another way.
- Want to keep another way of sorting? Click "+" to make one; double-click a tab to rename it, click "×" to delete it (it asks first).
- Each workspace can set its own scope: use the scope pill in the header or the filter button beside the search box to add include or exclude rules by GitHub repo, source, name wildcard or a single skill; a new blank workspace can start from All skills / By repo or source / Pick manually. Skills outside the scope stay hidden and uncounted while their placements are kept, and come back when the scope widens; exclude always beats include.
- Press AI organize in the header and describe the change in one line: create, rename, delete or reorder categories, move a skill to another category or back to Unassigned, or re-sort by project or purpose. The model only sees and edits skills inside the workspace scope and applies only what you asked for; categories and skills you did not mention stay put. Operations are validated one by one; ones that name something unknown or conflict with an existing name are skipped and reported, and creating a name that already exists reuses that category. Organizing works inside the current workspace and never touches other tabs.
- Categories can be renamed, dragged into a new order, or deleted. Drag a skill and it moves to another category.
- Each skill is one line: name, origin on the right, and one sentence about what it does below. Hover or focus the line to expand the longer description and the category picker; click the line to copy `/skill-name`.
- The search box finds skills by name and by those descriptions.
- Not sure where a skill goes yet? Drop it in the Unassigned inbox at the bottom of the list.
- Newly installed skills entering the scope, removed or out-of-scope skills, and AI organize results are summarised in a secondary bar above the footer; expand it for details, press Classify to open Unassigned, or Got it to remember the read state per workspace.
- If a description looks thin, open the … menu and press Update copy to let AI write more. AI never overwrites a line you wrote yourself. Expand/collapse, New category and Settings also live in that menu.

## Install

Install DSH first (0.3.0-rc.2 or newer). Then paste this line into a terminal and press Enter:

```sh
dsh plugin --profile web add @kissfire/dsh-skill-map
```

Restart `dsh web`, and the right sidebar gets one more tab: "Skill Map".

If that does not work, download the ready-built package instead. The link never changes and always points at the newest release:

```sh
dsh plugin --profile web add https://github.com/kissfirembx/dsh-skill-map/releases/latest/download/kissfire-dsh-skill-map.tgz
```

## License

This project is licensed under the [MIT License](LICENSE).

## For more detail

The fine print, for people who want it. Click to open.

<details>
<summary>Where it shows up, where the file lives, changing the language</summary>

- With `dsh-better-sidebar` installed it is a tab in that sidebar; without it, a tab in the official right Sidebar (`@deepseek-ai/dsh-client-ui-sidebar-right`), opened once on first load.
- When neither right sidebar is running it falls back to a central panel and adds an icon in the sidebar's panel list, so there is always a way in.
- Everything you sort lives in `$DSH_HOME/skill-map/map.json` (workspace document v4, including each workspace's scope rules and notice read state). If the file is missing or broken it goes back to "no workspace yet" instead of planting a classification you never confirmed.
- The language picker in Settings (reached from the … menu) switches the description language: the skill's own text, or a translation cache in `$DSH_HOME/skill-map/descriptions.<lang>.json`. A skill with no row in the cache keeps its own text.

</details>

<details>
<summary>Config</summary>

| Key | Type | Meaning |
| --- | --- | --- |
| `enabled` | boolean | Master switch for the host routes. |
| `customSkillDirs` | string[] | Extra skill roots to scan besides the official ones. |
| `dshHome` | string | DSH home override; the workspace document lives under it. |
| `agentsHome` | string | Agents home override (`~/.agents`). |
| `syncModel` | string | Model route (`provider/model`) used by Update and AI edit. Defaults to the model this profile's agent runs. |

</details>

<details>
<summary>Routes</summary>

| Route | Method | Meaning |
| --- | --- | --- |
| `/api/dsh-skill-map/list` | GET | Every skill, plus each workspace with its placements, scope rules and unread changes resolved. |
| `/api/dsh-skill-map/save` | POST | Writes the whole workspace document, including scope rules and notice read state. |
| `/api/dsh-skill-map/workspaces/auto` | POST | Hands the workspace, the skills inside its scope with their descriptions and origins, and a natural-language request to the model, which returns editing operations (create/rename/delete/order categories, move skills, rename the workspace); the host only edits in-scope skills and keeps out-of-scope placements intact unless their category is deleted. |
| `/api/dsh-skill-map/health` | GET | Health check carrying the skill and workspace counts. |
| `/api/dsh-skill-map/sync` | POST | Asks the model for the missing and changed copy. |

</details>

<details>
<summary>Security and limits</summary>

- At most 20 workspaces, and at most 200 categories per workspace; categories are flat, with no nesting.
- Each workspace accepts up to 100 include and 100 exclude rules; the workspace document is written atomically and parsed defensively, and a broken file degrades to the blank state.
- Every route is loopback-only (or a paired device), and skill roots are read-only; the plugin writes only its own files under the DSH home directory.
- Update copy and AI organize need an `llm` service in the profile; without one they report it as unavailable, and only the first-run sort of a blank workspace falls back to the built-in table.
- The browser half sends one anonymous install heartbeat per UTC day (random id plus package name): [src/client/telemetry.ts](src/client/telemetry.ts).

</details>

<details>
<summary>Development and release</summary>

```sh
pnpm install && pnpm typecheck && pnpm test && pnpm build
```

To ship: bump `version` in `package.json`, run `pnpm publish:npm`, then attach the `npm pack` artifact to a GitHub release.

</details>
