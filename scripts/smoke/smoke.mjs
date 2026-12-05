#!/usr/bin/env node
// Runs scripts/smoke/run-smoke.js inside a real VS Code (the installed one),
// with this checkout as the extension and a fresh copy of the sample project,
// in its own profile, so your VS Code is not touched. Needs `npm run bundle`
// first. Exit code 1 when a step fails. Usage: node scripts/smoke/smoke.mjs
import { execFileSync, spawn } from 'child_process';
import { startFakeJira } from './fake-jira.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-smoke-run-'));
const ws = path.join(root, 'taskflow-pro');
// --empty: a first-time user in an empty folder; default: a copy of the sample project.
// --perf <folder>: time the everyday commands on a copy of a (large) project's artifacts folder.
// --empty-next: an empty folder where the first thing pressed is Do Next Thing (repo to board, stand-in agent).
const emptyNext = process.argv.includes('--empty-next');
const empty = process.argv.includes('--empty') || emptyNext;
// --repo: a clone of this repo's recent history, no board yet, on the REAL agent CLI (uses its sign-in).
// --reopen: after the sample run, open the same workspace again (welcome-back line).
const repoMode = process.argv.includes('--repo');
const reopen = process.argv.includes('--reopen');
// --card: the sample project as its own git repo; one story (S-1.3) runs on the agent from --harness.
const cardMode = process.argv.includes('--card');
// --retry-test (with --card): once the first verdict is in, add an acceptance test the agent hasn't seen, so a retry must follow.
const retryTest = process.argv.includes('--retry-test');
// --embedded: the board's embedded terminal (node-pty), so the card page's Terminal tab is the live one.
const embedded = process.argv.includes('--embedded');
// --hold <seconds> (with --card): keep VS Code open that long after the run, to look at the card page.
const holdAt = process.argv.indexOf('--hold');
const holdSeconds = holdAt >= 0 ? Number(process.argv[holdAt + 1]) || 0 : 0;
const harnessAt = process.argv.indexOf('--harness');
const harness = harnessAt >= 0 ? process.argv[harnessAt + 1] : undefined;
const perfAt = process.argv.indexOf('--perf');
const perfSrc = perfAt >= 0 ? process.argv[perfAt + 1] : undefined;
if (repoMode) {
  execFileSync('git', ['clone', '-q', '--depth', '40', `file://${repo.replace(/\\/g, '/')}`, ws]);
} else if (empty) {
  fs.mkdirSync(ws, { recursive: true });
  // --empty-next: a tiny code project with no board yet, so Do Next Thing turns it into one.
  if (emptyNext) fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'smoke-app', scripts: { test: 'node --test' } }, null, 2));
} else {
  fs.cpSync(perfSrc ?? path.join(repo, 'resources', 'sample-project'), path.join(ws, '.agileagentcanvas-context'), { recursive: true });
}
if (cardMode) {
  // Its own repo, so the run's changes are measured here and not against a .git higher up (%TEMP% may have one).
  const git = (...args) => execFileSync('git', args, { cwd: ws, stdio: 'ignore' });
  fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ name: 'taskflow-pro', private: true, scripts: { test: 'node --test' } }, null, 2));
  git('init', '-q'); git('add', '-A');
  git('-c', 'user.name=smoke', '-c', 'user.email=smoke@example.test', 'commit', '-q', '-m', 'sample project');
}
fs.mkdirSync(path.join(root, 'user', 'User'), { recursive: true });
fs.writeFileSync(path.join(root, 'user', 'User', 'settings.json'), JSON.stringify({
  'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'update.mode': 'none',
  'telemetry.telemetryLevel': 'off', 'chat.disableAIFeatures': true, 'extensions.ignoreRecommendations': true,
  // --harness <id>: the board's agent for this run (e.g. opencode, pi with --repo); its own model settings apply.
  ...(harness ? { 'agileagentcanvas.agents.harness': harness } : {}),
  ...(embedded ? { 'agileagentcanvas.agenticKanban.embeddedTerminal': true } : {}),
}, null, 2));
const outFile = path.join(root, 'result.json');

