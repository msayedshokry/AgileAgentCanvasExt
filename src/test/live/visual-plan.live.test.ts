// A Visual Plan written by a real agent CLI, the way the board starts one:
// runPlanAgent with the adapter's sandboxed launch, in a small temp workspace.
// Skipped unless AAC_LIVE_MODEL=1 (it spends tokens); AAC_LIVE_HARNESS picks the CLI.
//   AAC_LIVE_MODEL=1 AAC_LIVE_HARNESS=codex npx vitest run src/test/live/visual-plan.live.test.ts

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getHarnessAdapter } from '../../workflow/harness/harness-adapters';
import { isPlanWritten, runPlanAgent } from '../../workflow/visual-plan-runner';

const LIVE = process.env.AAC_LIVE_MODEL === '1';
const harness = process.env.AAC_LIVE_HARNESS ?? 'claude';

describe.skipIf(!LIVE)('Visual Plan through the board agent (live CLI)', () => {
  it(`${harness} writes the plan file`, async () => {
    const adapter = getHarnessAdapter(harness);
    if (!adapter) throw new Error(`unknown harness ${harness}`);
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-live-plan-'));
    fs.writeFileSync(path.join(ws, 'greet.js'), "export function greet(name) { return 'Hello ' + name; }\n");
    const planFile = path.join(ws, '.agileagentcanvas-context', 'plans', 'plan-live.plan.json');
    fs.mkdirSync(path.dirname(planFile), { recursive: true });
    fs.writeFileSync(planFile, JSON.stringify({ id: 'plan-live', status: 'generating', sections: [] }));
    const prompt = [
      'You are generating a Visual Plan for this repository.',
      'Goal: Let greet() take an optional greeting word, defaulting to "Hello".',
      `WRITE the plan as a single JSON object to this exact file path (overwrite it): ${planFile.replace(/\\/g, '/')}`,
      'Shape: { "id": "plan-live", "title": string, "goal": string, "status": "pending", "sections": [',
      '  { "id": "o", "kind": "overview", "markdown": string },',
      '  { "id": "f", "kind": "fileMap", "entries": [{ "path": string, "change": "modify" }] },',
      '  { "id": "t", "kind": "tasks", "tasks": [{ "id": string, "title": string }] } ], "comments": [] }',
      'Do not change any other file.',
    ].join('\n');
    try {
      const outcome = await runPlanAgent({
        planId: 'plan-live', adapter, binary: adapter.binaries[0], prompt, planFile,
        workspaceDir: ws, outputFolder: path.join(ws, '.agileagentcanvas-context'), timeoutMs: 6 * 60_000,
      });
      expect(outcome, JSON.stringify(outcome)).toEqual({ kind: 'written' });
      expect(isPlanWritten(planFile)).toBe(true);
      const plan = JSON.parse(fs.readFileSync(planFile, 'utf-8'));
      console.info(`[live plan ${harness}]`, JSON.stringify(plan).slice(0, 600));
      expect(plan.sections.map((s: { kind: string }) => s.kind)).toEqual(expect.arrayContaining(['overview', 'tasks']));
      // The sandbox kept it to the plan file.
      expect(fs.readFileSync(path.join(ws, 'greet.js'), 'utf-8')).toContain("'Hello ' + name");
    } finally {
      fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 420_000);
});
