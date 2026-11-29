// Chat turns on the board's agent CLI, with stand-in CLIs (node scripts) through the real shell.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { HarnessAdapter } from '../workflow/harness/harness-adapters';
import { readRunHistory } from '../workflow/harness/run-history';
import { chatPrompt, progressLine, runHarnessChatTurn, withChatReply, type HarnessChatTarget } from './harness-chat';
import { stageWorkflowSkill, workflowPrompt } from './harness-workflow';
import { isProcessAlive } from '../test/process-alive';

let ws = '';
const outputFolder = () => path.join(ws, '.agileagentcanvas-context');

/** A fake CLI: a node script given the prompt file (it finds the reply path in it). */
const fakeCli = (body: string): HarnessAdapter => {
  const file = path.join(ws, 'fake-cli.js');
  fs.writeFileSync(file, body);
  return {
    id: 'claude', label: 'Fake CLI', binaries: ['node'], delivery: 'pointer', installHint: '', postures: ['sandboxed', 'full'],
    postureNotes: { sandboxed: '', full: '' },
    buildLaunch: ({ promptFile }) => ({ args: [process.execPath, file, promptFile] }),
  };
};
// Reads the prompt, takes the reply path from its last line.
const REPLY_PATH = `const p=require('fs').readFileSync(process.argv[2],'utf-8'); const reply=p.trim().split('\\n').pop().split(': ').pop();`;

const target = (adapter: HarnessAdapter): HarnessChatTarget => ({ adapter, binary: 'node', posture: 'sandboxed', workspaceDir: ws, outputFolder: outputFolder() });
const chatStream = () => {
  const out = { markdown: [] as string[], progress: [] as string[] };
  return { out, stream: { markdown: (s: string) => out.markdown.push(s), progress: (s: string) => out.progress.push(s) } as never };
};
const token = (cancelled = false) => {
  let fire: () => void = () => undefined;
  return {
    t: { get isCancellationRequested() { return cancelled; }, onCancellationRequested: (f: () => void) => { fire = f; return { dispose: () => undefined }; } } as never,
    cancel: () => { cancelled = true; fire(); },
  };
};

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-chat-'));
  fs.mkdirSync(outputFolder(), { recursive: true });
});
afterEach(() => { try { fs.rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* best effort */ } });

describe("a chat turn on the board's CLI", { timeout: 30_000 }, () => {
  it('shows what the CLI prints as progress, then its reply, and records the turn', async () => {
    const cli = fakeCli(`${REPLY_PATH}
      console.log('Reading src/tasks.js');
      setTimeout(() => { require('fs').writeFileSync(reply, '## Done\\nAdded a due date.'); }, 50);`);
    const { out, stream } = chatStream();
    const reply = await runHarnessChatTurn(target(cli), [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Add due dates' }], stream, token().t);
    expect(reply).toBe('## Done\nAdded a due date.');
    expect(out.markdown).toEqual(['## Done\nAdded a due date.']);
    expect(out.progress[0]).toBe('Fake CLI is working…');
    expect(readRunHistory(outputFolder())[0]).toMatchObject({ workflowId: 'chat', harness: 'claude', verdict: 'COMPLETED' });
    // Nothing is left behind: no prompt or reply file.
    expect(fs.readdirSync(path.join(outputFolder(), '_terminal-output', 'chat'))).toEqual([]);
  });

  it("says what went wrong when the CLI fails, in the CLI's words", async () => {
    const cli = fakeCli(`console.error('Error: not signed in'); process.exit(1);`);
    const { out, stream } = chatStream();
    expect(await runHarnessChatTurn(target(cli), [{ role: 'user', content: 'hi' }], stream, token().t)).toBe('');
    expect(out.markdown.join('')).toContain('Fake CLI gave no answer: Error: not signed in');
    expect(readRunHistory(outputFolder())[0]).toMatchObject({ verdict: 'FAILED' });
  });

  it('stops the CLI when the chat is stopped', async () => {
    const pidFile = path.join(ws, 'cli.pid');
    const cli = fakeCli(`require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 60_000);`);
    const { out, stream } = chatStream();
    const tk = token();
    const turn = runHarnessChatTurn(target(cli), [{ role: 'user', content: 'hi' }], stream, tk.t);
    await vi.waitFor(() => expect(fs.existsSync(pidFile)).toBe(true), { timeout: 10_000 });
    tk.cancel();
    expect(await turn).toBe('');
    expect(out.markdown.join('')).toContain('Stopped.');
    // A killed CLI lingers until it is reaped on Linux/macOS: poll, don't assert the instant.
    const pid = Number(fs.readFileSync(pidFile, 'utf-8'));
    await expect.poll(() => isProcessAlive(pid), { timeout: 5_000 }).toBe(false);
    expect(readRunHistory(outputFolder())[0]).toMatchObject({ verdict: 'ABORTED' });
  });
});

describe('chat prompts for a CLI', () => {
  it('puts instructions first, then the conversation, then the request', () => {
    const prompt = chatPrompt([
      { role: 'system', content: 'You are Mary, the analyst.' },
      { role: 'user', content: 'Make a PRD' },
      { role: 'assistant', content: 'Who are the users?' },
      { role: 'user', content: 'Remote teams' },
    ]);
    expect(prompt.indexOf('## Instructions')).toBeLessThan(prompt.indexOf('## Conversation so far'));
    expect(prompt).toContain('**You:** Who are the users?');
    expect(prompt.trim().endsWith('## Request\nRemote teams')).toBe(true);
  });

  it('tells the CLI where to write its reply, with forward slashes', () => {
    expect(withChatReply('Do it', 'C:\\ws\\.ctx\\_terminal-output\\chat\\r.md')).toContain('C:/ws/.ctx/_terminal-output/chat/r.md');
  });

  it('shows the last line printed, without colour codes, cut short', () => {
    expect(progressLine('first\n\u001b[32mReading src/a.ts\u001b[0m\n\n')).toBe('Reading src/a.ts');
    expect(progressLine('x'.repeat(300)).length).toBe(140);
  });

  it("has the CLI run the workflow's skill, copied into the project, against the artifact's schema", () => {
    const skills = path.join(ws, '.claude', 'skills', 'aac-create-prd');
    fs.mkdirSync(skills, { recursive: true });
    fs.writeFileSync(path.join(skills, 'SKILL.md'), '---\nname: aac-create-prd\ndescription: Create a PRD\n---\nSteps');
    const skillPath = stageWorkflowSkill(path.join(skills, 'SKILL.md'), outputFolder(), ws);
    expect(skillPath).toBe('.agileagentcanvas-context/_terminal-output/skills/aac-create-prd/SKILL.md');
    const prompt = workflowPrompt({ task: 'Write the PRD', artifact: { type: 'prd', id: 'prd-1' }, skillPath, workflowName: 'aac-create-prd', outputFolder: outputFolder(), workspaceDir: ws, schema: '{"type":"object"}' });
    expect(prompt).toContain(`read ${skillPath}`);
    expect(prompt).toContain('JSON files under `.agileagentcanvas-context/`');
    expect(prompt).toContain('{"type":"object"}');
    expect(prompt).toContain('Current artifact (prd prd-1)');
    expect(prompt).toContain('Task: Write the PRD');
  });
});
