// ─── Capture cards from the editor ───────────────────────────────────────────
// Right-click a selection (or a line) → Make Card / Make Card and Start Agent.
// The light bulb offers the same on TODO/FIXME lines and on reported problems.

import * as vscode from 'vscode';
import { addCard, type TaskStore } from '../commands/quick-task';
import { captureDraft, isTodoLine, type CodeSpot } from '../workflow/capture-draft';

const CAPTURE = 'agileagentcanvas.captureCard';
const CAPTURE_AND_START = 'agileagentcanvas.captureCardAndStart';

/** What the light bulb passes to the capture commands. */
interface SpotArgs { readonly uri: string; readonly startLine: number; readonly endLine: number; readonly problem?: string }

const isSpotArgs = (v: unknown): v is SpotArgs =>
  !!v && typeof v === 'object' && typeof (v as SpotArgs).uri === 'string' && typeof (v as SpotArgs).startLine === 'number';

function spotFrom(doc: vscode.TextDocument, startLine: number, endLine: number, text: string, problem?: string): CodeSpot {
  return { file: vscode.workspace.asRelativePath(doc.uri, false), startLine, endLine, text, ...(problem ? { problem } : {}) };
}

/** The spot to capture: the light bulb's, else the active editor's selection or line. */
async function resolveSpot(arg: unknown): Promise<CodeSpot | null> {
  if (isSpotArgs(arg)) {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(arg.uri));
    const range = new vscode.Range(arg.startLine, 0, arg.endLine, doc.lineAt(arg.endLine).text.length);
    return spotFrom(doc, arg.startLine, arg.endLine, doc.getText(range), arg.problem);
  }
  const editor = vscode.window.activeTextEditor;
  if (!editor) return null;
  const { document: doc, selection } = editor;
  if (selection.isEmpty) {
    const line = doc.lineAt(selection.active.line);
    return spotFrom(doc, line.lineNumber, line.lineNumber, line.text);
  }
  return spotFrom(doc, selection.start.line, selection.end.line, doc.getText(selection));
}

async function capture(store: TaskStore, arg: unknown, start: boolean): Promise<void> {
  const spot = await resolveSpot(arg);
  if (!spot) {
    void vscode.window.showInformationMessage('Open a file and select the code the card is about.');
    return;
  }
  let draft = captureDraft(spot);
  if (!draft) {
    const title = await vscode.window.showInputBox({ title: 'Make Card', prompt: 'What should be done here?', ignoreFocusOut: true });
    if (!title?.trim()) return;
    draft = captureDraft({ ...spot, text: title });
    if (!draft) return;
    draft = { ...draft, title };
  }
  // "Make Card" asks whether to start; "…and Start Agent" starts it.
  await addCard(store, draft, start ? true : undefined);
}

class CaptureActions implements vscode.CodeActionProvider {
  provideCodeActions(doc: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    const uri = doc.uri.toString();
    const line = range.start.line;
    if (isTodoLine(doc.lineAt(line).text)) {
      const args: SpotArgs = { uri, startLine: line, endLine: line };
      actions.push(
        codeAction('Make card from this TODO', { command: CAPTURE, title: 'Make card', arguments: [args] }),
        codeAction('Make card from this TODO and start agent', { command: CAPTURE_AND_START, title: 'Make card and start', arguments: [args] }),
      );
    }
    // Our own validation findings have their own fixes.
    for (const d of context.diagnostics.filter(x => x.source !== 'aac')) {
      const args: SpotArgs = { uri, startLine: d.range.start.line, endLine: d.range.end.line, problem: d.message };
      const a = codeAction(`Make card to fix: ${d.message.split(/\r?\n/)[0].slice(0, 80)}`, { command: CAPTURE, title: 'Make card', arguments: [args] });
      a.diagnostics = [d];
      actions.push(a);
    }
    return actions;
  }
}

function codeAction(title: string, command: vscode.Command): vscode.CodeAction {
  const a = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  a.command = command;
  return a;
}

export function registerEditorCapture(context: vscode.ExtensionContext, store: TaskStore): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(CAPTURE, (arg?: unknown) => capture(store, arg, false)),
    vscode.commands.registerCommand(CAPTURE_AND_START, (arg?: unknown) => capture(store, arg, true)),
    vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new CaptureActions(), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
  );
}

export const _test = { CaptureActions, resolveSpot };
