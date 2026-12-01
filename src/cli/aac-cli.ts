// ─── aac CLI ────────────────────────────────────────────────────────────────
// Command-line access to project validation, for agents in any harness
// (Claude Code, Cursor, OpenCode, …) and for git hooks:
//
//   aac validate [--severity error|warning] [--rule <id>] [--fail-on error|warning|never] [--json]
//   aac query <next-up|unverified-requirements|unproven-requirements|unimplemented-requirements> [--role <role>] [--json]
//   aac trace <id> [--json]
//   common: --folder <artifacts folder>   (default: found from the current directory)
//
// Exit codes: 0 ok · 1 validation failed / id not found · 2 usage or load error.

import * as fs from 'fs';
import * as path from 'path';
import type { BmadArtifacts } from '../types';
import { QUERY_NAMES, runQueryTool, runTraceTool, runValidateTool } from '../validation/tool-handlers';
import type { ValidationFinding } from '../validation/types';
import { locateArtifactIds } from '../validation/locate';
import type { FileText } from '../validation/locate';
import { placeOf, toGithubAnnotations, toSarif } from '../validation/ci-formats';
import { buildMatrix, matrixToCsv, matrixToMarkdown } from '../validation/matrix';
import { patchTestCaseFiles } from '../validation/results-files';
import { passHashes } from '../validation/suspect-links';
import { isBoardStateFile } from '../views/board-state-files';
import { mergeCoverage, parseLcov } from '../validation/line-coverage';
import type { LineCoverageMap } from '../validation/line-coverage';
import { auditCsv, auditMarkdown, readArtifactGitLog, signOffRows, sortAudit } from '../validation/sign-off';
import { BASELINE_DIR, BASELINE_NAME, diffBaselines, diffMarkdown, readBaseline, takeBaseline } from '../validation/baseline';
import { COVERAGE_HISTORY_FILE, coverageOf, describeChange, describeCoverage, entryOn, historyText, readCoverageHistory, recordCoverage } from '../validation/coverage';
import { buildProjectIndex } from '../validation/project-index';
import type { FindingPlace } from '../validation/ci-formats';
import { fileExistsUnder, getValidationConfig, parseRuleSettings, setValidationConfig } from '../validation/config';
import { RULE_IDS } from '../validation/validate';
import { RULES_ENV } from '../validation/hook-installer';
import { matchResults, parseJUnit, withResults } from '../validation/test-results';
import type { TestRunResult } from '../validation/test-results';
import { clampDepth, readGitHistorySync } from '../validation/git-history';
import type { CommitInfo } from '../validation/code-links';

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

export type ProjectLoader = (outputFolder: string) => Promise<BmadArtifacts>;

export interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | true>;
}

const USAGE = `Usage: aac <command> [options]

Commands:
  validate                 Check all artifacts; errors first, then warnings, each with a fix hint
      --severity <level>   Only show error or warning findings
      --rule <id>          Only show one rule (e.g. unverified-requirement)
      --fail-on <level>    Exit 1 on: error (default), warning, or never
      --format <f>         text (default), json, github (GitHub Actions annotations on the
                           artifact's line), or sarif (SARIF 2.1.0 for code scanning)
  query <name>             ${QUERY_NAMES.join(' | ')}
      --role <role>        next-up only: one role's work (analyst, pm, architect, tester, dev, reviewer)
  trace <id>               Everything an element traces to (upstream) and from (downstream)
  matrix                   Traceability matrix: each requirement's epics, stories, tests (with
                           results), decisions and files
      --format <f>         md (default), csv or json
  coverage                 % of requirements implemented, with test cases, and passing
      --record             Add today's numbers to coverage-history.json in the artifacts folder
      --compare <date>     Show the change since the snapshot on or before YYYY-MM-DD
  baseline create <name>   Save the project as it stands (a release) to baselines/<name>.json
  baseline list            Baselines, oldest first
  baseline diff <a> [<b>]  What changed from baseline a to b (or to now), as Markdown
  audit                    Sign-offs and the git history of the artifact files, newest first
      --format <f>         md (default), csv or json
  import-results <file...> Record JUnit XML results in the test-case files (status, run time,
                           run history, test files), as Import Test Results does in VS Code

Options:
  --folder <path>          Artifacts folder (default: .agileagentcanvas-context found from here up)
  --json                   Machine-readable output
  --coverage <file,...>    lcov reports: line coverage per story (cards, matrix, uncovered-story-code)
  --results <file,...>     JUnit XML reports to count for this run (test cases named in a
                           test's name or class name become passed/failed; files are not changed)

Rule severities come from "agileagentcanvas.validation.rules" in .vscode/settings.json.
`;

