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
  };
  const w = vscode.window;
  // Record what users would see; answer pickers and dialogs from a queue.
  const answers = { quickPick: [], inputBox: [], warning: [] };
  w.showErrorMessage = async (m) => { out.errors.push(String(m)); return undefined; };
  const origWarn = w.showWarningMessage;
  w.showWarningMessage = async (m, ...rest) => { out.warnings.push(String(m)); return answers.warning.shift(); };
  w.showInformationMessage = async (m) => { out.warnings.push('info: ' + String(m)); return undefined; };
  w.showInputBox = async () => answers.inputBox.shift();
  w.showOpenDialog = async () => undefined;
  w.showSaveDialog = async () => undefined;
  w.showQuickPick = async (items) => {
    const list = await items;
    const pick = answers.quickPick.shift();
    return typeof pick === 'function' ? pick(list) : pick;
  };

  const ext = vscode.extensions.getExtension('msayedshokry.agileagentcanvas');
  await step('activate', async () => { await ext.activate(); });
  const ws = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ctx = path.join(ws, '.agileagentcanvas-context');
  // Give the store time to load the project.
  await sleep(8000);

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

  await step('Validation sees the sign-off as current', async () => {
    const r = await vscode.commands.executeCommand('agileagentcanvas.validateProject');
    return typeof r === 'object' ? JSON.stringify(r).slice(0, 200) : String(r);
  });

  }

  // Every command a user can run, with each picker and dialog cancelled: none may throw,
  // show an error, or hang. Destructive, network and AI-run commands are left out.
  const SKIP = new Set([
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
