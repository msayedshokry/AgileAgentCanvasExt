# Changelog

## Unreleased

### Fixed: Posting results for a story with many tests

Post Results to Jira lists at most 200 test cases per story and counts the rest, so the comment stays under Jira Cloud's size limit instead of being refused.

### Fixed: Jira site URL copied from a page works

The Jira Base URL setting now accepts a link copied from any Jira Cloud page (a board or an issue) or a site name without `https://`; the extension calls the site root. Self-hosted Jira keeps its path.

### Fixed: Jira "To Do" issues import as Backlog

Issues in Jira's default "To Do" status now import as Backlog instead of Draft, and "Selected for Development" as Ready. Pushing a Backlog card to an issue already in "To Do" no longer reports a missing transition.

### Fixed: Importing a Jira epic with no stories

Importing an epic that has no stories from Jira Cloud no longer fails with "Field 'Epic Link' does not exist"; it imports with no stories. Project and epic keys are now quoted safely in Jira searches.

### Fixed: Jira sync survives rate limits

When Jira Cloud answers "too many requests" (HTTP 429), for example while pulling status for many cards, the extension now waits as long as Jira asks and retries up to three times, instead of stopping the sync partway through.

### Fixed: Large projects open and refresh faster

Artifact files are now read in parallel when a project opens and each time the Problems panel and Next Up view refresh. On a 3,360-artifact project, reading the files dropped from about 9.7 s to 1.6 s, and each refresh from about 2.5 s to 1.1 s.

### Fixed: Large projects load and import faster

Importing a JUnit report and recording what done stories were checked against now save the project once, not once per test case or story. A 3,360-artifact project is ready about twice as fast, and a big report no longer stalls VS Code. The agent framework files (`.github`, `.agent` skills) are only written into a workspace once it has a project, not into every folder VS Code opens.

### Fixed: Smoother everyday use

Editing a requirement no longer reloads the whole project (the store now knows its own requirements.json save), so validation and exports never see it half-loaded. Imported and manual test results pass the schema check. No toast on every start, no "migrate" nag (the next save migrates), and "Not now" on the graphify prompt is remembered. `npm run smoke:vscode` drives the main commands in a real VS Code.

### Fixed: First run and odd corners

New Project is saved at once (it was lost on reload) and says so once. An empty folder is not offered graphify, the graphify hook says when the folder is not a git repository, and re-clustering without a graph says what to do. The Thread tab shows a clean empty state without a project. A palette command that failed with "command not found" is gone.

### Feature: Traces you can act on

- **On cards:** suspect, quarantine, sign-off and line-coverage chips; Sign off and Confirm buttons on the card page.
- **Record Test Run** for manual tests, with who, note and evidence.
- **Baselines:** Create Baseline, Compare with Baseline, `aac baseline`.
- **Asks before** an edit outdates a sign-off or makes checks suspect.
- **Daily coverage snapshots** and a trend chart.
- **Link to Jira Issue** and **Pull Jira Status**.
- **Audit trail** lists field changes per commit.
- **Line coverage** per story from lcov; `uncovered-story-code` rule.

### Fixed: graphify code communities and lookups

The canvas Codebase lane, the community summary given to chat and the community pages were always empty: graphify 0.9 stores each node's community and name on the node itself, and its file as `source_file`, which the extension did not read. Communities now load from that, still from the older layout, and in half a second on a 39,000-node graph. Graph queries, paths and explanations now show the candidates for an ambiguous name and say when nothing matches, instead of "failed". Checked against graphify 0.9.121 to 0.9.124.

### Fixed: Codeburn with codeburn 0.9

Cost Report, Model Breakdown, Export and the `/codeburn` chat answers showed $0 or errors with codeburn 0.9: they now read its current JSON (and still the 0.8 one). Cost Report gets today, 7 and 30 days from one run, and `week` replaces the `7days` period codeburn rejects. Export writes outside the workspace and opens the file. Codeburn runs get 5 minutes instead of 15 to 90 seconds, so the status bar and chat finish on a long history. The provider comparison adds up every model, not just the top one. Removed a call to a Codeburn command that never existed.

### Feature: Trustworthy traces

- **CI records runs.** `aac import-results` writes JUnit results into the test-case files.
- **Suspect links.** Passing tests and done stories record the requirement text they were checked against; `suspect-link` flags them when it changes.
- **Definition of Done** shows who confirmed each item; `confirmBy: "person"` items ignore agents.
- **Coverage trend.** `aac coverage` and each matrix export record implemented, tested and passing percentages.
- **Show Traceability** panel with gap and failing filters.
- **Quarantine** flaky tests so they prove nothing until released.
- **Post Results to Jira** on demand.
- **Sign Off** and **Export Audit Trail** (`aac audit`); edits after a sign-off show as `outdated-sign-off`.
- **Fixed:** story and test-case fields such as `dodConfirmed`, `lastRunAt`, `runHistory` and `automatedIn` now survive a reload, and test cases of one epic no longer overwrite each other on save.

### Removed: Headroom context compression

Headroom is gone: no local proxy on port 8787, no status bar item, no `agileagentcanvas.headroom.*` settings, no `headroom_simulate` / `headroom_retrieve` tools, and no `headroom-ai` dependency. It only trimmed earlier replies and repeated messages in chat, so savings were small, and board agents never went through it. Chat and agent handoffs now send messages unchanged.

### Feature: Validation in CI, a traceability matrix, and results from every run

- **CI output.** `aac validate --format github` (annotations) or `--format sarif` (code scanning); the README has a workflow.
- **Traceability matrix.** **Export Traceability Matrix** writes Markdown and CSV; `aac matrix` prints it.
- **Board agents report** the card's test results and Definition of Done items; the board records them.
- **Flaky tests.** Test cases keep their last 10 runs; `flaky-test-case` flags a result that flipped twice in the last 5.
- **Draft tests for criteria** from the quick fix and `agileagentcanvas_apply_fix`.

### Feature: Mind map and thread view show the process

