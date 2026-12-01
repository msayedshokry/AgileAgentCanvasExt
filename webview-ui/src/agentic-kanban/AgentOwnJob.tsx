// ─── "Works on its own" in the agent editor ─────────────────────────────────
// A team agent can run without a card: when something happens on the board
// and/or on a schedule, doing a task you describe (a record keeper, a weekly
// report). Saved as an autopilot in autopilots.json (agent-jobs.ts); this is
// the form, so nobody has to edit that file by hand.

import { vscode } from '../vscodeApi';
import type { AgentJobView } from './agent-team-view';

/** Board events, in the words the form uses (keys match TRIGGER_EVENTS). */
export const JOB_EVENTS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'card.created', label: 'A card is added' },
  { id: 'card.moved', label: 'A card changes column' },
  { id: 'card.started', label: 'Work starts on a card' },
  { id: 'card.done', label: "An agent's run on a card finishes" },
  { id: 'card.stopped', label: 'A run stops or fails' },
  { id: 'card.needs-answer', label: 'An agent asks you a question' },
  { id: 'pr.merged', label: 'A pull request is merged' },
  { id: 'pr.checks-failed', label: "A pull request's checks fail" },
  { id: 'goal.approved', label: "A goal's stories are approved" },
];

const SCHEDULES: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'No schedule' },
  { value: '0 * * * *', label: 'Every hour' },
  { value: '0 9 * * *', label: 'Every day at 9:00' },
  { value: '0 9 * * 1-5', label: 'Weekdays at 9:00' },
  { value: '0 9 * * 1', label: 'Mondays at 9:00' },
  { value: '0 17 * * 5', label: 'Fridays at 17:00' },
];

export const EMPTY_JOB: AgentJobView = { events: [], schedule: '', task: '', enabled: false };

/** The example that fills the form: one record per board event, in a fixed format. */
const RECORD_KEEPER: AgentJobView = {
  enabled: true,
  events: JOB_EVENTS.map(e => e.id),
  schedule: '',
  task: [
    'Keep the project activity log.',
    'For the event described under "What happened", append exactly one line to docs/activity-log.md (create the file with a "# Activity log" heading if it is missing):',
    '- <At, as YYYY-MM-DD HH:MM> · <event> · <card id> "<card title>" · <details>',
    'Change nothing else. Then report COMPLETED.',
  ].join('\n'),
};

export function AgentOwnJob({ job, autopilotsEnabled, onChange }: {
  job: AgentJobView;
  autopilotsEnabled: boolean;
  onChange: (job: AgentJobView) => void;
}) {
  const custom = job.schedule !== '' && !SCHEDULES.some(s => s.value === job.schedule);
  const allEvents = job.events.length === JOB_EVENTS.length;
  const toggleEvent = (id: string, on: boolean) =>
    onChange({ ...job, events: on ? [...job.events, id] : job.events.filter(e => e !== id) });

  return (
    <fieldset className="agent-job" aria-label="Works on its own">
      <label className="agent-editor-check agent-job-switch">
        <input type="checkbox" checked={job.enabled} onChange={e => onChange({ ...job, enabled: e.target.checked })} />
        <span>
          <strong>Works on its own</strong> — runs without a card, when something happens on the board or on a schedule.
          It runs as this agent, with its instructions and skills.
        </span>
      </label>
      {job.enabled && (
        <div className="agent-job-body">
          {!autopilotsEnabled && (
            <p className="agent-job-off" role="status">
              Agents working on their own are off for you, so this job will not run yet.
              <button type="button" className="agent-editor-btn" onClick={() => vscode.postMessage({ type: 'kanban:enableAutopilots' })}>Turn on</button>
            </p>
          )}
          <div className="agent-job-row">
            <span className="agent-job-label" id="agent-job-when">When</span>
            <div className="agent-job-events" role="group" aria-labelledby="agent-job-when">
              <label className="agent-job-event agent-job-event--all">
                <input type="checkbox" checked={allEvents} onChange={e => onChange({ ...job, events: e.target.checked ? JOB_EVENTS.map(x => x.id) : [] })} />
                <span>Anything happens on the board</span>
              </label>
              {JOB_EVENTS.map(e => (
                <label key={e.id} className="agent-job-event">
                  <input type="checkbox" checked={job.events.includes(e.id)} onChange={ev => toggleEvent(e.id, ev.target.checked)} />
                  <span>{e.label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="agent-job-row">
            <label className="agent-job-label" htmlFor="agent-job-schedule">Also</label>
            <div className="agent-job-schedule">
              <select id="agent-job-schedule" value={custom ? 'custom' : job.schedule}
                onChange={e => onChange({ ...job, schedule: e.target.value === 'custom' ? '0 9 * * *' : e.target.value })}>
                {SCHEDULES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                <option value="custom">Custom (cron)…</option>
              </select>
              {custom && (
                <input aria-label="Cron schedule" value={job.schedule} maxLength={60} placeholder="minute hour day month weekday"
                  onChange={e => onChange({ ...job, schedule: e.target.value })} />
              )}
            </div>
          </div>
          <div className="agent-job-row agent-job-row--top">
            <label className="agent-job-label" htmlFor="agent-job-task">Does</label>
            <textarea id="agent-job-task" rows={4} maxLength={8000} value={job.task}
              placeholder="What the agent does each time, e.g. Append one line per event to docs/activity-log.md."
              onChange={e => onChange({ ...job, task: e.target.value })} />
          </div>
          <p className="agent-editor-hint">
            Each time is a full agent run. Events that come while it works wait their turn.{' '}
            <button type="button" className="agent-editor-link" onClick={() => onChange({ ...RECORD_KEEPER })}>Use the record-keeper example</button>
          </p>
        </div>
      )}
    </fieldset>
  );
}