const DEFAULT_FOLDERS = ['.agileagentcanvas-context', '_bmad-output'];

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const [command = '', ...rest] = argv;
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const [name, inline] = arg.slice(2).split(/=(.*)/s, 2);
    if (inline !== undefined) { flags[name] = inline; continue; }
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--') && name !== 'json') { flags[name] = next; i++; }
    else flags[name] = true;
  }
  return { command, positional, flags };
}

/**
 * JSONC → JSON: drops `//` and `/* *\/` comments and trailing commas, leaving
 * string contents (e.g. glob keys like "**\/node_modules/**") untouched.
 */
export function stripJsonc(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\') { out += text[++i] ?? ''; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    if (ch === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 1; continue; }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

/** The workspace settings in `dir`/.vscode/settings.json, or null if absent or unreadable. */
function readWorkspaceSettings(dir: string): Record<string, unknown> | null {
  const settingsPath = path.join(dir, '.vscode', 'settings.json');
  if (!fs.existsSync(settingsPath)) return null;
  try {
    const parsed: unknown = JSON.parse(stripJsonc(fs.readFileSync(settingsPath, 'utf8')));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null; // unreadable settings: fall back to defaults
  }
}

function configuredOutputFolder(dir: string): string | null {
  const value = readWorkspaceSettings(dir)?.['agileagentcanvas.outputFolder'];
  return typeof value === 'string' && value ? path.resolve(dir, value) : null;
}

/**
 * The workspace the artifacts folder belongs to: the nearest folder at or
 * above it holding .vscode/settings.json or .git (the artifacts folder may be
 * nested, e.g. docs/aac), else the artifacts folder's parent.
 */
export function findWorkspaceRoot(outputFolder: string): string {
  const start = path.dirname(path.resolve(outputFolder));
  for (let dir = start; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.vscode', 'settings.json')) || fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return start;
  }
}

/** Rule severities passed in by the hook launcher (what VS Code resolved), if any. */
function rulesFromEnv(env: NodeJS.ProcessEnv, io: CliIo): unknown {
  const text = env[RULES_ENV];
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    io.stderr(`aac: ignoring ${RULES_ENV}: not valid JSON\n`);
    return undefined;
  }
}

/**
 * The validation config the extension would use: rule severities from the
 * hook launcher (VS Code's user + workspace settings) or else the workspace's
 * .vscode/settings.json, and file checks against the workspace root.
 */
export function applyProjectConfig(
  outputFolder: string, io: CliIo, env: NodeJS.ProcessEnv = process.env,
  readGitHistory: (root: string, depth: number) => readonly CommitInfo[] = readGitHistorySync,
): void {
  const root = findWorkspaceRoot(outputFolder);
  const settings = readWorkspaceSettings(root);
  const raw = rulesFromEnv(env, io) ?? settings?.['agileagentcanvas.validation.rules'];
  const { rules, ignored } = parseRuleSettings(raw, RULE_IDS);
  if (ignored.length) io.stderr(`aac: ignoring agileagentcanvas.validation.rules entries: ${ignored.join(', ')}\n`);
  const gitLinks = settings?.['agileagentcanvas.validation.gitLinks'] !== false;
  const depth = clampDepth(settings?.['agileagentcanvas.validation.gitHistoryDepth']);
  const artifactsDir = path.relative(root, path.resolve(outputFolder)).replace(/\\/g, '/');
  setValidationConfig({ rules, fileExists: fileExistsUnder(root), commits: gitLinks ? readGitHistory(root, depth) : undefined, artifactsDir });
}

