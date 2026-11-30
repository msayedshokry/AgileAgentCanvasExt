/**
 * Status chips for what the project model knows about a card — Next Up step,
 * test results, code files, UX coverage — shared by lane cards and mind-map
 * cards. Each chip is a button: the extension answers with a pick list (tests,
 * code files, UX) or starts the Next Up step.
 */
import type React from 'react';
import type { Artifact } from '../types';
import { vscode } from '../vscodeApi';

export type CardSignal = 'tests' | 'code' | 'ux' | 'next-up';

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
  return !!(a.nextUp || a.tests || a.code || a.ux?.length);
}

export function CardSignalChips({ artifact }: { artifact: Artifact }) {
  const { id, tests, code, ux, nextUp } = artifact;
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
      {ux && ux.length > 0 && (
        <Chip id={id} signal="ux" className="mindmap-ux-chip" label={`UX: covered by ${ux.join(', ')}. Click to open.`}>
          UX {ux.length}
        </Chip>
      )}
    </>
  );
}
