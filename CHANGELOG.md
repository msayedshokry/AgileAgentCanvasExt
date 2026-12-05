# Changelog

## Unreleased

## 0.6.2

Open a repo, press one key, approve what comes back: the board can start from the code you have instead of a plan. Saves are fast and schema-correct, and GitHub Issues sync imports each issue once. Full notes: [docs/changelog/0.6.2.md](docs/changelog/0.6.2.md).

### Feature: Start from the code you have

**Turn This Repo into a Board** drafts epics and ready stories from your repo's layout, README, commits and TODOs; it's offered when a code folder has no board yet, and it's the main button on the empty canvas (**Start from this repo**). **Do Next Thing** (Ctrl+Alt+N) opens what waits on you, drafts a board for a code folder that has none, or starts the top Next Up item. **Quick Task** (Ctrl+Alt+Q) and **Make Card** (right-click code or the light bulb on a TODO or problem) turn one line into a card. A notification with **Approve** or **Open** appears when a card needs you (`agileagentcanvas.notifications.needsYou`), and reopening VS Code says what finished or waits, with **Continue**. Quick cards start with placeholder criteria that **Fill with AI** can write.

### Fixed: Saving a story no longer waits on AI

Saving a story that had no user story or acceptance criteria yet, such as one just added on the canvas, asked the board's agent to write them and waited up to a minute for its answer, on every save. Edits now fill missing fields with placeholders straight away and never call AI. To have them written, click **Fill with AI** on the story's card: it shows while the user story or criteria are empty or placeholders, and fills only those.

### Fixed: Saved artifacts match their schemas, and older projects open safely

Every save now checks the file against its schema and repairs what it can, whether the change came from the canvas, a chat tool or an agent editing files. Agent turns say which files they repaired. Opening a project an older version wrote no longer marks finished stories as draft, keeps a one-sentence vision, saves files where they were found instead of adding second copies, and copies the originals to `.bmad-backup` before the first repair. Story statuses such as `approved` and PRD priorities such as `high` are saved in their schema form.

### Fixed: GitHub Issues sync imports each issue once

**Sync GitHub Issues** didn't recognise stories it had imported, so every sync imported each open issue again, and closing or reopening issues from the board never happened. Imports were also refused under the new draft "GitHub Issues" epic, and each one started an AI run to write acceptance criteria. Now an issue is imported once, as a Ready for Dev story whose criteria **Fill with AI** can write, and later syncs close and reopen it as its story moves. The next sync offers to remove the extra copies earlier syncs made, never one someone worked on or edited.

### Changed: Traceability is easy to find

**Show Traceability** was only in the Command Palette. Now it is also a button on the Next Up view, **Traceability** in the canvas's ⋯ menu, and a link under **Needs attention** on the Thread's project page, which opens on the gaps. Coverage warnings in Problems (an untested, unimplemented or unproven requirement, a failing test) offer it as a quick fix, on the matching filter.

### Fixed: Next Up opens the card, not its JSON

Clicking a row in Next Up, in Show Traceability, on a card's chip or the quick fix's **Open** now opens the item's form on the canvas. The JSON file opens only for an item the canvas has no card for.

### Fixed: "Open on board" opens the card's page

**Open on board**, **Do Next Thing**, the **Open** button on a card that needs you, **Show What Needs You** and **Turn This Repo into a Board** did nothing when the canvas was closed or showed Plan. They now open the canvas on Agents with the card's page. With the embedded terminal on, runs use it as soon as the board is open, not only after you visit **Terminals**.

### Fixed: Cards you drag to start are checked with your tests

With auto-advance off (the default), a card dragged to In Progress took the agent's COMPLETED at its word: your tests only ran in the auto-advance loop. Now, after the agent finishes, the project's test command runs in your checkout (`agileagentcanvas.agents.verifyCommand`, or the test line of the project context). Failing output goes back to the agent for another attempt, up to `kanban.maxIterations`; if the tests still fail, the card goes back to its column with the command that failed. A command that can't run there (`npm test` in a folder with no package.json or no test script) is skipped rather than failing every attempt. A card dragged again no longer takes its previous run's answer as the new one.

### Fixed: A card's terminal and trace are readable

A card's terminal started with its long launch command and printed full file paths that wrapped into fragments, with nothing while the model was thinking. It now opens on a clean screen with a header naming the card, the agent and the step, shows paths relative to the project, and prints "· thinking…" when the model starts to think. In **Agent Sessions**, a run tied to a card has **Conversation** in place of **View trace**: it opens the card's page, where every step of the run reads as a chat; the card's menu and page no longer offer such a run's near-empty trace. Other rows' **View trace** finds their trace again.

### New: Each step's output in the card's Conversation

Every step in a card's **Conversation** now sits on one line with an icon for its kind (read, edit, search, command, web), the file or command it worked on, why it failed when it did, and how many lines it returned. Click it to see what it returned: the grep matches, the command's output, the file it read. The output stays with the card's history, and paths read relative to the project, or to the card's own worktree when it runs in one. **Chat | Terminal** above the Conversation shows the same runs as their terminal printed them, kept after the terminal closes; with the embedded terminal on, a running card's Terminal is the live one you can type into.

### Fixed: One-answer requests no longer pick up a repo above them

Build with AI, Turn This Repo into a Board, plans and other one-answer requests run the agent in a private temporary folder. When a folder above it was a git repository (a home folder kept in git, or a stray one in the temp folder), OpenCode treated that whole repository as its project and spent minutes snapshotting it before answering. Git now stops at the private folder. A board draft may take up to 10 minutes (it was 5), since a local model behind OpenCode needs about 8; the progress notification cancels it sooner.

## 0.6.1

### Feature: Agents ask their teammates

An agent can ask a teammate instead of guessing in their area. It uses `board_ask` or a verdict question with `"to"`. The teammate answers once on its own agent and model, reading the card's code. Anything it changes is undone, and it cannot ask anyone in turn. Each brief lists what every teammate can be asked about (the new **Ask me about** field in **Agents**) and who already knows the card. A question for nobody in particular goes to the lead. Questions no teammate can answer, more than 3 per run, or asked while other agents edit your checkout go to your Inbox. Questions and answers show in the card's Activity and in run history under `consult`.

### Fixed: Cards you drag to start hear back from their agent

With auto-advance off, a card you dragged to In Progress ignored what its agent asked of the board: notes, questions, proposals and lessons never arrived. A card whose agent stopped to ask something went back to Ready for Dev, and the answer waited until you closed the agent's terminal. Now the board applies the verdict, the card waits in place, and the answer starts the follow-up run right away. These runs also appear in run history and Usage, with the verdict in the card's Conversation.

## 0.6.0

The Agentic Kanban runs on whichever coding agent you already have installed, with no API keys in the extension. You follow, steer and undo each card's agent from its page, agents can lead a team or work on their own, and project validation traces every requirement through stories, tests and code. Full notes: [docs/changelog/0.6.0.md](docs/changelog/0.6.0.md).

