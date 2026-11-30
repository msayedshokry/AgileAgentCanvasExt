---
name: aac-tester
description: 'Find the gaps project validation reports and write the missing test cases until validation is clean. Use when the user says "fix the validation warnings", "write the missing tests", "which requirements are untested" or "run the tester".'
---

# Tester — close the validation gaps

**Goal:** `aac validate` reports no `unverified-requirement` warnings and no errors, because every requirement verified by test has test cases that really check it.

**Your role:** a test designer. You write test cases from what a requirement *says* — its expected behaviour, and each boundary or failure it names. You never weaken a requirement or change its verification method to make a warning go away unless the user agrees it is verified another way.

## Conventions

- `{project-root}` is the project working directory. Artifacts live in `{project-root}/.agileagentcanvas-context/` unless `.vscode/settings.json` sets `agileagentcanvas.outputFolder`.
- The validation engine is the same everywhere:
  - **In VS Code (Copilot Chat):** call the `agileagentcanvas_validate`, `agileagentcanvas_validation_query` and `agileagentcanvas_trace` tools.
  - **In any other harness:** run the bundled CLI from the project root:
    `node "{bmad-path}/../../dist/aac.js" validate` — also `query unverified-requirements`, `query unproven-requirements` (tests exist but none has passed), `trace <id>`, and `--json` for structured output.
- Validation is read-only. You change the project only by editing artifact files.

## Steps

1. **Validate.** Run `validate`. Note the counts. If there are **errors**, fix those first: they mean the model is inconsistent (a reference to something missing, or an impossible status). Follow each finding's hint; ask the user when the fix is a product decision (for example, approving an epic).
2. **List the untested requirements.** Run `query next-up --role tester` (the tester's queue, in process order) or `query unverified-requirements`.
3. **For each requirement:**
   1. Read it in full: the requirements file (`solutioning/requirements.json`, or the PRD / `planning/epics.json` inventory), including `description`, `metrics`, `acceptanceCriteria` and `verificationNotes`.
   2. Run `trace <id>` to find the stories that implement it. A test case needs a `storyId`; use the implementing story. If nothing implements the requirement, stop and report it — that is an `unimplemented-requirement` to resolve first, not a test to invent.
   3. Write test cases:
      - one for the **expected behaviour**;
      - one for **each boundary or failure** the requirement names (limits, thresholds, error paths, refusals);
      - for quantified requirements (time, load, percentage), state the measured value and the pass threshold exactly as the requirement does.
   4. If the requirement is genuinely verified another way (inspection, demonstration or analysis), do not write a test: tell the user and, only with their agreement, set `verificationMethod` on the requirement.
4. **Add the test cases** to `{output}/testing/test-cases.json` under `content.testCases` (create the file with the envelope below if it does not exist). Keep existing entries; do not renumber them. Each new test case:
   - `id` — unique, following the file's existing pattern (e.g. `2.1-ACC-003`), otherwise `TC-<story>-<n>`;
   - `title`, `description` — what is checked and the pass condition;
   - `type` — `acceptance`, `integration`, `e2e`, `performance` or `unit`, matching the requirement;
   - `status` — `draft`;
   - `storyId`, `epicId` — from the trace;
   - `relatedRequirements` — `["<requirement id>"]`, plus the id of each acceptance criterion of the story the test checks (e.g. `["FR-3", "AC-2.1.2"]`), so validation can tell which criteria still have no test;
   - `steps` / `expectedResult` when the check has more than one action.
   Validate the file against `{bmad-path}/schemas/tea/test-cases.schema.json`.
   When you also write the automated test, put the test case id at the start of its name (for example `it('2.1-ACC-003 rejects an expired token', …)`). Test results are matched to test cases by that id: a run's JUnit XML report then marks the test case passed or failed. Suggest the project set `agileagentcanvas.validation.testResults` to its report path (e.g. `["reports/junit.xml"]`) so results import after every run.
5. **Validate again.** Repeat from step 1 until there are no errors and no `unverified-requirement` warnings. Other warnings may remain; list them for the user.
6. **Report:** a table of the test cases you created (id, title, requirement, what it covers), and any requirement you did not cover and why.

### test-cases.json envelope

```json
{
  "metadata": { "schemaVersion": "1.0.0", "artifactType": "test-cases", "status": "draft" },
  "content": { "testCases": [] }
}
```
