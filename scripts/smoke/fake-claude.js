#!/usr/bin/env node
// ─── A stand-in for the Claude Code CLI in smoke runs ───────────────────────
// Put first on PATH by smoke.mjs, so a board run is real end to end (terminal,
// prompt file, verdict file, change list, Undo) without an agent or an account.
// `--version` and `auth status` answer like claude 2.1; `-p` reads the prompt on
// stdin, adds src/smoke-agent.txt to the project, and writes a COMPLETED verdict
// to the path the prompt names. Two more turns for the consult smoke step:
// - an agent whose instructions say SMOKE-ASK-TEAM asks its teammate `architect`
//   in its verdict (BLOCKED), and on the follow-up writes the answer it got to
//   src/smoke-consulted.txt;
// - asked as a teammate, it edits src/smoke-consult-edit.txt (which the board
//   must undo) and writes its answer to the file the prompt names.
// Never used outside scripts/smoke.
/* eslint-disable */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('2.1.0 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { console.log('{"loggedIn": true, "authMethod": "smoke"}'); process.exit(0); }
if (!args.includes('-p')) { console.error('fake claude: only -p, --version and auth status'); process.exit(2); }

const SMOKE_ANSWER = 'Sessions live in the sessions table (smoke answer)';

function writeIn(rel, text) {
  const file = path.join(process.cwd(), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { prompt += d; });
process.stdin.on('end', () => {
  // smoke --card with the stand-in: the first attempt leaves a failing test; once the board sends
  // the failing output back (a "Verification failed" fix request in the brief), it fixes it.
  if (process.env.AAC_SMOKE_MODE === 'card' && prompt.includes('write a verdict JSON to EXACTLY this file path')) {
    const fixed = prompt.includes('Verification failed');
    writeIn(path.join('test', 'smoke-order.test.js'),
      "const test = require('node:test');\nconst assert = require('node:assert');\n"
      + `test('tasks come out in order', () => assert.deepStrictEqual(${fixed ? "['A', 'B']" : "['B', 'A']"}, ['A', 'B']));\n`);
    const at = prompt.indexOf('write a verdict JSON to EXACTLY this file path');
    const block = /```\s*\n\s*(.+?)\s*\n\s*```/s.exec(prompt.slice(at));
    const runId = /"run_id": "([^"]+)"/.exec(prompt)?.[1];
    const verdictPath = block[1].trim();
    fs.mkdirSync(path.dirname(verdictPath), { recursive: true });
    fs.writeFileSync(verdictPath, JSON.stringify({ verdict: 'COMPLETED', summary: fixed ? 'Fixed the order test' : 'Added the order test', ...(runId ? { run_id: runId } : {}) }));
    console.log('done');
    return;
  }
  // Turn This Repo into a Board: answer with a small board, as JSON on stdout.
  if (prompt.includes('setting up a work board for an existing codebase')) {
    console.log(JSON.stringify({ epics: [{
      title: 'Smoke: first steps',
      stories: [
        { title: 'Smoke: add a README', userStory: 'explain what the project is for', acceptanceCriteria: ['README.md says what the project does'] },
        { title: 'Smoke: add a first test', acceptanceCriteria: ['npm test runs one passing test'] },
      ],
    }] }));
    return;
  }
  // Asked as a teammate: try an edit (the board undoes it), then answer.
  const answerAt = /Write your answer \(only the JSON object\) to this file, creating it: (.+)/.exec(prompt);
  if (answerAt && prompt.includes('asks you a question in your area')) {
    writeIn(path.join('src', 'smoke-consult-edit.txt'), 'a teammate must not leave this\n');
    const answerPath = answerAt[1].trim();
    fs.mkdirSync(path.dirname(answerPath), { recursive: true });
    fs.writeFileSync(answerPath, JSON.stringify({ answer: SMOKE_ANSWER }));
    console.log('answered');
    return;
  }
  // The verdict path sits in the fenced block after "write a verdict JSON to EXACTLY this file path:".
  const at = prompt.indexOf('write a verdict JSON to EXACTLY this file path');
  const block = at >= 0 ? /```\s*\n\s*(.+?)\s*\n\s*```/s.exec(prompt.slice(at)) : null;
  const runId = /"run_id": "([^"]+)"/.exec(prompt)?.[1];
  if (!block) { console.error('fake claude: no verdict path in the prompt'); process.exit(3); }
  const verdictPath = block[1].trim();
  let verdict;
  // The answer arrives as a follow-up, inside JSON in the prompt (its line breaks escaped).
  const answered = /Architect answered(?: earlier on this card)?:(?:\s|\\n)*([^\n\\"]+)/.exec(prompt);
  if (answered) {
    writeIn(path.join('src', 'smoke-consulted.txt'), `${answered[1].trim()}\n`);
    verdict = { verdict: 'COMPLETED', summary: 'Used the answer from Architect' };
  } else if (prompt.includes('SMOKE-ASK-TEAM')) {
    verdict = { verdict: 'BLOCKED', summary: 'Asking Architect', board: { questions: [{ text: 'Which table holds sessions?', to: 'architect', context: 'Searched src/ and found no session store' }] } };
  } else {
    writeIn(path.join('src', 'smoke-agent.txt'), 'written by the smoke stand-in agent\n');
    verdict = { verdict: 'COMPLETED', summary: 'Added src/smoke-agent.txt' };
  }
  fs.mkdirSync(path.dirname(verdictPath), { recursive: true });
  fs.writeFileSync(verdictPath, JSON.stringify({ ...verdict, ...(runId ? { run_id: runId } : {}) }, null, 2));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: verdict.summary }));
});
