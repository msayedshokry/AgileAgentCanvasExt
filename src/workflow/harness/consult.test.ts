// ─── Unit tests: who a question goes to, and what the teammate is told ───────

import { describe, it, expect } from 'vitest';
import { askAboutOf, askedNote, buildConsultPrompt, consultFollowUp, consultReply, earlierAnswer, parseConsultAnswer, resolveConsultTarget, teamHints } from './consult';
import type { AgentTeam, TeamAgent } from './agent-team';

const dev: TeamAgent = { id: 'dev', name: 'Dev', harness: 'claude', role: 'Implements stories' };
const architect: TeamAgent = { id: 'architect', name: 'Architect', harness: 'codex', role: 'Owns the design', askAbout: 'data model, API contracts' };
const lead: TeamAgent = { id: 'chief', name: 'Chief', harness: 'claude', lead: true };
const pat: TeamAgent = { id: 'pat', name: 'Pat', harness: '', kind: 'person', role: 'Product owner' };
const team = (...agents: TeamAgent[]): AgentTeam => ({ agents, assignments: {} });

describe('resolveConsultTarget', () => {
  it('sends a question to the named agent, by id or by name', () => {
    expect(resolveConsultTarget(team(dev, architect), 'architect', 'dev')).toEqual({ kind: 'agent', agent: architect });
    expect(resolveConsultTarget(team(dev, architect), 'ARCHITECT', 'dev')).toEqual({ kind: 'agent', agent: architect });
  });

  it('sends a question with no "to", or for the user, to the user', () => {
    expect(resolveConsultTarget(team(dev, architect), undefined, 'dev')).toEqual({ kind: 'user' });
    expect(resolveConsultTarget(team(dev, architect), 'user', 'dev')).toEqual({ kind: 'user' });
  });

  it('sends a question for a person to the user, for that person', () => {
    expect(resolveConsultTarget(team(dev, pat), 'pat', 'dev')).toEqual({ kind: 'user', person: pat });
  });

  it('sends "lead", an unknown name, or the asker itself to the lead', () => {
    expect(resolveConsultTarget(team(dev, lead), 'lead', 'dev')).toEqual({ kind: 'agent', agent: lead });
    expect(resolveConsultTarget(team(dev, lead), 'designer', 'dev')).toMatchObject({ kind: 'agent', agent: lead, note: expect.stringContaining('"designer" is not on the team') });
    expect(resolveConsultTarget(team(dev, lead), 'dev', 'dev')).toMatchObject({ kind: 'agent', agent: lead, note: expect.stringContaining('cannot ask itself') });
  });

  it('falls back to the user when there is no lead, or the lead is the one asking', () => {
    expect(resolveConsultTarget(team(dev), 'designer', 'dev')).toMatchObject({ kind: 'user', note: expect.stringContaining('asking you') });
    expect(resolveConsultTarget(team(dev, lead), 'nobody', 'chief')).toMatchObject({ kind: 'user' });
  });
});

describe('askAboutOf', () => {
  it('uses what the user wrote, else the role, the first instruction and the skills', () => {
    expect(askAboutOf(architect)).toBe('data model, API contracts');
    expect(askAboutOf({ ...dev, instructions: 'Write tests first. Keep diffs small.', skills: ['aac-dev'] }))
      .toBe('Implements stories; Write tests first.; skills: aac-dev');
    expect(askAboutOf({ id: 'x', name: 'X', harness: 'claude' })).toBe('');
  });
});

describe('teamHints', () => {
  it('names who is assigned to or left notes on the card, and whose stories changed its files', () => {
    const t: AgentTeam = { agents: [dev, architect, lead], assignments: { 'S-1': 'dev', 'S-0': 'architect' } };
    const hints = teamHints({
      cardId: 'S-1', team: t,
      notes: [{ author: 'Chief', text: 'Planned', at: '2026-12-01 10:00' }],
      cardFiles: ['src\\db\\schema.ts', 'README.md'],
      stories: [{ id: 'S-0', filesModified: ['./src/db/schema.ts'] }, { id: 'S-1', filesModified: ['README.md'] }],
    });
    expect(Object.fromEntries(hints)).toEqual({
      dev: ['assigned to this card'],
      chief: ['worked on this card'],
      architect: ['changed src/db/schema.ts (S-0)'],
    });
  });
});

