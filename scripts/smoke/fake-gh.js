#!/usr/bin/env node
// ─── A stand-in for the GitHub CLI in smoke runs ────────────────────────────
// Put first on PATH by smoke.mjs, so Sync GitHub Issues runs end to end
// without a GitHub account. `--version` answers like gh 2.x; `issue list`
// prints two open issues; `issue close|reopen <n>` succeed and are appended
// to AAC_FAKE_GH_LOG. Anything else fails, as a gh without that feature would.
// Never used outside scripts/smoke.
/* eslint-disable */
const fs = require('fs');

const args = process.argv.slice(2);
const log = (line) => { if (process.env.AAC_FAKE_GH_LOG) fs.appendFileSync(process.env.AAC_FAKE_GH_LOG, line + '\n'); };

if (args.includes('--version')) { console.log('gh version 2.60.0 (smoke)'); process.exit(0); }
if (args[0] === 'issue' && args[1] === 'list') {
  log('issue list');
  console.log(JSON.stringify([
    { number: 101, title: 'Smoke issue: export fails on empty board', body: 'Steps to reproduce…', state: 'OPEN', url: 'https://example.test/issues/101', labels: [{ name: 'bug' }] },
    { number: 102, title: 'Smoke issue: add CSV import', body: '', state: 'OPEN', url: 'https://example.test/issues/102', labels: [] },
  ]));
  process.exit(0);
}
if (args[0] === 'issue' && (args[1] === 'close' || args[1] === 'reopen')) { log(`issue ${args[1]} ${args[2]}`); process.exit(0); }
console.error(`fake gh: unsupported command: ${args.join(' ')}`);
process.exit(1);
