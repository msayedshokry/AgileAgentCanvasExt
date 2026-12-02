/**
 * The thread view with no card selected: the project, its next steps, what
 * needs attention and its epics. Long lists show the first few and expand.
 */
import type { Artifact } from '../../types';
import { nextUpRoles, type HomeFilter, type ProjectHome } from './thread-model';
import { act, Bar, Expandable, RefButton, showTraceability } from './thread-parts';

const NEXT_LIMIT = 3;
const GAP_LIMIT = 5;
const EPIC_LIMIT = 12;

const LIVE = new Set(['running', 'queued']);

/** Agents working right now, and the latest commits naming cards. */
function Activity({ h, artifacts, agentStatuses, onSelect }: {
  h: ProjectHome; artifacts: Artifact[]; agentStatuses?: ReadonlyMap<string, string>; onSelect: (id: string) => void;
}) {
  const running = [...(agentStatuses ?? new Map<string, string>()).entries()]
    .filter(([, s]) => LIVE.has(s))
    .flatMap(([id, s]) => { const a = artifacts.find(x => x.id === id); return a ? [{ a, s }] : []; });
  if (running.length === 0 && h.activity.length === 0) return null;
  return (
    <section className="thread-list thread-epics">
      <h3 className="thread-kicker">Recent activity</h3>
      <ul className="thread-log">
        {running.map(({ a, s }) => (
          <li key={`run-${a.id}`} className="thread-activity">
            <span className="thread-log-who"><span className="thread-run-dot is-live" aria-hidden="true" /> {s === 'queued' ? 'Agent queued' : 'Agent running'}</span>
            <button type="button" className="thread-crumb" onClick={() => onSelect(a.id)}>{a.id}</button> {a.title}
          </li>
        ))}
        {h.activity.map(c => (
          <li key={`${c.ref.id}-${c.sha}`} className="thread-activity">
            <span className="thread-log-who"><code>{c.sha}</code>{c.date && <> · {c.date.slice(0, 10)}</>}</span>
            <button type="button" className="thread-crumb" onClick={() => onSelect(c.ref.id)}>{c.ref.id}</button> {c.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Narrow the page to one epic and / or one role. */
function Filters({ artifacts, filter, onFilter }: { artifacts: Artifact[]; filter: HomeFilter; onFilter: (f: HomeFilter) => void }) {
  const epics = artifacts.filter(a => a.type === 'epic');
  const roles = nextUpRoles(artifacts);
  if (epics.length < 2 && roles.length < 2) return null;
  return (
    <div className="thread-filters" role="group" aria-label="Filter the project page">
      {epics.length > 1 && (
        <label>
          <span className="thread-muted">Epic</span>
          <select value={filter.epic ?? ''} onChange={e => onFilter({ ...filter, epic: e.target.value || undefined })}>
            <option value="">All epics</option>
            {epics.map(e => <option key={e.id} value={e.id}>{e.id} — {e.title}</option>)}
          </select>
        </label>
      )}
      {roles.length > 1 && (
        <label>
          <span className="thread-muted">Next steps for</span>
          <select value={filter.role ?? ''} onChange={e => onFilter({ ...filter, role: e.target.value || undefined })}>
            <option value="">Every role</option>
            {roles.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

export function ThreadHome({ h, onSelect, artifacts = [], agentStatuses, filter = {}, onFilter, missing }: {
  h: ProjectHome; onSelect: (id: string) => void; artifacts?: Artifact[]; agentStatuses?: ReadonlyMap<string, string>;
  filter?: HomeFilter; onFilter?: (f: HomeFilter) => void;
  /** A card that was asked for but isn't in the project (deleted, renamed, or a typo). */
  missing?: string;
}) {
  return (
    <article className="thread-page" aria-label="Project overview">
      {missing && (
        <p className="thread-missing" role="status">
          There's no card “{missing}” in this project: it may have been deleted or renamed. Here is the project instead.
        </p>
      )}
      <header className="thread-head">
        <div>
          <p className="thread-kicker">Project</p>
          <h2 className="thread-title">{h.title}</h2>
          {h.why && <p className="thread-why">{h.why}</p>}
        </div>
        <p className="thread-counts">
          <span><b>{h.counts.cards}</b> cards</span>
          <span><b>{h.counts.done}</b> done</span>
          <span className={h.counts.blocked ? 'is-blocked' : undefined}><b>{h.counts.blocked}</b> blocked</span>
        </p>
      </header>

      {onFilter && <Filters artifacts={artifacts} filter={filter} onFilter={onFilter} />}

      <div className="thread-columns">
        <section className="thread-list">
          <h3 className="thread-kicker">Next steps</h3>
          {h.nextUp.length === 0 ? <p className="thread-muted">Nothing waiting: every step of the process is clear.</p> : (
            <Expandable items={h.nextUp} limit={NEXT_LIMIT} what="steps" render={n => (
              <li key={n.ref.id} className="thread-next">
                <RefButton r={n.ref} onSelect={onSelect} />
                <span className="thread-muted">{n.nextUp.step} · {n.nextUp.role}</span>
                <button type="button" className="thread-btn is-small" onClick={() => act(n.ref.id, 'next-up')}
                  aria-label={`Start ${n.nextUp.step} for ${n.ref.id}`}>Start</button>
              </li>
            )} />
          )}
        </section>

        <section className="thread-list">
          <h3 className="thread-kicker">Needs attention</h3>
          {h.gaps.length === 0 ? <p className="thread-muted">No validation gaps or failing tests.</p> : (
            <Expandable items={h.gaps} limit={GAP_LIMIT} what="cards" render={g => (
              <li key={g.ref.id}>
                <RefButton r={g.ref} onSelect={onSelect} />
                <p className={`thread-gap-note${g.errors || g.failingTests ? ' is-error' : ''}`}>{g.first}</p>
              </li>
            )} />
          )}
          <button type="button" className="thread-btn is-small" onClick={() => showTraceability(h.gaps.length ? 'gaps' : undefined)}
            title="Every requirement with its stories, test cases and results">
            {h.gaps.length ? 'Show gaps in the traceability matrix' : 'Show the traceability matrix'}
          </button>
        </section>

        <Activity h={h} artifacts={artifacts} agentStatuses={agentStatuses} onSelect={onSelect} />

        <section className="thread-list thread-epics">
          <h3 className="thread-kicker">Epics</h3>
          {h.epics.length === 0 ? <p className="thread-muted">No epics yet.</p> : (
            <Expandable items={h.epics} limit={EPIC_LIMIT} what="epics" render={e => (
              <li key={e.ref.id} className="thread-epic">
                <RefButton r={e.ref} onSelect={onSelect} />
                {e.progress && <><Bar p={e.progress} /><span className="thread-muted">{e.progress.done}/{e.progress.total}</span></>}
              </li>
            )} />
          )}
        </section>
      </div>
    </article>
  );
}
