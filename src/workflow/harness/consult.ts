// ─── Consults: an agent asks a teammate ──────────────────────────────────────
// An agent's question (board_ask, or a verdict question) can name a teammate
// with `to`. The teammate answers once, on its own CLI with its own role and
// instructions, reading the card's code; it gets no board tools, so it cannot
// ask anyone in turn. A question for nobody in particular goes to the lead,
// then to the user, so the asking agent always gets an answer from someone.
// Who to ask, the teammate's prompt and how its answer is read live here. Pure.

import { findAgent, isPerson, leadAgent, type AgentTeam, type TeamAgent } from './agent-team';
import type { AgentNote } from './agent-brief';

/** Run history id of a consult (recorded against the card, under the teammate's name). */
export const CONSULT_WORKFLOW = 'consult';
/** Consults one run may make; the next question goes to the user. */
export const MAX_CONSULTS_PER_RUN = 3;
/** How long a teammate may take to answer. */
export const CONSULT_TIMEOUT_MS = 5 * 60_000;
export const MAX_CONSULT_CONTEXT_CHARS = 4000;
const MAX_ANSWER_CHARS = 8000;
const MAX_NOTES = 8;
const USER_WORDS = new Set(['user', 'you', 'me', 'human', 'the user', 'person']);

export type ConsultTarget =
  | { readonly kind: 'agent'; readonly agent: TeamAgent; readonly note?: string }
  /** The user answers in the Inbox; `person` is the teammate the question was for. */
  | { readonly kind: 'user'; readonly person?: TeamAgent; readonly note?: string };

/**
 * Who answers a question addressed `to` someone. No `to` (or "user"): the
 * user. A person on the team: the user's Inbox, for them. An agent: that
 * agent. Anyone else (unknown, or the asker itself): the lead, then the user.
 */
export function resolveConsultTarget(team: AgentTeam, to: string | undefined, askerId: string | undefined): ConsultTarget {
  const want = to?.trim() ?? '';
  if (!want || USER_WORDS.has(want.toLowerCase())) return { kind: 'user' };
  const lead = leadAgent(team);
  const found = want.toLowerCase() === 'lead' ? lead : findAgent(team, want);
  if (found && isPerson(found)) return { kind: 'user', person: found };
  if (found && found.id !== askerId) return { kind: 'agent', agent: found };
  const why = found ? 'an agent cannot ask itself' : `"${want}" is not on the team`;
  if (lead && lead.id !== askerId) return { kind: 'agent', agent: lead, note: `${why}; asking the lead, ${lead.name}` };
  return { kind: 'user', note: `${why}; asking you` };
}

/** What a teammate can be asked about: what the user wrote, else its role, instructions and skills. */
export function askAboutOf(agent: TeamAgent): string {
  if (agent.askAbout) return agent.askAbout;
  const firstSentence = agent.instructions?.split(/(?<=[.!?])\s|\n/)[0]?.trim().slice(0, 120);
  const parts = [
    agent.role,
    firstSentence && firstSentence !== agent.role ? firstSentence : undefined,
    agent.skills?.length ? `skills: ${agent.skills.join(', ')}` : undefined,
  ].filter((p): p is string => !!p);
  return parts.join('; ');
}

export interface HintStory {
  readonly id: string;
  readonly filesModified?: readonly string[];
}

export interface HintInput {
  readonly cardId: string;
  readonly team: AgentTeam;
  /** Notes on this card (who worked on it). */
  readonly notes: readonly AgentNote[];
  /** Files this card's work touches. */
  readonly cardFiles: readonly string[];
  /** Every other story in the project, with the files its work changed. */
  readonly stories: readonly HintStory[];
}

const MAX_HINTS_PER_AGENT = 2;

/**
 * Why a teammate may know about this card, by agent id: it worked on the card
 * (left notes, or is assigned), or its stories changed files this card touches.
 */
export function teamHints({ cardId, team, notes, cardFiles, stories }: HintInput): Map<string, string[]> {
  const hints = new Map<string, string[]>();
  const add = (agentId: string, hint: string) => {
    const list = hints.get(agentId) ?? [];
    if (list.length < MAX_HINTS_PER_AGENT && !list.includes(hint)) hints.set(agentId, [...list, hint]);
  };
  const byName = new Map(team.agents.map((a) => [a.name.trim().toLowerCase(), a.id]));
  const assignee = team.assignments[cardId];
  if (assignee) add(assignee, 'assigned to this card');
  for (const n of notes) {
    const id = byName.get(n.author.trim().toLowerCase());
    if (id) add(id, 'worked on this card');
  }
  const mine = new Set(cardFiles.map(normalizeFile));
  if (mine.size === 0) return hints;
  for (const s of stories) {
    const owner = team.assignments[s.id];
    if (!owner || s.id === cardId) continue;
    const shared = (s.filesModified ?? []).map(normalizeFile).find((f) => mine.has(f));
    if (shared) add(owner, `changed ${shared} (${s.id})`);
  }
  return hints;
}

function normalizeFile(file: string): string {
  return file.trim().replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
}