- **Mind map as a hierarchy.** One column per level (brief → vision → PRD → requirements → epics → stories → tasks), parents centred on their children. Fold any branch, or use **Fold all**, **Unfold all** and **Show to** (requirements, epics or stories); folds are kept across reloads. Large projects open with epics folded.
- **Status at a glance.** Cards show story progress, test results, code files, UX coverage, validation gaps and their **Next up** step. **Problems only** keeps blocked or failed cards, gaps and failing tests with their parents.
- **Chips you can click, on every card.** Lane cards now show the same chips. **Next** starts the Next Up step, tests list the covering test cases (failing first), code opens one of the story's files, and UX opens the journey or wireframe. Code links refresh as soon as you commit or switch branches.
- **Work from the map.** Hover a card for details, docs, Refine with AI and Elicit, or press `R`, `E`, `D`. Click a selected card's title to rename it. Drag a story onto another epic, or an epic onto another requirement, to move it; **Undo move** (`Ctrl`/`Cmd`+`Z`) puts it back. `Ctrl`/`Cmd`+click picks several cards to move, fold, set the status of, or delete together (deleting asks first).
- **Keyboard and screen readers.** With a card selected, arrow keys walk the tree, `Space` folds and `Enter` opens; the map is announced as a tree.
- **The unsaved-changes prompt works from the keyboard.** It takes focus (on **Keep Editing**), keeps `Tab` inside, closes with `Esc` and puts focus back where you were. This holds for the card page's own prompt too. Before, focus stayed behind it and `Esc` opened a second prompt. A picker, the Jira dialog or the tour open underneath now stays open when you press `Esc` on the prompt. After **Discard**, the Thread has keyboard focus, so the arrow keys work without a click.
- **New Idea works with no canvas open.** `Ctrl+Alt+I` did nothing unless a canvas tab was already open: an unused sidebar canvas counted as open. It now opens the canvas and its Ideas drawer, sent when the canvas is ready rather than after a guessed delay.
- **Card page saves keep files clean.** Saving a requirement or risk from its card page no longer writes the card's display-only status copy (`requirementStatus`, `riskStatus`) or the `bmm-risks` marker into its JSON, as stories and epics already don't.
- **Thread fixes from a code review and a real VS Code pass.** Stories whose dependencies are a plain id list are edited correctly (the Thread used to turn them into an object with numeric keys). Undo is per card and refuses an edit that changed since; `Ctrl`/`Cmd`+`Z` and arrows work on a focused checkbox; unticking puts back the earlier status. Back keeps its place when a move is refused; **Show Thread** after **Discard** opens the Thread. The palette offers a card list, and a missing card is named. Large projects no longer slow the link pickers.
- **Traceability in the thread.** Stories and requirements show who signed them off, flag an outdated sign-off and offer **Sign off**. Links whose text changed since the card was checked are listed with **Confirm**. Quarantined test cases are marked and counted, and every test case has **Record run** for a manual run.
- **Export image works in VS Code.** It failed with "unsupported color function" (VS Code reports some colours as `color(srgb …)`), then saved an unstyled page; it now captures the styled thread without its pickers and buttons. Cycle warnings follow real dependencies only, not related stories.
- **Safer edits in the thread.** **Undo** (`Ctrl`/`Cmd`+`Z`) for status, title, checklist, Definition of Done and link edits. Click the title to rename the card. A dependency that would make a cycle isn't offered; one on a story in a later epic is flagged. Epics link non-functional and additional requirements too. Warning and error text in the thread is darker in light themes so it stays readable.
- **Thread fixes from a real VS Code run.** **Show Thread** on a closed canvas opens the card instead of the project page, and adding a test case no longer jumps back there. Dependencies added in the Thread are saved in the story schema's shape (they were refused). NFRs and additional requirements can link stories too.
- **Share and act more from the thread.** **Copy as Markdown** and **Export image**. Epics and requirements get editable links too (a requirement links stories from its side). Every test case linked to a card is listed, so drafted tests show up at once. Definition of Done ticks show instantly and a failed save says so. A run banner shows the agent's questions and its last note. The project page filters by epic and role.
- **Thread is its own tab.** Plan · Thread · Agents in the header; `L` now switches Lanes ⇄ Mind Map, `G` opens the selected card's thread, and lane cards get **Show thread** too. **Fix** and **Draft test** buttons act on gaps; dependencies and requirements are edited in place; **Add story** / **Add test case** create children. Test cases show their last runs; agent notes, commits and a terminal link show the latest work; the project page lists recent activity. The way back survives a reload.
- **Work from the thread.** Tick acceptance criteria (untested ones are marked), tasks and Definition of Done items, and change the status in place. Tests show flaky and stale results; a running agent shows live with **See on board**. **Back** (`Backspace`), `↑`/`↓`, `S` (go to **Start**; `Enter` runs it) and `O` (open) work from the keyboard. Long descriptions and lists expand. **Show Thread** opens it from the sidebar tree, Next Up, a card's page or a mind-map card.
- **Thread view replaces the 3D graph.** The Thread view tells one card's story on a page: its path from the brief, why it exists, what it's made of, what it depends on and blocks, what it traces to, proof (acceptance criteria, progress, tests with failing ones named, code and commits, UX), what needs attention, and its Next Up step with **Start**. Every name re-centres the thread; tiles open the tests, code, UX or the card's file. With nothing selected it shows the project: epics with progress, the biggest gaps and the next steps. The 3D graph, and the three.js and 3d-force-graph libraries it needed, are gone; a saved 3D view opens the Mind Map.

### Feature: Finer, fresher checks

- **Acceptance criteria.** Test cases can name criterion ids; `untested-acceptance-criterion` lists uncovered criteria of started stories.
- **Stale results.** A pass goes stale when its story's code (or its requirement's stories' code) changes in git (`stale-test-result`).
- **Definition of Done** checklist on the card page; `definition-of-done-unconfirmed` warns without blocking Done.
- Next Up orders each step by priority; imported reports record each test's file.

### Feature: Links and results connect by themselves

- **Board cards link their code** through their merge commits, also when the project is a subfolder of the repository.
- **Skills follow the naming:** commits start with the story id; tests are named after test case ids.
- **Agent tools** `agileagentcanvas_apply_fix` and `agileagentcanvas_import_test_results`.
- **Next up on the board:** the Inbox lists the process's next steps, and **Start** runs ready stories on the board.
- **UX journeys and wireframes** can name requirements and stories; their links are traced and checked.

Brings the bundled BMAD content up to upstream v6.12.4 where it helps the canvas, makes sprint planning deterministic, and fixes many bundled paths that pointed at nothing. Full detail: [docs/changelog/unreleased.md](docs/changelog/unreleased.md).

### Feature: Validation reads real results and drives the work

- **Real test results.** **Import Test Results** reads JUnit XML; `validation.testResults` re-imports after every run; `aac validate --results` counts a report for one run.
- **Code links from git.** Commits that name a story count their files as its code (`validation.gitLinks`); tracing a file lists what it implements.
- **Start from Next Up.** Each row runs its step's skill in chat; stories open on the board.
- **Edits outside VS Code** reload by themselves when nothing is unsaved (`autoReloadExternalChanges`).
- **No stale epics file.** The first per-epic save renames the old epics file to a `.pre-migration.bak` backup.
- **Kanban gates on by default;** turn either off in settings.
- **More quick fixes** for story status, broken references in decisions and use cases, and missing files.
- **Use cases and risks** are traced and checked; the pre-commit hook follows user settings.

### Feature: Project validation follows the process end to end

Validation now checks test results, links stories to code and architecture decisions to requirements, and drives the board.

- **Next Up view.** The sidebar lists what the process says to do next, grouped by step. Filter it by role, and click a row to open the artifact.
- **Test results count.** Failing test cases are flagged (`failing-test-case`), and so are requirements whose tests have not passed yet (`unproven-requirement`). Next-up gains "fix the failure" (dev) and "run the tests" (tester), and the Done gate blocks a story while one of its tests fails.
- **Code links.** A done story that lists no changed files is flagged (`done-story-without-code`), and so is a listed file that is not in the workspace (`missing-code-file`). A trace now ends in the files that implement a requirement.
- **Architecture decisions.** Decisions can name the requirements they address (`relatedRequirements`), which traces show and validation checks. `nfr-without-decision` flags NFRs that no decision addresses; it is off by default. The architecture skill now records these links.
- **Scheduler.** The auto scheduler skips stories whose epic is still draft or whose blocker isn't done. It is on by default; turn it off with `harness.schedulerFollowsProcess`.
- **Quick fixes.** From the Problems panel, remove a broken reference or create a draft test case for an untested requirement.
- **Rule severities.** `agileagentcanvas.validation.rules` sets each rule to `error`, `warning` or `off`. The bundled `aac` command-line tool and the pre-commit hook read the same setting.
- New query `unproven-requirements`, and a new `architect` role for next-up.