/** Find the artifacts folder from `start` upwards, stopping at `stopAt` (inclusive) or the root. */
export function findOutputFolder(start: string, stopAt?: string): string | null {
  let dir = path.resolve(start);
  for (;;) {
    const configured = configuredOutputFolder(dir);
    if (configured && fs.existsSync(configured)) return configured;
    for (const name of DEFAULT_FOLDERS) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir || (stopAt && dir === path.resolve(stopAt))) return null;
    dir = parent;
  }
}

function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => (r[i] ?? '').length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join('  ').trimEnd();
  const plural = rows.length === 1 ? 'row' : 'rows';
  return [line(headers), line(widths.map(w => '-'.repeat(w))), ...rows.map(line), `(${rows.length} ${plural})`].join('\n') + '\n';
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function formatFinding(f: ValidationFinding): string {
  return `${f.severity.padEnd(7)}  ${f.ruleId}  ${f.artifactId}  ${f.message}\n         → ${f.hint}\n`;
}

const FAIL_ON = new Set(['error', 'warning', 'never']);
const FORMATS = new Set(['text', 'json', 'github', 'sarif']);

interface CommandContext {
  /** The artifacts folder that was loaded. */
  folder: string;
  cwd: string;
}

/** Artifact JSON files under the folder (backups and dot-folders skipped), for placing findings on a line. */
function readArtifactFiles(folder: string): FileText[] {
  const out: FileText[] = [];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'backups') walk(p); }
      else if (e.isFile() && e.name.endsWith('.json')) {
        try { out.push({ path: p, text: fs.readFileSync(p, 'utf8') }); } catch { /* unreadable: no line for it */ }
      }
    }
  };
  walk(folder);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Where each finding's artifact is written, relative to the working directory (the repository root in CI). */
function findingPlaces(findings: readonly ValidationFinding[], ctx: CommandContext): (f: ValidationFinding) => FindingPlace | undefined {
  const locations = locateArtifactIds(readArtifactFiles(ctx.folder), findings.map(f => f.artifactId));
  return (f) => placeOf(f, locations, (abs) => path.relative(ctx.cwd, abs));
}

function runValidate(state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext): number {
  const failOn = String(args.flags['fail-on'] ?? 'error');
  if (!FAIL_ON.has(failOn)) { io.stderr(`--fail-on must be error, warning or never\n`); return 2; }
  const format = args.flags.json ? 'json' : String(args.flags.format ?? 'text');
  if (!FORMATS.has(format)) { io.stderr(`--format must be text, json, github or sarif\n`); return 2; }
  const out = runValidateTool(state, {
    severity: typeof args.flags.severity === 'string' ? args.flags.severity : undefined,
    rule: typeof args.flags.rule === 'string' ? args.flags.rule : undefined,
    // Annotations and SARIF must be complete: a partial list would close real alerts.
    limit: format === 'github' || format === 'sarif' ? Number.MAX_SAFE_INTEGER : 500,
  });
  // A file that isn't valid JSON is skipped by the loader: say so, or a broken artifact passes as clean.
  const unreadable = unreadableFiles(ctx);
  const unreadableFindings = unreadable.map(u => ({
    ruleId: 'unreadable-file', severity: 'error', artifactId: u.file, artifactType: 'requirement',
    message: `Not valid JSON, so nothing in it is checked: ${u.message}`, hint: 'Fix the JSON (or restore the file from git).',
  }) as unknown as ValidationFinding);
  const place = (places: (f: ValidationFinding) => FindingPlace | undefined) => (f: ValidationFinding) =>
    ((f.ruleId as string) === 'unreadable-file' ? { file: f.artifactId, line: 1 } : places(f));
  const all = [...unreadableFindings, ...out.findings];
  if (format === 'json') io.stdout(JSON.stringify({ ...out, ...(unreadable.length ? { unreadable } : {}) }, null, 2) + '\n');
  else if (format === 'github') io.stdout(toGithubAnnotations(all, place(findingPlaces(out.findings, ctx))));
  else if (format === 'sarif') io.stdout(toSarif(all, place(findingPlaces(out.findings, ctx))));
  else {
    io.stdout(`aac validate — ${plural(out.artifactCount, 'artifact')} · ${plural(out.counts.error + unreadable.length, 'error')} · ${plural(out.counts.warning, 'warning')}\n`);
    if (out.clean && !unreadable.length) io.stdout('clean\n');
    else io.stdout('\n' + all.map(formatFinding).join('\n'));
    if (out.truncated) io.stdout('… more findings not shown; use --rule or --severity to narrow\n');
  }
  const errors = out.counts.error + unreadable.length;
  const failed = (failOn === 'error' && errors > 0)
    || (failOn === 'warning' && errors + out.counts.warning > 0);
  return failed ? 1 : 0;
}

