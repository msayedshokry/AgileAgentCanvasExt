// graphify's semantic step and /convert-to-json through the board's agent, a
// real CLI with the user's own sign-in (Claude Code on a subscription: no API
// key), exactly as the extension asks it: askBoardModel → askCli, sandboxed.
// Skipped unless AAC_LIVE_MODEL=1 (it spends tokens); AAC_LIVE_HARNESS picks the CLI.
//   AAC_LIVE_MODEL=1 npx vitest run src/test/live/board-ask.live.test.ts

import { describe, it, expect, vi, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const LIVE = process.env.AAC_LIVE_MODEL === '1';
const harness = process.env.AAC_LIVE_HARNESS ?? 'claude';
// readRunHistory lists the newest run first.
const h = vi.hoisted(() => ({ folder: '', channel: [] as string[], at: [] as number[] }));

// The board's agent chip set to the CLI under test; history goes to a temp folder.
vi.mock('../../workflow/harness/board-harness', async (importOriginal) => {
  const { getHarnessAdapter } = await vi.importActual<typeof import('../../workflow/harness/harness-adapters')>('../../workflow/harness/harness-adapters');
  const adapter = getHarnessAdapter(process.env.AAC_LIVE_HARNESS ?? 'claude')!;
  return {
    ...(await importOriginal<typeof import('../../workflow/harness/board-harness')>()),
    resolveBoardHarness: async () => ({ kind: 'cli', adapter, binary: adapter.binaries[0], reason: 'live test' }),
  };
});
// graphify's output channel, kept for the assertions (errors go only there).
vi.mock('../../integrations/graphify/graphify-runner', () => ({
  getGraphifyOutputChannel: () => ({ appendLine: (line: string) => { h.channel.push(line); h.at.push(Date.now()); } }),
}));
vi.mock('../../workflow/kanban-verdict', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflow/kanban-verdict')>()),
  getOutputFolder: () => h.folder,
}));

import { buildGraphIntegrated, callLmForExtraction } from '../../integrations/graphify/graphify-lm-extractor';
import { buildConversionPrompt, convertWithBoardAgent } from '../../chat/convert-to-json';
import { readRunHistory } from '../../workflow/harness/run-history';
import { askBoardModel } from '../../workflow/harness/board-ask';
import { GOAL_SPLIT_TIMEOUT_MS, goalSplitPrompt, parseProposedStories } from '../../workflow/goal-split';
import { harnessEngine, type HarnessPolicy, type EvaluationContext } from '../../harness/policy-engine';
import { schemaValidator } from '../../state/schema-validator';

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;

const TASKS_JS = `// Task model for TaskFlow.
export function createTask(title) {
  if (typeof title !== 'string' || !title.trim()) throw new Error('title is required');
  return { title: title.trim(), done: false };
}
export function completeTask(task) {
  return { ...task, done: true };
}
`;
const TASKS_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTask, completeTask } from '../src/tasks.js';
test('createTask trims the title', () => assert.deepEqual(createTask(' a '), { title: 'a', done: false }));
test('completeTask marks it done', () => assert.equal(completeTask(createTask('a')).done, true));
`;
const EPICS_MD = `# TaskFlow Epics

## Epic 1: Core Task Platform
Goal: users can create, edit and complete tasks.
Covers FR-1 (create tasks) and FR-2 (complete tasks).

### Story 1.1: Task CRUD API
As a team member, I want to create and edit tasks, so that I can track my work.
- Given a title, when I create a task, then it is saved with done=false.

### Story 1.2: Complete a task
As a team member, I want to mark a task done, so that the board shows progress.
- Given an open task, when I complete it, then done=true.

## Epic 2: Focus Mode
Goal: hide everything but the current task.