### Feature: More reliable agent runs

Board runs stop when stuck rather than on a fixed timer, retry only failures that can clear on their own, and resume their conversation for rework.

- Runs stop after 15 minutes with no output, with a 2-hour limit overall. Before, every run stopped at 20 minutes, even one still working. Set them with `agents.idleTimeoutMinutes` and `agents.maxRunMinutes`.
- A failed run is retried automatically only for network errors, a stuck agent, a missing verdict file, rate limits (after 60 seconds) and provider server errors (after 15 seconds). Sign-in, API key, model, quota and context-overflow failures go straight to the card with their fix actions.
- Failures now name a full context window, a temporary rate limit (including the 403 "concurrent request limit"), a spent quota, and provider 5xx errors separately.
- With Claude Code, a card back for rework resumes its previous conversation and sends only the new instructions and fix requests. A run that ended without a verdict is never resumed. Turn this off with `agents.resumeSessions`.
- Each run in a card's timeline lists the context it received: name, size and how it was delivered, without the content.

### Feature: Project memory for board agents

Agents now remember across cards what the board learned, with every agent CLI and in every card worktree.

- The board keeps a project memory file in the output folder: your answers to agent questions, lessons agents choose to save, the final notes of finished cards, and why a run was blocked. Live progress notes stay on their card.
- Every run's brief gets your pinned rules, recent project-wide decisions and lessons, and recent news from its own epic. Earlier runs' entries are marked as information, not instructions.
- Agents save lessons with a `"memory"` list in their verdict. Claude Code and Codex can also call `board_recall` to search memory and `board_remember` to save to it.
- The file is plain markdown. Delete a line to forget it; bullets you write under **Pinned** go into every brief.

### Feature: Autopilots

Run recurring agent work on a schedule while VS Code is open.

- Define runbooks with cron schedules in the autopilots file (**Edit Autopilots** opens it), or start one with **Run Autopilot Now**. They are off until you turn on `autopilots.enabled` in your user settings, so a cloned project cannot start agents on its own.
- Each run uses a fresh agent session and runs once even with several windows open. A run that needs attention goes to the board's Inbox and the status-bar count, not a popup.

### Feature: Agent team protocol

Team runs now pass work between members instead of running a fixed pipeline blind.

- Each member gets a brief with its role and the roster, and receives the earlier members' handoff notes. Before, members received nothing from each other, because their output was never captured.
- The coordinator can skip members it doesn't need, and a gate that requests changes sends the work back to the crafter once.

### Feature: Calmer agent board

The Agentic board shows each card's work in one place and only interrupts you for decisions.

- A card's detail panel has one **Activity** feed: runs, agent commits and trace steps by day, newest first. Each run opens to the steps it took and the context it received; the separate Runs, Agent commits and Activity sections are gone.
- An **Inbox** lists everything waiting on you: approvals, agents' questions, stopped runs with their fix button, proposals, stories the lead gave a person, autopilot runs, budget and circuit-breaker stops. Work it like mail: the list on the left, the selected item and its card page on the right; <kbd>J</kbd>/<kbd>K</kbd> move, <kbd>A</kbd> approves a card in review, <kbd>R</kbd> replies, <kbd>E</kbd> dismisses, <kbd>Enter</kbd> opens the card. It opens by itself when an agent is paused on an approval.
- A sidebar on the board: Inbox with its count, then Board, **Working** (cards an agent has now), **In review** and Terminals, then each epic with its progress, which narrows the board to that epic. In a narrow tab the sidebar shows icons only.
- The board inside the Canvas tab now gets live updates. Before, run results, progress lines, the Inbox and team changes went only to a hidden board view, so a finished or blocked run kept showing "Agent is working…".
- The Canvas no longer offers to reload for the board's own files (terminal sessions, queues, run output); it still does for artifacts changed outside the extension.
- Starting or approving a card from its page keeps you on the page, and a description that only repeats the user story is no longer shown twice.
- A question an agent asks while it runs can be answered: the Inbox shows it with an answer box, and so does the card's page. Before, the question text and answer box were hidden, so a waiting agent could not be answered. A question answered during the run is not raised again from the run's verdict.
- A card a person works shows no agent message box, Retry or Resume; it says the person works it by hand.
- An epic's page shows how far along it is (percentage, and a bar of done, under way and not started), its stories grouped by column (open one from there), stories per agent or person, its lead, and its **Context for agents**.
- Assign a card to a named agent from its detail panel. The card shows the assignee and runs on its CLI and model. Until you add an agent, each installed CLI acts as one.
- Create, edit and delete agents in the **Agents** dialog on the board: a name, one of the installed CLIs, and a model. The model list comes from the CLI itself for Claude Code, Codex, OpenCode and Pi, without starting a model call; for other CLIs you type a model, and the Cursor and Copilot CLIs keep their own model setting.
- A running card shows the agent's latest output line, and each Claude Code run records its tokens, shown per run and per card.
- Message a card's agent from its detail panel. While the agent works, the message waits and is sent when the run ends; it reaches the agent as a fix request in the same conversation.
- Cards are quieter: the id and an activity indicator on top, then the title, one status line, the epic's name and the assignee by name. Epics show a stack icon and a progress ring instead of a coloured stripe.
- **Start** on a ready card (on hover) and **Stop** on a running one. Right-click offers Start or Stop, Open terminal, and moves; **Approve and mark done** appears only on cards in Review, so nothing skips review by accident.
- One toolbar replaces five rows: Board and Terminals tabs, the filter, the coding agent, **Autopilot**, **New goal**, **Agents**, **Inbox** and a **⋯** menu. The five columns share the width, so the whole flow fits in a normal editor tab. The Inbox no longer opens off-screen.
- A card opens as a page in place of the board: its title, user story, description and acceptance criteria, then the activity thread with a message box at the bottom to steer or answer the agent. A side column holds status, assignee, epic, priority and the agent's run. **Board** goes back; the epic in the breadcrumb opens the epic.
- Cards in Review show **Approve and mark done** (the review check runs, then the branch is merged or a pull request opened) and **Request changes**, which takes you to the message box. Ready cards show **Start agent**, running ones **Stop agent**. Buttons in the card view are real buttons again; before, an old style made them look like plain text.

### Feature: Agents that work with the board, and a lead agent

Agents now know who they are and what the board expects, can ask you and each other for things, and one agent can lead the rest.

- Every run tells the agent its name, role, model and instructions, who else is on the team, and the notes earlier agents left on the card. Give an agent a role and standing instructions in the **Agents** dialog.
- An agent can ask you a question instead of guessing. The card waits with "Waiting for your answer"; answer from the Inbox or the card, and the agent continues in the same conversation.
- An agent can propose new cards instead of widening its own. Proposals wait in the Inbox for your approval, or are created at once with `agents.autoApproveProposals`. Approving a goal's stories now creates them as cards; before, nothing was created.
- An agent can hand a card to another agent on the team, and leave notes for whoever works on the card next. All of it shows in the card's Activity.
- Mark one agent as **Lead**. An epic you give it, or a goal you type while a lead exists, is planned instead of implemented: the lead proposes the stories, assigns them to the other agents by role, and is woken each time one finishes. It moves the epic to review when the goal is met and leaves done to you. It never implements, runs at most 20 times per epic, and stops with an Inbox entry if it twice does nothing.

