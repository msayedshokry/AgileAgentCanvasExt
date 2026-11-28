// The plan's agent run, with stand-in CLIs (small node scripts) through the real shell.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isPlanAgentRunning, isPlanWritten, runPlanAgent, stopPlanAgent } from './visual-plan-runner';
import type { HarnessAdapter } from './harness/harness-adapters';

let ws = '';
let planFile = '';
const outputFolder = () => path.join(ws, '.agileagentcanvas-context');
const stub = JSON.stringify({ id: 'plan-1', status: 'generating', sections: [] });

const fake = (body: string): HarnessAdapter => {
  const file = path.join(ws, 'fake-cli.js');
  fs.writeFileSync(file, body);
  return {
    id: 'claude', label: 'Fake CLI', binaries: ['node'], delivery: 'pointer', installHint: '', postures: ['sandboxed', 'full'],
    postureNotes: { sandboxed: '', full: '' },
    buildLaunch: ({ resultPath }) => ({ args: [process.execPath, file, resultPath] }),
  };
};
const run = (adapter: HarnessAdapter, timeoutMs?: number) => runPlanAgent({
  planId: 'plan-1', adapter, binary: 'node', prompt: 'Plan it', planFile, workspaceDir: ws, outputFolder: outputFolder(), timeoutMs,
});

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-plan-run-'));
  planFile = path.join(outputFolder(), 'plans', 'plan-1.plan.json');
  fs.mkdirSync(path.dirname(planFile), { recursive: true });
  fs.writeFileSync(planFile, stub);
});
// A just-stopped agent can hold its folder for a moment on Windows; a leftover temp folder is harmless.
afterEach(() => { try { fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* best effort */ } });

describe("a plan's agent run", { timeout: 30_000 }, () => {
  it('is written once the agent replaces the stub, and leaves no prompt file behind', async () => {
    const outcome = await run(fake(`require('fs').writeFileSync(process.argv[2], JSON.stringify({ id: 'plan-1', status: 'pending', sections: [{ id: 'o', kind: 'overview', markdown: 'x' }] }));`));
    expect(outcome).toEqual({ kind: 'written' });
    expect(isPlanWritten(planFile)).toBe(true);
    const prompts = path.join(outputFolder(), '_terminal-output', 'prompts');
    expect((fs.existsSync(prompts) ? fs.readdirSync(prompts) : []).filter((f) => f.endsWith('.md'))).toEqual([]);
  });

  it('fails with what the agent said when it stops without writing', async () => {
    const outcome = await run(fake(`console.error('not signed in'); process.exit(1);`));
    expect(outcome).toEqual({ kind: 'failed', error: 'Fake CLI stopped without writing the plan: not signed in' });
  });

  it('fails after the timeout', async () => {
    const outcome = await run(fake(`setTimeout(() => {}, 60_000);`), 1500);
    expect(outcome).toMatchObject({ kind: 'failed', error: expect.stringMatching(/^Fake CLI did not write the plan within/) });
  });

  it('stops the agent itself when the plan is deleted', async () => {
    const pidFile = path.join(ws, 'agent.pid');
    const running = run(fake(`require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 60_000);`));
    await expect.poll(() => fs.existsSync(pidFile), { timeout: 10_000 }).toBe(true);
    expect(isPlanAgentRunning('plan-1')).toBe(true);
    expect(stopPlanAgent('plan-1')).toBe(true);
    expect(await running).toEqual({ kind: 'stopped' });
    expect(isPlanAgentRunning('plan-1')).toBe(false);
    expect(() => process.kill(Number(fs.readFileSync(pidFile, 'utf-8')), 0)).toThrow();
    expect(stopPlanAgent('plan-1')).toBe(false);
  });
});

describe('isPlanWritten', () => {
  it('is false for the generating stub, a missing file and broken JSON', () => {
    expect(isPlanWritten(planFile)).toBe(false);
    expect(isPlanWritten(path.join(ws, 'missing.json'))).toBe(false);
    fs.writeFileSync(planFile, '{ not json');
    expect(isPlanWritten(planFile)).toBe(false);
  });
});