### Feature: Use the agent you already have

- **Eight agent CLIs:** Claude Code, Codex CLI, Gemini CLI, GitHub Copilot CLI, Cursor CLI, OpenCode, Pi and Aider, each launched headless with flags checked against its current version. With none installed, board steps run on a VS Code language model such as Copilot.
- **One place to choose.** The agent chip on the board decides for cards, plans, Build with AI, goal splits, graphify, `/convert-to-json` and the chat. The canvas's separate chat-tool picker is gone. A CLI you picked but haven't installed blocks the run with install instructions; there is never a silent fallback.
- **No API keys in the extension.** Each CLI uses its own sign-in, subscription or key. The OpenAI, Anthropic, Gemini and Ollama providers, **Set AI API Key**, and the `apiKey`, `modelId`, `baseUrl` and `defaultTemperature` settings are removed; a stored key is deleted on first start and a note says so.
- **Check Agent Harnesses** shows what's installed, which agent the board uses with what permissions, and runs a real smoke test. Prompts go through a private file, never the command line, so they work the same in PowerShell, cmd, bash and WSL, and folder names with typographic apostrophes are safe.

### Feature: Chat on your agent CLI

- **The chat runs on the board's agent CLI.** Every `@agileagentcanvas` message and command runs on it in your project, with the card runs' permissions. Commands run their BMAD skill and the CLI writes the artifact files; the canvas reloads them and checks each against its schema. The chat shows what the CLI does as it works; Stop stops it, and each turn appears in run history and counts toward the budget.
- **Installed agents are VS Code chat models** ("Installed agents" in the model picker), so the chat works with no Copilot sign-in. They answer in VS Code's own Ask and Agent modes too.
- On Claude Code, later turns continue the CLI's own conversation, also after a reload. Attached files, selections and images reach the CLI. A workflow that asks you something continues with your reply.
- **Show changes** and **Undo changes** after a turn that changed files, for a day after a reload. In git the snapshot leaves your branch and index alone.
- Canvas buttons (Refine, Develop, Break down, …) always open the `@agileagentcanvas` chat in the editor's chat panel. The participant is now called **Agile Agent Canvas**.

### Feature: Safe by default

- `agileagentcanvas.agents.permissionPosture` defaults to `sandboxed`: agents edit workspace files without an unrestricted shell where the CLI supports it. `full` needs a trusted workspace and a one-time confirmation. Codex gets its Windows sandbox, so it can write files.
- In Restricted Mode, agents, the AI file-write tool and remote agent calls are off. The file-write tool refuses git hooks, `.vscode`, npm manifests, `.env` files and CI workflows.
- **Spend caps:** $5 per story and $25 per day by default (`agileagentcanvas.budget.*`), kept across restarts. Plans, Build with AI drafts, goal splits and graphify count too, and nothing starts once the day's budget is spent. A budget pause lifts by itself once spend is under the cap again; the Inbox offers **Check budget again**.
- **Stop All Agents** stops every agent and pauses the scheduler. Auto-advance is off for new users. Closing VS Code stops agents writing plans and drafts.
- `agents.skipClaudeHooks` (on by default) skips your Claude Code hooks for the extension's own runs, saving 15–20 seconds each.

### Feature: Follow and steer a card's agent

- **A card opens as a page:** title, user story, description and acceptance criteria, then the activity thread with a message box to steer or answer the agent. A side panel says in one sentence what is happening (waiting on you, who is working and their latest output, why a run stopped, ready for review) with the run's actions under it.
- **Conversation** shows each run as a chat: what the agent says, each step it takes (long stretches fold into one line, naming any failed tool), its questions with an answer box under them, your messages, and the verdict with its reason. It updates live and keeps earlier runs. The run's terminal shows the same as the agent works.
- **Message the agent** from the card. While it works the message waits for the run to end, then reaches it as a fix request in the same conversation. Your messages and answers appear in the card's Activity at once; a message that couldn't be sent goes back into the box with the reason.
- **Inbox** lists everything waiting on you: approvals, agents' questions, stopped runs with their fix, proposals, people's assignments, autopilot runs, budget and circuit-breaker stops. Work it like mail (<kbd>J</kbd>/<kbd>K</kbd>, <kbd>A</kbd> approve, <kbd>R</kbd> reply, <kbd>E</kbd> dismiss, <kbd>Enter</kbd> open). A status-bar count shows the same.
- **Sidebar:** Inbox, Board, Working, In review, Terminals, then each epic with its progress. An epic's page shows progress, stories by column and agent, its lead and its context for agents.
- **One toolbar and a row of option chips:** where cards run, the base branch, what approving does (merge or pull request), permissions, the agent and Autopilot. A choice that can't work here says why; **Use as my default for new projects** saves them for you.
- Cards are quieter: id, title, one status line, epic and assignee with an emoji avatar. Coloured side stripes are replaced by dots and icons across the board, canvas and visual plan. Buttons share one style everywhere. Review cards show **Approve and mark done** and **Request changes**; ready cards **Start**, running ones **Stop**.
- **Preview prompt** shows exactly what an agent will be told. Each run lists the context it received, and Claude Code and Codex costs are measured from their own session logs.

### Feature: Runs that stop cleanly and say why

- **Stopping a run stops the agent;** nothing is committed or reviewed afterwards. Every run that stops without a result (stopped, budget, circuit breaker, iteration cap, failed merge) puts the card back in its earlier column.
- Runs stop after 15 minutes with no output, with a 2-hour limit (`agents.idleTimeoutMinutes`, `agents.maxRunMinutes`). Only failures that can clear on their own are retried: network errors, a stuck agent, a missing verdict, rate limits and provider server errors.
- **Stopped cards say why in plain words** (signed out, missing key, model not available, quota, full context, rate limit, not installed) and offer the fix: **Sign in**, **Switch agent**, **Retry**, **Show output** or **Move back**. A BLOCKED or NEEDS FIXES verdict shows its reason as written. Signing in from your own terminal shows up when you return to the board.
- With Claude Code, a card back for rework resumes its conversation and sends only the new instructions (`agents.resumeSessions`). An interrupted card offers **Run again**.
- A run left in flight by a reload or crash is finished, re-attached or marked interrupted on the next start. A run whose verdict is in is never marked interrupted.
- Failing stories back off and pause after 3 failed runs. Reset an open circuit breaker from the Inbox (**Reset and retry**); while it tests a recovered agent, one card runs.
- **Show Agent Run History** lists every board, chat, plan and goal-split run with agent, verdict and summary.

### Feature: From card to merged code