/** Artifact files that are not valid JSON (the board's own state files aside), relative to the working directory. */
function unreadableFiles(ctx: CommandContext): Array<{ file: string; message: string }> {
  return readArtifactFiles(ctx.folder).flatMap(f => {
    if (isBoardStateFile(f.path)) return [];
    try { JSON.parse(f.text.replace(/^\uFEFF/, '')); return []; }
    catch (err) { return [{ file: path.relative(ctx.cwd, f.path).replace(/\\/g, '/'), message: err instanceof Error ? err.message : String(err) }]; }
  });
}

function runQuery(state: BmadArtifacts, args: ParsedArgs, io: CliIo): number {
  const role = typeof args.flags.role === 'string' ? args.flags.role : undefined;
  const out = runQueryTool(state, { name: args.positional[0], role });
  if (!out.ok) { io.stderr(out.message + '\n'); return 2; }
  if (args.flags.json) io.stdout(JSON.stringify(out, null, 2) + '\n');
  else if (out.name === 'next-up') io.stdout(table(['rank', 'role', 'gap', 'id', 'title'], out.rows.map(r => [String(r.rank), r.role, r.gap, r.id, r.title])));
  else io.stdout(table(['id', 'title', 'status', 'verification'], out.rows.map(r => [r.id, r.title, r.status || '-', r.verificationMethod || '-'])));
  return 0;
}

function runTrace(state: BmadArtifacts, args: ParsedArgs, io: CliIo): number {
  const out = runTraceTool(state, { id: args.positional[0] });
  if (!out.ok) { io.stderr(out.message + '\n'); return out.reason === 'missing_id' ? 2 : 1; }
  if (args.flags.json) io.stdout(JSON.stringify(out, null, 2) + '\n');
  else io.stdout(table(['direction', 'id', 'type', 'status', 'title'], out.rows.map(r => [r.direction, r.id, r.type, r.status || '-', r.title])));
  return 0;
}

/** Coverage numbers; --record adds today's to the history, --compare <date> shows the change since then. */
function runCoverage(state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext): number {
  const now = coverageOf(buildMatrix(buildProjectIndex(state), getValidationConfig()));
  const file = path.join(ctx.folder, COVERAGE_HISTORY_FILE);
  const history = readCoverageHistory(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined);
  const since = typeof args.flags.compare === 'string' ? args.flags.compare : undefined;
  if (since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(since)) { io.stderr('--compare takes a date: YYYY-MM-DD\n'); return 2; }
  const then = since ? entryOn(history, since) : undefined;
  if (args.flags.record) fs.writeFileSync(file, historyText(recordCoverage(history, now, new Date().toISOString().slice(0, 10))), 'utf8');
  if (args.flags.json) {
    io.stdout(JSON.stringify({ ...now, ...(then ? { compare: then } : {}) }, null, 2) + '\n');
    return 0;
  }
  io.stdout(describeCoverage(now) + '\n');
  if (since) io.stdout((then ? describeChange(then, now) : `No coverage recorded on or before ${since}.`) + '\n');
  return 0;
}

