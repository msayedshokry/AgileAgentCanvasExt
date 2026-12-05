// ─── Real-VS-Code smoke run (no keyboard needed) ────────────────────────────
// Loaded by VS Code as --extensionTestsPath with this checkout as the
// extension under development. Runs the traceability commands the way a user
// would, answering their pickers and dialogs, and checks what they write.
// Results go to AAC_SMOKE_OUT (JSON). Usage: node scripts/smoke/smoke.mjs
/* eslint-disable */
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  const out = { steps: [], errors: [], warnings: [] };
  const step = async (name, fn) => {
    try { const detail = await fn(); out.steps.push({ name, ok: true, ...(detail ? { detail } : {}) }); }
    catch (err) { out.steps.push({ name, ok: false, error: String(err && err.stack || err) }); }
    // Saved after every step: if VS Code goes away mid-run, the steps so far still report.
    try { fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify({ ...out, partial: true }, null, 2)); } catch { /* the final write reports */ }
  };
  const w = vscode.window;
  // Record what users would see; answer pickers and dialogs from a queue.
  // info: [pattern, reply] pairs; the first whose pattern matches answers (once).
  const answers = { quickPick: [], inputBox: [], warning: [], info: [] };
  w.showErrorMessage = async (m) => { out.errors.push(String(m)); return undefined; };
  const origWarn = w.showWarningMessage;
  w.showWarningMessage = async (m, ...rest) => { out.warnings.push(String(m)); return answers.warning.shift(); };
  w.showInformationMessage = async (m, ...rest) => {
    out.warnings.push('info: ' + String(m));
    if (rest[0] && typeof rest[0] === 'object' && rest[0].detail) out.details = [...(out.details || []), String(rest[0].detail)];
    const buttons = rest.filter(r => typeof r === 'string');
    if (buttons.length) out.buttons = [...(out.buttons || []), { message: String(m), buttons }];
    const i = answers.info.findIndex(([re]) => re.test(String(m)));
    return i < 0 ? undefined : answers.info.splice(i, 1)[0][1];
  };
  w.showInputBox = async () => answers.inputBox.shift();
  w.showOpenDialog = async () => undefined;
  w.showSaveDialog = async () => undefined;
  w.showQuickPick = async (items) => {
    const list = await items;
    const pick = answers.quickPick.shift();
    return typeof pick === 'function' ? pick(list) : pick;
  };

  const ext = vscode.extensions.getExtension('msayedshokry.agileagentcanvas');
  const activatedAt = Date.now();
  await step('activate', async () => { await ext.activate(); return `${Date.now() - activatedAt} ms`; });
  const ws = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ctx = path.join(ws, '.agileagentcanvas-context');
  if (process.env.AAC_SMOKE_MODE === 'perf') {
    // How long until the whole project is loaded (validation sees it), polling.
    await step('Project loaded after start', async () => {
      for (let i = 0; i < 240; i++) {
        // Cheap probe: the Problems panel fills once validation has run on the loaded project.
        const n = vscode.languages.getDiagnostics().reduce((sum, [, d]) => sum + d.filter(x => x.source === 'aac').length, 0);
        if (n > 1000) return `${Date.now() - activatedAt} ms (${n} problems shown)`;
        await sleep(250);
      }
      throw new Error('not loaded after 60 s');
    });
  } else {
    // Give the store time to load the project.
    await sleep(8000);
  }

  if (process.env.AAC_SMOKE_MODE === 'repo') {
    // A real repo with no board, and the real agent CLI (no stand-in on PATH).
    await step('First open offers to turn the repo into a board', async () => {
      const offer = out.warnings.find(m => /turn this repo into a board/i.test(m));
      if (!offer) throw new Error('no offer shown');
      return offer;
    });
    await step('Turn This Repo into a Board, drafted by the real agent', async () => {
      answers.info.push([/^Create \d+ stor/, 'Create']);
      const t = Date.now();
      await vscode.commands.executeCommand('agileagentcanvas.repoToBoard');
      const preview = out.warnings.find(m => /^info: Create \d+ stor/.test(m));
      if (!preview) throw new Error(`no preview; messages: ${out.warnings.concat(out.errors).slice(-4).join(' | ')}`);
      await sleep(1500);
      const files = fs.existsSync(ctx) ? findFiles(ctx, p => p.endsWith('.json')) : [];
      const ready = files.map(p => fs.readFileSync(p, 'utf8')).join('\n').match(/"status":\s*"ready-for-dev"/g) || [];
      if (!ready.length) throw new Error('no ready-for-dev stories on disk');
      return `${Math.round((Date.now() - t) / 1000)} s; ${preview.slice(6)} ${ready.length} ready on disk.\n${(out.details || []).slice(-1)[0] || ''}`;
    });
    fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
    return;
  }

  if (process.env.AAC_SMOKE_MODE === 'card') {
    // One real card run on the agent picked with --harness: worktree off, auto-advance off.
    const board = ext.exports.smokeBoardMessage;
    const storyId = 'S-1.3';
    const cardFile = () => findFiles(ctx, f => f.endsWith(`${path.sep}${storyId}.json`) && f.includes(`${path.sep}stories${path.sep}`))[0];
    const statusOf = () => { const d = JSON.parse(fs.readFileSync(cardFile(), 'utf8')); return (d.content || d).status; };
    const historyFile = path.join(ctx, 'agent-run-history.jsonl');
    const runsOf = () => fs.existsSync(historyFile)
      ? fs.readFileSync(historyFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(h => h.artifactId === storyId)
      : [];
    let run;
    const testsPass = () => require('child_process').spawnSync('npm', ['test'], { cwd: ws, shell: true, stdio: 'ignore', timeout: 120000 }).status === 0;
    await step(`Card run: ${storyId} runs on the agent and reports a verdict`, async () => {
      const cfg = vscode.workspace.getConfiguration('agileagentcanvas');
      await cfg.update('agents.isolation', 'none', vscode.ConfigurationTarget.Workspace);
      await cfg.update('kanban.autoAdvance', false, vscode.ConfigurationTarget.Workspace);
      const f = cardFile();
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      (d.content && d.content.status !== undefined ? d.content : d).status = 'ready-for-dev';
      fs.writeFileSync(f, JSON.stringify(d, null, 2));
      await sleep(4000);
      // The card's page open on the board before the run, as a person watching would have it
      // (and, with --embedded, so the run opens in the board's embedded terminal).
      await vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', storyId).then(undefined, () => undefined);
      await sleep(4000);
      const t = Date.now();
      const sent = await board({ type: 'kanban:statusChanged', artifactId: storyId, fromStatus: 'ready-for-dev', toStatus: 'in-progress', artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || !result.ok) throw new Error('not started: ' + JSON.stringify(result));
      // Show what a person watching would look at: Agent Sessions and the card's terminal.
      await sleep(3000);
      await vscode.commands.executeCommand('agileagentcanvas.agentSessions.focus').then(undefined, () => undefined);
      await vscode.commands.executeCommand('workbench.action.terminal.focus').then(undefined, () => undefined);
      if (process.env.AAC_SMOKE_RETRY_TEST) {
        // --retry-test: as soon as the first verdict is in (before the board's test step, ~2 s later),
        // add an acceptance test the agent never saw. The board must send its failure back for a retry.
        for (let i = 0; i < 1800 && !runsOf().length; i++) await sleep(500);
        fs.mkdirSync(path.join(ws, 'test'), { recursive: true });
        fs.writeFileSync(path.join(ws, 'test', 'acceptance-order.test.js'), [
          "const test = require('node:test');",
          "const assert = require('node:assert');",
          "test('S-1.3 acceptance: src/order.js exports orderTasks(tasks), task ids in dependency order', () => {",
          "  const { orderTasks } = require('../src/order.js');",
          "  assert.deepStrictEqual(orderTasks([{ id: 'B', dependsOn: ['A'] }, { id: 'A', dependsOn: [] }, { id: 'C', dependsOn: ['B'] }]), ['A', 'B', 'C']);",
          '});',
          '',
        ].join('\n'));
      }
      // A failing test sends the work back to the agent, so wait for the outcome, not the first verdict:
      // the card stopped (back in Ready for Dev), or the last run COMPLETED with the project's tests passing.
      let outcome;
      for (let i = 0; i < 100 && !outcome; i++) {
        await sleep(15000);
        const runs = runsOf();
        const last = runs[runs.length - 1];
        if (statusOf() === 'ready-for-dev' && runs.length) outcome = 'stopped';
        else if (last && last.verdict === 'COMPLETED' && testsPass()) {
          // A failure sent back means another attempt: wait for its verdict, not just passing files.
          const d = JSON.parse(fs.readFileSync(cardFile(), 'utf8'));
          const fixSent = ((d.content || d).fixRequests || []).length > 0;
          if (fixSent && runs.length < 2) continue;
          await sleep(20000);
          if (runsOf().length === runs.length) outcome = 'passed';
        }
      }
      run = runsOf().pop();
      if (!run) throw new Error(`no verdict after 25 min; card is ${statusOf()}; messages: ${out.warnings.concat(out.errors).slice(-4).join(' | ')}`);
      const attempts = runsOf().length;
      return `${Math.round((Date.now() - t) / 1000)} s, ${attempts} attempt(s) on ${run.harness}; last verdict ${run.verdict}; outcome ${outcome || 'still running'}; card now ${statusOf()}`;
    });
    await step('Card run: the board only accepts the work when the project tests pass', async () => {
      if (!run) throw new Error('no run');
      const d = JSON.parse(fs.readFileSync(cardFile(), 'utf8'));
      const story = d.content || d;
      const fix = (story.fixRequests || [])[0];
      const sent = await board({ type: 'kanban:getCardChanges', artifactId: storyId });
      const changes = (sent.find(m => m && m.type === 'kanban:cardChanges') || {}).changes || [];
      const passing = testsPass();
      const status = statusOf();
      // Either the tests pass and the card stays In Progress, or they don't and the card was stopped.
      if (passing && status !== 'in-progress') throw new Error(`tests pass but the card is ${status}`);
      if (!passing && status !== 'ready-for-dev') throw new Error(`tests fail but the card is ${status} (the run was taken at its word)`);
      return `npm test ${passing ? 'passes' : 'fails'}; card ${status}; failure sent to the agent: ${fix ? fix.failing_criterion : 'none needed'}; changed: ${changes.map(c => `${c.kind} ${c.file}`).join(', ') || 'nothing'}`;
    });
    // --hold: time to look at the card page (its Conversation, Chat and Terminal) before VS Code closes.
    const hold = Number(process.env.AAC_SMOKE_HOLD_S || 0);
    if (hold > 0) await sleep(hold * 1000);
    fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
    return;
  }

  if (process.env.AAC_SMOKE_MODE === 'empty-next') {
    // A first-time user in an empty folder presses Ctrl+Alt+N before anything else.
    await step('Do Next Thing on an empty folder turns it into a board', async () => {
      answers.info.push([/^Create \d+ stor/, 'Create']);
      await vscode.commands.executeCommand('agileagentcanvas.doNext');
      const preview = out.warnings.find(m => /^info: Create \d+ stor/.test(m));
      if (!preview) throw new Error(`no preview; messages: ${out.warnings.concat(out.errors).slice(-4).join(' | ')}`);
      await sleep(1500);
      const all = fs.existsSync(ctx) ? findFiles(ctx, p => p.endsWith('.json')).map(p => fs.readFileSync(p, 'utf8')).join('\n') : '';
      for (const title of ['Smoke: add a README', 'Smoke: add a first test']) {
        if (!all.includes(title)) throw new Error(`"${title}" not on disk`);
      }
      return preview.slice(6);
    });
    fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
    return;
  }

  if (process.env.AAC_SMOKE_MODE === 'reopen') {
    // Second open of the sample run's workspace: what happened while it was closed, with Continue.
    await step('Reopen says what happened, with Continue', async () => {
      const shown = (out.buttons || []).filter(b => /^(Welcome back:|Agent runs from your last session:)/.test(b.message));
      if (!shown.length) throw new Error(`no summary; messages: ${out.warnings.slice(0, 6).join(' | ')}`);
      const missing = shown.filter(b => !b.buttons.includes('Continue'));
      if (missing.length) throw new Error(`no Continue on: ${missing.map(b => b.message).join(' | ')}`);
      return shown.map(b => `${b.message} [${b.buttons.join(' / ')}]`).join(' || ');
    });
    fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
    return;
  }

  if (process.env.AAC_SMOKE_MODE === 'perf') {
    // A large project: how long the everyday commands take on the extension host.
    const timed = async (name, fn) => step(name, async () => { const t = Date.now(); await fn(); return `${Date.now() - t} ms`; });
    await timed('Validate (large project)', () => vscode.commands.executeCommand('agileagentcanvas.validateProject'));
    await timed('Export Traceability Matrix (large)', () => vscode.commands.executeCommand('agileagentcanvas.exportTraceabilityMatrix'));
    await timed('Show Traceability (large)', () => vscode.commands.executeCommand('agileagentcanvas.showTraceability'));
    await timed('Open Canvas (large)', () => vscode.commands.executeCommand('agileagentcanvas.openCanvas'));
    answers.inputBox.push('perf');
    await timed('Create Baseline (large)', () => vscode.commands.executeCommand('agileagentcanvas.createBaseline'));
    fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
    return;
  }

  if (process.env.AAC_SMOKE_MODE === 'empty') {
    // A first-time user in an empty folder: nothing may break on an empty project.
    await step('New Project', async () => {
      answers.inputBox.push('Acme');
      await vscode.commands.executeCommand('agileagentcanvas.newProject');
      await sleep(3000);
      // Saved, so it is still there after a reload.
      if (!fs.existsSync(ctx) || !fs.readdirSync(ctx).length) throw new Error('nothing saved: the project would be gone after a reload');
      return fs.readdirSync(ctx).join(', ');
    });
    await step('Validate an empty project', async () => {
      await vscode.commands.executeCommand('agileagentcanvas.validateProject');
      return out.warnings.slice(-1)[0];
    });
    await step('Export Traceability Matrix (no requirements)', async () => {
      await vscode.commands.executeCommand('agileagentcanvas.exportTraceabilityMatrix');
      const f = path.join(ctx, 'traceability-matrix.md');
      if (!fs.existsSync(f)) throw new Error('not written');
      const t = fs.readFileSync(f, 'utf8');
      if (/NaN|undefined|Infinity/.test(t)) throw new Error('bad numbers: ' + t.split('\n')[2]);
      return t.split('\n')[2];
    });
    await step('Show Traceability (empty)', async () => {
      await vscode.commands.executeCommand('agileagentcanvas.showTraceability');
      await sleep(1000);
      if (!w.tabGroups.all.flatMap(g => g.tabs.map(t => t.label)).includes('Traceability')) throw new Error('no tab');
    });
    await step('Create Baseline (empty)', async () => {
      answers.inputBox.push('empty');
      await vscode.commands.executeCommand('agileagentcanvas.createBaseline');
      if (!fs.existsSync(path.join(ctx, 'baselines', 'empty.json'))) throw new Error('not written');
    });
  } else {

  await step('Export Traceability Matrix', async () => {
    await vscode.commands.executeCommand('agileagentcanvas.exportTraceabilityMatrix');
    for (const f of ['traceability-matrix.md', 'traceability-matrix.csv', 'coverage-history.json']) {
      if (!fs.existsSync(path.join(ctx, f))) throw new Error(`${f} not written`);
    }
    return fs.readFileSync(path.join(ctx, 'traceability-matrix.md'), 'utf8').split('\n')[2];
  });

  await step('Show Traceability', async () => {
    await vscode.commands.executeCommand('agileagentcanvas.showTraceability');
    await sleep(1000);
    const tabs = w.tabGroups.all.flatMap(g => g.tabs.map(t => t.label));
    if (!tabs.includes('Traceability')) throw new Error(`no Traceability tab: ${tabs.join(', ')}`);
  });

  await step('Show Traceability on the gaps filter (Thread link), and from a coverage warning in Problems', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('agileagentcanvas.showTraceability', { filter: 'gaps' });
    await sleep(1000);
    await vscode.commands.executeCommand('agileagentcanvas.showTraceability', { filter: 'failing' }); // already open: switches, no second tab
    await sleep(500);
    const tabs = w.tabGroups.all.flatMap(g => g.tabs.map(t => t.label)).filter(l => l === 'Traceability');
    if (tabs.length !== 1) throw new Error(`expected one Traceability tab, got ${tabs.length}`);
    // A coverage warning (an untested requirement) offers the matrix as a quick fix.
    let target;
    for (let i = 0; i < 10 && !target; i++) {
      target = vscode.languages.getDiagnostics().flatMap(([uri, ds]) => ds.map(d => ({ uri, d })))
        .find(x => x.d.source === 'aac' && /no test case verifying/.test(x.d.message));
      if (!target) await sleep(1000);
    }
    if (!target) throw new Error('no "no test case verifying" warning in Problems');
    // Code action providers answer for an open document only.
    await vscode.workspace.openTextDocument(target.uri);
    const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', target.uri, target.d.range);
    const titles = (actions || []).map(a => a.title);
    if (!titles.includes('Show coverage gaps in the traceability matrix')) throw new Error('no traceability quick fix: ' + titles.join(' | '));
    return titles.join(' | ');
  });

  await step('Create Baseline', async () => {
    answers.inputBox.push('v1');
    await vscode.commands.executeCommand('agileagentcanvas.createBaseline');
    const f = path.join(ctx, 'baselines', 'v1.json');
    if (!fs.existsSync(f)) throw new Error('baselines/v1.json not written');
    return Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).snapshot.requirements).length + ' requirements';
  });

  await step('Record Test Run (manual)', async () => {
    answers.quickPick.push(list => list.find(i => /Passed/.test(i.label)));
    answers.inputBox.push('tried by hand', 'shots/a.png');
    await vscode.commands.executeCommand('agileagentcanvas.recordTestRun', '1.1-ACC-001');
    await sleep(2500);
    const files = findFiles(ctx, f => f.endsWith('test-cases.json'));
    const hit = files.map(f => fs.readFileSync(f, 'utf8')).find(t => t.includes('tried by hand'));
    if (!hit) throw new Error('manual run not saved in any test-cases.json');
  });

  await step('New Idea opens the canvas when none is open', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await sleep(1000);
    await vscode.commands.executeCommand('agileagentcanvas.newIdea');
    await sleep(3000);
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);
    if (!tabs.some(l => /Agile Agent Canvas/.test(l))) throw new Error(`New Idea did nothing (tabs: ${tabs.join(', ') || 'none'})`);
  });

  await step('Next Up: a row opens the card\'s form, not its JSON', async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('agileagentcanvas.nextUp.open', 'S-1.3');
    await sleep(1500);
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs);
    const json = tabs.find(t => t.input instanceof vscode.TabInputText && t.input.uri.fsPath.endsWith('.json'));
    if (json) throw new Error('opened JSON: ' + json.input.uri.fsPath);
    const form = tabs.find(t => t.input instanceof vscode.TabInputWebview && t.label.startsWith('Detail:'));
    if (!form) throw new Error('no form tab: ' + tabs.map(t => t.label).join(', '));
    return form.label;
  });

  await step('Show Thread (palette: pick a card)', async () => {
    answers.quickPick.push(list => list.find(i => i.id === 'S-1.2'));
    await vscode.commands.executeCommand('agileagentcanvas.showThread');
    await sleep(3000);
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);
    if (!tabs.some(l => /Agile Agent Canvas/.test(l))) throw new Error(`no canvas tab opened (tabs: ${tabs.join(', ')})`);
    return tabs.filter(l => /Agile Agent Canvas/.test(l)).join(', ');
  });

  await step('Thread: Record run on a test case (card signal "run")', async () => {
    answers.quickPick.push(list => list.find(i => /Passed/.test(i.label)));
    answers.inputBox.push('thread smoke', '');
    await vscode.commands.executeCommand('agileagentcanvas.cardSignal', '1.1-ACC-001', 'run');
    await sleep(2500);
    const files = findFiles(ctx, f => f.endsWith('test-cases.json'));
    if (!files.map(f => fs.readFileSync(f, 'utf8')).some(t => t.includes('thread smoke'))) throw new Error('run from the Thread not saved');
  });

  await step('Sign Off FR-1 (from a card: asks first)', async () => {
    answers.warning.push('Sign off');
    await vscode.commands.executeCommand('agileagentcanvas.signOff', 'FR-1');
    await sleep(2500);
    const req = findFiles(ctx, f => /requirements\.json$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).find(t => t.includes('"signOffs"'));
    if (!req) throw new Error('signOffs not saved');
  });

  await step('Compare with Baseline (v1 → now)', async () => {
    answers.quickPick.push(list => list[0], list => list.find(i => i.label === '(now)'));
    await vscode.commands.executeCommand('agileagentcanvas.compareBaseline');
    await sleep(1000);
    const doc = vscode.workspace.textDocuments.find(d => d.getText().startsWith('# v1 → (now)'));
    if (!doc) throw new Error('no comparison document');
    return doc.getText().split('\n').slice(2, 8).join(' / ');
  });

  await step('Export Audit Trail', async () => {
    await vscode.commands.executeCommand('agileagentcanvas.exportAuditTrail');
    const f = path.join(ctx, 'audit-trail.md');
    if (!fs.existsSync(f)) throw new Error('audit-trail.md not written');
    const t = fs.readFileSync(f, 'utf8');
    if (!t.includes('sign-off')) throw new Error('sign-off missing from audit trail');
  });

  if (process.env.AAC_SMOKE_JIRA) {
    // Against the fake Jira on localhost (scripts/smoke/fake-jira.mjs): PROJ-1 "In Review", PROJ-2 "To Do".
    await step('Jira: settings and token', async () => {
      const cfg = vscode.workspace.getConfiguration('agileagentcanvas.jira');
      await cfg.update('baseUrl', process.env.AAC_SMOKE_JIRA, vscode.ConfigurationTarget.Global);
      await cfg.update('email', 'smoke@example.test', vscode.ConfigurationTarget.Global);
      await cfg.update('projectKey', 'PROJ', vscode.ConfigurationTarget.Global);
      answers.inputBox.push('test-token');
      await vscode.commands.executeCommand('agileagentcanvas.setJiraToken');
    });
    await step('Jira: Link to Jira Issue (S-1.2 → PROJ-1)', async () => {
      answers.quickPick.push(list => list.find(i => i.label === 'PROJ-1'));
      await vscode.commands.executeCommand('agileagentcanvas.linkJiraIssue', 'S-1.2');
      await sleep(2500);
      const hit = findFiles(ctx, f => /S-1\.2\.json$|epics\.json$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).find(t => t.includes('"jiraKey": "PROJ-1"'));
      if (!hit) throw new Error('jiraKey not saved on S-1.2');
    });
    await step('Jira: Pull Jira Status (offers in-progress → in-review, updates when ticked)', async () => {
      let offered = [];
      answers.quickPick.push(list => { offered = list.map(i => i.label); return list; });
      await vscode.commands.executeCommand('agileagentcanvas.pullJiraStatus');
      await sleep(2500);
      if (!offered.some(l => l.startsWith('S-1.2: in-progress → in-review'))) throw new Error(`offered: ${offered.join(' | ') || 'nothing'}`);
      const hit = findFiles(ctx, f => /S-1\.2\.json$/.test(f)).map(f => fs.readFileSync(f, 'utf8')).find(t => /"status": "in-review"/.test(t));
      if (!hit) throw new Error('S-1.2 status not updated');
      return offered.join(' | ');
    });
    await step('Jira: Post Results to Jira (asks, retries the rate-limited comment)', async () => {
      const errorsBefore = out.errors.length;
      answers.quickPick.push(list => list);
      answers.warning.push('Post');
      await vscode.commands.executeCommand('agileagentcanvas.postResultsToJira');
      await sleep(4000);
      if (out.errors.length > errorsBefore) throw new Error(out.errors.slice(errorsBefore).join(' | '));
      return out.warnings.slice(-1)[0];
    });
    await step('Jira: Fetch Stories for an epic with none (no "Epic Link" error)', async () => {
      const errorsBefore = out.errors.length;
      answers.quickPick.push(list => list.find(i => i.label.includes('Fetch Stories')));
      answers.quickPick.push(list => list.find(i => i.value === 'epic'));
      answers.inputBox.push('PROJ-9');
      await vscode.commands.executeCommand('agileagentcanvas.fetchFromJira');
      await sleep(2000);
      if (out.errors.length > errorsBefore) throw new Error(out.errors.slice(errorsBefore).join(' | '));
    });
  }

  // ── The board's Done gate, as a card page would drive it (smoke-only door: extension.ts) ──
  const board = ext.exports && ext.exports.smokeBoardMessage;
  const storyFile = () => findFiles(ctx, f => /stories[\\/]S-1\.2\.json$/.test(f))[0];
  const setStoryStatus = (status) => {
    const f = storyFile();
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    (d.content && d.content.status !== undefined ? d.content : d).status = status;
    fs.writeFileSync(f, JSON.stringify(d, null, 2));
  };
  if (board) {
    await step('Board: Done refused for an untested requirement, with Draft missing test cases', async () => {
      setStoryStatus('review');
      await sleep(4000); // the store picks up the outside change
      const sent = await board({ type: 'kanban:statusChanged', artifactId: 'S-1.2', fromStatus: 'review', toStatus: 'done', artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || result.ok) throw new Error('not refused: ' + JSON.stringify(result));
      if (!result.failure || result.failure.kind !== 'done-blocked') throw new Error('no Done refusal on the card: ' + JSON.stringify(result));
      if (!result.failure.actions.includes('draft-tests')) throw new Error('no Draft missing test cases: ' + result.failure.actions.join(', '));
      return result.failure.detail;
    });
    await step('Board: Draft missing test cases links the draft to the story, in its epic file', async () => {
      await board({ type: 'kanban:fixAction', artifactId: 'S-1.2', action: 'draft-tests' });
      await sleep(3000);
      const file = findFiles(ctx, f => /epic-1[\\/]tests[\\/]test-cases\.json$/.test(f))[0];
      const tc = JSON.parse(fs.readFileSync(file, 'utf8')).content.testCases
        .find(t => t.storyId === 'S-1.2' && (t.relatedRequirements || []).includes('NFR-2'));
      if (!tc) throw new Error('no draft for NFR-2 under S-1.2 in ' + file);
      return tc.id + ': ' + tc.title;
    });
    await step('Board: Done goes through once the draft says what it checks', async () => {
      const file = findFiles(ctx, f => /epic-1[\\/]tests[\\/]test-cases\.json$/.test(f))[0];
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const t of d.content.testCases) if (t.storyId === 'S-1.2' && (t.relatedRequirements || []).includes('NFR-2')) t.description = 'Open the board in 1,000 sessions; every move reaches all of them within 500 ms.';
      fs.writeFileSync(file, JSON.stringify(d, null, 2));
      // Approve on your own review: no agent run in a smoke.
      await vscode.workspace.getConfiguration('agileagentcanvas').update('kanban.reviewOnApprove', false, vscode.ConfigurationTarget.Workspace);
      await sleep(4000);
      const sent = await board({ type: 'kanban:statusChanged', artifactId: 'S-1.2', fromStatus: 'review', toStatus: 'done', artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || !result.ok) throw new Error('still refused: ' + JSON.stringify(result));
      await sleep(1500);
      const status = JSON.parse(fs.readFileSync(storyFile(), 'utf8'));
      if ((status.content || status).status !== 'done') throw new Error('S-1.2 not saved as done');
    });
    await step('Board: Inbox "Reset and retry" resets the circuit breaker', async () => {
      const sent = await board({ type: 'kanban:resetCircuit' });
      const notice = sent.find(m => m && m.type === 'kanban:systemNotice');
      if (!notice) throw new Error('no notice: ' + JSON.stringify(sent));
      return notice.message;
    });
    await step('Board: Inbox "Check budget again" answers with the budget', async () => {
      const sent = await board({ type: 'kanban:budgetRecheck' });
      if (!sent.some(m => m && m.type === 'budgetStatus')) throw new Error('no budget status: ' + JSON.stringify(sent));
      return (sent.find(m => m && m.type === 'kanban:systemNotice') || {}).message;
    });
    await step('Board: Show problems opens the Problems panel', async () => {
      await board({ type: 'kanban:fixAction', artifactId: 'S-1.3', action: 'show-problems' });
    });
    // ── A whole run on the stand-in agent (scripts/smoke/fake-claude.js, first on PATH) ──
    const cardFile = (id) => findFiles(ctx, f => f.endsWith(`${path.sep}${id}.json`) && f.includes(`${path.sep}stories${path.sep}`))[0];
    const statusOf = (id) => { const d = JSON.parse(fs.readFileSync(cardFile(id), 'utf8')); return (d.content || d).status; };
    const agentFile = path.join(ws, 'src', 'smoke-agent.txt');
    await step('Board run: a card runs on the agent in your checkout and finishes', async () => {
      const cfg = vscode.workspace.getConfiguration('agileagentcanvas');
      await cfg.update('agents.harness', 'claude', vscode.ConfigurationTarget.Workspace);
      await cfg.update('agents.isolation', 'none', vscode.ConfigurationTarget.Workspace);
      await cfg.update('kanban.autoAdvance', false, vscode.ConfigurationTarget.Workspace);
      const f = cardFile('S-1.3');
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      (d.content && d.content.status !== undefined ? d.content : d).status = 'ready-for-dev';
      fs.writeFileSync(f, JSON.stringify(d, null, 2));
      await sleep(4000);
      const sent = await board({ type: 'kanban:statusChanged', artifactId: 'S-1.3', fromStatus: 'ready-for-dev', toStatus: 'in-progress', artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || !result.ok) throw new Error('not started: ' + JSON.stringify(result));
      for (let i = 0; i < 90 && !fs.existsSync(agentFile); i++) await sleep(1000);
      if (!fs.existsSync(agentFile)) throw new Error('the agent never ran (no src/smoke-agent.txt after 90 s)');
      await sleep(8000); // the verdict is read and the run's changes listed
      return `${result.status}; card now ${statusOf('S-1.3')}`;
    });
    await step('Board run: the card lists what the run changed', async () => {
      let changes = [];
      for (let i = 0; i < 20 && !changes.length; i++) {
        const sent = await board({ type: 'kanban:getCardChanges', artifactId: 'S-1.3' });
        changes = (sent.find(m => m && m.type === 'kanban:cardChanges') || {}).changes || [];
        if (!changes.length) await sleep(1000);
      }
      if (!changes.some(c => c.file === 'src/smoke-agent.txt' && c.kind === 'added')) throw new Error('not listed: ' + JSON.stringify(changes));
      // A dragged run (auto-advance off) is in run history too.
      const runs = fs.readFileSync(path.join(ctx, 'agent-run-history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
      if (!runs.some(h => h.artifactId === 'S-1.3' && h.harness === 'claude' && h.verdict === 'COMPLETED')) throw new Error('the dragged run is not in run history');
      return changes.map(c => `${c.kind} ${c.file}`).join(', ');
    });
    await step('Board run: Undo all puts the checkout back', async () => {
      answers.warning.push('Undo changes');
      await board({ type: 'kanban:undoCardChanges', artifactId: 'S-1.3' });
      for (let i = 0; i < 10 && fs.existsSync(agentFile); i++) await sleep(500);
      if (fs.existsSync(agentFile)) throw new Error('src/smoke-agent.txt is still there');
      if (fs.existsSync(path.join(ws, 'src'))) throw new Error('the empty src/ folder the agent made is still there');
    });
    // ── An agent that works on its own (agent editor → autopilot), started by a board event ──
    await step('Agent on its own: set up from the agent editor, it runs when a card moves', async () => {
      const saved = await board({ type: 'kanban:saveAgent', agent: {
        name: 'Scribe', harness: 'claude', model: '', role: 'Keeps the activity log', instructions: 'Be terse.', lead: false, skills: [], maxConcurrent: 1,
        job: { enabled: true, events: ['card.moved'], schedule: '', task: 'Log the event.' },
      } });
      const err = saved.find(m => m && m.type === 'kanban:agentError');
      if (err) throw new Error('not saved: ' + err.error);
      const team = (await board({ type: 'kanban:enableAutopilots' })).find(m => m && m.type === 'kanban:agentTeam');
      if (!team || !team.autopilotsEnabled || !team.jobs || !team.jobs.scribe) throw new Error('job or switch not reported: ' + JSON.stringify(team && { jobs: team.jobs, on: team.autopilotsEnabled }));
      const pilots = JSON.parse(fs.readFileSync(path.join(ctx, 'autopilots.json'), 'utf8')).autopilots;
      if (!pilots.some(a => a.id === 'agent-scribe' && a.agent === 'scribe')) throw new Error('no agent-scribe autopilot');
      if (fs.existsSync(agentFile)) fs.rmSync(agentFile);
      // A card changes column: the card.moved event starts Scribe.
      const f = cardFile('S-2.2');
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      (d.content && d.content.status !== undefined ? d.content : d).status = 'ready-for-dev';
      fs.writeFileSync(f, JSON.stringify(d, null, 2));
      for (let i = 0; i < 90 && !fs.existsSync(agentFile); i++) await sleep(1000);
      if (!fs.existsSync(agentFile)) throw new Error('Scribe never ran after the card moved (90 s)');
      return 'Scribe ran on card.moved';
    });
    // ── An agent asks a teammate (consult): the teammate answers from the card's folder, its edit is undone ──
    await step('Consult: an agent asks Architect in its verdict and continues with the answer', async () => {
      // Scribe's job would run on every move below, in the same checkout.
      await vscode.workspace.getConfiguration('agileagentcanvas').update('autopilots.enabled', false, vscode.ConfigurationTarget.Global);
      for (const agent of [
        { name: 'Architect', harness: 'claude', model: '', role: 'Owns the design', askAbout: 'data model, sessions', instructions: '', lead: false, skills: [], maxConcurrent: 1 },
        { name: 'Asker', harness: 'claude', model: '', role: 'Implements stories', instructions: 'SMOKE-ASK-TEAM', lead: false, skills: [], maxConcurrent: 1 },
      ]) {
        const err = (await board({ type: 'kanban:saveAgent', agent })).find(m => m && m.type === 'kanban:agentError');
        if (err) throw new Error(`${agent.name} not saved: ${err.error}`);
      }
      await board({ type: 'kanban:assignAgent', artifactId: 'S-2.2', agentId: 'asker' });
      const consulted = path.join(ws, 'src', 'smoke-consulted.txt');
      const teammateEdit = path.join(ws, 'src', 'smoke-consult-edit.txt');
      const f = cardFile('S-2.2');
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      (d.content && d.content.status !== undefined ? d.content : d).status = 'ready-for-dev';
      fs.writeFileSync(f, JSON.stringify(d, null, 2));
      await sleep(4000);
      const sent = await board({ type: 'kanban:statusChanged', artifactId: 'S-2.2', fromStatus: 'ready-for-dev', toStatus: 'in-progress', artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || !result.ok) throw new Error('not started: ' + JSON.stringify(result || sent));
      for (let i = 0; i < 150 && !fs.existsSync(consulted); i++) await sleep(1000);
      if (!fs.existsSync(consulted)) throw new Error('the agent never got the answer (no src/smoke-consulted.txt after 150 s)');
      const got = fs.readFileSync(consulted, 'utf8').trim();
      if (!got.includes('smoke answer')) throw new Error('wrong answer reached the agent: ' + got);
      if (fs.existsSync(teammateEdit)) throw new Error("Architect's edit was not undone");
      await sleep(2000);
      const card = JSON.parse(fs.readFileSync(cardFile('S-2.2'), 'utf8'));
      const notes = ((card.content || card).agentNotes || (card.metadata || {}).agentNotes || (card.content && card.content.metadata || {}).agentNotes || []).map(n => `${n.author}: ${n.text}`);
      for (const want of ['Asker: Asked Architect', 'Architect: Sessions live', "Board: Undid Architect's changes"]) {
        if (!notes.some(n => n.startsWith(want))) throw new Error(`no "${want}" note: ${JSON.stringify(notes)}`);
      }
      const history = fs.readFileSync(path.join(ctx, 'agent-run-history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
      if (!history.some(h => h.workflowId === 'consult' && h.artifactId === 'S-2.2' && h.agent === 'Architect')) throw new Error('no consult run in history');
      return got;
    });
  } else {
    out.steps.push({ name: 'Board steps', ok: false, error: 'the extension did not return smokeBoardMessage' });
  }

  await step('Validation sees the sign-off as current', async () => {
    const r = await vscode.commands.executeCommand('agileagentcanvas.validateProject');
    return typeof r === 'object' ? JSON.stringify(r).slice(0, 200) : String(r);
  });

  }

  if (process.env.AAC_SMOKE_MODE === 'sample') {
    // Low-effort paths: one line of text, or a TODO in the editor, becomes a ready card on disk.
    const storyFiles = () => findFiles(ctx, p => p.endsWith('.json')).map(p => fs.readFileSync(p, 'utf8')).join('\n');
    await step('Quick Task makes a ready card', async () => {
      answers.inputBox.push('Smoke quick task: add a health check');
      await vscode.commands.executeCommand('agileagentcanvas.quickTask');
      await sleep(1500);
      const all = storyFiles();
      if (!all.includes('Smoke quick task: add a health check')) throw new Error('the card is not in the artifacts folder');
      if (!all.includes('Quick tasks')) throw new Error('no "Quick tasks" epic');
      return 'card saved under Quick tasks';
    });
    await step('Make Card from a TODO line', async () => {
      const file = path.join(ws, 'smoke-todo.ts');
      fs.writeFileSync(file, 'export const x = 1;\n// TODO: handle the empty list\n');
      const editor = await w.showTextDocument(vscode.Uri.file(file));
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', editor.document.uri, new vscode.Range(1, 0, 1, 0));
      const offered = (actions || []).map(a => a.title).filter(t => /TODO/.test(t));
      if (!offered.length) throw new Error('no TODO action on the light bulb');
      await vscode.commands.executeCommand('agileagentcanvas.captureCard');
      await sleep(1500);
      const all = storyFiles();
      if (!all.includes('handle the empty list') || !all.includes('smoke-todo.ts')) throw new Error('the card or its file reference is missing');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      return `light bulb: ${offered.join(' | ')}`;
    });
    await step('Approval notification: Approve resolves the checkpoint', async () => {
      answers.info.push([/needs you/, 'Approve']);
      const r = await Promise.race([ext.exports.smokeRequestApproval('S-1.1'), sleep(20000).then(() => 'no answer in 20 s')]);
      if (r !== true) throw new Error(`checkpoint resolved with: ${r}`);
      const shown = out.warnings.filter(m => /needs you/.test(m)).pop();
      return shown ? shown.slice(6) : 'approved';
    });

    // Sync GitHub Issues against the stand-in gh (scripts/smoke/fake-gh.js): two open issues.
    const issueCopies = (n) => {
      const ids = new Set();
      for (const p of findFiles(ctx, f => f.endsWith('.json'))) {
        const walk = (v) => {
          if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === 'object') {
            if (v.githubIssue === n && typeof v.id === 'string') ids.add(v.id);
            Object.values(v).forEach(walk);
          }
        };
        try { walk(JSON.parse(fs.readFileSync(p, 'utf8'))); } catch { /* not JSON we read */ }
      }
      return [...ids];
    };
    await step('Sync GitHub Issues imports each open issue once', async () => {
      answers.warning.push('Apply');
      await vscode.commands.executeCommand('agileagentcanvas.syncGitHubIssues');
      await sleep(1500);
      const counts = [issueCopies(101).length, issueCopies(102).length];
      if (counts.join() !== '1,1') throw new Error(`stories per issue: #101 ${counts[0]}, #102 ${counts[1]}; messages: ${out.warnings.slice(-3).join(' | ')}`);
      return 'one story each for #101 and #102';
    });
    await step('A second sync imports nothing again', async () => {
      const before = out.warnings.length;
      answers.warning.length = 0; // an Apply prompt now would be a bug: nothing answers it
      await vscode.commands.executeCommand('agileagentcanvas.syncGitHubIssues');
      await sleep(1500);
      const said = out.warnings.slice(before);
      if (!said.some(m => /already in sync/.test(m))) throw new Error(`said: ${said.join(' | ') || 'nothing'}`);
      const counts = [issueCopies(101).length, issueCopies(102).length];
      if (counts.join() !== '1,1') throw new Error(`stories per issue after the second sync: ${counts.join(', ')}`);
      return said.find(m => /already in sync/.test(m)).replace(/^info: /, '');
    });
    const ghCalls = () => fs.readFileSync(process.env.AAC_FAKE_GH_LOG, 'utf8').trim().split('\n');
    const moveStory = async (id, fromStatus, toStatus) => {
      const sent = await ext.exports.smokeBoardMessage({ type: 'kanban:statusChanged', artifactId: id, fromStatus, toStatus, artifactType: 'story' });
      const result = sent.find(m => m && m.type === 'transitionResult');
      if (!result || !result.ok) throw new Error(`${id} not moved ${fromStatus} → ${toStatus}: ${JSON.stringify(result)}`);
      await sleep(1500);
    };
    const syncApplying = async () => {
      answers.warning.push('Apply');
      await vscode.commands.executeCommand('agileagentcanvas.syncGitHubIssues');
      await sleep(1500);
      answers.warning.length = 0;
    };
    const storyStatus = (id) => {
      for (const p of findFiles(ctx, f => f.endsWith('.json'))) {
        let found;
        const walk = (v) => {
          if (found !== undefined) return;
          if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === 'object') { if (v.id === id && typeof v.status === 'string') found = v.status; else Object.values(v).forEach(walk); }
        };
        try { walk(JSON.parse(fs.readFileSync(p, 'utf8'))); } catch { /* not JSON we read */ }
        if (found !== undefined) return found;
      }
      return undefined;
    };
    // The Done gate wants tests for a story's requirements; the imported issues have none here.
    const ghConfig = vscode.workspace.getConfiguration('agileagentcanvas');
    await ghConfig.update('harness.doneRequiresValidation', false, vscode.ConfigurationTarget.Workspace);
    try {
      await step('A story moved to Done closes its issue on the next sync', async () => {
        const [storyId] = issueCopies(101);
        await moveStory(storyId, 'ready-for-dev', 'done');
        await syncApplying();
        const calls = ghCalls();
        if (!calls.includes('issue close 101')) throw new Error(`gh calls: ${calls.join(', ')}`);
        if (calls.some(c => /issue close 102/.test(c))) throw new Error('closed #102 too');
        return `${storyId} Done → gh issue close 101`;
      });
      await step('A story moved back from Done reopens its issue on the next sync', async () => {
        const [storyId] = issueCopies(101);
        await moveStory(storyId, 'done', 'in-progress');
        await syncApplying();
        const calls = ghCalls();
        if (!calls.includes('issue reopen 101')) throw new Error(`gh calls: ${calls.join(', ')}`);
        return `${storyId} back to In Progress → gh issue reopen 101`;
      });
      await step('An issue closed on GitHub marks its story Done on the next sync', async () => {
        const [storyId] = issueCopies(102);
        const stateFile = process.env.AAC_FAKE_GH_STATE;
        const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
        fs.writeFileSync(stateFile, JSON.stringify({ ...state, 102: 'CLOSED' }));
        await syncApplying();
        const status = storyStatus(storyId);
        if (status !== 'done') throw new Error(`${storyId} is "${status}" after #102 was closed on GitHub`);
        if (ghCalls().some(c => /issue (close|reopen) 102/.test(c))) throw new Error('sync changed #102 on GitHub too');
        return `#102 closed on GitHub → ${storyId} Done`;
      });
    } finally {
      await ghConfig.update('harness.doneRequiresValidation', undefined, vscode.ConfigurationTarget.Workspace);
    }

    await step('Make card to fix a problem the TypeScript checker reports', async () => {
      const file = path.join(ws, 'smoke-problem.ts');
      fs.writeFileSync(file, "export const port: number = 'eighty';\n");
      const uri = vscode.Uri.file(file);
      await w.showTextDocument(uri);
      let problem;
      for (let i = 0; i < 120 && !problem; i++) {
        problem = vscode.languages.getDiagnostics(uri).find(d => d.source === 'ts');
        if (!problem) await sleep(250);
      }
      if (!problem) throw new Error('the TypeScript checker reported nothing in 30 s');
      const actions = await vscode.commands.executeCommand('vscode.executeCodeActionProvider', uri, problem.range);
      const fix = (actions || []).find(a => a.title.startsWith('Make card to fix:'));
      if (!fix || !fix.command) throw new Error(`no Make card action; offered: ${(actions || []).map(a => a.title).join(' | ')}`);
      await vscode.commands.executeCommand(fix.command.command, ...(fix.command.arguments || []));
      await sleep(1500);
      const all = findFiles(ctx, p => p.endsWith('.json')).map(p => fs.readFileSync(p, 'utf8')).join('\n');
      const title = `Fix: ${problem.message.split('\n')[0]}`.slice(0, 120);
      if (!all.includes(JSON.stringify(title).slice(1, -1))) throw new Error(`no card titled "${title}"`);
      if (!all.includes('smoke-problem.ts')) throw new Error('the card has no file reference');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      return `${fix.title} → card "${title}"`;
    });

    // Do Next Thing (Ctrl+Alt+N): a card waiting on you first, else the top Next Up item.
    // Commands the extension runs are logged by wrapping executeCommand (same API object).
    const execLog = [];
    const origExec = vscode.commands.executeCommand;
    vscode.commands.executeCommand = (id, ...args) => { execLog.push(id); return origExec.call(vscode.commands, id, ...args); };
    const clearNeedsYou = async () => {
      for (let i = 0; i < 30; i++) {
        const before = out.warnings.length;
        answers.quickPick.push(list => list[0]);
        await origExec.call(vscode.commands, 'agileagentcanvas.showNeedsYou');
        if (out.warnings.slice(before).some(m => /Nothing on the board needs you/.test(m))) { answers.quickPick.length = 0; return; }
      }
      throw new Error('could not clear the needs-you list');
    };
    try {
      await step('Do Next Thing opens the card that waits on you', async () => {
        await clearNeedsYou();
        const pending = ext.exports.smokeRequestApproval('S-1.2');
        await sleep(3000); // the notification batches for 2 s; it is left unanswered
        execLog.length = 0;
        await vscode.commands.executeCommand('agileagentcanvas.doNext');
        await ext.exports.smokeBoardMessage({ type: 'kanban:approvalResponse', artifactId: 'S-1.2', approved: false });
        await Promise.race([pending, sleep(5000)]);
        if (!execLog.includes('agileagentcanvas.agenticKanban.focus')) throw new Error(`ran: ${execLog.join(', ') || 'nothing'}`);
        if (execLog.includes('agileagentcanvas.nextUp.start')) throw new Error('started Next Up while a card waited');
        return execLog.join(' → ');
      });
      await step('Do Next Thing starts the top Next Up item when nothing waits', async () => {
        await clearNeedsYou();
        execLog.length = 0;
        const errorsBefore = out.errors.length;
        await vscode.commands.executeCommand('agileagentcanvas.doNext');
        await sleep(2000);
        if (!execLog.includes('agileagentcanvas.nextUp.start')) throw new Error(`ran: ${execLog.join(', ') || 'nothing'}`);
        if (out.errors.length > errorsBefore) throw new Error(`error shown: ${out.errors.slice(errorsBefore).join(' | ')}`);
        return execLog.join(' → ');
      });
    } finally {
      vscode.commands.executeCommand = origExec;
    }
  }

  // Every command a user can run, with each picker and dialog cancelled: none may throw,
  // show an error, or hang. Destructive, network and AI-run commands are left out.
  const SKIP = new Set([
    // Start agent runs (Do Next Thing starts the top Next Up item; repo-to-board asks the agent).
    'doNext', 'repoToBoard', 'captureCardAndStart',
    'stopAllAgents', 'undoAgentChanges', 'restorePreMigration', 'cleanupStaleMarkdown', 'cleanupTraces', 'releaseLocks',
    'clearJiraToken', 'setJiraToken', 'migrateToRefArch', 'installValidationHook', 'installToIde', 'newProject', 'loadDemoData',
    'syncGitHubIssues', 'autopilot.runNow', 'askAgent', 'continueWorkflow', 'executeWorkflowStep', 'generateVisualPlan',
    'generateReleaseNotes', 'fetchFromJira', 'linkJiraIssue', 'pullJiraStatus', 'postResultsToJira', 'checkHarnesses',
    'cancelWorkflow', 'switchProject', 'loadProject', 'syncToFiles', 'importArtifacts',
    // External CLIs: graphify builds use an AI provider; codeburn runs via npx (minutes when not installed).
    'graphify.bootstrap', 'graphify.rebuild', 'graphify.update',
    'codeburn.report', 'codeburn.models', 'codeburn.optimize', 'codeburn.export', 'codeburn.refresh',
  ]);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'));
  const commands = pkg.contributes.commands.map(c => c.command).filter(c => !SKIP.has(c.replace(/^agileagentcanvas\./, '')));
  answers.quickPick.length = 0; answers.inputBox.length = 0; answers.warning.length = 0;
  const swept = [];
  for (const id of commands) {
    const errorsBefore = out.errors.length;
    let outcome = 'ok';
    try {
      const r = await Promise.race([
        Promise.resolve(vscode.commands.executeCommand(id)).then(() => 'ok'),
        sleep(15000).then(() => 'hung (15 s)'),
      ]);
      outcome = r;
    } catch (err) {
      outcome = 'threw: ' + String(err && err.message || err).split('\n')[0];
    }
    if (out.errors.length > errorsBefore) outcome = (outcome === 'ok' ? '' : outcome + '; ') + 'error shown: ' + out.errors.slice(errorsBefore).join(' | ');
    if (outcome !== 'ok') swept.push(`${id}: ${outcome}`);
  }
  out.steps.push({ name: `Command sweep (${commands.length} commands, every dialog cancelled)`, ok: swept.length === 0, ...(swept.length ? { error: swept.join('\n') } : {}) });

  fs.writeFileSync(process.env.AAC_SMOKE_OUT, JSON.stringify(out, null, 2));
  w.showWarningMessage = origWarn;
}

function findFiles(dir, pred) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...findFiles(p, pred)); else if (pred(p)) out.push(p);
  }
  return out;
}

module.exports = { run };
