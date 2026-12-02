#!/usr/bin/env node
// ─── A stand-in for the GitHub CLI in smoke runs ────────────────────────────
// Run by the extension as `node fake-gh.js` when a smoke run sets AAC_SMOKE_GH
// (see src/workflow/harness/git-cli.ts), so Sync GitHub Issues runs end to end
// without a GitHub account. `--version` answers like gh 2.x; `issue list`
// prints issues #101 and #102; `issue close|reopen <n>` change their state.
// State lives in AAC_FAKE_GH_STATE (JSON: number → "OPEN" | "CLOSED"; the
// smoke run writes it to close an issue "on GitHub"). Calls are appended to
// AAC_FAKE_GH_LOG. Anything else fails, as a gh without that feature would.
// Never used outside scripts/smoke.
/* eslint-disable */
const fs = require('fs');

const args = process.argv.slice(2);
const log = (line) => { if (process.env.AAC_FAKE_GH_LOG) fs.appendFileSync(process.env.AAC_FAKE_GH_LOG, line + '\n'); };
const stateFile = process.env.AAC_FAKE_GH_STATE;
const readState = () => {
  try { return stateFile ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}; } catch { return {}; }
};
const writeState = (s) => { if (stateFile) fs.writeFileSync(stateFile, JSON.stringify(s)); };

const ISSUES = [
  { number: 101, title: 'Smoke issue: export fails on empty board', body: 'Steps to reproduce…', url: 'https://example.test/issues/101', labels: [{ name: 'bug' }] },
  { number: 102, title: 'Smoke issue: add CSV import', body: '', url: 'https://example.test/issues/102', labels: [] },
];

if (args.includes('--version')) { console.log('gh version 2.60.0 (smoke)'); process.exit(0); }
if (args[0] === 'issue' && args[1] === 'list') {
  log('issue list');
  const state = readState();
  console.log(JSON.stringify(ISSUES.map((i) => ({ ...i, state: state[i.number] || 'OPEN' }))));
  process.exit(0);
}
if (args[0] === 'issue' && (args[1] === 'close' || args[1] === 'reopen')) {
  log(`issue ${args[1]} ${args[2]}`);
  writeState({ ...readState(), [args[2]]: args[1] === 'close' ? 'CLOSED' : 'OPEN' });
  process.exit(0);
}
console.error(`fake gh: unsupported command: ${args.join(' ')}`);
process.exit(1);