/** aac baseline create <name> | list | diff <a> [<b>] — releases as files in <artifacts>/baselines/. */
function runBaseline(state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext): number {
  const [action, a, b] = args.positional;
  const dir = path.join(ctx.folder, BASELINE_DIR);
  const read = (name: string) => {
    const file = path.join(dir, `${name}.json`);
    return BASELINE_NAME.test(name) && fs.existsSync(file) ? readBaseline(fs.readFileSync(file, 'utf8')) : null;
  };
  const now = (name = 'now') => takeBaseline(buildProjectIndex(state), name, new Date(), getValidationConfig());
  if (action === 'create') {
    if (!a || !BASELINE_NAME.test(a)) { io.stderr('Name the baseline: aac baseline create v1.2 (letters, digits, . - _)\n'); return 2; }
    fs.mkdirSync(dir, { recursive: true });
    const baseline = now(a);
    fs.writeFileSync(path.join(dir, `${a}.json`), JSON.stringify(baseline, null, 2) + '\n', 'utf8');
    io.stdout(`Baseline ${a} saved: ${Object.keys(baseline.snapshot.requirements).length} requirements, ${Object.keys(baseline.snapshot.tests).length} test cases\n`);
    return 0;
  }
  if (action === 'list') {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)) : [];
    const rows = names.map(n => read(n)).filter((x): x is NonNullable<typeof x> => !!x)
      .sort((x, y) => x.metadata.createdAt.localeCompare(y.metadata.createdAt));
    io.stdout(rows.length ? rows.map(r => `${r.metadata.name}  ${r.metadata.createdAt.slice(0, 10)}`).join('\n') + '\n' : 'No baselines yet.\n');
    return 0;
  }
  if (action === 'diff') {
    const from = a ? read(a) : null;
    if (!from) { io.stderr(`No baseline ${a ?? ''}: aac baseline diff <name> [<other>]\n`); return 2; }
    const to = b ? read(b) : now();
    if (!to) { io.stderr(`No baseline ${b}\n`); return 2; }
    io.stdout(diffMarkdown(diffBaselines(from.snapshot, to.snapshot), a!, b ?? 'now'));
    return 0;
  }
  io.stderr('aac baseline create <name> | list | diff <name> [<other>]\n');
  return 2;
}

/** Sign-offs and the git history of the artifact files, newest first. */
function runAudit(state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext): number {
  const format = String(args.flags.format ?? 'md');
  if (!['md', 'csv', 'json'].includes(format)) { io.stderr('--format must be md, csv or json\n'); return 2; }
  const root = findWorkspaceRoot(ctx.folder);
  const rows = sortAudit([...signOffRows(buildProjectIndex(state)), ...readArtifactGitLog(root, path.relative(root, ctx.folder) || '.')]);
  io.stdout(format === 'json' ? JSON.stringify(rows, null, 2) + '\n' : format === 'csv' ? auditCsv(rows) : auditMarkdown(rows));
  return 0;
}

