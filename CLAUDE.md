# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Agile Agent Canvas is a VS Code extension that brings structured, AI-powered product development into the IDE using the BMAD (Business Method for AI Development) methodology. It provides a visual canvas with a 4-lane workflow system and an AI chat participant (`@agileagentcanvas`) for conversational interactions.

## Build & Test Commands

```bash
# Compile (type-check + bundle + webview)
npm run compile

# Type-check only
npm run check-types

# Bundle extension (no type-check)
npm run bundle          # production
npm run bundle:dev      # development

# Build webview UI separately
npm run compile-webview

# Watch mode for development
npm run watch

# Lint
npm run lint

# Run all tests (Cucumber BDD)
npm run test

# Run tests with coverage
npm run test:coverage
npm run test:coverage:gate   # coverage gate (blocks on threshold)
npm run test:coverage:ci      # CI mode with lcov output

# Run specific test file
npx cucumber-js features/workflow-executor.feature

# Run with tags (e.g. @wip)
npx cucumber-js --tags @wip

# Real-VS-Code smoke run (installed VS Code, own profile, no keyboard/focus needed)
npm run smoke:vscode                       # sample project: traceability flows, the board's Done gate, a full card run on a stand-in CLI (Show/Undo), an agent working on its own, every safe command
node scripts/smoke/smoke.mjs --empty       # first run in an empty folder
node scripts/smoke/smoke.mjs --jira        # Jira commands against a fake Jira on localhost
node scripts/smoke/smoke.mjs --reopen      # sample run, then reopen the same workspace (summary with Continue)
node scripts/smoke/smoke.mjs --empty-next  # a code folder with no board: Do Next Thing drafts one (stand-in agent)
node scripts/smoke/smoke.mjs --repo        # Turn This Repo into a Board on a clone of this repo, with your REAL agent CLI (one paid draft)
node scripts/smoke/smoke.mjs --card --harness pi   # one sample story (S-1.3) run for real on the agent you name; --harness works with --repo too; add --embedded (embedded terminal) and --cdp 9333 --hold 300 to look at the card page
node scripts/smoke/smoke.mjs --perf <dir>  # timings on a copy of a (large) artifacts folder
```

> **First-time setup:** This repo uses `.npmrc` with `ignore-scripts=true` to lock
> source-binary provenance. After `git clone` + `npm install`, run:
> `npm run bootstrap:hooks` to set up pre-commit githooks.
> See the comments in `.npmrc` for the rationale.

## Architecture

### Core Layers

```
extension.ts          # Entry point, registers all components
├── chat/             # AI chat participant, agent personas, tools, AI provider
├── commands/         # VS Code command handlers (artifacts, project, workflow, Jira)
├── state/            # ArtifactStore (in-memory + file sync), schema validation, catalogue
├── workflow/         # WorkflowExecutor - runs BMAD workflows from markdown/yaml
├── views/            # Canvas webview, sidebar tree views, webview message handler
├── canvas/           # ArtifactTransformer - converts BMAD artifacts to canvas format
├── integrations/     # Jira client, graphify integration
├── antigravity/      # Antigravity IDE orchestrator
└── types/            # Shared TypeScript interfaces for all BMAD artifact types
```

### Artifact System

Artifacts are stored in `.agileagentcanvas-context/` (configurable via `agileagentcanvas.outputFolder`). The `ArtifactStore` class holds the in-memory state and syncs changes to files. Schema validation ensures artifact JSON conforms to BMAD schemas.

**Key types** (`src/types/index.ts`): `Epic`, `Story`, `FunctionalRequirement`, `PRD`, `Architecture`, `ProductBrief`, `TestCase`, and many more.

### Workflow Executor

The `WorkflowExecutor` (`src/workflow/workflow-executor.ts`) loads BMAD workflow definitions from `resources/_aac/` and executes them step-by-step. Workflows are markdown/yaml files with frontmatter specifying steps, validation checkpoints, and AI prompts. The executor uses the AI provider to generate content at each step.

### BMAD Resources

Built-in BMAD framework files live in `resources/_aac/`:
- `workflows/` — 44+ workflow definitions (`.md` with YAML frontmatter)
- `agents/` — Agent persona definitions
- `schemas/` — JSON schemas for artifact validation

### Chat System

