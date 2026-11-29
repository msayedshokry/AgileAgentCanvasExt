// The plan's agent run, with stand-in CLIs (small node scripts) through the real shell.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getPlanProgress, isPlanAgentRunning, isPlanWritten, MAX_PLAN_RUNS, onPlanProgress, runPlanAgent, stopAllPlanAgents, stopPlanAgent, tailLines, type PlanProgress } from './visual-plan-runner';
import type { HarnessAdapter } from './harness/harness-adapters';
import { isProcessAlive } from '../test/process-alive';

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
    const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
    await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
    expect(stopPlanAgent('plan-1')).toBe(false);
  });

  it('stops every agent, running or waiting, before VS Code shuts the extension down', async () => {
    const pids = ['x', 'y'].map((n) => path.join(ws, `${n}.pid`));
    const hang = (pid: string) => fake(`require('fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setTimeout(() => {}, 60_000);`);
    const startOne = (id: string, adapter: HarnessAdapter) => runPlanAgent({ planId: id, adapter, binary: 'node', prompt: 'p', planFile, workspaceDir: ws, outputFolder: outputFolder() });
    const x = startOne('plan-x', hang(pids[0]));
    await expect.poll(() => fs.existsSync(pids[0]), { timeout: 10_000 }).toBe(true);
    const y = startOne('plan-y', hang(pids[1]));
    await expect.poll(() => fs.existsSync(pids[1]), { timeout: 10_000 }).toBe(true);
    expect(stopAllPlanAgents()).toBe(2);
    // Killed without awaiting the runs (deactivate does not wait for promises).
    // A killed process can linger a moment until it is reaped, so poll.
    for (const pidFile of pids) {
      const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
      await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
    }
    expect(await Promise.all([x, y])).toEqual([{ kind: 'stopped' }, { kind: 'stopped' }]);
    expect(stopAllPlanAgents()).toBe(0);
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

describe('plan runs at once, progress and recording', { timeout: 30_000 }, () => {
  const hangingCli = (name: string, pidFile: string): HarnessAdapter => {
    const file = path.join(ws, `${name}.js`);
    fs.writeFileSync(file, `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('Reading the repository'); setTimeout(() => {}, 60_000);`);
    return { ...fake(''), buildLaunch: () => ({ args: [process.execPath, file] }) };
  };
  const start = (id: string, adapter: HarnessAdapter) => runPlanAgent({
    planId: id, adapter, binary: 'node', prompt: 'Plan it', planFile: path.join(outputFolder(), 'plans', `${id}.plan.json`),
    workspaceDir: ws, outputFolder: outputFolder(),
  });

  it(`runs at most ${MAX_PLAN_RUNS} at once; the next waits, and can be stopped while waiting`, async () => {
    const seen: PlanProgress[] = [];
    const off = onPlanProgress((p) => seen.push(p));
    const pids = ['a', 'b', 'c', 'd'].map((n) => path.join(ws, `${n}.pid`));
    try {
      const a = start('plan-a', hangingCli('a', pids[0]));
      const b = start('plan-b', hangingCli('b', pids[1]));
      const c = start('plan-c', hangingCli('c', pids[2]));
      const d = start('plan-d', hangingCli('d', pids[3]));
      await expect.poll(() => fs.existsSync(pids[0]) && fs.existsSync(pids[1]), { timeout: 10_000 }).toBe(true);
      expect(getPlanProgress('plan-c')).toMatchObject({ state: 'waiting', agent: 'Fake CLI' });
      expect(fs.existsSync(pids[2])).toBe(false);
      // Stopped while waiting: it never starts, and does not take a slot.
      stopPlanAgent('plan-d');
      expect(await d).toEqual({ kind: 'stopped' });
      // A slot frees up: the waiting plan starts.
      stopPlanAgent('plan-a');
      expect(await a).toEqual({ kind: 'stopped' });
      await expect.poll(() => fs.existsSync(pids[2]), { timeout: 10_000 }).toBe(true);
      expect(fs.existsSync(pids[3])).toBe(false);
      // What the agent prints reaches the plan's views.
      await expect.poll(() => getPlanProgress('plan-c')?.lines, { timeout: 10_000 }).toEqual(['Reading the repository']);
      expect(seen.some((p) => p.planId === 'plan-c' && p.state === 'running')).toBe(true);
      stopPlanAgent('plan-b');
      stopPlanAgent('plan-c');
      await Promise.all([b, c]);
      expect(getPlanProgress('plan-c')).toBeUndefined();
    } finally {
      off();
      for (const id of ['plan-a', 'plan-b', 'plan-c', 'plan-d']) stopPlanAgent(id);
    }
  });

  it('reports the finished run for recording, with what was sent and printed', async () => {
    const finished: Array<{ outcome: unknown; promptChars: number; out: number }> = [];
    const adapter = fake(`console.log('hello'); process.exit(1);`);
    await runPlanAgent({
      planId: 'plan-1', adapter, binary: 'node', prompt: 'Plan it', planFile, workspaceDir: ws, outputFolder: outputFolder(),
      onFinished: ({ run: r, outcome, promptChars }) => finished.push({ outcome, promptChars, out: r.stdout.length }),
    });
    expect(finished).toEqual([{ outcome: { kind: 'failed', error: 'Fake CLI stopped without writing the plan: hello' }, promptChars: 'Plan it'.length, out: expect.any(Number) }]);
    expect(finished[0].out).toBeGreaterThan(0);
  });
});

describe('tailLines', () => {
  it('keeps the last non-empty lines, without colour codes or carriage-return redraws', () => {
    const esc = String.fromCharCode(27);
    expect(tailLines(`one\n\n${esc}[32mtwo${esc}[0m\r\nthree\rfour\n`, 3)).toEqual(['two', 'three', 'four']);
  });
});