/** Record a run in the artifact files: what Import Test Results does in VS Code, for CI. */
function runImportResults(state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext): number {
  if (!args.positional.length) { io.stderr('Name the JUnit XML reports: aac import-results reports/junit.xml\n'); return 2; }
  const results = readReports(args.positional, ctx.cwd, io);
  if (!results) return 2;
  const { statuses, unmatched, files } = matchResults(state.testCases ?? [], results);
  const index = buildProjectIndex(state);
  const patch = patchTestCaseFiles(readArtifactFiles(ctx.folder), statuses, files, new Date().toISOString(), findWorkspaceRoot(ctx.folder),
    tc => passHashes(index, tc));
  for (const f of patch.files) {
    // Write beside the file, then rename: a crash never leaves a half-written artifact.
    const tmp = `${f.path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, f.text, 'utf8');
    fs.renameSync(tmp, f.path);
  }
  for (const s of patch.skipped) io.stderr(`aac: skipped ${path.relative(ctx.cwd, s)}: not valid JSON\n`);
  const passed = [...statuses.values()].filter(s => s === 'passed').length;
  io.stdout(`${results.length} test results → ${patch.updated.length} test cases updated (${passed} passed, ${statuses.size - passed} failed)`
    + `${unmatched ? `; ${unmatched} named no test case` : ''}; ${patch.files.length} file${patch.files.length === 1 ? '' : 's'} written\n`);
  return 0;
}

function runMatrix(state: BmadArtifacts, args: ParsedArgs, io: CliIo): number {
  const format = args.flags.json ? 'json' : String(args.flags.format ?? 'md');
  if (!['md', 'csv', 'json'].includes(format)) { io.stderr('--format must be md, csv or json\n'); return 2; }
  const rows = buildMatrix(buildProjectIndex(state), getValidationConfig());
  io.stdout(format === 'json' ? JSON.stringify(rows, null, 2) + '\n' : format === 'csv' ? matrixToCsv(rows) : matrixToMarkdown(rows));
  return 0;
}

const COMMANDS: Record<string, (state: BmadArtifacts, args: ParsedArgs, io: CliIo, ctx: CommandContext) => number> = {
  validate: runValidate,
  query: runQuery,
  trace: runTrace,
  matrix: runMatrix,
  'import-results': runImportResults,
  coverage: runCoverage,
  audit: runAudit,
  baseline: runBaseline,
};

export async function runCli(argv: readonly string[], io: CliIo, load: ProjectLoader, cwd: string = process.cwd()): Promise<number> {
  const args = parseArgs(argv);
  const command = Object.prototype.hasOwnProperty.call(COMMANDS, args.command) ? COMMANDS[args.command] : undefined;
  if (!command || args.flags.help) {
    (command ? io.stdout : io.stderr)(USAGE);
    return command ? 0 : 2;
  }
  const folder = typeof args.flags.folder === 'string' ? path.resolve(cwd, args.flags.folder) : findOutputFolder(cwd);
  if (!folder) {
    io.stderr('No artifacts folder found (.agileagentcanvas-context). Run from the project or pass --folder.\n');
    return 2;
  }
  let state: BmadArtifacts;
  try {
    state = await load(folder);
  } catch (err) {
    io.stderr(`Could not load artifacts from ${folder}: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  applyProjectConfig(folder, io);
  if (typeof args.flags.coverage === 'string') {
    const lineCoverage = readCoverageFiles(args.flags.coverage, cwd, io, findWorkspaceRoot(folder));
    if (!lineCoverage) return 2;
    setValidationConfig({ ...getValidationConfig(), lineCoverage });
  }
  if (typeof args.flags.results === 'string') {
    const withRun = applyResultFiles(state, args.flags.results, cwd, io, findWorkspaceRoot(folder));
    if (!withRun) return 2;
    state = withRun;
  }
  return command(state, args, io, { folder, cwd });
}

/** Line coverage from lcov reports (comma-separated), or null (after saying which) when one can't be read. */
function readCoverageFiles(list: string, cwd: string, io: CliIo, root: string): LineCoverageMap | null {
  const maps: LineCoverageMap[] = [];
  for (const file of list.split(',').map(f => f.trim()).filter(Boolean)) {
    try {
      maps.push(parseLcov(fs.readFileSync(path.resolve(cwd, file), 'utf8'), root));
    } catch (err) {
      io.stderr(`aac: could not read coverage report ${file}: ${err instanceof Error ? err.message : String(err)}\n`);
      return null;
    }
  }
  return mergeCoverage(maps);
}

/** Every result in the JUnit reports, or null (after saying which) when one can't be read. */
function readReports(list: readonly string[], cwd: string, io: CliIo): TestRunResult[] | null {
  const results: TestRunResult[] = [];
  for (const file of list) {
    try {
      results.push(...parseJUnit(fs.readFileSync(path.resolve(cwd, file), 'utf8')));
    } catch (err) {
      io.stderr(`aac: could not read test results ${file}: ${err instanceof Error ? err.message : String(err)}\n`);
      return null;
    }
  }
  return results;
}

/** The project with JUnit results counted (in memory only), or null when a report can't be read. */
export function applyResultFiles(state: BmadArtifacts, list: string, cwd: string, io: CliIo, root: string = cwd): BmadArtifacts | null {
  const results = readReports(list.split(',').map(f => f.trim()).filter(Boolean), cwd, io);
  if (!results) return null;
  const { statuses, unmatched, files } = matchResults(state.testCases ?? [], results);
  io.stderr(`aac: ${results.length} test results → ${statuses.size} test cases updated for this run${unmatched ? `, ${unmatched} named no test case` : ''}\n`);
  return withResults(state, statuses, files, new Date().toISOString(), root);
}
