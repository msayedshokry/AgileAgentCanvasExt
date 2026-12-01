// ─── An agent's own job ("Works on its own") ────────────────────────────────
// A team agent can run without a card: on board events (a card added, moved,
// done…) and/or on a schedule, doing a task you describe (a record keeper, a
// weekly report). Each job is an ordinary autopilot in autopilots.json with
// `agent` set and the id `agent-<agent id>`, so the agent editor sets it up
// without hand-editing JSON, and the file stays the single place jobs live.

import * as fs from 'fs';
import * as path from 'path';
import { AUTOPILOTS_FILE, TRIGGER_EVENTS, parseAutopilotConfig, type TriggerEvent } from './autopilot-config';

export interface AgentJob {
  /** Board events that start it; empty when only the schedule does. */
  readonly events: readonly TriggerEvent[];
  /** Cron schedule (e.g. "0 9 * * 1-5"); empty for events only. */
  readonly schedule: string;
  /** What the agent does each time. */
  readonly task: string;
  readonly enabled: boolean;
}

export const jobIdFor = (agentId: string): string => `agent-${agentId.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`.slice(0, 41); // autopilot ids: at most 41 characters

type RawEntry = Record<string, unknown>;

function readRaw(outputFolder: string): { autopilots: RawEntry[] } {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(outputFolder, AUTOPILOTS_FILE), 'utf-8')) as { autopilots?: unknown };
    return { autopilots: Array.isArray(raw?.autopilots) ? (raw.autopilots as RawEntry[]) : [] };
  } catch {
    return { autopilots: [] };
  }
}

/** Each agent's job, by agent id (only jobs the editor manages: id `agent-…` with an `agent`). */
export function readAgentJobs(outputFolder: string): Record<string, AgentJob> {
  const out: Record<string, AgentJob> = {};
  for (const e of readRaw(outputFolder).autopilots) {
    const agent = typeof e?.agent === 'string' ? e.agent : '';
    if (!agent || e.id !== jobIdFor(agent)) continue;
    const on = (e.on ?? {}) as { event?: unknown; events?: unknown };
    const rawEvents = on.event ?? on.events;
    const events = rawEvents === '*' ? [...TRIGGER_EVENTS] : (Array.isArray(rawEvents) ? rawEvents : rawEvents ? [rawEvents] : [])
      .filter((x): x is TriggerEvent => (TRIGGER_EVENTS as readonly string[]).includes(String(x)));
    out[agent] = {
      events,
      schedule: typeof e.schedule === 'string' ? e.schedule : '',
      task: typeof e.runbook === 'string' ? e.runbook : '',
      enabled: e.enabled !== false,
    };
  }
  return out;
}

/**
 * Set (or with `job` undefined, remove) the agent's job. Other autopilots in
 * the file are kept as they are. Returns the problem when the job is not
 * valid (nothing is written then).
 */
export function writeAgentJob(outputFolder: string, agentId: string, agentName: string, job: AgentJob | undefined): string | undefined {
  const file = path.join(outputFolder, AUTOPILOTS_FILE);
  const raw = readRaw(outputFolder);
  const id = jobIdFor(agentId);
  const others = raw.autopilots.filter((e) => e?.id !== id);
  if (!job) {
    if (others.length === raw.autopilots.length) return undefined;
    fs.writeFileSync(file, JSON.stringify({ autopilots: others }, null, 2) + '\n', 'utf-8');
    return undefined;
  }
  const allEvents = job.events.length === TRIGGER_EVENTS.length;
  const entry: RawEntry = {
    id, name: `${agentName}: on its own`, agent: agentId, enabled: job.enabled,
    ...(job.schedule.trim() ? { schedule: job.schedule.trim() } : {}),
    ...(job.events.length ? { on: { event: allEvents ? '*' : [...job.events] } } : {}),
    runbook: job.task.trim(),
  };
  if (!job.events.length && !job.schedule.trim()) return 'Pick at least one event, or a schedule, so the agent knows when to work.';
  if (!job.task.trim()) return 'Say what the agent does each time.';
  const problems = parseAutopilotConfig(JSON.stringify({ autopilots: [entry] })).errors;
  if (problems.length) return problems[0].replace(`${id}: `, '');
  fs.mkdirSync(outputFolder, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ autopilots: [...others, entry] }, null, 2) + '\n', 'utf-8');
  return undefined;
}