- **Each card gets its own branch and working copy** (`agents.isolation`), so parallel cards never touch the same files and your checkout is never switched. Approving merges into the branch the card started from (`agents.baseBranch`, also branches only on origin); a conflict or uncommitted changes in the way stop the run and keep the branch, named as what they are. A commit refused by a hook keeps the agent's work.
- **Tests are a real gate:** after each implement step the project's test command runs (`agents.verifyCommand`), and failures go back to the agent as fix requests.
- **Pull requests:** with `agents.openPullRequests`, an approved card becomes a pull request showing its checks and review state. **Address review items** sends comments (as quoted text, not instructions) and failing checks back to the agent.
- **Runs in your checkout** (`agents.isolation: none`) list the files they changed with **Show** and **Undo all**. Undo leaves a file you changed again since, warns when another card worked there at the same time, and removes folders a new file leaves empty. The automatic commit covers only the project folder, leaves what you staged alone, and is skipped when you had uncommitted work.
- Cards list the files each agent commit changed, a CodeLens shows which stories changed a file, and agent commits revert in one click.
- New commands: **Sync GitHub Issues**, **Show Engineering Metrics** and **Generate Release Notes**.

### Feature: The Done gate

- A story can't reach Done while validation finds errors, a requirement is untested or one of its tests fails (`harness.doneRequiresValidation` and `harness.relationalGuards`, on by default).
- **Done blocked shows why, with one-click fixes,** whether an agent's review or your own drag hit the gate: **Draft missing test cases** drafts and opens a linked test case per untested requirement, **Open test cases** opens failing or empty ones, **Retry** sends the agent back with the failing tests, **Show problems** otherwise.
- An empty draft test case doesn't count toward Done (`harness.doneRejectsEmptyDrafts`). A refusal stays on the card across restarts until the card moves, and is rechecked when project files change.
- `kanban.reviewOnApprove` (on by default): turn it off to approve straight into Done without an agent review. A move the policies block lists each failing policy and its reason, and policy results show on cards.

### Feature: An agent team, with a lead

- **Agents dialog:** name, avatar, one of the installed CLIs, a model (listed by the CLI itself for Claude Code, Codex, OpenCode and Pi), a role, standing instructions and skills. **Build with AI** drafts an agent from a description. **My agents** saves one to reuse in other projects. **Add person** puts people on the team; their cards never start an agent.
- Every run tells the agent who it is, who else is on the team and what earlier agents left on the card. Agents can ask you a question and wait, propose new cards (to the Inbox, or at once with `agents.autoApproveProposals`), hand a card to a teammate and leave notes. Claude Code and Codex get live board tools during the run.
- **Lead agent:** an epic or goal given to the lead is planned, not implemented. It proposes stories, assigns them by role, is woken as each finishes, and moves the epic to review when the goal is met. It runs at most 20 times per epic and stops with an Inbox entry if it twice does nothing.
- Each agent runs one card at a time by default (**Runs at once**); waiting cards say for whom. **Usage** totals runs, time and tokens per agent.
- **Project memory:** your answers, lessons agents save, finished cards' notes and why runs were blocked go into every brief, in a plain markdown file you can edit. Bullets under **Pinned** go into every brief.
- An epic's **Context for agents** (files, folders, links, a note) is listed in the brief of each of its stories. Team runs pass handoff notes between members, and a gate that requests changes sends work back once.

### Feature: Agents that work on their own

