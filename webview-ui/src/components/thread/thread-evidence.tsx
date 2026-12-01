/**
 * The evidence behind a story: its test cases (last runs, criteria covered,
 * flaky / stale), the notes agents left and the latest commits naming it.
 */
import type { CardThread, ThreadTestCase } from './thread-model';
import { act } from './thread-parts';
import { addChild } from './thread-relations';

function RunStrip({ runs }: { runs: ThreadTestCase['runs'] }) {
  if (runs.length === 0) return <span className="thread-muted">never run</span>;
  const failed = runs.filter(r => r === 'failed').length;
  return (
    <span className="thread-runs" role="img" aria-label={runs.length === 1 ? `Last run: ${failed ? 'failed' : 'passed'}` : `Last ${runs.length} runs: ${runs.length - failed} passed, ${failed} failed`}>
      {runs.map((r, i) => <span key={i} className={`thread-run-tick is-${r}`} />)}
    </span>
  );
}

function TestCases({ t }: { t: CardThread }) {
  const isStory = t.card.type === 'story';
  if (!isStory && t.testCases.length === 0) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">Test cases</h3>
      {t.testCases.length === 0 && <p className="thread-muted">No test cases yet.</p>}
      <ul>
        {t.testCases.map(tc => (
          <li key={tc.id} className="thread-tc">
            <button type="button" className="thread-ref" onClick={() => act(tc.id, 'source')} title={`Open ${tc.id} in its file`}>
              <span className={`thread-dot is-${tc.status === 'passed' ? 'done' : tc.status === 'failed' ? 'blocked' : 'open'}`} aria-hidden="true" />
              <span className="thread-ref-id">{tc.id}</span>
              <span className="thread-ref-title">{tc.title || tc.status}</span>
            </button>
            <span className="thread-tc-meta">
              <RunStrip runs={tc.runs} />
              {tc.covers.length > 0 && <span className="thread-muted">covers {tc.covers.join(', ')}</span>}
              {tc.flaky && <span className="thread-badge is-warn">flaky</span>}
              {tc.stale && <span className="thread-badge is-warn">stale</span>}
              {tc.quarantined && <span className="thread-badge" title="Set aside as flaky: its results don't count">quarantined</span>}
              <button type="button" className="thread-more is-inline" onClick={() => act(tc.id, 'run')}
                title={`Record a manual run of ${tc.id}: outcome, who ran it, a note and evidence`}>Record run</button>
            </span>
          </li>
        ))}
      </ul>
      {isStory && <button type="button" className="thread-more" onClick={() => addChild('test-case', t.card.id)}>+ Add test case</button>}
    </section>
  );
}

function Notes({ t }: { t: CardThread }) {
  if (t.notes.length === 0 && t.commits.length === 0) return null;
  return (
    <section className="thread-list">
      <h3 className="thread-kicker">Latest work</h3>
      <ul className="thread-log">
        {t.notes.map((n, i) => (
          <li key={`n${i}`}><span className="thread-log-who">{n.author}{n.at && <> · {n.at}</>}</span>{n.text}</li>
        ))}
        {t.commits.map(c => (
          <li key={c.sha}><span className="thread-log-who"><code>{c.sha}</code>{c.date && <> · {c.date.slice(0, 10)}</>}</span>{c.message}</li>
        ))}
      </ul>
    </section>
  );
}

export function Evidence({ t }: { t: CardThread }) {
  return <><TestCases t={t} /><Notes t={t} /></>;
}