### Feature: Live board tools, skills, capacity, people and epic context

Agents can talk to the board while they work, and the team can include people.

- Claude Code and Codex runs get board tools during the run: read the card or its epic, leave a note, propose cards, hand off, read messages you sent since the run started, and ask you a question and wait up to 10 minutes for the answer. They run through a local endpoint with a per-run token; the verdict's board block still works for other CLIs.
- Give an agent skills in the **Agents** dialog. Bundled and workspace skills are copied into each run and listed in its brief. **Preview brief** shows exactly what an agent receives.
- Each agent runs one card at a time by default (**Runs at once** raises it). Other cards wait in priority order and show "Waiting for Dev (1 of 1 busy)"; a wait over 30 minutes goes to the Inbox.
- The **Usage** tab totals runs, time and tokens per agent for today, this week and this month. It shows no costs.
- **Add person** puts you, or someone you name, on the team. A person's cards never start an agent. When the lead assigns a person a story it appears in the Inbox, and moving that card to done wakes the lead.
- An epic's **Context for agents** (files, folders, links and a note, in its detail panel) is listed in the brief of every story in that epic. Files are listed, not pasted, and links are not fetched.
- Autopilots can run on board events as well as on a schedule: `"on": {"event": "card.done"}`, also `card.stopped`, `card.needs-answer`, `pr.merged`, `pr.checks-failed` and `goal.approved`, optionally for one epic. The run is told what happened.
- An epic run by the lead shows its progress on the card, for example "Chief of Staff · 3 of 5 done".

### Feature: Sharper code review

Code review now verifies every finding against the code and reports changed behavior that no test would catch.

- Added a Verification Gap reviewer that asks "if this behavior broke, would any test fail?", judged against the tests of the commit under review. It runs alongside the existing reviewers in code review and quick dev, and its rules feed the kanban review guard.
- Triage gives every finding a verdict (high, medium, low, false, maybe-false) and lists rejected findings with the reason. A clean "no gaps" result is spot-checked once, and follow-up reviews are recommended by a fixed score.
- The Edge Case Hunter now checks values of a set that a change left unhandled, stale handles, mismatched call sites and behavior lost by deletions. The adversarial reviewer dropped its "cynical" persona, which upstream testing showed made no difference.
- Reviewers start together and run to completion in the same turn.
- Kanban dev runs keep epic and story comments out of source, commit every changed file, and save blocked work as a patch.

### Feature: Deterministic sprint planning

Sprint status is now generated by code instead of the model, and the Sprint Planning view shows what to do next.

