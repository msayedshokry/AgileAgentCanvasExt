// A story's trace state on its card page: sign-off (with Sign off / Sign off
// again) and the one-click fixes for its findings, such as "Confirm S-1.1
// still fits FR-1" or "Quarantine TC-3". Each button asks the extension; it
// re-checks the finding before changing anything.

import { vscode } from '../vscodeApi';
import type { KanbanItem } from '../components/kanban/KanbanTypes';

/** The fixes the card page offers here; draft tests stay in the thread view. */
const TRACE_FIX = /^(Confirm |Quarantine |Take .* out of quarantine)/;

export function CardTraceActions({ item }: { item: KanbanItem }) {
  const fixes = (item.fixes ?? []).filter(f => f.kind === 'fix' && TRACE_FIX.test(f.title));
  const signOff = item.signOff;
  if (item.type !== 'story' && !fixes.length) return null;
  return (
    <section className="card-side-trace" aria-label="Sign-off and trace fixes">
      <div className="card-side-trace-row">
        <span className={`card-side-dot card-side-dot--${!signOff ? 'waiting' : signOff.outdated ? 'stopped' : 'done'}`} aria-hidden="true" />
        <span className="card-side-trace-text">
          {!signOff ? 'Not signed off'
            : `Signed off by ${signOff.by} on ${signOff.at.slice(0, 10)}${signOff.outdated ? ' — changed since' : ''}`}
        </span>
        <button type="button" className="card-side-btn"
          onClick={() => vscode.postMessage({ type: 'cardSignal', id: item.id, signal: 'sign-off' })}>
          {signOff ? 'Sign off again' : 'Sign off'}
        </button>
      </div>
      {fixes.map(f => (
        <div className="card-side-trace-row" key={f.message}>
          <span className="card-side-dot card-side-dot--stopped" aria-hidden="true" />
          <span className="card-side-trace-text">{f.message.replace(/^[^:]+: /, '')}</span>
          <button type="button" className="card-side-btn"
            onClick={() => vscode.postMessage({ type: 'applyCardFix', id: item.id, message: f.message, kind: f.kind })}>
            {f.title.replace(new RegExp(`\\b${item.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*`), '').trim()}
          </button>
        </div>
      ))}
    </section>
  );
}
