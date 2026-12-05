// askCli with stand-in CLIs (small node scripts) through the real shell.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { askCli, askCliIn, askLaunch, failureDetail } from './cli-ask';
import type { HarnessAdapter } from './harness-adapters';
import { isProcessAlive } from '../../test/process-alive';

let scripts = '';
const script = (name: string, body: string) => {
  const file = path.join(scripts, name);
  fs.writeFileSync(file, body);
  return file;
};

const fake = (delivery: HarnessAdapter['delivery'], argv: (ctx: { resultPath: string; promptFile: string }) => string[]): HarnessAdapter => ({
  id: 'claude', label: 'Fake CLI', binaries: ['node'], delivery, installHint: '', postures: ['sandboxed', 'full'],
  postureNotes: { sandboxed: '', full: '' },
  buildLaunch: (ctx) => ({ args: [process.execPath, ...argv(ctx)] }),
});

beforeAll(() => { scripts = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-fake-cli-')); });
afterAll(() => fs.rmSync(scripts, { recursive: true, force: true }));

describe('asking an agent CLI one question', { timeout: 30_000 }, () => {
  it('reads the answer the CLI wrote to the answer file, and cleans up', async () => {
    const writer = script('writer.js', `require('fs').writeFileSync(process.argv[2], JSON.stringify({ name: 'Ada' })); console.log('done, lots of chatter');`);
    const result = await askCli({ adapter: fake('pointer', ({ resultPath }) => [writer, resultPath]), binary: 'node', prompt: 'Draft an agent' });
    expect(result).toEqual({ ok: true, text: '{"name":"Ada"}' });
  });

  it('feeds the prompt on stdin to stdin CLIs, and falls back to what they print', async () => {
    const echo = script('echo.js', `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify({ saw: s.includes('Draft an agent ünïcode') && s.includes('answer.json') })));`);
    const result = await askCli({ adapter: fake('stdin', () => [echo]), binary: 'node', prompt: 'Draft an agent ünïcode' });
    expect(result.ok && JSON.parse(result.text)).toEqual({ saw: true });
  });

  it('keeps git from treating a folder above the private answer folder as the project', async () => {
    // A git repo above the temp folder (a stray one in %TEMP%, or a dotfiles home) made
    // OpenCode snapshot all of it before answering.
    const where = script('where.js', `const r=require('child_process').spawnSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'});console.log(JSON.stringify({ ceiling: process.env.GIT_CEILING_DIRECTORIES || '', cwd: process.cwd(), inRepo: r.status === 0 }));`);
    const result = await askCli({ adapter: fake('pointer', () => [where]), binary: 'node', prompt: 'x' });
    const seen = result.ok ? JSON.parse(result.text) : {};
    expect(path.resolve(seen.ceiling)).toBe(path.dirname(path.resolve(seen.cwd)));
    expect(seen.inRepo).toBe(false);
  });

  it('in a folder (a consult): takes only the answer file, never an error the CLI printed and exited 0 on', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-ask-in-'));
    try {
      const refusal = script('refusal.js', `console.log('API Error: the request was refused'); process.exit(0);`);
      const refused = await askCliIn({ adapter: fake('pointer', () => [refusal]), binary: 'node', prompt: 'q', workspaceDir: folder, answerDir: path.join(folder, 'board') });
      expect(refused).toEqual({ ok: false, error: 'Fake CLI gave no answer: API Error: the request was refused' });
      const writer = script('writer-in.js', `require('fs').writeFileSync(process.argv[2], JSON.stringify({ answer: process.cwd() }));`);
      const answered = await askCliIn({ adapter: fake('pointer', ({ resultPath }) => [writer, resultPath]), binary: 'node', prompt: 'q', workspaceDir: folder, answerDir: path.join(folder, 'board') });
      // It ran in the folder. By name: Windows may give one side as an 8.3 short path (RUNNER~1).
      expect(answered.ok && path.basename(JSON.parse(answered.text).answer)).toBe(path.basename(folder));
      expect(fs.readdirSync(path.join(folder, 'board'))).toEqual([]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('says what went wrong when the CLI fails', async () => {
    // Coloured, as CLIs print errors even into a pipe; the message is plain text.
    const fail = script('fail.js', `console.error('\\u001b[91m\\u001b[1mnot signed in\\u001b[0m'); process.exit(2);`);
    const result = await askCli({ adapter: fake('pointer', () => [fail]), binary: 'node', prompt: 'x' });
    expect(result).toEqual({ ok: false, error: 'Fake CLI gave no answer: not signed in' });
  });

  it('reports the error line, not the stack trace after it', async () => {
    const fail = script('trace.js', `console.error('Loaded cached credentials.\\nError authenticating: this client is no longer supported\\n    at setup (file:///x/setup.js:202:15)\\n    at main (file:///x/main.js:1:1)\\n}'); process.exit(1);`);
    const result = await askCli({ adapter: fake('pointer', () => [fail]), binary: 'node', prompt: 'x' });
    expect(result).toEqual({ ok: false, error: 'Fake CLI gave no answer: Error authenticating: this client is no longer supported' });
  });

  it("skips a CLI's timestamped internal logs and gives a JSON error's message", () => {
    const stderr = [
      'warning: Model metadata for `some-model` not found.',
      '2026-11-28T21:14:24.022726Z ERROR rmcp::transport::worker: worker quit with fatal: AuthRequired',
      'hook: UserPromptSubmit Failed',
      'ERROR: {"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'some-model\' model is not supported when using Codex with a ChatGPT account.","code":"model_not_found"}}',
    ].join('\n');
    expect(failureDetail({ code: 1, stdout: '', stderr, timedOut: false, aborted: false }))
      .toBe("The 'some-model' model is not supported when using Codex with a ChatGPT account.");
  });

  it('says plainly when the shell could not find the CLI', () => {
    const stderr = [
      "claude : The term 'claude' is not recognized as the name of a cmdlet, function, script file, or operable program.",
      '    + CategoryInfo          : ObjectNotFound: (claude:String) [], CommandNotFoundException',
    ].join('\n');
    expect(failureDetail({ code: 1, stdout: '', stderr, timedOut: false, aborted: false })).toMatch(/^the CLI was not found/);
    expect(failureDetail({ code: 127, stdout: '', stderr: 'sh: 1: codex: command not found', timedOut: false, aborted: false })).toMatch(/^the CLI was not found/);
  });

  it('gives up after the timeout', async () => {
    const pidFile = path.join(scripts, 'hang.pid');
    const hang = script('hang.js', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 60_000);`);
    const result = await askCli({ adapter: fake('pointer', () => [hang]), binary: 'node', prompt: 'x', timeoutMs: 1500 });
    expect(result).toEqual({ ok: false, error: 'Fake CLI did not answer within 2 seconds.' });
    // The CLI itself is stopped, not only the shell that started it. (On a
    // heavily loaded machine the timeout can fire before the CLI even starts;
    // the whole tree is killed, so then there is no CLI left to check.)
    if (fs.existsSync(pidFile)) {
      const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
      await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
    }
  });

  it('stops the CLI when the signal is aborted', async () => {
    const pidFile = path.join(scripts, 'stop.pid');
    const hang = script('stop.js', `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 60_000);`);
    const controller = new AbortController();
    const asking = askCli({ adapter: fake('pointer', () => [hang]), binary: 'node', prompt: 'x', signal: controller.signal });
    await expect.poll(() => fs.existsSync(pidFile), { timeout: 10_000 }).toBe(true);
    controller.abort();
    expect(await asking).toEqual({ ok: false, error: 'Fake CLI was stopped.' });
    const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
    await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
  });

  it('always uses the sandboxed posture in the temporary folder', () => {
    let seen: { posture?: string; workspaceDir?: string } = {};
    const spy: HarnessAdapter = { ...fake('stdin', () => []), buildLaunch: (ctx) => { seen = ctx; return { args: ['x'] }; } };
    expect(askLaunch(spy, 'x', '/tmp/q').stdinFile).toBe(path.join('/tmp/q', 'prompt.md'));
    expect(seen).toMatchObject({ posture: 'sandboxed', workspaceDir: '/tmp/q' });
  });
});