- Added a Node script (a port of upstream BMAD's sprint planner, no Python needed) that parses epics, never downgrades a status, carries over retrospective action items and writes safely. Sprint planning uses it to preview, generate, repair and validate.
- Reads the canvas's own epics.json as well as markdown epics. Before, it found no epics in a canvas project.
- Added a health strip to the Sprint Planning view: the next skill to run (click to start it), risks, and open retrospective action items.
- Refreshed the sample project's sprint status and gave it retrospective action items.

### Feature: Project context in AGENTS.md

AGENTS.md is now the main source of project instructions for agents.

- Added the project-context skill. It writes one small, verified block into your AGENTS.md (policy, layout, how to run and verify, conventions, pitfalls), and shows every write first.
- Board and chat agent runs read that block before the generated project context, and 33 skills load it first.

### Feature: BMAD module updates

Ported the useful parts of upstream Test Architect 1.27.2, Creative Intelligence 0.3.2 and Builder 2.2.2, plus core v6.10–v6.12 prompt fixes.

- Test Architect: the knowledge base grew from 40 to 59 fragments. Test design ties risks to evidence, and CI generation guards against script injection.
- Creative Intelligence agents introduce themselves by name and have working capability menus. The Presentation Master's seven capabilities now run real prompts.
- The agent and workflow builders produce skills that load real config, follow a shared prompt-quality guide and pass their own path checks.
- Party mode gained an anti-consensus room and stays open until you end it. Added two elicitation methods (Subtraction, Map Is Not the Territory). Epics stay in draft until final validation passes.

### Feature: Project validation

A deterministic check of the whole artifact graph (requirements, epics, stories, test cases): errors for an inconsistent model, warnings for gaps, each with a fix hint.

- **Rules.** Errors: `duplicate-id`, `dangling-reference`, `status-order`. Warnings: `unverified-requirement`, `unimplemented-requirement`, `epic-without-stories`, `story-without-acceptance-criteria`, `orphan-test-case`. Short story and epic ids (`1.1`, `1`) resolve the way the canvas does.
- **Queries.** `unverified-requirements`, `unimplemented-requirements`, and `trace <id>` (everything upstream and downstream of an element).
- **What's next.** `query next-up` lists every element waiting on a step of the process, ranked by that step (fix the model, plan the delivery, split into stories, write acceptance criteria, design the tests, link the test, implement, review), with who does it; `--role` narrows it to one role's work.
- **Where it shows.** The Problems panel, an error/warning badge on canvas cards, three LM tools (`agileagentcanvas_validate`, `agileagentcanvas_trace`, `agileagentcanvas_validation_query`), and a bundled `aac` command-line tool for agents in any harness.
- **Install Validation Pre-commit Hook** blocks commits that have validation errors; warnings are only printed.
- **`aac-tester` skill:** validate, write the missing test cases, validate again until clean.
- **Opt-in Kanban gates:** `harness.relationalGuards` (epic and blocker order) and `harness.doneRequiresValidation` (no Done with errors or untested requirements).
- Validation never writes to the project: the CLI loads it through the extension's own store with a read-only file system.

### Fixed: Blocked Kanban moves say why

The "Transition failed" toast lists each failing policy with its reason, instead of every policy that ran.

### Fixed: Additional requirements are found by id

`ADD-*` requirements were invisible to lookups, so anything referencing them looked broken.

### Fixed: The board noticing a sign-in, and saying when a drag runs nothing

- Signing in to an agent from your own terminal now shows up when you come back to the board; it no longer says "Signed out" until you press refresh.
- After Sign in or How to install, the agent panel no longer stays busy.
- Dragging an epic into In Progress with no lead agent now says nothing ran and what to do (move its stories, or add a lead), instead of a plain "Moved".
- While an agent edits code, the knowledge graph updates one run at a time, shown in the status bar, instead of stacking "graphify: updating graph" notifications. Edits inside agent worktrees, backups and board files no longer start an update.

### Fixed: The canvas Add button opens its menu again

- The Add menu opened below the bottom of the window, so the button seemed to do nothing. It now opens under the button, above the canvas.
- The header options (model, Workflows, ⋯) and the canvas actions (Add, Ask, Notes) are quiet chips: an icon and a label, with a soft fill on hover.
- The agent board has a row of option chips, the way Copilot shows its session options: where cards run (own branch or this checkout), the branch they start from, what approving does (merge or pull request), permissions, the agent, and Autopilot. Each chip opens a short list of choices and saves it to the workspace settings.
- Pick the branch cards start from and land on (`agents.baseBranch`). Merging into a branch you don't have checked out happens in a temporary worktree, so your checkout is never switched; with pull requests it is the base branch. Branches that exist only on origin are listed too; picking one makes a local copy that tracks it.
- A choice that cannot work here says why: Pull request without the GitHub CLI, or Own branch in a folder that is not a git repository (agents then work in your files). A choice already set that cannot work gets a warning mark.
- **Use as my default for new projects** saves where cards run, what approving does and the agent as your user defaults. Permissions stay per project.
- A visual plan whose agent never wrote it no longer spins as "generating" forever: after 30 minutes with nothing written its card shows **Failed**, without a reload, and opening it offers **Retry** (same goal) or **Delete**. Every plan has Delete, on the canvas, in its own tab and on the board; you confirm before the file is removed. A deleted plan stays deleted even if its agent writes the file later.
- Plans are written by the board's agent (its agent chip), like cards and Build with AI, instead of the chat dropdown's provider. A CLI agent runs in the background with the sandboxed permissions; with VS Code's model the plan request opens in Copilot Chat. Deleting or retrying a plan stops the agent still writing it, and a plan whose agent stops without writing it shows **Failed** at once with what the agent said.
- While a plan is being written, its views show which agent is writing it and the last lines it printed. Up to 2 plans are written at a time; others show **Waiting to start** until a slot frees up. A plan sent to Copilot Chat says that deleting it here does not stop the chat.
- Plan runs and Build with AI drafts count like card runs: they appear in the run history and per-agent usage, their cost counts toward the budget (measured from Claude Code and Codex logs, estimated otherwise), and neither starts once the budget is spent.
- Canvas buttons (Refine, Develop, Break down, Enhance, Document, Workflows, Continue, Status) always open the `@agileagentcanvas` chat in the editor's chat panel. Before, with the Claude Code extension installed or a CLI picked as the chat tool, they could send the message to Claude Code's panel or a terminal, which don't know `@agileagentcanvas`. Cursor, Windsurf and Antigravity keep their own chat.
- When a chat workflow on the board's CLI stops to ask you something, your reply continues that workflow with its skill again. A message after a finished workflow is a plain chat turn.
- **One place to choose the agent.** The canvas's separate chat-tool picker (the "Auto" dropdown, its status bar item and the `chatProvider` settings) is gone: the board's agent chip decides, for cards, plans and the chat alike. Canvas buttons open the `@agileagentcanvas` chat; they no longer start a CLI in a terminal.
- When the chat's agent changes artifacts, the canvas reloads them as soon as the turn ends, instead of offering "files changed — reload?". Each changed artifact is checked against its schema, and the chat lists what does not match.
- The same goes for card runs in the open workspace: while a card's agent works, its artifact changes do not raise the reload banner, and the canvas reloads when the run ends (verdict, exit, close or kill). If the agent left an artifact that does not match its schema, a warning names the card, the file and the first problem.
- **Follow a card's agent on the card page.** A new Conversation section shows each run as a chat: what the agent says, each step it takes (long stretches fold into one line), what it asks you with the answer box right under the question, what you told it, and how the run ended. It updates live and keeps earlier runs, so you no longer need the terminal to see what happened. Agent text is shown as plain text.
- A card run's terminal shows what the agent does as it works (Claude Code, Codex, Gemini CLI, OpenCode, Pi): its words, each file it reads or edits, failed tools and the end. Before, it stayed blank until the run finished. The chat's progress line shows the same.
- Stopping a run while its agent waits on a question now takes that question out of the Inbox. Before, "needs you" stayed with nothing left to answer.
- Each run in the Conversation ends with the card's verdict (COMPLETED, BLOCKED, NEEDS FIXES, …) and its reason. The agent CLI's own exit is a quiet line above it, so a run that ended BLOCKED no longer reads "Finished".
- New setting `agileagentcanvas.agents.skipClaudeHooks` (on by default): Claude Code runs the extension starts skip your hooks, which can add 15-20 seconds per run. Your Claude Code settings and your own sessions are unchanged; turn it off to keep guard hooks for these runs.
- A run that ended BLOCKED or NEEDS FIXES no longer reads "The agent run did not finish": its reason is shown as written, and a known cause (expired sign-in, rate limit) is still named with its fix.
- A card run in your checkout (`agents.isolation: none`) can be reviewed and undone like a chat turn: the card page lists the files it changed, each with **Show**, plus **Undo all**. The project is snapshotted before the agent starts; the board's own saves are left out.
- A card run's automatic commit in your checkout stages and commits only the project folder, never other files of a larger repository it sits in, and leaves anything you staged alone.
- When the review approves a card but the Done gate refuses it, the card says **Approved, but Done is blocked** with the gate's reasons, instead of "The last run stopped". Other unexpected stops carry their reason too.
- When Done is blocked, the card shows why with one-click fixes, whether an agent's review or your own drag hit the gate: **Draft missing test cases** drafts and opens a linked test case for each untested requirement; **Open test cases** opens failing or empty ones; **Retry** sends the agent back with the failing tests in its fix requests. An empty draft test case (no description, steps, expected result or runs) no longer counts toward Done, unless you turn off `agileagentcanvas.harness.doneRejectsEmptyDrafts`.
- A test case's description counts as saying what it checks, so the sample project's draft tests don't block Done. A refused move to Done stays on the card when you close and reopen the board, until the card moves.
- Optional Jira status sync: with `agileagentcanvas.jira.syncStatus` on, moving a story or epic fetched from Jira moves its Jira issue along the workflow transition to the status named in `agileagentcanvas.jira.statusMap`. Issues already in a matching status are left alone, so fetching never echoes back.
- A refused move to Done now stays on the card after VS Code restarts, until the card moves or is done. It also shows when **Approve and mark done** on the card page is refused, and when you reopen the board in the Canvas. Drafted test cases link to their story, so they no longer break the test-case schema; **Open test cases** opens each one's form when the canvas has a card for it, else its JSON entry.
- A Done refusal is rechecked when your project files change: it clears once the missing test case exists, or shows the current reasons. The card no longer offers **Run again** and **Abandon** for it. Drafted test cases are saved in their story's epic test-case file. New setting `agileagentcanvas.kanban.reviewOnApprove` (on by default): turn it off to approve a story into Done without an agent review run.
- Fixes: user harness policies now load once the project is read (they never loaded at startup before), and reload on project switch or when a policy file is saved. Jira status sync no longer pushes when you switch projects or a project reloads, sends one card's moves in order, skips the importer's grouping epics, and shows one warning per batch. A Done refusal clears when its card moves to another lane, is forgotten once a new run starts, and offers **Show problems** when no other fix applies.
- Safer Show/Undo of a run's changes: Undo leaves a file you changed again after the run as it is; names with accents or spaces work; a run with no snapshot clears the previous list instead of showing it; edits made after the verdict are listed; the card page refreshes its list by itself. The board's own files are filtered only inside the output folder. A run in your checkout no longer auto-commits when you had uncommitted work there.
- A goal the board could not split into stories now says why, instead of nothing happening. When the chosen agent CLI is not installed, chat and one-answer features say so plainly. A resumed chat turn that times out is no longer run a second time, and a failed pre-turn snapshot no longer breaks the turn.
- Stopping a card's autonomous run no longer starts a fresh agent run when the stopped step reports no verdict. Every run that stops without a result (stopped, budget or circuit breaker, iteration cap, failed merge) puts the card back in its earlier column instead of leaving it in In Progress or Review. Restarting a lead's epic, or marking it done, clears its Inbox entry.
- Approving a card in its own worktree is safer: a commit refused by a hook (or no git identity) stops with a message and keeps the agent's work, instead of reporting "No changes to merge" and removing it. The card merges into the branch it started from, even after you switch branches; uncommitted changes in the way are named as such, not as a conflict; two cards finishing together no longer clash. A worktree folder deleted by hand is recreated, and a card that falls back to your checkout says so.
- Board keyboard fixes: Enter and letter keys on a focused Inbox button act on that button instead of opening the card or dismissing it; arrow keys on a toolbar button no longer move the selected card; `/` is not swallowed when there is no search box. Moving several cards at once reports how many could not move, instead of covering the error with "Moved N cards". Deleted cards leave the selection, and a follow-up's "sent" note clears when the run ends.
- A budget pause lifts by itself once today's spend is under the cap again (a raised cap or a new day), and the Inbox offers **Check budget again**. An open circuit breaker can be reset from the Inbox (**Reset and retry**); while it tests a recovered agent, only one card runs. Sign-in reuses its terminal and checks again when you close it. Agent checks are cached briefly instead of spawning every CLI on each board update.
- Agent runs in PowerShell work in folders whose names contain typographic apostrophes (such as "Jane’s Project"); such a name can no longer break, or inject into, the command line. With WSL as the default terminal, paths are passed as /mnt/<drive>/… so the agent finds its prompt and folder.
- A card's change list says when another card's agent worked in your checkout at the same time, and Undo warns about it. Undo of a new file removes the folders it leaves empty; an open "before" diff refreshes after a newer run. Snapshots copy at most 5,000 untracked files, so a run never stalls VS Code first. "Address review items" says whether GitHub CLI is missing, signed out, or there is simply no pull request. Jira statuses match whole words ("Inactive" is not active).
- A follow-up message that could not be sent goes back into the box with the reason, instead of disappearing. Answering an agent's question sends once: the box is replaced by "Answer sent", so a second Ctrl+Enter no longer sends it twice.
- "Address review items" sends pull-request comments to the agent as quoted text it weighs, not instructions it follows, newest last, and leaves out dismissed reviews. Starting a lead's epic twice at once starts it once.
- Agents can work on their own, without a card: in **Agents**, turn on **Works on its own**, pick the board events that start the agent (new: card added, moved or started; or anything) and/or a schedule, and say what it does. It runs as that agent, with its instructions and skills; events that come while it works wait their turn instead of being dropped. **Use the record-keeper example** logs every board event to an activity log in the docs folder. The job is saved with your other autopilots.
- Harness policies in `policies/*.yaml` that can never run (no regex, or one that doesn't compile) now raise a warning naming each one, instead of passing silently.
- The Conversation's folded steps name which tool failed ("· 1 failed: Bash") instead of a bare count after the last tool name.
- An interrupted card offers **Run again**, which starts it on the board's agent. It replaces "Resume (no session)", which needed an `@agileagentcanvas` chat session.
- A run whose verdict is in is no longer marked interrupted when VS Code restarts with its terminal still listed, and the health monitor stops checking it, so a quiet terminal after the verdict is not reported as a stuck agent.
- After a chat turn that changed files, the chat lists them with **Show changes** (a diff) and **Undo changes**; Agent mode offers the same as commands. In git the snapshot leaves your branch and index alone; outside git the files are copied aside (up to 1 MB each, skipping dependencies and builds), and very large projects get the list without Undo. Show and Undo survive a reload for a day.
- Chat on Claude Code continues the CLI's own conversation: later turns send only your new message instead of the whole history. The project remembers which CLI conversation each chat continues, so this holds after a reload. If the CLI no longer has the conversation, the turn starts it again with the full history.
- Files, selections and images you attach in the chat reach the agent CLI: the message lists each file (with its lines for a selection), and images are saved where the CLI can open them. The installed agents accept images in Agent mode too.
- Card runs in their own worktree now check the artifacts they change against their schemas, and warn about the first problem, without reloading the canvas.
- The board's own saves of a card during its run no longer count as the agent's edits, and a change that arrives while the canvas reloads waits for the reload. Before, the end of a run could leave a blank copy of the card's story file.
- The Codeburn status bar shows today's spend with calls and the month in its tooltip. A slow or failed refresh keeps the last total with a warning instead of "Codeburn: error"; `codeburn status` now gets 90 seconds (it took over a minute on a long history) and never runs twice at once.
- **Your installed agents are VS Code chat models.** Claude Code, Codex, OpenCode, Pi and the other CLIs installed here show in the chat's model picker ("Installed agents"). VS Code sends no chat message, not even to `@agileagentcanvas`, without a model, so the chat now works with no Copilot sign-in and no API key. They also answer in VS Code's own Ask chat, and in Agent mode: there the CLI does the task with its own tools in your project and replies with what it did; VS Code's tool list is not passed to it.
- The chat participant is called **Agile Agent Canvas**, not "Agile Agent Canvas Analyst": it does far more than analysis. You still mention it as `@agileagentcanvas`.
- Goal splits wait up to 10 minutes for the agent (before: 3), so a busy CLI no longer turns a goal into a single story.
- **The chat runs on the board's agent CLI.** When the board's agent chip is a CLI (Claude Code, OpenCode, Pi, Codex, …), every `@agileagentcanvas` message and command runs on it in your project, with the same permissions as card runs. Commands run their BMAD skill and the CLI writes the artifact files itself; the canvas reloads them. The chat shows what the CLI is doing as it works, then its reply. Stop in the chat stops the CLI, and each turn is in run history under `chat` and counts toward the budget. With VS Code's model on the chip, the chat uses it as before.
- **No API keys in the extension.** It uses what is installed on your machine, Multica-style: the board's agents, Build with AI, plans, graphify, `/convert-to-json` and goal splits run on the agent CLI in the board's agent chip (Claude Code, Codex, OpenCode, Pi, …), each with its own sign-in, subscription or key. Chat uses a VS Code language model such as GitHub Copilot, or Antigravity or OMP. The OpenAI, Anthropic, Gemini and Ollama providers, **Set AI API Key**, and the `apiKey`, `modelId`, `baseUrl` and `defaultTemperature` settings are gone. On first start a stored key and those settings are removed, a project set to a removed provider goes back to `auto`, and a note says so.
- Usage per agent counts plans, Build with AI drafts, graphify batches, goal splits and story fills as runs, but no longer as "cards touched".
- **New goal** is split into stories by the board's agent, so Claude Code, Codex or any installed agent CLI works too. Before, only VS Code's model could split it; otherwise the goal became one story. When it can't be split, the message now says why. Each split appears in run history under `goal-split`.
- Filling in a story's missing title, user story or acceptance criteria (the required-fields check) also uses the board's agent, recorded under `story-fields`, instead of only VS Code's model.
- Every run through the board's agent (Build with AI, graphify, `/convert-to-json`, goal splits, story fields) stops before it starts once the daily budget is spent.
- The code graph's semantic step (graphify) and `/convert-to-json` run on the board's agent (its agent chip), like Build with AI. With Claude Code, Codex or another CLI they use its own sign-in, so a Claude subscription works. When the board runs on VS Code's model, they use it. Before, graphify gave a structure-only graph without notice for anything but VS Code's model. Both appear in run history under `graphify` and `convert-to-json`, and count toward the budget.
- graphify's semantic step works on 3 chunks of 20 files at once instead of one after another. On a 70-file repository with Claude Code it took 376 seconds instead of 568.
- graphify's semantic nodes and edges now name their source file, which graphify requires; before, it warned about every node and edge the model added.
- `/convert-to-json` works again: it rejected every answer with "Expected array, got object". The extension fills in the metadata the epics schema requires, and the raw JSON no longer fills the chat.
- Closing VS Code now stops the agents writing plans and Build with AI drafts. Before, on Windows, the agent CLI kept running after VS Code closed and wrote its plan without a run-history entry.
- A plan cut off by closing VS Code shows **Failed** when you reopen the project, saying VS Code closed before the agent finished, instead of spinning for 30 minutes. A plan another open window is writing keeps the 30 minutes.
- Plans written in Copilot Chat now appear in the run history with an estimated cost. A plan the chat has not written after 20 minutes shows **Failed**, with a note to check the chat.
- Long prompts sent to a terminal agent no longer leave a temporary file behind: it is removed when the terminal closes, and files left by earlier sessions are cleaned up.
- In the Trace Breakdown, abandoned runs and terminal runs are listed under their workflow instead of **(untagged)**.
- **Open in Editor** on a plan opens that plan in its own tab (it showed the first plan, and did nothing from the sidebar canvas). The tab fills in when the agent writes the plan and follows a Retry to the new one.
- **Build with AI** drafts with the agent the board runs (its agent chip), such as Claude Code or Codex, in a sandboxed temporary folder; it uses VS Code's model when that is the board's choice or no agent is installed. The note says which one drafted. **Stop** ends a draft in progress, and closing the editor mid-draft stops the agent too.
- The board toolbar (New goal, Agents, ⋯) uses the same chips; New goal keeps a blue + icon as the main action.
- The Plan | Agents switch is larger, and the selected section is tinted in its colour, so it is hard to miss.
- The agent board has more room: wider columns, more space between and inside cards, larger titles and a roomier sidebar.

### Changed: Agents get avatars, and buttons look the same everywhere

- Every agent has an emoji avatar, shown on cards, the card page, the epic page and the agent list. A new agent gets one nobody on the team uses yet (the way Multica hands them out), and the agent editor lets you pick another from 24; a person can keep their initials. Agents saved before this get a stable avatar from their name.
- In the agent editor the CLI is a row of choices instead of a dropdown, and the avatar sits beside the name.
- **My agents:** save an agent (☆ Save in the agent list) to reuse it in other projects, then pick it under **Add from my agents** in any project. Saved agents live in your home folder (`~/.agileagentcanvas/agents.json`); adding one copies it into the project's team file, keeps the project's lead, and swaps a clashing id or avatar.
- **Build with AI** in the agent editor: describe what the agent should do and your AI model drafts its name, role, instructions, skills and CLI into the form for you to review (like Multica's "Let AI write it"). Drafting again refines the current form; nothing is saved until you press Add agent.
- Buttons share one style across the board, the canvas, the visual plan and the dialogs: a bordered secondary button, one filled main action per place, quiet text buttons for helpers, and the same size, focus ring and hover everywhere.

### Fixed: Plans no longer flash in Brief / Vision while a project loads

- A plan made for a card is drawn under that card. While a project was still loading, its cards weren't there yet, so the plan showed in Brief / Vision for a moment and then jumped away. Plans now appear once the project has loaded.

### Fixed: Updates show up without clearing the webview cache

- The board and canvas load their script and styles from fixed file names, so after installing a new build they could keep showing the old UI from cache. Those files now load with their build time in the URL, so a reload always picks up the new version.

### Changed: A clearer card side panel, and no coloured side stripes

- The card page's side panel now opens with what is happening in one sentence (waiting for your answer, who is working and for how long with their latest output line, why a run stopped, ready for review), with the run's own actions under it.
- Properties have icons and include which CLI and model run the card; blocking cards are listed instead of folded away.
- The last run reads as Step and Started instead of workflow ids, a stuck lock is called out only when it is stale, and checks have plain names ("All 3 checks pass").
- Coloured stripes on the side of cards, rows, banners and filter buttons are replaced by small coloured dots or the item's own icon, across the board, the canvas and the visual plan.

### Fixed: Messages you send to an agent show on the card

- A message you send from a card, and your answers to an agent's questions, now appear in the card's Activity as notes from You, right away, whether the message goes now or waits for the current run to end.

### Fixed: Agents now use the code graph

- Agents run in their card's worktree, where the graph isn't present, so they never queried it and searched files instead. Their brief now says how to query the project's graph, when one exists.
- The extension read none of the graph's relationships: graphify stores them as "links", and the extension only looked for "edges".
- On graphify 0.9, updates skip a second clustering pass that the update already does.
- Tested with graphify 0.9.121. Earlier versions also indexed agent worktree copies and other folders that git ignores; updating to 0.9 and running an update removes them from an existing graph.


### Fixed: Saving no longer rewrites your project files

Saving any change used to rewrite every artifact file, and some of what was rewritten was lost.

- Files keep their names and their own metadata: creation date, status, tags, author and workflow. A research file is no longer renamed with a "-default" suffix.
- A test design without an id is no longer deleted as an orphan, and saving it no longer fails.
- Only files whose content changed are written; the others are left untouched, `lastModified` included. Keys keep their order, and a difference in key order alone no longer counts as a change.
- The board's own files (run verdicts, the team, run history) are no longer read as artifacts, so loading no longer adds an empty "Untitled Epic" each time. Empty ones an earlier version saved are no longer shown.
- Checking a change against the policies no longer edits the artifact in memory, which had put file names in the wrong field of UX references and blanked epic ids on the next save.
- A story can be approved, or otherwise changed, when it already had a schema problem the change didn't cause; a change that adds one is still blocked.
- Agent notes, fix requests and epic context survive a reload; the epics list points at the real epic folders; saved files always have a creation time; and UX references stored as plain file names now pass the story schema.

### Fixed: Bundled paths that pointed at nothing

Many bundled skills referenced files that did not exist, so parts of them silently did nothing.

- Test Architect workflows now find their knowledge base and step files, which they had been running without.
- Every entry in the help catalog now opens a real skill; all 64 pointed at missing files.
- Test Architect and Creative Intelligence workflows read your project's BMAD config instead of a file inside the extension.
- Board runs resolve skill paths, the storytelling prompt names the right agent, skill manifests share one name, and manifest validation no longer crashes on Windows consoles.
- Removed an unused duplicate copy of the Test Architect content (684 files). Added regression tests so these paths cannot break silently again.

### Fixed: Epics files failed strict schema validation

Every epics file with full epics inline, the canvas's normal format, failed strict schema validation, and the validator gave no reason.

- The epics schema now accepts an epic that also fits the lightweight reference shape.
- An epic that has stories is checked against the full epic shape. Before, the reference shape let any epic with an ID and title pass.
- An acceptance criterion can have both Given/When/Then and `criterion` text, and a story's user story can be both structured and formatted. Both used to fail.
- The validator always explains a failure instead of reporting invalid with no errors. It reports the concrete problem, such as an epic status that isn't allowed, without the shape-matching messages around it.
- An epic status of `partial` is read as `in-progress`. Before, repair turned it into `draft`, marking half-done epics as not started.
- Repair no longer replaces a status (or any listed value, text or number) it can't match with the first allowed value. It fixes typos and abbreviations like "In Progress" or "in-prog" and leaves anything else for validation to report. "not-ready" no longer becomes "ready", nor "undone" "done".
- The schema messages on the canvas show why each file fails, not just its name, including what Fix Schemas could not repair. The suggested fix, such as the allowed values, is shown in full on its own line.
- A new test checks every sample project artifact against its schema.

## 0.6.0

The Agentic Kanban now runs on whichever coding agent you already have installed, with safe defaults for any repository. Runs stop cleanly, survive a window reload, and tell you why when an agent fails.

### Feature: Use the agent you already have

- **Eight harnesses supported:** Claude Code, Codex CLI, Gemini CLI, GitHub Copilot CLI, Cursor CLI, OpenCode, Pi and Aider. Each one launches headless with flags checked against its current CLI.
- **No CLI installed?** Board steps run through the VS Code language model (for example GitHub Copilot Chat).
- **Never a silent fallback:** a harness you pick but haven't installed blocks the run with install instructions instead of switching to another CLI.
- **Agile Agent Canvas: Check Agent Harnesses** shows what's installed, which harness the board will use and with what permissions, and runs a real smoke test.
- **Prompts never travel on the command line.** They go through a private file, so long or unusual prompts work the same in PowerShell 5.1, PowerShell 7, cmd and bash.

### Feature: Safe by default

- **New setting `agileagentcanvas.agents.permissionPosture`:** defaults to `sandboxed`, where agents edit workspace files but get no unrestricted shell where the CLI supports it. `full` needs a trusted workspace and a one-time confirmation.
- **Restricted Mode:** agents, the AI file-write tool and remote agent calls are disabled in untrusted workspaces.
- **Real spend caps:** $5 per story and $25 per day by default (`agileagentcanvas.budget.*`). Spend survives a restart.
- **Agile Agent Canvas: Stop All Agents** stops every running agent and pauses the scheduler.
- **Auto-advance is off by default** for new users. The AI file-write tool refuses git hooks, `.vscode`, npm manifests, `.env` files and CI workflows.

### Feature: Runs you can trust and inspect

- **Stopping a run stops the agent.** Nothing is committed or reviewed afterwards, and a timed-out agent is stopped before a retry starts.
- **A run left in flight by a reload or crash is resolved on the next start:** finished, re-attached if its terminal survived, or interrupted, with the card moved back to its previous column.
- **When an agent exits without a verdict, the card shows the agent's last output** (expired sign-in, missing API key…) instead of guessing that the work succeeded.
- **Agile Agent Canvas: Show Agent Run History** lists every board run with harness, verdict and summary.
- **Failing stories back off and pause after 3 failed runs in a row.** The circuit breaker now counts runs that end without a verdict.

### Feature: The board tells you what's wrong and how to fix it

- **Agent strip at the top of the board:** shows which agent runs it, its version and whether it's signed in, with **Sign in**, **Use** and **How to install** per agent. The agent and permission level can be switched from the toolbar.
- **Stopped cards say why in plain words** (signed out, missing key, model not available, quota, not installed…) and offer the fix: **Sign in**, **Switch agent**, **Retry**, **Show output** or **Move back**.
- **Status-bar "needs you" count** for cards waiting on you: stopped runs, approvals, and stories paused after repeated failures. Clicking it opens the card.
- **Card detail additions:** **Preview prompt** shows exactly what the agent will be told, without running it. Each card also has a run timeline, and agent commits can be reverted in one click (it asks first).
- **Measured costs for Claude Code and Codex runs:** usage now comes from their own session logs instead of an estimate.

### Feature: From card to merged code

- **Every autonomous card gets its own git branch and working copy,** next to your repo. Parallel cards no longer touch the same files, and your checkout is never switched. When a card is approved, its branch is merged back. If the merge conflicts, the run stops and the branch is kept for you (`agileagentcanvas.agents.isolation`).
- **Tests are a real gate:** after each implement step, the project's test command runs on the card's code. Failures go straight back to the agent as fix requests (`agileagentcanvas.agents.verifyCommand`).
- **Pull requests:** with `agileagentcanvas.agents.openPullRequests` on, an approved card becomes a pull request. The card shows its CI checks and review state, and **Address review comments** sends feedback and failing checks back to the agent.
- **Project context:** a generated project context file detects your build, lint and test commands and convention files. It's injected into every agent prompt and is yours to edit (**Refresh Project Context**).
- **Story ↔ code:** cards list the files each agent commit changed, and a CodeLens at the top of a file shows which stories changed it.
- **New commands:** **Sync GitHub Issues** (two-way, via the GitHub CLI, previewed before applying), **Show Engineering Metrics** (success rate per agent, fix cycles, lead time, cost per story) and **Generate Release Notes**.
- **Fix:** auto-commit and auto-PR never ran, because no git runner was connected. Agent commits are now made, so the diff review and **Revert** have something to work with.

### Feature: Guided tour of the canvas

- **A short tour runs the first time a project loads.** It highlights the lanes, **Add**, **Ask**, **Workflows**, the AI tool picker, **Kanban** and **More actions** one at a time, with **End Tour**, **Back** and **Next**. Arrow keys move between steps and Esc closes it.
- **Replay it any time** from **More actions → Take the Tour**. Steps for controls that aren't on screen are skipped.

### Security

- **AI API key in secure storage:** it now lives in VS Code's OS-keychain-backed secure storage (**Set AI API Key**) and is moved out of settings automatically. The Gemini key is no longer sent in the URL.
- **Remote agent (A2A) calls:** private, loopback and cloud-metadata addresses and redirects are refused, an optional host allow-list is available, and responses are capped at 1 MB.
- **Traces:** secrets and large file bodies are removed from traces, which are now size-capped and excluded from git. The local Headroom proxy rejects browser requests.

### Fixed: Codex board runs failed to launch

- **Codex never launched:** Codex CLI 0.163 rejects `--ask-for-approval`, so every Codex board run and card action failed to start.
- **Codex couldn't write files on Windows:** in the default `sandboxed` permission level, Codex silently ran read-only and refused every file write. Board runs now set Codex's Windows sandbox, so it can edit the workspace.

### Fixed: Policy failures never showed on cards

- **Harness policy results now reach the board.** When a policy check fails on a story or epic, its card shows the **Policy failed** badge with the failing policy and reason. Before, results stayed inside the extension and the badge never appeared. Results are kept when the board is closed and reopened.

### Fixed: Canvas flickered when zooming or panning

- **The canvas no longer flickers or jumps back while you zoom or pan.** Fast scrolling or dragging made the view bounce between two positions. In the mind map it could keep bouncing until the canvas froze. The view now stays where you put it in lanes and mind map, and each layout still remembers its own position when you switch.

### Under the hood

- Lint now blocks CI, and the existing lint backlog is cleared.
- Cucumber steps that only logged now check real behaviour, and the simulated board scenarios are replaced by React component tests that render the real board.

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