export interface ConsultPromptInput {
  readonly agent: TeamAgent;
  /** Name of the agent asking. */
  readonly from: string;
  readonly card: { readonly id: string; readonly title?: string; readonly userStory?: string; readonly acceptance?: readonly string[] };
  readonly notes: readonly AgentNote[];
  /** Project memory that matches the question. */
  readonly memory?: readonly string[];
  readonly question: string;
  /** What the asker tried, and why it asks. */
  readonly context?: string;
  /** Other agents the teammate may point to instead. */
  readonly roster: readonly TeamAgent[];
}

/** The teammate's whole prompt: who it is, the card, the question, and how to answer. */
export function buildConsultPrompt(input: ConsultPromptInput): string {
  const { agent, from, card, notes, memory, question, context, roster } = input;
  const role = agent.role ? ` Your role: ${agent.role}.` : '';
  const instructions = agent.instructions ? `\n## Your instructions (from the user)\n${agent.instructions}\n` : '';
  const story = [
    `${card.id}${card.title ? `: ${card.title}` : ''}`,
    card.userStory ? `User story: ${card.userStory}` : '',
    card.acceptance?.length ? `Acceptance criteria:\n${card.acceptance.map((a) => `- ${a}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  const recent = notes.slice(-MAX_NOTES);
  const others = roster.filter((a) => a.id !== agent.id && !isPerson(a));
  return `You are **${agent.name}** (agent id \`${agent.id}\`) on an Agile Agent Canvas team.${role}
${from}, a teammate working on card ${card.id}, asks you a question in your area. Answer it; you are not taking over the card.
${instructions}
## The card
${story}
${recent.length ? `\n## Notes on the card\n${recent.map((n) => `- ${n.author} (${n.at}): ${n.text}`).join('\n')}\n` : ''}${memory?.length ? `\n## Project memory that matches\n${memory.map((m) => `- ${m}`).join('\n')}\n` : ''}${context ? `\n## What ${from} tried, and why it asks\n${context}\n` : ''}
## The question
${question}

## How to answer
The current folder holds the card's code as ${from} left it. Read whatever you need. Do not change, create or delete any file except the answer file, and do not run commands that change anything: any change is undone.
Answer with one JSON object:
- {"answer": "…"}: your answer. Be specific: name files, functions and the reason. Short is fine.
- {"redirect": "<agent id>", "why": "…"}: it is not your area and a teammate knows better.${others.length ? ` Teammates: ${others.map((a) => `\`${a.id}\` (${a.name}${askAboutOf(a) ? `: ${askAboutOf(a)}` : ''})`).join(', ')}.` : ''}
- {"needsUser": "…"}: only the user can decide this; say what they need to decide.`;
}

export type ConsultOutcome =
  | { readonly kind: 'answer'; readonly text: string }
  | { readonly kind: 'redirect'; readonly to: string; readonly why?: string }
  | { readonly kind: 'needsUser'; readonly why: string };

function capped(text: string): string {
  const t = text.trim();
  return t.length > MAX_ANSWER_CHARS ? `${t.slice(0, MAX_ANSWER_CHARS - 1)}…` : t;
}

/** The teammate's answer, from its JSON (or plain text). Undefined when it said nothing usable. */
export function parseConsultAnswer(raw: string): ConsultOutcome | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (json) {
    try {
      const obj = JSON.parse(json) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
      const redirect = str(obj.redirect);
      if (redirect) return { kind: 'redirect', to: redirect, ...(str(obj.why) ? { why: capped(str(obj.why)!) } : {}) };
      const needsUser = str(obj.needsUser);
      if (needsUser) return { kind: 'needsUser', why: capped(needsUser) };
      const answer = str(obj.answer);
      if (answer) return { kind: 'answer', text: capped(answer) };
    } catch {
      // Not JSON after all: the text is the answer.
    }
  }
  return { kind: 'answer', text: capped(text) };
}

/** The note a consult leaves on the card when it starts. */
export function askedNote(teammate: string, question: string, note?: string): string {
  return `Asked ${teammate}${note ? ` (${note})` : ''}: ${question}`;
}

const sameQuestion = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The teammate's earlier answer to the same question on this card, from the
 * card's notes: the next note by the teammate after the asked note. Reused
 * instead of asking again, so an agent that asks twice (rework, a review run)
 * costs nothing and cannot loop.
 */
export function earlierAnswer(notes: readonly AgentNote[], teammate: string, question: string): string | undefined {
  for (let i = notes.length - 1; i >= 0; i--) {
    const m = /^Asked (.+?)(?: \(.*?\))?: ([\s\S]*)$/.exec(notes[i].text);
    if (!m || m[1] !== teammate || !sameQuestion(m[2], question)) continue;
    return notes.slice(i + 1).find((n) => n.author === teammate)?.text;
  }
  return undefined;
}

/** What the asking agent is told: the answer, or where to go next. */
export function consultReply(teammate: string, outcome: ConsultOutcome): string {
  switch (outcome.kind) {
    case 'answer': return `${teammate} answered:\n${outcome.text}`;
    case 'redirect': return `${teammate} says this is not their area${outcome.why ? ` (${outcome.why})` : ''}; ask \`${outcome.to}\` instead.`;
    case 'needsUser': return `${teammate} says only the user can decide this: ${outcome.why}`;
  }
}

/** The follow-up an agent gets once the teammates it asked in its verdict have answered. */
export function consultFollowUp(answers: ReadonlyArray<{ readonly question: string; readonly reply: string }>): string {
  return answers.map((a) => `You asked:\n- ${a.question}\n\n${a.reply}`).join('\n\n');
}