`AgileAgentCanvasChatParticipant` (`src/chat/chat-participant.ts`) implements the VS Code Copilot Chat participant. Commands like `/vision`, `/epics`, `/stories`, `/dev`, `/workflows`, etc. route to workflow execution. The chat system uses `AgentPersonas` to load BMAD agent definitions and `agileagentcanvas-tools.ts` to register LM tools the AI can call.

### graphify Integration

graphify (`pip install graphifyy`) is an optional external tool that builds a semantic knowledge graph of the codebase. The extension integrates it via:
- `src/integrations/graphify/` — bootstrap, update, query, and run graphify
- Output: `graphify-out/graph.json`, `graphify-out/GRAPH_REPORT.md`

### Webview (Canvas UI)

The visual canvas is a webview (`src/views/canvas-view-provider.ts`). Communication between the webview and extension uses `postMessage` via `webview-message-handler.ts`. The webview is built in `webview-ui/` as a separate npm project.

## AI Provider Configuration

The extension keeps no API keys (Multica-style). Board agents and one-answer features (Build with AI, plans, graphify, `/convert-to-json`, goal splits) run on the installed agent CLI picked in the board's agent chip, via `askBoardModel` (`src/workflow/harness/board-ask.ts`); each CLI uses its own sign-in. Chat runs on that same CLI when the chip is one (`src/chat/board-chat-model.ts` → provider `harness` → `src/chat/harness-chat.ts`; commands run their skill via `src/chat/harness-workflow.ts`). Otherwise chat uses `agileagentcanvas.aiProvider`: `auto` (default), `copilot` (any VS Code language model), `antigravity` or `omp`. Keys and settings left from older versions are removed on activation (`src/chat/removed-api-keys.ts`).

## Key Files

| File | Purpose |
|------|---------|
| `extension.ts` | Extension entry point, registers all commands and views |
| `src/state/artifact-store.ts` | Central artifact state management |
| `src/workflow/workflow-executor.ts` | BMAD workflow execution engine |
| `src/chat/chat-participant.ts` | VS Code Copilot Chat participant |
| `src/chat/ai-provider.ts` | AI model communication (streaming, etc.) |
| `src/integrations/jira-client.ts` | Jira Cloud API client |
| `src/integrations/graphify/graphify-runner.ts` | graphify CLI orchestration |
| `resources/_aac/` | BMAD framework files (workflows, agents, schemas) |

## Before You Finish: Keep the Marketplace Page Current

`README.md` is the Marketplace page and `package.json` `description` is the search-result summary. Before you wrap up any change users can see, check it against the table in `docs/marketplace-page.md` and update in the same branch:

- **Text:** a feature, command, chat command or setting was added, renamed or removed, or the pitch changed → README (and `description` / `keywords` for the pitch).
- **Screenshots:** a surface shown in `images/*.png` looks different → retake it from a VSIX built from your branch, using `scripts/readme-assets/setup-vscode.ps1` and `vscode-shot.ps1` with the sample project. Never stage screenshots from a dev server.
- **Diagrams:** AI routing, supported agents, storage or integrations changed → edit `images/architecture.svg`; lanes or board columns changed → `images/workflow.svg`. Render with `node scripts/readme-assets/render-diagrams.mjs` and look at the PNG.

If you can't retake screenshots in your environment (no Windows desktop), say which images are now stale in your final report instead of leaving them silently wrong. README-only changes need no CHANGELOG entry.

Screenshot runs from different checkouts don't collide: each checkout (worktree) gets its own profile, sample project and window under `%TEMP%\aac-readme\<id>`, and `vscode-shot.ps1` only drives the window started with its own checkout's profile.

## Changelog

Add one short entry per user-visible change under `## Unreleased` in `CHANGELOG.md`: at most 120 words each (`npm run lint:changelog` checks every entry). Put longer explanation in `docs/changelog/unreleased.md`. Unreleased has no total word cap, so entries from parallel sessions never fail each other's CI; the 8,000-word cap applies to each released version, so condense when you cut a release.

## Copilot Instructions

This workspace uses BMAD methodology. The `.github/copilot-instructions.md` is automatically injected into Copilot Chat sessions. Before answering architecture or codebase questions, read `graphify-out/GRAPH_REPORT.md` if it exists. Use `/graphify` in Copilot Chat to build or update the knowledge graph.