describe('buildConsultPrompt', () => {
  it('gives the teammate its role and instructions, the card, the question and who else to point to', () => {
    const prompt = buildConsultPrompt({
      agent: { ...architect, instructions: 'Prefer Postgres.' }, from: 'Dev',
      card: { id: 'S-1', title: 'Login', userStory: 'As a user, I log in', acceptance: ['Wrong password shows an error'] },
      notes: [{ author: 'Dev', text: 'Started on the form', at: '2026-12-01 10:00' }],
      memory: ['Use pnpm'], question: 'Which table holds sessions?', context: 'Searched src/db', roster: [dev, architect, pat],
    });
    for (const part of ['**Architect**', 'Your role: Owns the design', 'Prefer Postgres.', 'S-1: Login', 'Wrong password shows an error',
      'Started on the form', 'Use pnpm', 'Searched src/db', 'Which table holds sessions?', 'Do not change, create or delete any file', '`dev` (Dev: Implements stories)']) {
      expect(prompt).toContain(part);
    }
    expect(prompt).not.toContain('`pat`');
  });
});

describe('parseConsultAnswer', () => {
  it('reads an answer, a redirect and a "needs the user", in JSON or fenced JSON', () => {
    expect(parseConsultAnswer('{"answer": "The sessions table"}')).toEqual({ kind: 'answer', text: 'The sessions table' });
    expect(parseConsultAnswer('```json\n{"redirect": "dba", "why": "schema"}\n```')).toEqual({ kind: 'redirect', to: 'dba', why: 'schema' });
    expect(parseConsultAnswer('{"needsUser": "Pick 8 or 12"}')).toEqual({ kind: 'needsUser', why: 'Pick 8 or 12' });
  });

  it('takes plain text as the answer, and nothing as nothing', () => {
    expect(parseConsultAnswer('Use the sessions table.')).toEqual({ kind: 'answer', text: 'Use the sessions table.' });
    expect(parseConsultAnswer('  ')).toBeUndefined();
  });
});

describe('what the asking agent is told', () => {
  it('quotes the answer, or says where to go next', () => {
    expect(consultReply('Architect', { kind: 'answer', text: 'Sessions' })).toBe('Architect answered:\nSessions');
    expect(consultReply('Architect', { kind: 'redirect', to: 'dba' })).toContain('ask `dba` instead');
    expect(consultFollowUp([{ question: 'Which table?', reply: 'Architect answered:\nSessions' }]))
      .toBe('You asked:\n- Which table?\n\nArchitect answered:\nSessions');
  });
});

describe('earlierAnswer', () => {
  const at = '2026-12-01 10:00';
  it('finds the teammate\'s answer to the same question asked earlier on the card', () => {
    const notes = [
      { author: 'Dev', text: askedNote('Architect', 'Which  table holds sessions?'), at },
      { author: 'Board', text: 'Undid Architect\'s changes to a.ts', at },
      { author: 'Architect', text: 'The sessions table', at },
    ];
    expect(earlierAnswer(notes, 'Architect', 'which table holds sessions?')).toBe('The sessions table');
    expect(earlierAnswer(notes, 'Architect', 'Which index?')).toBeUndefined();
    expect(earlierAnswer(notes, 'Designer', 'Which table holds sessions?')).toBeUndefined();
  });

  it('finds nothing while the first answer has not come yet, and reads a routed question too', () => {
    expect(earlierAnswer([{ author: 'Dev', text: askedNote('Chief', 'Scope?'), at }], 'Chief', 'Scope?')).toBeUndefined();
    const routed = [{ author: 'Dev', text: askedNote('Chief', 'Scope?', '"x" is not on the team; asking the lead, Chief'), at }, { author: 'Chief', text: 'In scope', at }];
    expect(earlierAnswer(routed, 'Chief', 'Scope?')).toBe('In scope');
  });
});
