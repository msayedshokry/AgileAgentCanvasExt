# Agile Agent Canvas

**Start from the code you have or from an idea: get a board of ready stories, plan on a visual canvas, and let your coding agent build them, all inside VS Code.**

![The Agile Agent Canvas showing a sample project across four lanes: Discovery, Planning, Solutioning and Implementation](images/canvas-overview.png)

## What it does

1. **Start from what you have.** Open a repo and your coding agent reads it (layout, README, recent commits, TODOs) and drafts epics and ready stories in about a minute. You confirm before anything is created. Then press **Ctrl+Alt+N** for the next thing to do. Starting from an idea instead? Describe it and plan from there.
2. **Plan visually.** Your vision, requirements, architecture, epics and stories appear as linked cards on one canvas, arranged left to right from idea to implementation.
3. **Draft with AI.** Ask `@agileagentcanvas` in VS Code chat, or launch a guided workflow from the canvas. The agent CLI you already use fills in the documents, and the cards update as it goes. No API keys needed.
4. **Build with agents.** Send ready stories to the Agentic Kanban board. The coding agent you already use (Claude Code, Codex, Gemini CLI, Copilot CLI and more) builds each one on its own git branch, runs your tests, and waits for your approval.

Everything is saved as plain JSON and Markdown in your repository, so your plan is versioned and reviewed like code. The extension is free and open source under the MIT license.

## How it works

![From idea to merged code: four planning lanes produce documents, then ready stories move across the Kanban board while your coding agent builds them](images/workflow.png)

Each lane answers one question and produces real documents:

| Lane | Question | You get |
|---|---|---|
| **Discovery** | Why build it? | Product brief, vision, research |
| **Planning** | What must it do? | PRD, functional and non-functional requirements, risks |
| **Solutioning** | How will it work? | Architecture, design decisions, system components |
| **Implementation** | What do we build first? | Epics, stories with acceptance criteria, test cases |

