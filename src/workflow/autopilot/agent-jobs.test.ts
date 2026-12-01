// ─── Unit tests: an agent's own job, and the events that start it ───────────

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { jobIdFor, readAgentJobs, writeAgentJob } from './agent-jobs';
import { AUTOPILOTS_FILE, TRIGGER_EVENTS, cardEvents, cardSnapshots, parseAutopilotConfig, triggeredAutopilots } from './autopilot-config';

let dir = '';
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aac-jobs-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const keeper = { events: ['card.created', 'card.moved'] as const, schedule: '', task: 'Append one line to docs/activity-log.md.', enabled: true };

describe('writeAgentJob / readAgentJobs', () => {
  it('saves the job as an autopilot run by the agent, next to the other autopilots, and reads it back', () => {
    fs.writeFileSync(path.join(dir, AUTOPILOTS_FILE), JSON.stringify({ autopilots: [{ id: 'weekly', schedule: '0 9 * * 1', runbook: 'x' }] }));
    expect(writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, events: [...keeper.events] })).toBeUndefined();
    const file = JSON.parse(fs.readFileSync(path.join(dir, AUTOPILOTS_FILE), 'utf8'));
    expect(file.autopilots.map((a: { id: string }) => a.id)).toEqual(['weekly', 'agent-scribe']);
    expect(file.autopilots[1]).toMatchObject({ agent: 'scribe', name: 'Scribe: on its own', on: { event: ['card.created', 'card.moved'] } });
    expect(readAgentJobs(dir).scribe).toEqual({ events: ['card.created', 'card.moved'], schedule: '', task: keeper.task, enabled: true });
    // What the scheduler reads: valid, and started by those events.
    const parsed = parseAutopilotConfig(fs.readFileSync(path.join(dir, AUTOPILOTS_FILE), 'utf8'));
    expect(parsed.errors).toEqual([]);
    expect(triggeredAutopilots(parsed.autopilots, { event: 'card.moved', cardId: 'S-1' }).map(a => a.id)).toEqual(['agent-scribe']);
  });

  it('writes every event as "*" and reads it back as all of them', () => {
    writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, events: [...TRIGGER_EVENTS] });
    expect(JSON.parse(fs.readFileSync(path.join(dir, AUTOPILOTS_FILE), 'utf8')).autopilots[0].on).toEqual({ event: '*' });
    expect(readAgentJobs(dir).scribe.events).toEqual([...TRIGGER_EVENTS]);
  });

  it('says what is missing instead of saving a job that would never run', () => {
    expect(writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, events: [] })).toMatch(/Pick at least one event/);
    expect(writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, task: ' ' })).toMatch(/Say what the agent does/);
    expect(writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, schedule: 'every day' })).toMatch(/schedule/);
    expect(fs.existsSync(path.join(dir, AUTOPILOTS_FILE))).toBe(false);
  });

  it('removes the job, keeping the other autopilots', () => {
    fs.writeFileSync(path.join(dir, AUTOPILOTS_FILE), JSON.stringify({ autopilots: [{ id: 'weekly', schedule: '0 9 * * 1', runbook: 'x' }] }));
    writeAgentJob(dir, 'scribe', 'Scribe', { ...keeper, events: [...keeper.events] });
    writeAgentJob(dir, 'scribe', 'Scribe', undefined);
    expect(JSON.parse(fs.readFileSync(path.join(dir, AUTOPILOTS_FILE), 'utf8')).autopilots.map((a: { id: string }) => a.id)).toEqual(['weekly']);
    expect(readAgentJobs(dir)).toEqual({});
  });

  it('keeps job ids within the autopilot id rules', () => {
    expect(jobIdFor('Very Long Agent Name With Spaces And More Words')).toMatch(/^[a-z0-9][a-z0-9-]{0,40}$/);
  });
});

describe('autopilot triggers', () => {
  it('take one event, a list, or "*"; and name the agent that runs them', () => {
    const { autopilots, errors } = parseAutopilotConfig(JSON.stringify({ autopilots: [
      { id: 'one', on: { event: 'card.done' }, runbook: 'x' },
      { id: 'list', on: { event: ['card.created', 'card.started'] }, runbook: 'x', agent: 'Scribe' },
      { id: 'all', on: { event: '*' }, runbook: 'x' },
      { id: 'bad', on: { event: ['card.exploded'] }, runbook: 'x' },
    ] }));
    expect(errors).toEqual([expect.stringMatching(/^bad: "on.event" must be one of/)]);
    expect(autopilots.find(a => a.id === 'list')).toMatchObject({ agent: 'Scribe', on: { events: ['card.created', 'card.started'] } });
    expect(triggeredAutopilots(autopilots, { event: 'card.started' }).map(a => a.id)).toEqual(['list', 'all']);
  });
});

describe('cardEvents', () => {
  const state = (status: string, extra: Array<{ id: string; status: string }> = []) => ({
    epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', stories: [{ id: 'S-1', title: 'Login', status }, ...extra.map(s => ({ ...s, title: s.id }))] }],
  });

  it('reports a new card, a card that changed column, and work starting on it', () => {
    const before = cardSnapshots(state('ready-for-dev'));
    const after = cardSnapshots(state('in-progress', [{ id: 'S-2', status: 'backlog' }]));
    expect(cardEvents(before, after)).toEqual([
      { event: 'card.moved', cardId: 'S-1', title: 'Login', epicId: 'EPIC-1', detail: 'ready-for-dev → in-progress' },
      { event: 'card.started', cardId: 'S-1', title: 'Login', epicId: 'EPIC-1' },
      { event: 'card.created', cardId: 'S-2', title: 'S-2', epicId: 'EPIC-1', detail: 'New card in backlog' },
    ]);
  });

  it('reports nothing when nothing changed column', () => {
    expect(cardEvents(cardSnapshots(state('review')), cardSnapshots(state('review')))).toEqual([]);
  });
});