### Story 2.1: Focus toggle
As a developer, I want a focus toggle, so that I see only my current task.
- Given focus mode is on, when I open the board, then only my current task shows.
`;

describe.skipIf(!LIVE)(`the board's agent answers once (live ${harness})`, () => {
  beforeAll(() => {
    h.folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-live-ask-'));
    schemaValidator.init(path.join(repoRoot, 'resources', '_aac'));
  });

  it('graphify: extracts a graph fragment from real files', async () => {
    const chunk = `--- FILE: src/tasks.js ---\n${TASKS_JS}\n--- FILE: test/tasks.test.js ---\n${TASKS_TEST}\n`;
    const result = await callLmForExtraction(chunk, token);
    console.info('[live graphify]', JSON.stringify(result).slice(0, 1500));
    expect('fragment' in result && result.fragment, JSON.stringify(result)).toBeTruthy();
    if (!('fragment' in result) || !result.fragment) return;
    expect(result.fragment.nodes.length).toBeGreaterThan(1);
    expect(result.fragment.edges.length).toBeGreaterThan(0);
    expect(readRunHistory(h.folder)[0]).toMatchObject({ workflowId: 'graphify', harness, verdict: 'COMPLETED' });
  }, 300_000);

  it('/convert-to-json: converts markdown epics into a schema-valid epics.json', async () => {
    const outcome = await convertWithBoardAgent(buildConversionPrompt(`\n\n--- FILE: planning/epics.md ---\n\n${EPICS_MD}`, new Date()), token);
    console.info('[live convert]', JSON.stringify(outcome).slice(0, 1500));
    expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
    if (!outcome.ok) return;
    const epics = outcome.data.content?.epics ?? [];
    expect(epics.length).toBe(2);
    expect(epics.flatMap((e: { stories?: unknown[] }) => e.stories ?? []).length).toBe(3);
    const check = schemaValidator.validate('epics', outcome.data as object);
    console.info('[live convert schema]', JSON.stringify(check.errors.slice(0, 10)));
    expect(check.valid, JSON.stringify(check.errors.slice(0, 10))).toBe(true);
    expect(readRunHistory(h.folder)[0]).toMatchObject({ workflowId: 'convert-to-json', harness, verdict: 'COMPLETED' });
  }, 900_000);

  it('graphify: runs the whole pipeline on a small project (needs `pip install graphifyy`)', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-live-graph-'));
    fs.mkdirSync(path.join(ws, 'src'));
    fs.mkdirSync(path.join(ws, 'test'));
    fs.writeFileSync(path.join(ws, 'src', 'tasks.js'), TASKS_JS);
    fs.writeFileSync(path.join(ws, 'test', 'tasks.test.js'), TASKS_TEST);
    fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'taskflow', type: 'module', scripts: { test: 'node --test' } }));
    fs.writeFileSync(path.join(ws, 'README.md'), ['# TaskFlow', '', 'Task model: createTask and completeTask, tested with node --test.', ''].join('\n'));
    h.channel.length = 0;
    const ok = await buildGraphIntegrated(ws, token);
    const log = h.channel.join('\n');
    console.info(`[live graphify pipeline]\n${log}`);
    expect(ok, log).toBe(true);
    expect(h.channel.some((l) => l.startsWith('[graphify] Semantic extraction by'))).toBe(true);
    // graphify's own validation accepts every node and edge the agent added.
    expect(log).not.toMatch(/missing required field/);
    expect(fs.existsSync(path.join(ws, 'graphify-out', 'GRAPH_REPORT.md'))).toBe(true);
    const graph = JSON.parse(fs.readFileSync(path.join(ws, 'graphify-out', 'graph.json'), 'utf-8'));
    console.info('[live graphify graph]', JSON.stringify({ nodes: graph.nodes?.length, links: (graph.links ?? graph.edges)?.length }));
    expect(graph.nodes?.length ?? 0).toBeGreaterThan(1);
  }, 900_000);

  it('graphify: a bigger repository runs its chunks a few at a time', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-live-graph-big-'));
    fs.mkdirSync(path.join(ws, 'src'));
    // 70 small modules: 4 chunks of 20 files, so the first goes alone and 3 run at once.
    const domains = ['task', 'project', 'user', 'team', 'label', 'comment', 'sprint'];
    for (let i = 0; i < 70; i++) {
      const d = domains[i % domains.length];
      const prev = i > 0 ? `import { ${domains[(i - 1) % domains.length]}Service${i - 1} } from './${domains[(i - 1) % domains.length]}-${i - 1}.js';` : '';
      fs.writeFileSync(path.join(ws, 'src', `${d}-${i}.js`), [
        prev,
        `/** ${d} service ${i}: stores and validates ${d} records. */`,
        `export function ${d}Service${i}(store) {`,
        `  return { save: (r) => store.put('${d}', r), find: (id) => store.get('${d}', id) };`,
        '}',
        '',
      ].join('\n'));
    }
    h.channel.length = 0;
    h.at.length = 0;
    const ok = await buildGraphIntegrated(ws, token);
    const log = h.channel.join('\n');
    expect(ok, log).toBe(true);
    const when = (prefix: string) => h.at[h.channel.findIndex((l) => l.startsWith(prefix))];
    const chunks = h.channel.filter((l) => l.startsWith('[graphify] Extracting chunk')).length;
    const first = when('[graphify] Extracting chunk 2/') - when('[graphify] Extracting chunk 1/');
    const rest = when('[graphify] Merged') - when('[graphify] Extracting chunk 2/');
    console.info(`[live graphify big] ${chunks} chunks; first alone ${Math.round(first / 1000)}s; the other ${chunks - 1} together ${Math.round(rest / 1000)}s`);
    console.info(log.split('\n').filter((l) => /Semantic|Merged|chunk/.test(l)).join('\n'));
    expect(chunks).toBe(4);
    expect(log).not.toMatch(/missing required field/);
  }, 1_800_000);

  it('New goal: splits a goal into stories', async () => {
    const answer = await askBoardModel(goalSplitPrompt('Let team members add a due date to tasks and see overdue tasks highlighted on the board'), { workflowId: 'goal-split', timeoutMs: GOAL_SPLIT_TIMEOUT_MS });
    expect(answer.ok, answer.ok ? '' : answer.error).toBe(true);
    if (!answer.ok) return;
    const stories = parseProposedStories(answer.text);
    console.info('[live goal split]', JSON.stringify(stories, null, 2));
    expect(stories.length).toBeGreaterThanOrEqual(2);
    expect(stories.length).toBeLessThanOrEqual(5);
    expect(readRunHistory(h.folder)[0]).toMatchObject({ workflowId: 'goal-split', harness, verdict: 'COMPLETED' });
  }, 900_000);

  it("required fields: fills a story's missing user story and acceptance criteria", async () => {
    const policy = (harnessEngine as unknown as { policies: HarnessPolicy[] }).policies.find((p) => p.id === 'required-fields')!;
    const result = await policy.autoFix!({ artifactId: 'S-2.1', artifactType: 'story', artifact: { id: 'S-2.1', title: 'Overdue tasks are highlighted on the board' }, phase: 'pre-flight' } as unknown as EvaluationContext);
    console.info('[live story fields]', JSON.stringify(result, null, 2));
    expect(result).toMatchObject({ ok: true });
    const data = (result as { data: { userStory: { iWant: string }; acceptanceCriteria: unknown[] } }).data;
    // The agent's words, not the placeholders used when nothing can answer.
    expect(data.userStory.iWant).not.toBe('to use this feature');
    expect(data.acceptanceCriteria.length).toBeGreaterThan(0);
    const history = readRunHistory(h.folder);
    expect(history.find((e) => e.workflowId === 'story-fields'), JSON.stringify(history.map(({ workflowId, harness: hh, verdict, summary }) => ({ workflowId, hh, verdict, summary })))).toMatchObject({ harness, verdict: 'COMPLETED' });
  }, 300_000);
});