The steps follow the open-source [BMAD Method](https://github.com/bmad-code-org/BMAD-METHOD), which ships with the extension. You don't need to know it to start: the AI guides each step.

## Get started in 2 minutes

1. **Install** Agile Agent Canvas from the Extensions view.
2. **Open a folder** and click the **Agile Agent Canvas** icon in the Activity Bar.
3. Click **Open Visual Canvas**, then **Create Sample Project** to explore a complete example. A short tour shows you around.
4. **Start your own project** from VS Code chat:

   ```text
   @agileagentcanvas /vision I want to build a booking app for vet clinics
   ```

Not sure which command to use? Ask `@agileagentcanvas /help` and describe what you want to do.

**Already have code?** Skip the planning:

1. Open your repo. The extension offers to **turn this repo into a board** (or click **Start from this repo** on the empty canvas). Your coding agent reads the layout, README, recent commits and TODOs and drafts epics and ready stories. You confirm before anything is created.
2. Press **Ctrl+Alt+N** (**Do Next Thing**). It opens whatever waits on you, drafts the board if the repo has none yet, or starts the top Next Up item.
3. Approve what comes back. A notification tells you when a card needs you, and reopening VS Code says what finished while you were away.

For one-off work, press **Ctrl+Alt+Q** (**Quick Task**) and type what you want, or right-click code or a `TODO` and choose **Make Card**. Each becomes a card your agent can pick up.

![The empty canvas in a folder with code: Start from this repo is the main button, above Browse / New Folder and Create Sample Project](images/start-from-repo.png)

![The guided tour on first open, pointing at the four lanes](images/product-tour.png)

## Features

### Visual Canvas

Every artifact is a card, color-coded by lane and connected to what it depends on. Switch between **Lanes** and **Mind Map** with `L`. Each card has a **Refine with AI** menu with the workflows that fit it, such as Dev Story, Code Review or Sprint Planning. A story whose user story or acceptance criteria are still empty or placeholders also gets **Fill with AI**, which asks your agent to write just those. Saving never calls AI on its own. The **Next Up** view in the sidebar lists what the process says to do next, grouped by step and role.

- **Mind Map** lays the project out as a tree, one column per level from brief to tasks. Fold branches or show the tree down to a level, turn on **Problems only** to see just what needs attention, and drag a story onto another epic (or an epic onto another requirement) to move it.
- **Status chips** on cards in every view show test results, code files, UX coverage and the card's Next Up step. Click one to list the tests, open a code file or the UX journey, or start the step.

### Thread

The **Thread** tab (next to Plan and Agents) tells one card's story on a single page, so you can understand it and act on it without hunting through files.

- **Where it sits and why:** its path from the brief, its description, and what it's made of, depends on, blocks and traces to. Click any name to follow the thread there; **Back** returns.
- **Proof:** acceptance criteria verified, tests (failing, flaky, stale and quarantined ones named, each test case with its last runs and **Record run** for a manual run), code files and commits, UX coverage, the Definition of Done, and who signed the card off (or that the sign-off is outdated, with **Sign off**). Links whose text changed since the card was checked are listed with **Confirm**.
- **Act in place:** change the status; tick criteria, tasks and Definition of Done items; rename the card; add or remove dependencies and requirement links on stories, epics and requirements (a dependency that would make a cycle isn't offered, and one on a later epic is flagged); **Undo** (`Ctrl`/`Cmd`+`Z`) any of these; add a story or test case; **Fix** a validation gap or **Draft test** for an untested criterion; **Start** the next step and watch the agent run live, with its questions and last note.
- **Share:** **Copy as Markdown** for a pull request or ticket, or **Export image**.
- **With no card selected** it shows the project: next steps, what needs attention, recent activity and epics with progress, narrowed to one epic or role if you like.

Open it from the tab, with **Show Thread** in the sidebar tree, Next Up, a card's page and the palette (pick a card by id or title), from any card's hover actions, or press `G` with a card selected.

![The Thread tab on a story: its path from the brief, the user story, acceptance, tests and Definition of Done tiles, checklists to tick, and the stories and requirements it depends on, blocks and traces to](images/thread.png)

![Canvas cards for the product brief, vision, PRD, risks and requirements, with the Next Up view in the sidebar](images/canvas-cards.png)

### AI chat in VS Code

`@agileagentcanvas` brings expert roles (analyst, product manager, architect, developer, QA) into VS Code chat. It runs on the agent CLI picked on the board, or on a VS Code language model such as GitHub Copilot, and it reads and updates your artifacts directly, so you never copy text between windows.

| Command | What it does |
|---|---|
| `/vision` | Define the product, the problem and who it's for |
| `/requirements` | Pull functional and non-functional requirements out of your notes |
| `/epics` | Group the work into epics that each deliver value |
| `/stories` | Break epics into stories with acceptance criteria |
| `/readiness` | Check everything is ready before development starts |
| `/dev` | Implement a story with full project context |
| `/workflows` | List every available workflow and command |

On an agent CLI, the chat works like the agent's own session:

- **See and undo what it changed.** After a turn that changed files, the chat lists them with **Show changes** (a diff against how each file was) and **Undo changes**.
- **Attach files and images.** `#file`, a selection or a pasted image reaches the agent, which reads it from your project.
- **It remembers the conversation.** Later turns continue the agent's own conversation instead of resending the whole history, also after VS Code reloads.

### Agentic Kanban

Switch the canvas header from **Plan** to **Agents** to open the board. It turns stories into work your coding agent picks up: **Backlog → Ready for Dev → In Progress → Review → Done**.

![Agents board with an Inbox, epic progress in the sidebar, and stories across Backlog, In Progress and Done](images/agentic-kanban.png)

- **Your agent, your choice.** The board uses a coding agent you already have installed and shows whether it is signed in. You can switch agents with one click.
- **Safe by default.** Each card runs on its own git branch. Your tests run after every step, and failures go back to the agent. Nothing merges until you approve it, and you can open a pull request instead.
- **Spending limits.** Runs are capped at $5 per story and $25 per day by default. **Stop All Agents** stops everything at once.
- **A page per card.** Open any card to read its brief and acceptance criteria and message the agent directly. Its **Conversation** shows every run as a chat, live: what the agent says, each step it takes, the questions it asks with an answer box right under them, what you told it, and the verdict each run ended with. You never need the terminal to follow a run, though its terminal shows the same steps as they happen. A stopped card offers **Run again**. The **Inbox** collects everything that needs your decision.
- **Tells you when it needs you.** When a card stops for an approval, a question or a failure, a notification says so, with **Approve** or **Open** right on it (`agileagentcanvas.notifications.needsYou` turns these off; the status-bar count stays).
- **Hands-off when you want it.** Turn on auto-advance to move cards through implement, review and done on their own. The board only pauses when it needs a decision from you.
- **Agents with jobs of their own.** In **Agents**, give an agent a name, a role, instructions and skills, then turn on **Works on its own**: pick what starts it (a card added, moved or started, a run finished or stopped, a question, a merged pull request, or anything at all) and/or a schedule, and say what it does each time. **Use the record-keeper example** sets up an agent that logs every board event to `docs/activity-log.md` in a fixed format. Events that arrive while it works wait their turn. Jobs are off until you press **Turn on** (`agileagentcanvas.autopilots.enabled`), so a cloned project never starts agents by itself.
- **Agents ask each other.** An agent stuck in a teammate's area asks that teammate instead of guessing. The teammate answers once from the card's code, and anything it changes is undone. Give each agent an **Ask me about** line so the others know whom to ask. A question no teammate can answer comes to your Inbox. The card's Activity shows the question and the answer.

![A story's card page: user story, acceptance criteria, the run's verdict and the start of its Conversation with the agent](images/card-page.png)

![Agent picker listing installed coding agents, their versions and sign-in status](images/agent-picker.png)

| Coding agent | Command the board runs |
|---|---|
| Claude Code | `claude -p` |
| OpenAI Codex CLI | `codex exec` |
| Gemini CLI | `gemini -p` |
| GitHub Copilot CLI | `copilot -p` |
| Cursor CLI | `cursor-agent -p` |
| OpenCode | `opencode run` |
| Pi | `pi -p` |
| Aider | `aider --message-file` |

No coding CLI installed? The board falls back to the VS Code language model, such as GitHub Copilot.

### Visual Plan

Before any code is written, the AI can produce a plan for you to review: affected files, diagrams, API and data changes, open questions and a task list. Approve it and the selected tasks become stories on the board.

### Works with your tools

- **Jira Cloud.** Fetch epics and stories, and choose field by field when they conflict with your local copy. Optionally, moving a fetched story on the board moves its Jira issue too (`agileagentcanvas.jira.syncStatus`, mapped with `agileagentcanvas.jira.statusMap`).
- **GitHub Issues.** Sync issues with stories.
- **Code knowledge graph.** Optional [graphify](https://github.com/safishamsi/graphify) integration maps your codebase so the AI can answer questions like *"what depends on this module?"* from your real code.
- **Other AI tools.** **Install Framework to IDE** copies the same workflows and roles into Claude Code, Cursor, Antigravity, OpenCode or Copilot, so they behave the same everywhere.

## Architecture

![Architecture: the canvas, chat and Kanban in VS Code sit on a workflow engine, artifact store and agent runner; AI work runs on your agent CLI or a VS Code model, and everything is saved as plain files in your repository](images/architecture.png)

- **What you see:** the canvas, the chat participant and the Kanban board, all inside VS Code.
- **What does the work:** a workflow engine that runs the guided steps, an artifact store that checks every document against a schema, and an agent runner that manages branches, tests, budgets and approvals.
- **Where it lives:** plain files in `.agileagentcanvas-context/` in your repository, plus normal git branches for code changes.
- **What it connects to:** the tools already installed here: VS Code's language models for chat, and your agent CLI for the board. It keeps no API keys.

## Your AI, your setup

Agile Agent Canvas keeps no API keys. It uses what is already installed on your machine, and each tool uses its own sign-in, subscription or key:

| Where | Uses |
|---|---|
| **The board's agents**, Build with AI, plans, graphify, goal splits | The agent CLI picked in the board's agent chip: Claude Code, Codex, OpenCode, Pi, Gemini CLI and others from the table above. |
| **Chat** (`@agileagentcanvas`) | The same agent CLI, answering in the chat: commands run their BMAD skill in your project. With VS Code's model on the agent chip, a VS Code language model such as GitHub Copilot answers instead. |

When the agent chip is VS Code's model, `agileagentcanvas.aiProvider` picks the chat source (`auto`, `copilot`, `antigravity`, `omp`).

Canvas buttons (Refine, Develop, Break down …) open the `@agileagentcanvas` chat in the editor's chat panel. The installed agent CLIs also appear there as chat models ("Installed agents"), so the chat works without Copilot. They work in VS Code's Agent mode too: the agent does the task with its own tools in your project, and **Agile Agent Canvas: Show Agent Changes** / **Undo Agent Changes** cover what it changed.

## Project validation

A deterministic check of the whole artifact graph (requirements, epics, stories, test cases, architecture decisions, use cases, risks, UX journeys and wireframes), with no LLM involved. **Errors** mean the model is inconsistent: two epics or stories share an id, a reference points to something that does not exist, or a status is impossible (a committed story under a draft epic, a started story whose blocker is not done). **Warnings** are gaps to fill: requirements no test case verifies, requirements whose tests have not passed yet, failing test cases, requirements no epic or story implements, epics without stories, stories without acceptance criteria, test cases linked to nothing, done stories that list no changed files, and listed files that are not in the workspace. Every finding comes with a hint saying how to fix it.

Stories link to code through the files their dev record lists (`devAgentRecord.filesModified`) and the files changed by git commits whose message names the story (`S-1.2: add refunds`; `agileagentcanvas.validation.gitLinks`). A board card's merge commit names its story, so everything the card changed is linked; the bundled skills name story ids in commits and test case ids in test names, so links and results connect without extra work. A trace runs from a requirement down to those files, and `aac trace src/order.ts` goes the other way: the stories and requirements a file implements.

Test results come from real runs: **Import Test Results** reads JUnit XML (vitest, jest, pytest, JUnit and most other runners write it), and `agileagentcanvas.validation.testResults` names reports to re-import after every run. A test case is matched when its id appears in a test's name or class name. In CI, `aac validate --results junit.xml` counts a report for that run without changing any files; `aac import-results junit.xml` records it in the test-case files instead (status, run time, run history), for CI jobs that commit them. A report also says which file each test lives in, so a test case remembers its automated test files (`automatedIn`) and a trace runs from a requirement to them. A passed result goes stale when the code of the story it checks (or, for a test linked only to a requirement, of the stories implementing it) changes in git afterwards (`stale-test-result`). Each test case keeps its last 10 runs; one whose result flipped twice within its last 5 (pass, fail, pass) is flaky (`flaky-test-case`), and Next Up asks a developer to fix it. Quarantine a flaky test (quick fix, or `quarantined: true`) and its passes prove nothing until it is released (`quarantined-test-case`); its failures still show and still block Done. Board agents report the card's test cases they ran and the Definition of Done items the story now meets in their verdict, and the board records both. A passing test and a done story record the text of the requirements and criteria they were checked against; when that text changes, `suspect-link` flags them until someone confirms they still fit (quick fix). Test cases can name acceptance criteria (`AC-2.1.2`) in `relatedRequirements`; once a project does (or once you set the rule in `validation.rules`), `untested-acceptance-criterion` lists each criterion of a started story that no test covers. Stories confirm the project's Definition of Done (`definition-of-done.json`) with the checklist on their card page, which shows who confirmed each item; an item marked `confirmBy: "person"` counts only when ticked there by a person. `definition-of-done-unconfirmed` warns while required items of a story in review or done are unconfirmed, without blocking Done. Architecture decisions link to the requirements they address through `relatedRequirements`; turn on `nfr-without-decision` to flag non-functional requirements no decision addresses.

Each rule's severity is a setting, `agileagentcanvas.validation.rules`: for example `{ "unverified-requirement": "error" }` makes an untested requirement block commits, and `"off"` silences a rule. The git hook uses exactly the severities VS Code does, user settings included. The CLI run by hand reads the workspace's `.vscode/settings.json`.

The same engine runs everywhere:

| Where | How |
|---|---|
| **Problems panel** | Findings on the artifact's line, refreshed as artifacts change. Quick fixes remove a broken reference, drop a missing file from a story, move a story back to a status it may have, or create a draft test case for an untested requirement or acceptance criterion |
| **Next Up view** | The sidebar's queue of what the process says to do next, grouped by step; filter by role, click to open the artifact, **Start** to run the step (a ready story runs on the board, other steps open chat with their skill), **Open on Board** for stories |
| **Agents board** | The Inbox lists the next steps of the process under what needs you, with **Run** or **Start** |
| **Canvas** | An error/warning badge on each affected card (hover for details); chips show changed requirements, quarantined tests, sign-off and line coverage |
| **Copilot Chat agents** | `agileagentcanvas_validate`, `agileagentcanvas_trace`, `agileagentcanvas_validation_query`, and to act on findings `agileagentcanvas_apply_fix` and `agileagentcanvas_import_test_results` |
| **Other harnesses and scripts** | The bundled CLI: `node <extension>/dist/aac.js validate \| query <name> \| trace <id> \| matrix [--json]` |
| **Traceability matrix** | **Show Traceability** (the button on the Next Up view, **Traceability** in the canvas ⋯ menu, the Thread's project page, or a coverage warning's quick fix) opens the matrix with coverage (implemented, with test cases, passing) and its change, filtered to gaps or failures; ids open the artifact. **Export Traceability Matrix** writes `traceability-matrix.md` and `.csv` and adds the day's coverage to `coverage-history.json` (also recorded once a day on its own, `validation.coverageHistory`); the panel draws the trend. `aac matrix` and `aac coverage --record --compare <date>` do the same from a terminal |
| **Sign-off and audit** | **Sign Off** (also on a story's card page) records who approved a requirement or story and its text then; a later change shows as `outdated-sign-off`, and editing signed-off or checked text in the canvas asks first. **Export Audit Trail** (or `aac audit --format md\|csv`) lists sign-offs and, per commit, what changed in each artifact |
| **Jira** | **Link to Jira Issue** sets a story's issue; **Pull Jira Status** shows where Jira differs and updates the stories you pick; **Post Results to Jira** comments each linked story's test results, Definition of Done and traces. Nothing is sent or changed without your pick |
| **Releases** | **Create Baseline** (or `aac baseline create v1.2`) saves requirements, sign-offs, test results and coverage; **Compare with Baseline** (or `aac baseline diff v1.1 v1.2`) lists what was added, reworded, moved or changed result |
| **Manual testing** | **Record Test Run** (also from a card's test chip) records passed or failed, who ran it, a note and evidence; it counts like an imported result |
| **Line coverage** | `agileagentcanvas.validation.coverageReports` (or `aac … --coverage lcov.info`) reads lcov reports; stories show how much of their code their tests cover, the matrix gets a column, and `uncovered-story-code` (off by default) flags done stories under `validation.storyCoverageThreshold` |
| **CI** | `aac validate --format github` writes findings as annotations on the artifact's line; `--format sarif` writes SARIF for code scanning (see below) |
| **Git** | **Install Validation Pre-commit Hook**: commits with errors are blocked, warnings are printed |

In CI, validation runs read-only on the committed artifacts. The CLI is one file with no dependencies: copy `dist/aac.js` from the installed extension into the repository (for example `tools/aac.js`), then:

```yaml
name: Validate artifacts
on: [push, pull_request]
jobs:
  validate:
    runs-on: ubuntu-latest
    permissions: { contents: read, security-events: write }
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }   # code links and stale results read git history
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      # after your tests: - run: node tools/aac.js import-results reports/junit.xml (then commit the files)
      - run: node tools/aac.js validate --format sarif --fail-on never > aac.sarif
      - uses: github/codeql-action/upload-sarif@v3
        with: { sarif_file: aac.sarif, category: aac }
      - run: node tools/aac.js validate --format github   # annotations; fails the job on errors
```

Add `--results reports/junit.xml` after a test step to count that run's results.

Inside VS Code the Problems panel and badges follow the loaded project. When artifact files change outside VS Code and nothing in the canvas is unsaved, the project reloads by itself (`agileagentcanvas.autoReloadExternalChanges`), so VS Code, the CLI and the hook see the same files.

Because the process is fixed, "what should happen next?" is a query too: `aac query next-up` lists every element waiting on a step, ranked by the step's place in the process (fix the model → fix the failure or the flaky test → plan the delivery → decide the architecture → split into stories → write acceptance criteria → design the tests → run the tests → link the test → implement → review → record the code), with the role that does it. Within a step, the most urgent items come first (P0-P3, must/should/could-have), then epic order. `--role tester` (or `analyst`, `pm`, `architect`, `dev`, `reviewer`) shows one role's queue. A step whose rule is turned off drops out of the queue.

The **aac-tester** skill closes the loop: it runs validation, writes the missing test cases (expected behaviour plus each boundary or failure the requirement names), and repeats until no requirement is left untested.

Two gates use the same checks on the Kanban board, both on by default: `agileagentcanvas.harness.relationalGuards` (a story can't be committed while its epic is draft, or started while a blocker isn't done) and `agileagentcanvas.harness.doneRequiresValidation` (a story can't be done while it has errors, an untested requirement, a requirement covered only by an empty draft test case, or a failing test). A blocked move says why on the card, with one-click fixes: draft the missing test cases, open the empty or failing ones, or retry the agent with the failing tests named. The auto scheduler follows the same order without opting in: it never starts a story whose epic is still draft or whose blocker isn't done (`agileagentcanvas.harness.schedulerFollowsProcess`, on by default).

## Requirements

- VS Code 1.93 or later.
- For AI features: an agent CLI from the table above, or GitHub Copilot (or another VS Code language model). No API key is set in the extension.
- For the Kanban board: at least one coding agent CLI from the table above, or GitHub Copilot.
- Optional, for the code knowledge graph: Python 3.10 or later. The extension offers to install graphify for you.

## Reference

<details>
<summary><b>Common settings</b></summary>

| Setting | Default | Purpose |
|---|---|---|
| `agileagentcanvas.outputFolder` | `.agileagentcanvas-context` | Where artifacts are written |
| `agileagentcanvas.aiProvider` | `auto` | Chat source: a VS Code language model, Antigravity or OMP |
| `agileagentcanvas.agents.harness` | `auto` | Coding agent that runs board steps |
| `agileagentcanvas.agents.permissionPosture` | `sandboxed` | What agents may do without asking |
| `agileagentcanvas.agents.skipClaudeHooks` | `true` | Run Claude Code without your hooks for board and chat runs (15-20 s faster per run; turn off to keep guard hooks) |
| `agileagentcanvas.budget.perStoryUsd` / `dailyUsd` | `5` / `25` | Spend caps (`0` turns a cap off) |
| `agileagentcanvas.kanban.autoAdvance` | `false` | Move cards through implement → review → done automatically |
| `agileagentcanvas.autoSync` | `true` | Save canvas changes to disk automatically |
| `agileagentcanvas.notifications.needsYou` | `true` | Notify when a card newly needs you (approval, question, stopped run) |
| `agileagentcanvas.graphify.pythonPath` | `python` | Python to use if it isn't on PATH |
| `agileagentcanvas.validation.showInProblems` | `true` | Show project-validation findings in the Problems panel |
| `agileagentcanvas.validation.rules` | `{}` | Severity per validation rule: `error`, `warning` or `off` |
| `agileagentcanvas.validation.testResults` | `[]` | JUnit XML reports to import after each test run |
| `agileagentcanvas.validation.gitLinks` | `true` | Count files from commits that name a story as its code |
| `agileagentcanvas.validation.gitHistoryDepth` | `2000` | How many commits back code links read |
| `agileagentcanvas.autoReloadExternalChanges` | `true` | Reload artifacts changed outside VS Code |
| `agileagentcanvas.harness.relationalGuards` | `true` | Block story moves that break epic/blocker order |
| `agileagentcanvas.harness.schedulerFollowsProcess` | `true` | Auto scheduler skips stories whose epic is draft or blocker unfinished |
| `agileagentcanvas.harness.doneRequiresValidation` | `true` | Block Done while a story has errors, untested requirements or failing tests |
| `agileagentcanvas.harness.doneRejectsEmptyDrafts` | `true` | An empty draft test case (no description, steps, expected result or runs) doesn't count as testing a requirement for Done |
| `agileagentcanvas.kanban.reviewOnApprove` | `true` | Run the agent's review check when you approve a story into Done |
| `agileagentcanvas.jira.syncStatus` | `false` | Move a fetched story's Jira issue when it changes status on the board |
| `agileagentcanvas.jira.statusMap` | To Do / In Progress / In Review / Done | Board status → Jira status name for that sync |

All settings are under **Settings → Extensions → Agile Agent Canvas**.

</details>

<details>
<summary><b>Most-used commands</b></summary>

Run these from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`):

- **Do Next Thing** (`Ctrl+Alt+N` / `Cmd+Alt+N`) / **Quick Task** (`Ctrl+Alt+Q` / `Cmd+Alt+Q`)
- **Turn This Repo into a Board**
- **Make Card from Selection** / **Make Card and Start Agent** (also on the editor's right-click menu and the light bulb on `TODO` lines and problems)
- **Open Visual Canvas**
- **New Project** / **Load Existing Project** / **Switch Project**
- **Check Agent Harnesses** / **Stop All Agents** / **Show Agent Run History**
- **Generate Visual Plan** / **Open Visual Plan**
- **Install Framework to IDE**
- **Fetch from Jira** / **Set Jira API Token**
- **Bootstrap graphify** / **Update graphify Graph**
- **Validate Project** / **Install Validation Pre-commit Hook**

</details>

<details>
<summary><b>Canvas keyboard shortcuts</b></summary>

| Key | Action |
|---|---|
| Arrow keys | Pan; in Mind Map with a card selected, move to its parent, child or neighbor; in Thread, move between links |
| `Space` | Mind Map: fold or unfold the selected card |
| `Enter` | Mind Map: open the selected card |
| `R` / `E` / `D` | Mind Map: Refine with AI, Elicit or write docs for the selected card |
| `Ctrl` / `Cmd` + click | Mind Map: pick several cards to move, fold, set status or delete together |
| `Ctrl` / `Cmd` + `Z` | Mind Map: undo the last move |
| `+` / `-` | Zoom in / out |
| `0` | Reset zoom and pan |
| `F` | Focus mode |
| `M` | Minimap |
| `T` | Type and status filters |
| `L` | Switch between Lanes and Mind Map |
| `G` | Show the selected card in the Thread tab |
| `/` | Search |
| `Esc` | Close panel / deselect (in Thread, back to the project) |
| `Backspace` / `S` / `O` | Thread: back to the previous card, go to **Start** (then `Enter` runs the next step), open the card |

</details>

<details>
<summary><b>Agent permissions and limits</b></summary>

- `agileagentcanvas.agents.permissionPosture` defaults to `sandboxed`: agents can edit workspace files but get no unrestricted shell where the CLI supports it. `full` approves every tool automatically and needs a trusted workspace plus a one-time confirmation.
- Agents never run in Restricted Mode.
- If `agileagentcanvas.agents.harness` names an agent that isn't installed, runs are blocked with install instructions. The board never silently swaps in a different agent.
- `project-context.md` and `AGENTS.md` tell agents your build, lint and test commands and your conventions.
- **Show Agent Run History** lists what ran and how it ended.

</details>

## Open-source credits

Built on and inspired by open-source work, used under each project's license (MIT unless noted).

| Project | Used for | License |
|---|---|---|
| [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | Bundled workflows, agent roles and schemas | MIT |
| [graphify](https://github.com/safishamsi/graphify) | Code knowledge graph (external tool, not bundled) | MIT |
| [ajv](https://github.com/ajv-validator/ajv) | Schema validation for artifacts | MIT |
| [yaml](https://github.com/eemeli/yaml) | YAML parsing | ISC |
| [@iarna/toml](https://github.com/iarna/iarna-toml) | TOML parsing | ISC |
| [gpt-tokenizer](https://github.com/niieani/gpt-tokenizer) | Token counting for context budgets | MIT |
| [pdfkit](https://github.com/foliojs/pdfkit) | PDF export | MIT |
| [simple-git](https://github.com/steveukx/git-js) | Git operations | MIT |
| [deepmerge](https://github.com/TehShrike/deepmerge) / [microdiff](https://github.com/AsyncBanana/microdiff) | Merging and diffing artifacts | MIT |
| [React](https://react.dev) | Webview UI | MIT |
| [@xterm/xterm](https://xtermjs.org) | Live agent terminal output | MIT |
| [marked](https://marked.js.org) | Markdown rendering | MIT |
| [html2canvas](https://html2canvas.hertzen.com) | PNG export of the canvas | MIT |
| [@vscode/webview-ui-toolkit](https://github.com/microsoft/vscode-webview-ui-toolkit) | VS Code-style webview components | MIT |

Workflow and agent patterns were also informed by [get-shit-done](https://github.com/gsd-build/get-shit-done), [everything-claude-code](https://github.com/affaan-m/everything-claude-code) and [gstack](https://github.com/dzt/gstack) (all MIT). No source code is copied from them.

## Feedback

Found a bug or have an idea? [Open an issue](https://github.com/msayedshokry/AgileAgentCanvasExt/issues).
