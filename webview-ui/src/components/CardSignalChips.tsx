/**
 * Status chips for what the project model knows about a card — Next Up step,
 * test results, code files, UX coverage — shared by lane cards and mind-map
 * cards. Each chip is a button: the extension answers with a pick list (tests,
 * code files, UX) or starts the Next Up step.
 */
import type React from 'react';
import type { Artifact } from '../types';
import { vscode } from '../vscodeApi';

export type CardSignal = 'tests' | 'code' | 'ux' | 'next-up' | 'suspect' | 'sign-off';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Chip({ id, signal, className, label, children }: {
  id: string; signal: CardSignal; className: string; label: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`mindmap-chip ${className}`}
      title={label}
      aria-label={label}
      tabIndex={-1}
      onClick={e => {
        e.stopPropagation();
        vscode.postMessage({ type: 'cardSignal', id, signal });
      }}
      onDoubleClick={e => e.stopPropagation()}
    >
      {children}
    </button>
  );
}

/** True when the card has anything for CardSignalChips to show. */
export function hasCardSignals(a: Artifact): boolean {
  return !!(a.nextUp || a.tests || a.code || a.ux?.length || a.suspect?.length || a.quarantined?.length || a.signOff || a.lineCoverage);
}

export function CardSignalChips({ artifact }: { artifact: Artifact }) {
  const { id, tests, code, ux, nextUp, suspect, quarantined, signOff, lineCoverage } = artifact;
  return (
    <>
      {nextUp && (
        <Chip id={id} signal="next-up" className="mindmap-nextup-chip" label={`Next up #${nextUp.rank}: ${nextUp.step} (${nextUp.role}). Click to start it.`}>
          Next: {nextUp.step}
        </Chip>
      )}
      {tests && (
        <Chip
          id={id}
          signal="tests"
          className={`mindmap-tests-chip${tests.failed > 0 ? ' has-failures' : tests.passed === tests.total ? ' all-passed' : ''}`}
          label={`Tests: ${tests.passed} passed, ${tests.failed} failed, ${tests.total - tests.passed - tests.failed} not run. Click to list them.`}
        >
          {tests.failed > 0 ? `✗${tests.failed}` : `✓${tests.passed}`}/{tests.total}
        </Chip>
      )}
      {code && (
        <Chip id={id} signal="code" className="mindmap-code-chip" label={`Code: ${plural(code.files, 'file')} implement this story. Click to open one.`}>
          {'</>'}{code.files}
        </Chip>
      )}
      {suspect && suspect.length > 0 && (
        <Chip id={id} signal="suspect" className="mindmap-suspect-chip" label={`Changed since this was checked: ${suspect.join(', ')}. Click to confirm it still fits.`}>
          ⚠ changed {suspect.length}
        </Chip>
      )}
      {quarantined && quarantined.length > 0 && (
        <Chip id={id} signal="tests" className="mindmap-quarantine-chip" label={`Quarantined (flaky) tests: ${quarantined.join(', ')}. Their passes prove nothing. Click to list the tests.`}>
          ⏸ {quarantined.length}
        </Chip>
      )}
      {signOff && (
        <Chip id={id} signal="sign-off" className={`mindmap-signoff-chip${signOff.outdated ? ' is-outdated' : ''}`}
          label={`Signed off by ${signOff.by} on ${signOff.at.slice(0, 10)}${signOff.outdated ? ', but changed since' : ''}. Click to sign off again.`}>
          {signOff.outdated ? '✎ re-sign' : '✓ signed'}
        </Chip>
      )}
      {lineCoverage && (
        <Chip id={id} signal="code" className={`mindmap-linecov-chip${lineCoverage.pct < 50 ? ' is-low' : ''}`}
          label={`Line coverage: ${lineCoverage.pct}% of the lines in ${plural(lineCoverage.files, 'code file')}. Click to open a file.`}>
          ◔ {lineCoverage.pct}%
        </Chip>
      )}
      {ux && ux.length > 0 && (
        <Chip id={id} signal="ux" className="mindmap-ux-chip" label={`UX: covered by ${ux.join(', ')}. Click to open.`}>
          UX {ux.length}
        </Chip>
      )}
    </>
  );
}
