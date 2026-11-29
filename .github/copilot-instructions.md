# BMAD Framework — AI Development Agents

This workspace uses the **BMAD (Business Method for AI Development)** methodology.

## Installed Agents

- `.github/aac-master.md`
- `.github/aac-analyst.md`
- `.github/aac-pm.md`
- `.github/aac-architect.md`
- `.github/aac-dev.md`
- `.github/aac-qa.md`
- `.github/aac-sm.md`
- `.github/aac-solo-dev.md`

> The `BMAD` mentions in this file's title, body, and `@workspace` note refer to the upstream BMAD-METHOD methodology (carve-out), not to skill or workflow identifiers. Live skill/persona paths live under `.github/aac-*.md` per Phase 2.

## How to Use

GitHub Copilot reads `.github/copilot-instructions.md` automatically for all workspace sessions.

> Use `@workspace` in Copilot Chat — the BMAD methodology context is injected automatically.

## graphify

Before answering architecture or codebase questions, read `graphify-out/GRAPH_REPORT.md` if it exists.
If `graphify-out/wiki/index.md` exists, navigate it for deep questions.
Type `/graphify` in Copilot Chat to build or update the knowledge graph.

## Before finishing a user-visible change

`README.md` is the VS Code Marketplace page. When a change adds, renames or removes a feature, command or setting, or changes how a screen looks, update the README text, screenshots and diagrams in the same branch, following `docs/marketplace-page.md`.
