// Artifacts the chat's agent writes: no "reload?" banner, a reload at the end, and a schema check.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { schemaValidator } from '../state/schema-validator';
import { markOwnWrite } from '../state/own-writes';
import { beginAgentEdits, beginCardEdits, cardProblemMessage, changedSince, checkArtifacts, endCardEdits, isAgentEditing, repairArtifacts, reportLines, setAgentEditReloader, snapshotArtifacts } from './agent-edits';

const bmad = path.resolve(__dirname, '..', '..', 'resources', '_aac');
let out = '';
const write = (rel: string, data: unknown) => {
  const file = path.join(out, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
};
/** A story whose status no repair can map to a schema value: it stays a problem. */
const unfixableStory = (note: string) => ({ metadata: { schemaVersion: '1.0.0', artifactType: 'story', timestamps: { created: '2026-11-29T10:00:00Z' } }, content: { id: 'S-1.1', epicId: 'EPIC-1', title: note, status: 'someday' } });
const validVision = { metadata: { schemaVersion: '1.0.0', artifactType: 'vision', timestamps: { created: '2026-11-29T10:00:00Z' } }, content: { productName: 'TaskFlow', vision: { statement: 'Remote teams ship without waiting on each other.' } } };

beforeAll(() => schemaValidator.init(bmad));
beforeEach(() => { out = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-edits-')); });
afterEach(() => fs.rmSync(out, { recursive: true, force: true }));

describe("artifacts the chat's agent writes", () => {
  it("finds new and changed artifact files, leaving the board's own state out", async () => {
    write('vision.json', validVision);
    write('agent-team.json', {});
    const before = snapshotArtifacts(out);
    await new Promise((r) => setTimeout(r, 20));
    write('vision.json', { ...validVision, content: { ...validVision.content, productName: 'TaskFlow Pro' } });
    write('planning/prd.json', {});
    write('_terminal-output/skills/x/aac-manifest.json', {});
    write('agent-team.json', { agents: [] });
    expect(changedSince(before, snapshotArtifacts(out)).map((f) => path.relative(out, f).replace(/\\/g, '/'))).toEqual(['planning/prd.json', 'vision.json']);
  });

  it('checks each file against the schema its metadata names, and reports broken JSON', () => {
    const ok = write('vision.json', validVision);
    const bad = write('planning/prd.json', { metadata: { schemaVersion: '1.0.0', artifactType: 'prd' }, content: {} });
    const broken = write('epics.json', '{ "content": ');
    const untyped = write('notes.json', { hello: 'world' });
    const problems = checkArtifacts([ok, bad, broken, untyped]);
    expect(problems.map((p) => path.basename(p.file))).toEqual(['prd.json', 'epics.json']);
    expect(problems[0].problems.join(' ')).toMatch(/timestamps/);
    expect(problems[1].problems[0]).toMatch(/^not valid JSON/);
  });

  it('says what it checked, or what does not match', () => {
    const files = [path.join(out, 'vision.json'), path.join(out, 'planning', 'prd.json')];
    expect(reportLines(files, [], out)).toContain('Checked 2 changed artifact files against their schemas: no problems');
    const text = reportLines(files, [{ file: files[1], problems: ["should have required property 'timestamps'"] }], out);
    expect(text).toContain('1 changed artifact file does not match its schema');
    expect(text).toContain('`planning/prd.json`');
    expect(reportLines([], [], out)).toBe('');
  });

  it('keeps the banner away during the turn and a moment after, and reloads the canvas once if anything changed', async () => {
    const reload = vi.fn(async () => undefined);
    setAgentEditReloader(reload);
    write('vision.json', validVision);
    const end = beginAgentEdits(out);
    expect(isAgentEditing()).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    write('vision.json', { ...validVision, content: { ...validVision.content, productName: 'Changed' } });
    expect(await end()).toContain('Checked 1 changed artifact file against its schema: no problems. The canvas has reloaded it.');
    expect(await end()).toBe('');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(isAgentEditing()).toBe(true);
    expect(isAgentEditing(Date.now() + 3_000)).toBe(false);
  });

  it("a card's run: one window per card, closed once, with a one-line warning for a bad artifact", async () => {
    const reload = vi.fn(async () => undefined);
    setAgentEditReloader(reload);
    write('epics/epic-1/stories/S-1.1.json', unfixableStory('before'));
    beginCardEdits('S-1.2', out);
    beginCardEdits('S-1.2', out); // a second start for the same card opens nothing new
    await new Promise((r) => setTimeout(r, 20));
    write('epics/epic-1/stories/S-1.1.json', unfixableStory('after'));
    const result = await endCardEdits('S-1.2');
    expect(result?.changed.map((f) => path.basename(f))).toEqual(['S-1.1.json']);
    expect(cardProblemMessage('S-1.2', result!, out)).toMatch(/^S-1\.2: the agent left epics\/epic-1\/stories\/S-1\.1\.json not matching its schema: /);
    expect(await endCardEdits('S-1.2')).toBeUndefined();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(cardProblemMessage('S-1.2', { changed: [], problems: [] }, out)).toBeUndefined();
  });

  it("leaves out the board's own saves of the card: they are not the agent's edits", async () => {
    const reload = vi.fn(async () => undefined);
    setAgentEditReloader(reload);
    beginCardEdits('S-1.3', out);
    await new Promise((r) => setTimeout(r, 20));
    markOwnWrite(write('epics/epic-1/stories/S-1.3.json', validVision));
    expect(await endCardEdits('S-1.3')).toMatchObject({ changed: [], problems: [] });
    expect(reload).not.toHaveBeenCalled();
  });

  it("checks a worktree run's artifacts without reloading the canvas or holding back its banner", async () => {
    const reload = vi.fn(async () => undefined);
    setAgentEditReloader(reload);
    beginCardEdits('S-9', out, { checkOnly: true });
    expect(isAgentEditing(Date.now() + 3_000)).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    write('epics/epic-1/stories/S-1.1.json', unfixableStory('worktree'));
    const result = await endCardEdits('S-9');
    expect(result?.problems.map((p) => path.basename(p.file))).toEqual(['S-1.1.json']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('repairs a changed artifact to its schema before the canvas reloads it, and says so', async () => {
    let onDiskAtReload: unknown;
    setAgentEditReloader(async () => { onDiskAtReload = JSON.parse(fs.readFileSync(path.join(out, 'planning', 'prd.json'), 'utf-8')); });
    const end = beginAgentEdits(out);
    await new Promise((r) => setTimeout(r, 20));
    // An agent wrote the PRD without timestamps and with an off-schema priority.
    write('planning/prd.json', {
      metadata: { schemaVersion: '1.0.0', artifactType: 'prd' },
      content: { requirements: { functional: [{ id: 'FR-1', title: 'Login', description: 'Users log in', priority: 'high' }] } },
    });
    const text = await end();
    const saved = JSON.parse(fs.readFileSync(path.join(out, 'planning', 'prd.json'), 'utf-8'));
    expect(schemaValidator.validate('prd', saved).errors).toEqual([]);
    expect(saved.content.requirements.functional[0]).toMatchObject({ id: 'FR-1', title: 'Login', priority: 'must-have' });
    expect(onDiskAtReload).toEqual(saved);
    expect(text).toContain('no problems');
    expect(text).toContain('Repaired to match its schema: `planning/prd.json`');
  });

  it('leaves a file that names no artifact type as the agent wrote it', () => {
    const notes = write('notes.json', { hello: 'world' });
    expect(repairArtifacts([notes])).toEqual([]);
    expect(JSON.parse(fs.readFileSync(notes, 'utf-8'))).toEqual({ hello: 'world' });
  });

  it('neither reloads nor reports when the turn changed nothing', async () => {
    const reload = vi.fn(async () => undefined);
    setAgentEditReloader(reload);
    write('vision.json', validVision);
    expect(await beginAgentEdits(out)()).toBe('');
    expect(reload).not.toHaveBeenCalled();
  });
});
