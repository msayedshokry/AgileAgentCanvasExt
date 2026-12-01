// ─── What clicking a card's status chip does (canvas mind map / lanes) ──────
//   tests   — pick from the test cases covering the card (✓ / ✗ / not run),
//             opens the chosen one in its JSON file
//   code    — pick from the story's code files, opens the file
//   ux      — pick from the UX journeys / wireframes covering it, opens one
//   next-up — starts the card's Next Up step (same as Start in Next Up)
//   source  — opens the card's own JSON at its id
//   board   — shows the story on the Agents board (its runs and results)
//   thread  — shows the card in the canvas's thread view (from a card tab)
//   suspect — pick a changed requirement / criterion and confirm the card still fits it
//   sign-off — signs the requirement or story off (Sign Off)
// Item building is pure (tested); the command wires it to VS Code.

import * as path from 'path';
import * as vscode from 'vscode';
import type { ArtifactStore } from '../state/artifact-store';
import type { ProjectIndex } from './project-index';
import { buildProjectIndex, testFailed, testPassed } from './project-index';
import { storyCodeFiles } from './code-links';
import { getValidationConfig } from './config';
import type { ValidationConfig } from './config';
import { openArtifactSource } from './artifact-files';
import type { OutputUriGetter } from './artifact-files';
import { localProjectFolder } from './vscode-config';
import { latestNextUpRows } from './next-up-latest';
import { validateProject } from './validate';
import { diagnosticMessage } from './quick-fixes';

const APPLY_FIX_COMMAND = 'agileagentcanvas.validation.applyFix';

export type CardSignal = 'tests' | 'code' | 'ux' | 'next-up' | 'source' | 'board' | 'thread' | 'suspect' | 'sign-off' | 'run';
export const CARD_SIGNAL_COMMAND = 'agileagentcanvas.cardSignal';

export interface SignalItem { label: string; description: string; target: string }

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Test cases covering `id`, failing first. */
export function testItems(index: ProjectIndex, id: string): SignalItem[] {
  const ids = new Set(index.edges.filter(e => e.to === id && index.testCases.has(e.from)).map(e => e.from));
  const rank = (tcId: string) => (testFailed(index.testCases.get(tcId)!) ? 0 : testPassed(index.testCases.get(tcId)!) ? 2 : 1);
  return [...ids].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map(tcId => {
    const tc = index.testCases.get(tcId)!;
    const icon = testFailed(tc) ? '$(error)' : testPassed(tc) ? '$(pass)' : '$(circle-outline)';
    return { label: `${icon} ${tcId}`, description: `${tc.title ?? ''} — ${tc.status ?? 'not run'}`, target: tcId };
  });
}

/** Files implementing a story (dev record first, then commits). */
export function codeItems(index: ProjectIndex, id: string, config: ValidationConfig): SignalItem[] {
  return storyCodeFiles(index, id, config).map(f => ({
    label: `$(file-code) ${f.path}`,
    description: f.source === 'commit' ? 'from a commit naming the story' : 'from the dev record',
    target: f.path,
  }));
}

/** UX journeys and wireframes covering `id`. */
export function uxItems(index: ProjectIndex, id: string): SignalItem[] {
  return index.edges
    .filter(e => e.to === id && index.linked.get(e.from)?.kind === 'ux')
    .map(e => {
      const data = index.linked.get(e.from)!.data;
      return { label: `$(layout) ${e.from}`, description: text(data.name) || text(data.title), target: e.from };
    });
}

async function pickAndRun(items: SignalItem[], placeholder: string, empty: string, run: (target: string) => Promise<void>): Promise<void> {
  if (items.length === 0) {
    void vscode.window.showInformationMessage(empty);
    return;
  }
  const picked = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { placeHolder: placeholder });
  if (picked) await run(picked.target);
}

export function registerCardSignalActions(context: vscode.ExtensionContext, store: ArtifactStore, outputUri: OutputUriGetter): void {
  const reveal = async (id: string) => {
    if (!(await openArtifactSource(outputUri, id))) void vscode.window.showWarningMessage(`Could not find ${id} in the project files.`);
  };

  context.subscriptions.push(vscode.commands.registerCommand(CARD_SIGNAL_COMMAND, async (id: unknown, signal: unknown) => {
    if (typeof id !== 'string') return;
    const index = buildProjectIndex(store.getState());
    switch (signal as CardSignal) {
      case 'tests': {
        // Each test case can be opened, or have a manual run recorded (Record Test Run).
        const items = testItems(index, id).flatMap(i => [i, { label: `$(beaker) Record a run of ${i.target}`, description: '', target: `run:${i.target}` }]);
        return pickAndRun(items, `Test cases covering ${id}`, `No test cases cover ${id}.`, async target =>
          (target.startsWith('run:') ? void await vscode.commands.executeCommand('agileagentcanvas.recordTestRun', target.slice(4)) : reveal(target)));
      }
      case 'ux':
        return pickAndRun(uxItems(index, id), `UX journeys and wireframes covering ${id}`, `No UX journeys or wireframes cover ${id}.`, reveal);
      case 'code': {
        const folder = localProjectFolder(outputUri());
        return pickAndRun(codeItems(index, id, getValidationConfig()), `Code files of ${id}`, `No code files are linked to ${id}.`, async file => {
          const full = folder && !path.isAbsolute(file) ? path.join(folder, file) : file;
          try {
            await vscode.window.showTextDocument(vscode.Uri.file(full));
          } catch {
            void vscode.window.showWarningMessage(`${file} does not exist in the workspace any more.`);
          }
        });
      }
      case 'source':
        // Open the card's own JSON at its id (thread view: a gap or a test case).
        return reveal(id);
      case 'suspect': {
        const found = validateProject(store.getState()).findings.filter(f => f.ruleId === 'suspect-link' && f.artifactId === id);
        const items = found.map(f => ({ label: `$(warning) ${f.ref?.target ?? ''}`, description: 'Confirm it still fits the new text', target: diagnosticMessage(f) }));
        return pickAndRun(items, `Changed since ${id} was checked: confirm the ones it still fits`, `Nothing changed since ${id} was checked.`,
          async message => { await vscode.commands.executeCommand(APPLY_FIX_COMMAND, message); });
      }
      case 'sign-off':
        return vscode.commands.executeCommand('agileagentcanvas.signOff', id);
      case 'run':
        // Thread: record a manual run of this test case (who, outcome, note, evidence).
        return vscode.commands.executeCommand('agileagentcanvas.recordTestRun', id);
      case 'thread':
        return vscode.commands.executeCommand('agileagentcanvas.showThread', id);
      case 'board':
        return vscode.commands.executeCommand('agileagentcanvas.openStoryOnBoard', id);
      case 'next-up': {
        const row = [...latestNextUpRows()].sort((a, b) => a.rank - b.rank).find(r => r.id === id);
        if (!row) {
          void vscode.window.showInformationMessage(`${id} is no longer waiting in Next Up.`);
          return;
        }
        // Loaded on use: the Next Up start path pulls in the board's run machinery.
        const { startFromBoard } = await import('./next-up-view.js');
        return startFromBoard(row.id, row.gap);
      }
    }
  }));
}
