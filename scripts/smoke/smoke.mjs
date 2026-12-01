#!/usr/bin/env node
// Runs scripts/smoke/run-smoke.js inside a real VS Code (the installed one),
// with this checkout as the extension and a fresh copy of the sample project,
// in its own profile, so your VS Code is not touched. Needs `npm run bundle`
// first. Exit code 1 when a step fails. Usage: node scripts/smoke/smoke.mjs
import { spawn } from 'child_process';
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
const empty = process.argv.includes('--empty');
const perfAt = process.argv.indexOf('--perf');
const perfSrc = perfAt >= 0 ? process.argv[perfAt + 1] : undefined;
if (empty) fs.mkdirSync(ws, { recursive: true });
else fs.cpSync(perfSrc ?? path.join(repo, 'resources', 'sample-project'), path.join(ws, '.agileagentcanvas-context'), { recursive: true });
fs.mkdirSync(path.join(root, 'user', 'User'), { recursive: true });
fs.writeFileSync(path.join(root, 'user', 'User', 'settings.json'), JSON.stringify({
  'security.workspace.trust.enabled': false, 'workbench.startupEditor': 'none', 'update.mode': 'none',
  'telemetry.telemetryLevel': 'off', 'chat.disableAIFeatures': true, 'extensions.ignoreRecommendations': true,
}, null, 2));
const outFile = path.join(root, 'result.json');

// A stand-in `claude` first on PATH (scripts/smoke/fake-claude.js), so a board run works end to end.
const bin = path.join(root, 'bin');
fs.mkdirSync(bin, { recursive: true });
const fake = path.join(repo, 'scripts', 'smoke', 'fake-claude.js');
fs.writeFileSync(path.join(bin, 'claude.cmd'), `@node "${fake}" %*\r\n`);
fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec node "${fake}" "$@"\n`, { mode: 0o755 });
const pathWithFake = `${bin}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ''}`;

// --jira: a fake Jira on localhost for the Jira commands (never a real site).
const jira = process.argv.includes('--jira') ? await startFakeJira() : undefined;
const code = process.platform === 'win32' ? 'code.cmd' : 'code';
// Not spawnSync: the fake Jira answers from this process while VS Code runs.
const res = await new Promise(resolve => {
  const child = spawn(code, [
    ws, '--wait', '--new-window', '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes',
    `--user-data-dir=${path.join(root, 'user')}`, `--extensions-dir=${path.join(root, 'ext')}`,
    `--extensionDevelopmentPath=${repo}`, `--extensionTestsPath=${path.join(repo, 'scripts', 'smoke', 'run-smoke.js')}`,
  ], {
    env: { ...process.env, PATH: pathWithFake, Path: pathWithFake, AAC_SMOKE_OUT: outFile, AAC_SMOKE_MODE: empty ? 'empty' : perfSrc ? 'perf' : 'sample', ...(jira ? { AAC_SMOKE_JIRA: jira.url } : {}) },
    stdio: 'inherit', shell: process.platform === 'win32',
  });
  const timer = setTimeout(() => child.kill(), 600_000);
  child.on('exit', status => { clearTimeout(timer); resolve({ status }); });
  child.on('error', error => { clearTimeout(timer); resolve({ status: null, error }); });
});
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
for (const s of out.steps) console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.name}${s.detail ? `  — ${s.detail}` : ''}${s.error ? `\n      ${s.error.split('\n').slice(0, 40).join('\n      ')}` : ''}`);
if (out.errors.length) console.log(`\nError messages shown:\n  ${out.errors.join('\n  ')}`);
if (out.warnings.length) console.log(`\nOther messages shown:\n  ${out.warnings.join('\n  ')}`);
console.log(`\nWorkspace kept at ${ws}`);
process.exit(out.steps.every(s => s.ok) && !out.errors.length ? 0 : 1);
