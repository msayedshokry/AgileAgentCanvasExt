// Chat on the board's agent CLI with a real CLI (Claude Code unless
// AAC_LIVE_HARNESS says otherwise), the way the chat participant runs it:
// a plain turn, and a BMAD workflow that must write its artifact in the project.
// Skipped unless AAC_LIVE_MODEL=1 (it spends tokens).
//   AAC_LIVE_MODEL=1 npx vitest run src/test/live/harness-chat.live.test.ts

import { describe, it, expect, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getHarnessAdapter } from '../../workflow/harness/harness-adapters';
import { streamChatResponse, type BmadModel } from '../../chat/ai-provider';
import { runWorkflowOnHarness } from '../../chat/harness-workflow';
import { readRunHistory } from '../../workflow/harness/run-history';

const LIVE = process.env.AAC_LIVE_MODEL === '1';
const harness = process.env.AAC_LIVE_HARNESS ?? 'claude';
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const bmadPath = path.join(repoRoot, 'resources', '_aac');
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;

let ws = '';
let model: BmadModel;
const outputFolder = () => path.join(ws, '.agileagentcanvas-context');
const chat = () => {
  const out = { markdown: [] as string[], progress: [] as string[] };
  return { out, stream: { markdown: (s: string) => out.markdown.push(s), progress: (s: string) => out.progress.push(s) } as never };
};
const jsonFiles = (dir: string): string[] => fs.existsSync(dir)
  ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory()
    ? (e.name === '_terminal-output' ? [] : jsonFiles(path.join(dir, e.name)))
    : e.name.endsWith('.json') ? [path.join(dir, e.name)] : [])
  : [];

describe.skipIf(!LIVE)(`chat on the board's CLI (live ${harness})`, () => {
  beforeAll(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-live-chat-'));
    fs.mkdirSync(outputFolder(), { recursive: true });
    fs.writeFileSync(path.join(ws, 'README.md'), '# TaskFlow\n\nA task manager for remote teams: tasks, owners, due dates.\n');
    const adapter = getHarnessAdapter(harness)!;
    model = { provider: 'harness', label: adapter.label, harness: { adapter, binary: adapter.binaries[0], posture: 'sandboxed', workspaceDir: ws, outputFolder: outputFolder() } };
  });

  it('answers a plain chat turn in markdown', async () => {
    const { out, stream } = chat();
    const reply = await streamChatResponse(model, [
      { role: 'system', content: 'You are the BMAD analyst for this project.' },
      { role: 'user', content: 'In two sentences: what is this project, going by its README?' },
    ], stream, token);
    console.info('[live chat reply]', reply, '\n[progress]', out.progress.slice(0, 5));
    expect(reply).toMatch(/task/i);
    expect(out.markdown.join('')).toBe(reply);
    expect(readRunHistory(outputFolder())[0]).toMatchObject({ workflowId: 'chat', harness, verdict: 'COMPLETED' });
  }, 300_000);

  it('runs a BMAD workflow that writes its artifact into the project', async () => {
    const { out, stream } = chat();
    await runWorkflowOnHarness({
      model,
      task: 'Create the product vision for TaskFlow from the README. YOLO mode: do not stop for questions; make reasonable assumptions, write the artifact, then summarise what you wrote.',
      artifact: null,
      workflowPath: path.join(bmadPath, 'skills', 'aac-product-brief', 'SKILL.md'),
      bmadPath,
    }, stream, token);
    const files = jsonFiles(outputFolder());
    console.info('[live workflow reply]', out.markdown.join('').slice(0, 1500), '\n[files]', files, '\n[progress]', out.progress.slice(0, 8));
    expect(files.length).toBeGreaterThan(0);
    expect(out.markdown.join('')).toContain('Running BMAD workflow `aac-product-brief`');
  }, 900_000);
});
