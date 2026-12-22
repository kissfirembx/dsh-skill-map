# dsh-skill-map

English | [中文](README.zh.md)

**It sorts all your skills, so you can find the right one fast.**

Once you have installed a lot of skills in DSH, the names stop telling you which one does what. This plugin (a small add-on for DSH) puts them on one page in the right sidebar, and you group them your own way. Code in one pile, docs in another, spreadsheets in a third — or often used and rarely used.

What you sort is saved on your own computer, so a new version of the plugin will not wipe it.

## What it does

- One more page in the right sidebar, just for skills.
- One workspace is one way of sorting. Click the panel name in the header to switch, create or rename panels; delete the current panel from the … menu (it asks first).
- Each workspace can set its own scope from the filter button beside the search: a compact sheet edits rules in a draft — name wildcards via the inline adder, and skills or GitHub repos via searchable checkbox lists (existing source rules still show as chips). Save changes writes the draft; leaving with unsaved edits asks first. Exclude always beats include; skills outside the scope stay hidden and uncounted while their placements are kept, and come back when the scope widens.
- Press AI organize in the list toolbar and describe the change in one line (or pick a suggestion): create, rename, delete or reorder categories, move a skill to another category or back to Unassigned, or re-sort by project or purpose. The result is written straight to the current panel. The model only sees and edits skills inside the workspace scope and applies only what you asked for; categories and skills you did not mention stay put. Operations are validated one by one; ones that name something unknown or conflict with an existing name are skipped and reported, and creating a name that already exists reuses that category.
- Categories can be renamed, dragged into a new order, or deleted. Drag a skill and it moves to another category.
- Each skill is one compact card: name and one sentence about what it does. Click the card to copy `/skill-name`; a first-use hint explains this and can be dismissed. Hover or focus the card for two icon actions: the tag opens the category picker directly, and the document opens the detail drawer.
- The detail drawer has Overview and Source tabs: overview shows the description, origin and category; Source lazily reads the skill's `SKILL.md` on demand. The footer copies the slash command.
- Search stays out of the way until needed: click the search icon or press Cmd/Ctrl+K to filter skills by name and description.
- Not sure where a skill goes yet? Drop it in the Unassigned inbox at the bottom of the list.
- Newly installed skills entering the scope, removed or out-of-scope skills, and AI organize results are summarised in a secondary bar above the footer; expand it for details, press Classify to open Unassigned, or Got it to remember the read state per workspace.
- Categories start collapsed on first open. Expanding or collapsing a group is remembered per workspace in localStorage, including after switching sessions or reopening the panel. The … menu holds expand/collapse all, Update copy (let AI write missing descriptions without overwriting your own lines), and Delete current panel.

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
- The language picker sits at the bottom of the panel switcher popover when translation caches exist: it switches the description language between the skill's own text and a cache in `$DSH_HOME/skill-map/descriptions.<lang>.json`. A skill with no row in the cache keeps its own text.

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
| `/api/dsh-skill-map/source` | GET | On-demand raw `SKILL.md` source for one skill (`name`, optional `cwd`), used by the detail drawer's Source tab. |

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