- **Autopilots:** recurring agent work on a cron schedule or on board events (card created, moved, started, done or stopped, an agent's question, a merged pull request, failing checks, an approved goal, or all of them), optionally for one epic. Each run uses a fresh session, runs once across windows, and sends anything needing you to the Inbox.
- **Works on its own** in the agent editor: pick the events and/or a schedule and say what the agent does; it runs as that agent with its instructions and skills. **Use the record-keeper example** logs every board event to an activity log. Events that arrive while it works wait their turn.
- Autopilots stay off until `autopilots.enabled` is on in your user settings, so a cloned project can't start agents; the editor offers **Turn on**. **Edit Autopilots** and **Run Autopilot Now** remain.

### Feature: Plans, goals and drafts on the board's agent

- **Visual plans** are written by the board's agent in the background, two at a time; others show **Waiting to start**. Their views show which agent writes the plan and its last lines. A plan never written shows **Failed** (after 30 minutes, at once when the agent stops, or on reopen after VS Code closed) with **Retry** and **Delete**. **Open in Editor** opens that plan.
- **New goal** is split into stories by the board's agent, waiting up to 10 minutes, and says why when it can't. Approving a goal's stories creates them as cards.
- **Build with AI** drafts in a sandboxed temporary folder; **Stop** ends a draft. Filling a story's missing fields uses the board's agent too.

### Feature: Project validation

- **A deterministic check of the artifact graph:** errors for duplicate ids, dangling references and status order; warnings for unverified or unimplemented requirements, epics without stories, stories without criteria, orphan, failing, flaky or stale tests, untested acceptance criteria, done stories without code, missing code files, uncovered story code and more. Set each rule's severity with `validation.rules`.
- Results show in the Problems panel with quick fixes, as badges on canvas cards, through LM tools, and in the bundled `aac` command-line tool (`aac validate`, with `--format github` or `sarif` for CI). **Install Validation Pre-commit Hook** blocks commits with errors.
- **Next Up** lists what the process says to do next, ranked by step and filterable by role; each row starts its skill in chat or opens the story on the board. The auto scheduler skips stories whose epic is draft or whose blocker isn't done.
- **Real results:** **Import Test Results** and `aac import-results` read JUnit XML (`validation.testResults` re-imports after each run), board agents report test results and Definition of Done items, and test cases keep their last 10 runs. Commits naming a story count their files as its code (`validation.gitLinks`).
- Architecture decisions, use cases, risks and UX journeys and wireframes can name the requirements and stories they serve; those links are traced and checked. The `aac-tester` skill writes missing test cases until validation is clean.

### Feature: Traceability you can sign off

- **Suspect links:** passing tests and done stories record the requirement text they were checked against and are flagged when it changes. **Confirm** clears it.
- **Sign Off** stories and requirements, **Record Test Run** for manual tests, **Quarantine** flaky tests, and a Definition of Done checklist that shows who confirmed each item (`confirmBy: "person"` ignores agents). It asks before an edit outdates a sign-off.
- **Show Traceability**, **Export Traceability Matrix** (Markdown and CSV), **Export Audit Trail**, baselines to compare against, and daily coverage snapshots with a trend chart. Line coverage per story comes from lcov.
- **Link to Jira Issue**, **Pull Jira Status** and **Post Results to Jira**.

### Feature: Thread view and a hierarchical mind map

- **Thread** (its own tab, replacing the 3D graph) tells one card's story on a page: its path from the brief, what it depends on and blocks, what it traces to, proof (criteria, tests, code, commits, UX), what needs attention, and its Next Up step with **Start**. With nothing selected it shows the project.
- Work from the thread: tick criteria, tasks and Done items, change status, rename, edit links and dependencies (cycles aren't offered), add stories and test cases, sign off and record runs, with per-card **Undo**. **Copy as Markdown** and **Export image**. Keyboard: Backspace, arrows, `S`, `O`, `G`.
- **The mind map is a hierarchy,** one column per level from brief to tasks. Fold branches or show down to a level; folds persist and large projects open folded. Cards show progress, tests, code, UX, gaps and their next step as clickable chips (lane cards too). **Problems only** filters to what's blocked or failing.
- Drag stories between epics with **Undo move**, multi-select to move, fold, set status or delete, and navigate with arrow keys; the map is announced as a tree.
- The unsaved-changes prompt works from the keyboard and keeps focus. **New Idea** (`Ctrl+Alt+I`) works with no canvas open.

### Feature: Jira

- Optional status sync (`jira.syncStatus`, `jira.statusMap`): moving a card fetched from Jira moves its issue to the matching status. It ignores project switches and reloads and sends one card's moves in order.
- "To Do" imports as Backlog and "Selected for Development" as Ready. An epic with no stories imports. Rate limits are waited out and retried. The base URL accepts a link copied from any Jira page. Posting results stays under Jira's size limit.

### Feature: BMAD content

- **Sharper code review:** a Verification Gap reviewer asks whether any test would catch a changed behaviour, every finding gets a verdict, and rejected findings are listed with the reason.
- **Deterministic sprint planning:** sprint status is generated by code that reads the canvas's own epics, and the Sprint Planning view shows the next skill, risks and open retrospective actions.
- **Project context in AGENTS.md:** the project-context skill writes one verified block that board and chat agents read first.
- Ports from upstream Test Architect 1.27.2, Creative Intelligence 0.3.2, Builder 2.2.2 and core v6.10–v6.12. Many bundled paths that pointed at nothing now work; every help catalog entry opens a real skill.

### Feature: Guided tour of the canvas

A short tour runs the first time a project loads and highlights the main controls one at a time. Replay it from **More actions → Take the Tour**.

### Security

- Remote agent (A2A) calls refuse private, loopback and cloud-metadata addresses and redirects, support a host allow-list, and cap responses at 1 MB.
- Traces drop secrets and large file bodies, are size-capped and excluded from git. Pull-request comments reach agents as quoted text, not instructions. Board tools use a local endpoint with a per-run token.

### Performance

- Artifact files are read in parallel: on a 3,360-artifact project, opening dropped from 9.7 s to 1.6 s and each validation refresh from 2.5 s to 1.1 s. Importing results saves once, not once per test.
- graphify's semantic step runs on the board's agent, three chunks at a time (568 s to 376 s on a 70-file repository), and loads communities from graphify 0.9 in half a second on a 39,000-node graph.
- Only artifact files whose content changed are written. Updates show without clearing the webview cache.

### Fixed in 0.6.0

- **Saving no longer rewrites your project files:** files keep their names and metadata, test designs without ids aren't deleted, and loading no longer adds an empty "Untitled Epic".
- **Epics files pass strict schema validation,** and the validator always explains a failure. Repair fixes typos like "in-prog" but no longer swaps unknown values for the first allowed one.
- **graphify:** agents now query the code graph, its relationships and communities are read, ambiguous lookups list candidates. **Codeburn 0.9** reports work again, and the status bar keeps the last total when a refresh fails.
- **Codex board runs** launch again (Codex 0.163 rejected a flag). `/convert-to-json` works again.
- The canvas no longer flickers while zooming or panning. The Add menu opens on screen. Plans no longer flash in Brief / Vision while loading.
- New Project is saved at once, `ADD-*` requirements are found by id, user harness policies load and warn when one can never run, and agent edits no longer raise the reload banner.

### Removed in 0.6.0

- Headroom context compression: its proxy, status bar item, settings, tools and dependency.
- The 3D graph and its libraries; a saved 3D view opens the Mind Map.
- The API-key providers and the separate chat-tool picker (see above).

### Under the hood in 0.6.0

- Lint blocks CI, and Cucumber steps check real behaviour. `npm run smoke:vscode` drives the board, a full card run, an agent working on its own and every safe command in a real VS Code.

## 0.5.7

A lightweight **Ideas drawer** lives in the canvas — capture free-form notes without leaving the canvas, with the AI able to read them. Plus three round-trip / layout fixes that were caught immediately after the 0.5.6 release.

### Added: Ideas drawer

Free-form notes that live in the project folder, parallel to BMAD artifacts but outside the schema-validated BmadArtifacts union.

- **Toolbar 💡 button** (always visible, badge shows active count) + **Ctrl+Alt+I** / **Cmd+Alt+I** keybinding to open the drawer and focus the capture input.
- **Right-side panel**: paper-style note cards in yellow / blue / green / pink / gray, search box, color chip picker, Cmd/Ctrl+Enter to save, archive (soft) / restore / hard delete, click-outside or Escape to close.
- **Persists to `<outputFolder>/ideas/<id>.md`** as YAML frontmatter + body markdown. Same project-folder pattern as the artifact store, so ideas travel with the project across machines.
- **Refuses to save when no project is active** — yellow banner replaces the capture form, **Add** is disabled, and the **Open / create project** button routes to the existing project picker. The extension also blocks the save as a backstop and surfaces the reason as a red toast.
- **Two new LM tools** (`agileagentcanvas_list_ideas`, `agileagentcanvas_read_idea`) so the chat participant can list, search, and read captured ideas. Path-traversal guard on `read_idea` strips every path separator and re-checks against the allowed-roots allowlist before reading.
- **New command `agileagentcanvas.newIdea`** mirrors the `askAgent` broadcast pattern (sidebar + every open pop-out panel).
- Idea data is routed through both the sidebar canvas view-provider and the pop-out panel — neither path silently drops messages.

### Fixed

- **Pop-out panel silently dropped idea messages.** `openCanvasPanel`'s switch in extension.ts had no handlers for `createIdea` / `updateIdea` / `archiveIdea` / `restoreIdea` / `deleteIdea`, so messages from the drawer disappeared. The sidebar's canvas-view-provider handled them, but the pop-out is the default canvas surface, so most users never saw their ideas get saved. All 5 cases now route through `ideaStore` from both hosts, with multi-panel fan-out on every change.
- **Drawer didn't close on outside click.** Added a transparent scrim + document mousedown listener (drawer ref-guards so internal clicks don't fire) and a global Escape listener.
- **Top of the drawer hidden behind the canvas toolbar FAB.** Toolbar container is at `z-index: 100`; the drawer was at `z:51`. Drawer now drops to `top: 56px` with a `height: calc(100vh - 56px)` and a `border-radius: 8px 0 0 8px` so it reads as a sheet below the toolbar.

## 0.5.6

### Fixed: Windows reserved-name files blocked VSIX packaging

`vsce package` failed with *"The extension contains an entry extension/webview-ui/nul which is unsafe for extraction"* — two stray files literally named `nul` (a Windows reserved device name, like `con` / `prn` / `com1`) had regenerated in the source tree from a misdirected shell redirect.

- Files deleted.
- scripts/prepublish-guard.js now scans the entire source tree for the full Windows reserved-name set (`nul`, `con`, `prn`, `aux`, `com1`–`com9`, `lpt1`–`lpt9`) and fails the build before `vsce` gets a chance to reject the package. Skips `node_modules`, `.git`, `dist`, `coverage`, `reports`, and `webview-ui/build` to keep the scan fast.

## 0.5.5

The Agentic Kanban can now run cards end-to-end without human intervention. Visual Plan comments actually reach the AI. Context compression is provably accurate via real BPE tokens. 13 new BMAD v6.9.0 skills ship out of the box. Plus 32 WCAG contrast fixes across autonomy surfaces.

### Agentic Kanban: autonomous auto-advance

The Kanban can now drive a story through implement → review → done on its own.

- **`agileagentcanvas.kanban.autoAdvance`** setting (default off) — toggleable from the Kanban toolbar or Settings.
- Cards dropped into **In-Progress** run the loop, re-implementing on review failures up to `maxIterations` (default 3).
- Singleton orchestrator owns the concurrency lock for the entire run; a second drop on the same story is rejected.
- Optimistic-drop rollback — failed transitions return the card to its source column.
- New live progress events (`running` / `completed` / `interrupted` / `failed`) shown as card badges.

### Structured verdict contract

Both headless terminal and in-chat execution paths now produce and consume a structured verdict so the orchestrator can decide whether to auto-advance.

- Verdict shape: `COMPLETED | APPROVED | NEEDS_FIXES | BLOCKED | UNKNOWN`. The verdict file on disk is the single source of truth; missing or unparseable files yield `UNKNOWN` and the orchestrator stops rather than guessing.
- `NEEDS_FIXES` carries a `fix_requests` array attached to artifact metadata before the next iteration.
- Shared verdict helpers (path, sanitization, normalization, file reader) live in one module so terminal and chat paths can't drift.

### Visual Plan fixes

- **Request Changes now bundles comments** — typed comments automatically included as change annotations.
- **Approve & Dispatch nests stories properly** — real Story artifacts under the source epic with proper BMAD fields; free-form plans auto-create an epic.
- **Goal decomposer creates one epic per batch** — shared epic ID, full BMAD schema fields per story.
- **Visual-plan card overflow fixed** — tree-nested plan cards stay inside epic row bands.

### Headroom (context compression)

The in-process compression proxy is now owned by the extension — no manual `npx headroom-ai proxy` step.

- **In-process proxy** — listens on `127.0.0.1:8787`, auto-disposed on deactivation. Coexists with an external proxy if port is taken; status bar distinguishes "extension proxy", "external proxy", and "failed" states.
- **Status bar always visible** — distinct text/tooltip per state (disabled, starting, offline, active with stats). Click-through QuickPick for SharedContext, CCR store, and recent-call drilldowns.
- **Real BPE token counts** (Phase 3.1) — replaces the `len/4` heuristic with `gpt-tokenizer` cl100k_base so the savings percentage matches what the SDK bills.
- **Tool-result summarisation** (Phase 3.2) — array/object tool outputs get truncated before tokenisation, with re-stringify + parse-verify guard for safety.
- **CCR cross-call dedup with LRU** (Phase 3.3) — SHA-256 keyed store, `/v1/retrieve` endpoint for original-content lookup, `/v1/retrieve/stats` for live metrics.
- **Headroom Simulate / Retrieve** LM tools — preview savings before committing; resolve a content hash back to the original text.
- **A2A handoff compression** — intermediate artifacts compressed through SharedContext during agent-to-agent handoffs.

### BMAD v6.9.0 parity (13 new skills)

Catalogue auto-discovers the new skills without further wiring.

- **`aac-forge-idea`** — Socratic idea pressure-testing with optional `--attack` adversarial mode.
- **`aac-architecture-spine`** — Lean intent-based architecture; produces ARCHITECTURE-SPINE.md as the source of truth.
- **`aac-party-mode` enhancements** — Four run modes (`auto` / `session` / `subagent` / `agent-team`), custom parties from TOML, persistent party memory.
- **`aac-brainstorming`** — New brain-selector.html visual composer (69 techniques); 8 new techniques (HMW, JTBD, Empathy Map, Backcasting, TRIZ, Fishbone, Build on What Works, Scenario Cross); explicit diverge → organize → converge → commit phasing; top-level facilitation mode selector.
- **`aac-create-architecture`** — Breadth-coverage rubric added per altitude.
- **`aac-create-epics-and-stories`** — Recognises AAC-adapted `*ux*/**/DESIGN.md` and EXPERIENCE.md spines.
- **Retrospective action items in sprint-status.yaml** — `action_items:` array alongside epic-retrospective status, validated by schema and surfaced by `aac-sprint-status`.

### Addy Osmani + Matt Pocock skills parity (11 new skills)

All adopt the addyosmani section anatomy (Overview / When to Use / Process / Rationalizations / Red Flags / Verification). Skill pruning pass also applied to top-5 AAC skills (`aac-create-story`, `aac-create-prd`) — removed stale duplicates and collapsed overlapping rule sections.

- Addy Osmani (7): `aac-doubt-driven-development`, `aac-source-driven-development`, `aac-observability-and-instrumentation`, `aac-deprecation-and-migration`, `aac-context-engineering`, `aac-shipping-and-launch`, `aac-frontend-ui-engineering`.
- Matt Pocock (4): `aac-domain-modeling`, `aac-codebase-design`, `aac-handoff`, `aac-resolving-merge-conflicts`.

### Chat providers

- **`pi` (pi-mono) is now a first-class chat provider** — wired for headless terminal agentic execution with `pi --no-session --mode json --approve -p <prompt>`. Honours the user's own `pi` config for provider/model routing. **Do not enable in untrusted workspaces** — `--approve` auto-trusts project-local agent rules.
- **Provider selector dropdown fixed** — real availability detection, official brand SVGs, OMP standalone CLI detected when extension is missing, Claude CLI invocation corrected, OpenCode added as a first-class provider.

### Canvas fixes

- **Plan button hidden behind minimap** — `.canvas-content` layered above `.minimap` with `pointer-events: none` so cards in the bottom-right corner stay visible; clicks still fall through to the canvas pan handler on empty area.
- **mindmap-toggle consolidated** — duplicate button removed; remaining button uses context-aware icon (`grid` for lanes, `mindmap` for graph views). Status conveyed by icon rather than color-only cue (WCAG 1.4.1).
- **corpus3d mode restored** — keyboard `L` cycle remains 2-mode (`lanes ↔ mindmap`) so the 2-press-reset contract holds; button cycles all three (`lanes → mindmap → corpus3d`).
- **Canvas workflow modal phase assignment** — 13 new `aac-*` skills now route to their natural phase; `extractTriggerPhrase` extended for the addyosmani-style "Use when [conditions]" descriptions.
- **Regression guards** — new tests for canvas z-index layering, plan card overflow, and the artifact-store change listener that rebuilds the canvas on every mutation.

### Accessibility (32 WCAG contrast fixes)

Themed-token × surface contrast audit found 32 sub-3:1 pairs across autonomy surfaces against Dark+ / Light+ / HC-Dark. Fixes shipped:

- **Renderer-tag family** — tokenized to `var(--vscode-charts-*, #UniversalFallbackHex)`; per-theme contrast floors locked by regression test.
- **Pulse halos** — `inbox-pulse` and `safety-pulse` tokenized; `fleet-health-pulse` switched from opacity flicker to scale-only heartbeat so contrast stays at 1.0.
- **Terminal tile dot status colors** — switched from hardcoded GitHub-Dark hexes to theme-aware tokens.
- **Approve & Dispatch banner** — parent wrap bg tokenized to `var(--vscode-editorWarning-background, ...)`.
- **Cluster D-3 / D-4 / D-5** — shared nested-paren regex bug patched in both audit-script and test resolver; canonical alpha-blend branch mirrored; TOKS-rgba-blend helper factored.
- 9 new tests across 3 themes lock the fix surfaces against future regression.

### Ponytail minimalist heuristics in every prompt

A "necessity first, then stdlib, then native, then existing deps, then one-liner, then implementation" hierarchy is now baked into every system prompt — chat replies, workflow execution, multi-agent handoffs, terminal agents, antigravity orchestrator, goal decomposer. NOT-lazy-about exceptions (input validation, error handling, security, accessibility, calibration, explicit user requests) remain non-negotiable.

### `/ponytail-review` slash command

Audits an artifact (`/ponytail-review EPIC-3`) or whole project for reinvented stdlib, unneeded dependencies, speculative abstractions, complexity bloat. Findings carry severity + a concrete simpler alternative; full review persists as a code-review artifact.

### Phase 2 refactors

- **BMAD → AAC close-out** — six catalogue rows added; documentation examples updated to real framework paths or explicit `mock-workflow-fixture` literals. Residual footprint mapping finalized.
- **Phase 18 — `pickChanges` helper centralised** — single shared reducer-helpers.ts module; 26 named `*_FIELDS` consts lifted to module level across cis/tea/bmm/l1 for grep-discoverability.
- **`useEvent` migration** — entire webview UI converted from `useCallback`/inline arrows to `useEvent` for stable handler identity. 3 useRef stale-closure workarounds deleted. No user-visible behavior change.

### Bug fixes

- Harness pre-flight now evaluates the **merged candidate** instead of the bare delta — auto-fix no longer overwrites real artifact fields with generic placeholders.
- Lane transitions with only `terminalWorkflowId` (e.g. review → done) no longer silently dropped.
- Trace recorder step definitions use the OS temp dir instead of polluting the project root.
- Vision type boundary cleaned up — `id` / `title` / `status` exposed at the top level; structural cast removed; zero `as any` casts in production source.
- Lane-transition test aligned with the dropped dev-story confirm modal.
- 6 pre-existing mindmap-toggle test failures fixed by switching `layoutMode` from derived `const` to local `useState`.
- Lane-transition concurrency: 4 critical issues from the Kanban Agentic OS deep audit fixed — correct chat vs terminal dispatch path, circuit-breaker/budget errors never retried, in-chat session health monitoring, terminal reconnection actually matching by terminal name.

### Test infrastructure

- Cucumber `vscode-shim` listed FIRST in default and ci profiles (its `Module._load` hook installs before step files import `vscode`).
- New `wip` profile runs the 19 `@wip`-tagged scenarios with `transpile-only` for fast iteration.
- Regression guards added for: canvas z-index layering, plan card overflow, artifact-store change listener, dev-story confirm-modal skip contract, a11y contrast matrix per theme, renderers.css shape, lane-transition concurrency.

### New feature: Cross-Artifact Systemic Issue Detection

The harness engine feeds policy evaluation failures into a cross-artifact pattern detector. When the same policy fails on ≥3 artifacts, a color-coded banner appears in the Agentic Kanban with expandable pattern details and a dismiss action.

### Feature: Headroom quick-pick

Click the active Headroom bar to surface a transient QuickPick with SharedContext (A2A handoffs), CCR store, and Recent Compress Calls drilldowns. Settings stays reachable from the quick-pick.

---

## 0.5.4

Transparent context compression ships out of the box. Full BMAD v6.8.0 module update across core + BMM, BMB, TEA, and CIS.

- **Headroom context compression** — auto-detects the Headroom proxy, lazy-loads the SDK on first chat call, transparently compresses all LLM-bound messages. Tracks cumulative savings. `agileagentcanvas.headroom.enabled` opt-out setting. Status bar shows savings % alongside cost when active.
- **BMAD v6.8.0** — 4 new V6 skills (`bmad-spec`, `bmad-investigate`, `bmad-prd`, `bmad-ux`); BMB 0.1.6 → 1.1.0 (agent-builder, workflow-builder); TEA 1.3.1 → 1.19.0 (all 9 workflows); CIS 0.1.8 → 0.1.9 (6 new agent personas — Carson, Dr. Quinn, Maya, Victor, Caravaggio, Sophia).

---

## 0.5.3

Custom ESLint rule, agent-to-agent message bus, the first Agentic Kanban view, multi-agent team execution (ACP), harness governance loop, and the trace recorder.

- **`no-bare-assert` ESLint rule** — every `assert.strictEqual` / `assert.ok` / `assert.deepStrictEqual` in step definitions must include a descriptive message. ~98 bare assertions fixed across 12 files.
- **Agent-to-Agent Message Bus** (`src/acp/agent-bus/`) — dynamic peer-to-agent discovery with capability-based routing, pub/sub with wildcard topics, priority queuing, handoff negotiation.
- **Agentic Kanban View** — webview-registered kanban with shared `KanbanCard` / `KanbanColumn` components; lane transition engine; session restoration.
- **Multi-Agent Team Execution (ACP)** — `AcpSession`, `AgentTeamOrchestrator` with TEAM_REGISTRY (dev-story, refactor, generate-code, review-code teams). `agileagentcanvas.agentTeam.enabled` feature gate.
- **Harness Governance Loop** — synchronous policy engine (trace-anomaly, feedback-accumulation); severity escalation advisory → warning → blocking; active failures injected into agent prompts; pre-flight blocks on blocking failures.
- **Trace Recorder** — per-session JSONL logging (tool calls, LLM responses, decisions, errors, handoffs); `agileagentcanvas.trace.enabled` + `trace.retentionDays` settings.
- **YOLO mode** — `agileagentcanvas.yoloMode` setting for skipping interactive checkpoints.
- **VSIX build pipeline** — `npm run compile` runs type-check + esbuild + webview UI sequentially; verified VSIX at 3.87 MB.

---

## 0.5.2

- **Fixed: NUL filename packaging error** — two files literally named `NUL` (Windows reserved device names) deleted; VSIX publishes cleanly.

---

## 0.5.1

3D Corpus view with custom shapes per artifact type, real provider detection in the dropdown, mindmap redesign, 3D corpus search & filter.

- **3D Corpus view** — force-directed 3D graph with per-type shapes (Sphere / Cone / Box / Cylinder / Torus / Tetrahedron / Dodecahedron / Octahedron); phase color coding; auto-rotation; click-to-select; animated edge particles.
- **Provider Selector dropdown fixed** — real availability detection across copilot / claude / cursor / windsurf / antigravity / omp / opencode / codex / aider; official brand SVGs; OMP standalone CLI detected; Claude invocation corrected.
- **Mindmap redesign** — larger cards, depth-based group boxes, stronger phase nodes, depth-graded tree lines with arrowheads.
- **3D Corpus Search & Filter** — real-time filter; matched nodes stay bright, non-matched dim; auto-frame on single match; "N found" badge.
- **Tree-shaken THREE import** — webview bundle 2,179 kB → 1,570 kB (~28% reduction).
- **Card overlays removed** — artifact names now via native tooltip; eliminates per-frame DOM updates.

---

## 0.5.0

JSON↔Markdown bouncing eliminated (root-cause fix for LLM sync loops). Provider-level structured outputs. 10 new built-in tools (16 → 26). Tool catalog & telemetry.

- **JSON↔Markdown bouncing fixed** — artifact writes are JSON-only; stale `.md` companions auto-renamed to `.md.bak` on upgrade; LLM persona override forbids reading `.md` as source of truth.
- **Provider-level structured outputs** — `response_format: json_object` (OpenAI), tool-use schema (Anthropic), `responseSchema` (Gemini), `format` parameter (Ollama), `JsonObject` (VS Code LM). Configurable `agileagentcanvas.defaultTemperature` (default 0.2).
- **Robust fence stripping & validation** — new json-extract.ts handles fenced/bare JSON; validation retry loop with escalating feedback.
- **10 new built-in tools** — `agileagentcanvas_repair_json`, `agileagentcanvas_frontmatter_extract`, `agileagentcanvas_yaml_to_json`, `agileagentcanvas_json_diff`, `agileagentcanvas_json_merge`, `agileagentcanvas_write_file`, `agileagentcanvas_sync_story_status`, `agileagentcanvas_sync_epic_status`, `agileagentcanvas_graph_community`, `agileagentcanvas_artifact_query`, `agileagentcanvas_workflow_resolve_vars`, `agileagentcanvas_types_from_schema`, `agileagentcanvas_schema_from_json`, `agileagentcanvas_codebase_search`.
- **Tool catalog & telemetry** — docs/tool-catalog.md (authoritative reference for all 26 tools); few-shot examples injected into every system prompt; `toolTelemetry` singleton with JSONL persistence; `/suggest-tool` command; weekly waste report.

See [docs/changelog/0.5.0.md](docs/changelog/0.5.0.md) for the full detail.

---

## 0.4.4

- **graphify backend auto-detect & remediation** — when `agileagentcanvas.graphify.backend` is set to a non-empty value, a modal explains the routing before any work begins. "Clear setting & use VS Code LM" option for users without an external API key.

---

## 0.4.3

Skill Catalogue Manager and git-sourced skill repos — the extension is now genuinely extensible from a user folder or any git URL.

- **User-managed skill folder** (`agileagentcanvas.userCataloguePath`) — subfolders with SKILL.md treated as skills/agents; live FileSystemWatcher reload; user skills override built-ins by folder name.
- **Skill Catalogue Modal** — 5 tabs (All / Agents / Skills / User-Added / Skill Repos); create from template; delete with confirmation; open folder in Explorer.
- **Git Skill Repos** — paste any git URL; cloned with `--depth 1` into a managed `_repos/` subfolder; per-skill `.repo-source` sidecar records provenance; Sync runs `git pull` and re-discovers.
- **`/help` smart skill routing** — natural-language prompt → top 3–5 catalogue matches with one-sentence explanation. CLI-compatible markdown output. Keyword fallback if the LLM response can't be parsed.

---

## 0.4.2

Codeburn integration for AI cost/token observability. Graphify Index architecture corpus & modal.

- **Codeburn** — integration module under `src/integrations/codeburn/` with status bar visibility, command palette actions, `/codeburn` chat command (with `/cost` and `/tokens` aliases), and the `agileagentcanvas_codeburn_report` LM tool. Cross-platform detection (CLI / local `node_modules/.bin` / `npx` fallback).
- **Graphify Index** — `graphify index .` CLI stage generates ARCH_INDEX.md + ARCH_INDEX.json (community summaries, god-node detection, cross-community edges, token-budget metadata). `GraphifyModal` webview component with Pipeline Tracker / Arch Corpus / Recommended Actions sections.
- **`agileagentcanvas_graph_community` LM tool** — AI can query community-specific wiki content.
- **graphify integration docs** — updated with per-repo and cross-repo CI YAML templates and a Tiered Context for Coding Agents section.

---

## 0.4.1

Jira Cloud read integration with conflict picker. Single source of truth for status fields. CLI agent integration with full tier coverage.

- **Jira Cloud** — fetch epics/stories, dedicated modal with 5 tabs (Fetch Epics / Stories / Issue / Sync to Canvas / Connection), field-level conflict picker before any overwrite, `/jira` chat command with 4 subcommands, `agileagentcanvas_read_jira` LM tool, secure token storage in OS keychain, `/rest/api/3/search/jql` cursor-based pagination.
- **Status field consolidation** — single `status` field replaces dual `verified`/`status` and `completed`/`status` patterns; transparent migration on load.
- **Index files removed** — stories-index.json and epics-index.json deleted (LLMs were treating them as authoritative sources of truth).
- **CLI agent integration** — 13 new workflows in manifest (security-audit, ceo-review, eng-review, design-audit, verification-loop, coding-standards, e2e-testing, eval-harness, api-design, create-story-checklist, story-enhancement, epic-enhancement, dev-story-checklist); 6 delegation stubs converted to executable; artifact-type routing table in help.md; version-aware auto-reinstall.

---

## 0.4.0

Artifact persistence & sync fixes (payload-authoritative merge, race conditions, orphan cleanup). Claude Code workflow wrappers become executable instead of delegation stubs.

- **`writeJsonFile` payload-authoritative merge** — only `_`-prefixed extension keys preserved during re-serialization; deleted standard fields properly removed from disk.
- **Race conditions fixed** — `deleteArtifact` awaits all underlying `fs.delete` ops; `saveStoriesToFile` actively prunes orphaned JSON files.
- **Timestamp churn eliminated** — `lastModified` no longer overwrites `created`.
- **Claude Code workflow wrappers** — `/dev`, `/sprint`, `/review` etc. now load and follow the actual BMAD workflow files directly instead of saying "go to VS Code Chat". `STUB_TO_MANIFEST` lookup map routes each stub to its entry file; `refine` / `enhance` / `elicit` remain as delegation stubs (depend on VS Code extension APIs).

---

## 0.3.9

5 GSD-inspired skills, agent honesty guardrails, single story file architecture for implementation status.

- **5 GSD skills** — Codebase Mapper, Assumptions Analyzer, Trade-off Advisor, Execution Task Protocol, Test Classification Strategy. 4 new elicitation methods.
- **Agent honesty guardrails** — 3-state task progression (`pending` → `implemented` → `verified`); proof-of-work gate (debugLog required); explicit prohibition on fake data seeding; grep self-audit for TODO/FIXME/stub before completion.
- **Single story file architecture** — `epics/epic-{N}/stories/{id}.json` is the single source of truth for status; migration from `stories/{id}.json` + `implementation/{id}.json` automatic on load.
- **Code-review post-fix integrity re-scan gate** — mandatory re-scan for TODO/FIXME/stub after applying fixes; cannot proceed to status update with hits.
- **Dependency graph sync fidelity** — canvas dependency arrows render from epic.json → `content.stories[].dependencies`; bidirectional sync in `create-story` and `dev-story`.

---

## 0.3.8

- **Canvas export rewritten** — single offscreen capture pass driven by React state coordinates replaces the slow DOM-tiling strategy. Large exports complete in seconds; auto-crops unused empty space.

---

## 0.3.7

Gstack elicitation workflows, ECC-inspired skills, test case tracking, and major artifact store refactor.

- **Gstack workflows** — Security Audit (STRIDE, OWASP), Execution Lock Review, CEO Scope Review, Design Dimension Audit, Six Forcing Questions (Garry Tan).
- **5 ECC-inspired review skills** — Verification Loop, Coding Standards, E2E Testing, Eval Harness, API Design Review.
- **Test case tracking & audit** — explicit test-case extraction rules in dev-story and quick-dev; formalized `status: "done"`; code-review extraction audit closes the test-implemented-but-not-tracked loophole.
- **Artifact store refactor** — automated workflow status cascading (task open → story in-progress → epic in-progress); story JSON files as the absolute single source of truth; bidirectional status sync with sprint-status.yaml removed; `status` stripped from epic `storyRefs`.
- **Canvas UX** — Refinement menu consolidated; "Code Review", "Dev Story", "Sprint Planning" now in the Sparkle menu for Story and Epic cards.

---

## 0.3.6

Single canonical story file. Epic JSON slim-down with lightweight storyRefs. Code-review post-fix integrity re-scan gate.

- **Single story file** — `epics/epic-{N}/stories/{id}.json` is the canonical path; old `implementation/` directories auto-migrated on load.
- **Epic JSON slim-down** — `storyRefs[]` replaces full Story[] embedding; full story data remains in standalone files.
- **Atomic status sync tools** — `agileagentcanvas_sync_story_status` / `agileagentcanvas_sync_epic_status` for atomic multi-file updates.
- **Code-review post-fix integrity re-scan gate** — mandatory re-scan before status update closes the stub-introduced-by-fix loophole.

---

## 0.3.5

Acceptance Criteria as a distinct third category with verified/status lifecycle. Tabbed story detail layout. Status mapping fix.

- **Acceptance Criteria lifecycle** — distinct category on story cards (`📋 N/Total` chip with progress bar); `verified` + `status` fields extended in schema and types; three workflows (`create-story` / `dev-story` / `code-review`) updated to maintain AC lifecycle.
- **Tabbed story detail layout** — Tasks / Tests / ACs tabs replace vertical list; dynamic tabs (only those with content).
- **Status mapping fix** — mapStatus() now passes through all 22 valid `ArtifactStatus` values instead of collapsing to 4; Kanban column normalization into 5 existing columns.
- **Dependency graph sync fidelity** — canvas dependency arrows use precise story IDs from epic.json `content.stories[].dependencies`; bidirectional sync in `create-story` / `dev-story`.
- **Code-review enhancements** — ground-up baseline mandate (no prior review is validated baseline), TODO/stub audit, round-trip persistence audit, response-truthfulness check, AC verification before `done`.

---

## 0.3.3

- **Visible Artifact IDs** on canvas cards.
- **Schema relaxation** — `additionalProperties: true`; `devNotes.dataModels` accepts strings or structured objects; epic items accept lightweight ref entries alongside full epics.
- **Test execution tracking** — `test_execution_status` from sprint-status.yaml maps onto story test cases.

---

## 0.3.2

Standalone epic files. 17 schema validation warnings → 0. Use case and test strategy preservation on reload.

- **Standalone epic files** — each epic saved to `planning-artifacts/epics/epic-{id}.json`; epics.json becomes a lightweight manifest. Backward-compatible loading; auto-split on save.
- **Schema ID convention audit** — 12 schemas updated with explicit ID format guidance for LLM-generated IDs.
- **Artifact array migration** — refactored schemas and `ArtifactStore` to support arrays of `codeReview`, `techSpec`, `testReview`, `retrospective`, `changeProposal`, `uxDesign`, `readinessReport`, `sprintStatus`.
- **Bug fixes** — use case / test strategy preservation on duplicate-epic merge; 17 schema validation warnings → 0; test design rendering and overwriting; auto-reload data loss prevention; test case ID auto-generation; epic/story ID normalization; epic swimlane height accumulation.

---

## 0.3.1

IDE installer overhaul with workflow stub provisioning.

- **Workflow stub provisioning** — `.agent/workflows/` with 29 workflow stubs for Antigravity / Windsurf / Rovo Dev so slash commands work without the VS Code chat participant API.
- **Schema reference file** — `.agent/schemas-location.md` points the LLM at the extension's bundled schema directory.
- **Fixed `legacyDirs` regression** — `.agent/workflows` no longer deleted on auto-install.
- **Schema relaxation** — 94 enums relaxed to open `string` with description across 33 schema files.

---

## 0.3.0

Story children layout refactor. Acceptance Criteria lifecycle schema groundwork.

- **Compact story cards** — task and test-coverage cards no longer stacked; stories show inline `childBreakdown` badges ("3 Tasks ▸", "5 Tests ▸") and compact summary chips with progress bars.
- **AC lifecycle schema** — `verified` + `status` fields added to AcceptanceCriterion type (initially defaulted; behavior locked in 0.3.5).