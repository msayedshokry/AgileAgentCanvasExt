#!/usr/bin/env node
// ─── A stand-in for the Claude Code CLI in smoke runs ───────────────────────
// Put first on PATH by smoke.mjs, so a board run is real end to end (terminal,
// prompt file, verdict file, change list, Undo) without an agent or an account.
// `--version` and `auth status` answer like claude 2.1; `-p` reads the prompt on
// stdin, adds src/smoke-agent.txt to the project, and writes a COMPLETED verdict
// to the path the prompt names. Never used outside scripts/smoke.
/* eslint-disable */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.0 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log('{"loggedIn": true, "authMethod": "smoke"}'); process.exit(0); }
if (!args.includes('-p')) { console.error('fake claude: only -p, --version and auth status'); process.exit(2); }

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { prompt += d; });
process.stdin.on('end', () => {
  // The verdict path sits in the fenced block after "write a verdict JSON to EXACTLY this file path:".
  const at = prompt.indexOf('write a verdict JSON to EXACTLY this file path');
  const block = at >= 0 ? /```\s*\n\s*(.+?)\s*\n\s*```/s.exec(prompt.slice(at)) : null;
  const runId = /"run_id": "([^"]+)"/.exec(prompt)?.[1];
  if (!block) { console.error('fake claude: no verdict path in the prompt'); process.exit(3); }
  const verdictPath = block[1].trim();
  fs.mkdirSync(path.join(process.cwd(), 'src'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'src', 'smoke-agent.txt'), 'written by the smoke stand-in agent\n');
  fs.mkdirSync(path.dirname(verdictPath), { recursive: true });
  fs.writeFileSync(verdictPath, JSON.stringify({ verdict: 'COMPLETED', summary: 'Added src/smoke-agent.txt', ...(runId ? { run_id: runId } : {}) }, null, 2));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Added src/smoke-agent.txt' }));
});