// A stand-in `claude` first on PATH (scripts/smoke/fake-claude.js), so a board run works end to end.
const bin = path.join(root, 'bin');
fs.mkdirSync(bin, { recursive: true });
const fake = path.join(repo, 'scripts', 'smoke', 'fake-claude.js');
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@node "${fake}" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec node "${fake}" "$@"\n`, { mode: 0o755 });
// And a stand-in `gh` (scripts/smoke/fake-gh.js) for Sync GitHub Issues: the extension runs it
// as `node fake-gh.js` when AAC_SMOKE_GH is set (git-cli.ts); its calls go to gh.log.
const fakeGh = path.join(repo, 'scripts', 'smoke', 'fake-gh.js');
const ghLog = path.join(root, 'gh.log');
const realPath = process.env.PATH ?? process.env.Path ?? '';
const pathWithFake = repoMode ? realPath : `${bin}${path.delimiter}${realPath}`;

// --jira: a fake Jira on localhost for the Jira commands (never a real site).
const jira = process.argv.includes('--jira') ? await startFakeJira() : undefined;
// --cdp <port>: VS Code with DevTools on that port (for screenshots of a run while it happens).
// The `code` launcher drops --remote-debugging-port, so the app binary starts directly.
const cdpAt = process.argv.indexOf('--cdp');
const cdpPort = cdpAt >= 0 ? process.argv[cdpAt + 1] : undefined;
const appBinary = process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe')
  : process.platform === 'darwin' ? '/Applications/Visual Studio Code.app/Contents/MacOS/Electron' : 'code';
const code = cdpPort ? appBinary : process.platform === 'win32' ? 'code.cmd' : 'code';
const mode = repoMode ? 'repo' : cardMode ? 'card' : emptyNext ? 'empty-next' : empty ? 'empty' : perfSrc ? 'perf' : 'sample';
// Not spawnSync: the fake Jira answers from this process while VS Code runs.
const launch = (runMode, resultFile) => new Promise(resolve => {
  const child = spawn(code, [
    ...(cdpPort ? [`--remote-debugging-port=${cdpPort}`] : []),
    ws, ...(cdpPort ? [] : ['--wait']), '--new-window', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    `--user-data-dir=${path.join(root, 'user')}`, `--extensions-dir=${path.join(root, 'ext')}`,
    `--extensionDevelopmentPath=${repo}`, `--extensionTestsPath=${path.join(repo, 'scripts', 'smoke', 'run-smoke.js')}`,
  ], {
    env: { ...process.env, PATH: pathWithFake, Path: pathWithFake, AAC_SMOKE_OUT: resultFile, AAC_SMOKE_MODE: runMode, AAC_FAKE_GH_LOG: ghLog, ...(retryTest ? { AAC_SMOKE_RETRY_TEST: '1' } : {}), ...(holdSeconds ? { AAC_SMOKE_HOLD_S: String(holdSeconds) } : {}), AAC_FAKE_GH_STATE: path.join(root, 'gh-state.json'),...(repoMode ? {} : { AAC_SMOKE_GH: fakeGh }), ...(jira ? { AAC_SMOKE_JIRA: jira.url } : {}) },
    stdio: 'inherit', shell: process.platform === 'win32' && !cdpPort,
  });
  // --repo on a local model can take ~10 minutes for the draft alone.
  const timer = setTimeout(() => child.kill(), cardMode ? 1_800_000 + holdSeconds * 1000 : repoMode ? 900_000 : 600_000);
  child.on('exit', status => { clearTimeout(timer); resolve({ status }); });
  child.on('error', error => { clearTimeout(timer); resolve({ status: null, error }); });
});
const res = await launch(mode, outFile);
const reopenFile = path.join(root, 'result-reopen.json');
if (reopen && fs.existsSync(outFile)) await launch('reopen', reopenFile);
if (jira) {
  jira.close();
  console.log(`\nFake Jira received: ${jira.requests.map(r => `${r.method} ${r.url.split('?')[0]}${r.auth ? '' : ' (no auth!)'}`).join(', ')}`);
  const posted = jira.requests.filter(r => r.method === 'POST');
  if (posted.length) console.log(`Comment posted: ${JSON.stringify(posted[0].body).slice(0, 300)}`);
}

if (!fs.existsSync(outFile)) {
  console.error(`No result (VS Code exit ${res.status}${res.error ? `, ${res.error.message}` : ''}). Workspace: ${ws}`);
  process.exit(2);
}
const out = JSON.parse(fs.readFileSync(outFile, 'utf8'));
if (reopen) {
  const again = fs.existsSync(reopenFile) ? JSON.parse(fs.readFileSync(reopenFile, 'utf8'))
    : { steps: [{ name: 'Reopen run', ok: false, error: 'no result from the second VS Code' }], errors: [], warnings: [] };
  out.steps.push(...again.steps.filter(s => s.name !== 'activate').map(s => ({ ...s, name: `Reopen: ${s.name}` })));
  out.errors.push(...again.errors);
}
for (const s of out.steps) console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.name}${s.detail ? `  — ${s.detail}` : ''}${s.error ? `\n      ${s.error.split('\n').slice(0, 40).join('\n      ')}` : ''}`);
if (out.errors.length) console.log(`\nError messages shown:\n  ${out.errors.join('\n  ')}`);
if (out.warnings.length) console.log(`\nOther messages shown:\n  ${out.warnings.join('\n  ')}`);
console.log(`\nWorkspace kept at ${ws}`);
process.exit(out.steps.every(s => s.ok) && !out.errors.length ? 0 : 1);
