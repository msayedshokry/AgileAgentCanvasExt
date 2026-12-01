// ─── Unit tests: running one consult, and undoing what the teammate changed ──

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runConsult, snapshotGuard, type ConsultRunnerDeps } from './consult-runner';
import type { HarnessAdapter } from './harness-adapters';
import type { TeamAgent } from './agent-team';

vi.mock('../../chat/cost-tracker', () => ({ costTracker: { record: vi.fn() } }));

const architect: TeamAgent = { id: 'architect', name: 'Architect', harness: 'codex', model: 'gpt-reserve' };
const adapter = { id: 'codex', label: 'Codex' } as HarnessAdapter;
const run = { code: 0, stdout: 'done', stderr: '', timedOut: false, aborted: false };

function request(cwd: string) {
  return {
    agent: architect, from: 'Dev', card: { id: 'S-1', title: 'Login' }, notes: [], question: 'Which table?', roster: [architect],
    cwd, answerDir: path.join(cwd, '.agileagentcanvas-context', 'consults'),
  };
}

function deps(over: Partial<ConsultRunnerDeps> = {}): ConsultRunnerDeps & { recorded: unknown[] } {
  const recorded: unknown[] = [];
  return {
    recorded,
    resolveCli: async () => ({ adapter, binary: 'codex' }),
    ask: async (opts) => { opts.onFinished?.({ run, workspaceDir: opts.workspaceDir, promptChars: 10 }); return { ok: true, text: '{"answer": "sessions"}' }; },
    guard: async () => ({ restore: async () => ({ restored: [], failed: [] }) }),
    record: (r) => { recorded.push(r); },
    budgetBlock: () => undefined,
    now: () => 1000,
    ...over,
  };
}

describe('runConsult', () => {
  it('asks the teammate on its own CLI and model in the card folder, and records the run under its name', async () => {
    const d = deps();
    const seen: Array<{ workspaceDir: string; model?: string; prompt: string }> = [];
    const inner = d.ask;
    const result = await runConsult({ ...d, ask: (o) => { seen.push(o); return inner(o); } }, request('/card'));
    expect(result).toEqual({ ok: true, outcome: { kind: 'answer', text: 'sessions' }, restored: [] });
    expect(seen[0]).toMatchObject({ workspaceDir: '/card', model: 'gpt-reserve' });
    expect(seen[0].prompt).toContain('Which table?');
    expect(d.recorded[0]).toMatchObject({ workflowId: 'consult', artifactId: 'S-1', agent: 'Architect', harness: 'codex', verdict: 'COMPLETED' });
  });

  it('does not start once the budget is spent, or when the teammate has no CLI', async () => {
    const ask = vi.fn();
    expect(await runConsult(deps({ budgetBlock: () => 'Budget spent', ask }), request('/card'))).toMatchObject({ ok: false, error: 'Budget spent' });
    expect(await runConsult(deps({ resolveCli: async () => ({ error: 'Codex is not installed' }), ask }), request('/card'))).toMatchObject({ ok: false, error: 'Codex is not installed' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('reports files the teammate changed, which were put back, and fails when some could not be', async () => {
    const restored = await runConsult(deps({ guard: async () => ({ restore: async () => ({ restored: ['src/a.ts'], failed: [] }) }) }), request('/card'));
    expect(restored).toMatchObject({ ok: true, restored: ['src/a.ts'] });
    const failed = await runConsult(deps({ guard: async () => ({ restore: async () => ({ restored: [], failed: ['src/b.ts'] }) }) }), request('/card'));
    expect(failed).toMatchObject({ ok: false, error: expect.stringContaining('src/b.ts') });
  });

  it('does not let the teammate in when the folder cannot be snapshotted', async () => {
    expect(await runConsult(deps({ guard: async () => undefined }), request('/card'))).toMatchObject({ ok: false, error: expect.stringContaining('snapshotted') });
  });
});

describe('snapshotGuard', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
  const git = (...args: string[]) => cp.execFileSync('git', args, { cwd: dir, stdio: 'ignore' });

  it('puts back what changed in a git folder, keeps the asker\'s uncommitted work, and leaves ignored files', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-consult-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'core.autocrlf', 'false');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'committed\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    fs.writeFileSync(path.join(dir, 'a.ts'), 'asker work\n');
    const guard = await snapshotGuard(dir, (f) => f.startsWith('.board/'));
    // The teammate edits, adds and writes its answer.
    fs.writeFileSync(path.join(dir, 'a.ts'), 'teammate edit\n');
    fs.writeFileSync(path.join(dir, 'new.ts'), 'teammate file\n');
    fs.mkdirSync(path.join(dir, '.board'));
    fs.writeFileSync(path.join(dir, '.board', 'answer.json'), '{}');
    const put = await guard!.restore();
    expect([...put.restored].sort()).toEqual(['a.ts', 'new.ts']);
    expect(fs.readFileSync(path.join(dir, 'a.ts'), 'utf-8')).toBe('asker work\n');
    expect(fs.existsSync(path.join(dir, 'new.ts'))).toBe(false);
    expect(fs.existsSync(path.join(dir, '.board', 'answer.json'))).toBe(true);
  });
});
