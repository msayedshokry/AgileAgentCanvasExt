import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  registered: new Map<string, (...args: unknown[]) => unknown>(),
  added: [] as Array<{ draft: { title: string }; start: boolean | undefined }>,
  editor: undefined as unknown,
}));

vi.mock('vscode', () => {
  class CodeAction { diagnostics?: unknown[]; command?: unknown; constructor(public title: string, public kind: unknown) {} }
  return {
    CodeAction,
    CodeActionKind: { QuickFix: 'quickfix' },
    Range: class { constructor(public a: number, public b: number, public c: number, public d: number) {} },
    Uri: { parse: (s: string) => ({ toString: () => s }) },
    commands: { registerCommand: (id: string, fn: (...a: unknown[]) => unknown) => { h.registered.set(id, fn); return { dispose: () => undefined }; } },
    languages: { registerCodeActionsProvider: () => ({ dispose: () => undefined }) },
    window: {
      get activeTextEditor() { return h.editor; },
      showInformationMessage: async () => undefined,
      showInputBox: async () => undefined,
    },
    workspace: { asRelativePath: () => 'src/list.ts', openTextDocument: async () => undefined },
  };
});
vi.mock('../commands/quick-task', () => ({
  addCard: async (_store: unknown, draft: { title: string }, start?: boolean) => { h.added.push({ draft, start }); return 'STORY-1-1'; },
}));

import { _test, registerEditorCapture } from './editor-capture';

const doc = (lines: string[]) => ({
  uri: { toString: () => 'file:///src/list.ts' },
  lineAt: (n: number | { line: number }) => {
    const i = typeof n === 'number' ? n : n.line;
    return { text: lines[i], lineNumber: i };
  },
  getText: () => lines.slice(1, 3).join('\n'),
});

beforeEach(() => {
  h.registered.clear(); h.added = []; h.editor = undefined;
  registerEditorCapture({ subscriptions: [] } as never, {} as never);
});

describe('capture commands', () => {
  it('Make Card uses the current line and asks before starting', async () => {
    h.editor = { document: doc(['// TODO: handle empty list']), selection: { isEmpty: true, active: { line: 0 } } };
    await h.registered.get('agileagentcanvas.captureCard')!();
    expect(h.added).toEqual([expect.objectContaining({ start: undefined, draft: expect.objectContaining({ title: 'handle empty list' }) })]);
  });

  it('Make Card and Start Agent uses the selection and starts', async () => {
    h.editor = { document: doc(['a', 'slowSort(items)', 'b']), selection: { isEmpty: false, start: { line: 1 }, end: { line: 2 } } };
    await h.registered.get('agileagentcanvas.captureCardAndStart')!();
    expect(h.added).toEqual([expect.objectContaining({ start: true, draft: expect.objectContaining({ title: 'slowSort(items)' }) })]);
  });

  it('does nothing without an editor', async () => {
    await h.registered.get('agileagentcanvas.captureCard')!();
    expect(h.added).toEqual([]);
  });
});

describe('light bulb', () => {
  const provider = new _test.CaptureActions();

  it('offers both actions on a TODO line', () => {
    const actions = provider.provideCodeActions(doc(['// FIXME: retry']) as never, { start: { line: 0 } } as never, { diagnostics: [] } as never);
    expect(actions.map(a => a.title)).toEqual(['Make card from this TODO', 'Make card from this TODO and start agent']);
  });

  it('offers a card for each problem except our own validation findings', () => {
    const problem = { message: "Cannot find name 'x'", source: 'ts', range: { start: { line: 0 }, end: { line: 0 } } };
    const ours = { message: 'Story has no acceptance criteria', source: 'aac', range: { start: { line: 0 }, end: { line: 0 } } };
    const actions = provider.provideCodeActions(doc(['x()']) as never, { start: { line: 0 } } as never, { diagnostics: [problem, ours] } as never);
    expect(actions.map(a => a.title)).toEqual(["Make card to fix: Cannot find name 'x'"]);
    expect(actions[0].diagnostics).toEqual([problem]);
  });

  it('offers nothing on a plain line', () => {
    expect(provider.provideCodeActions(doc(['const x = 1;']) as never, { start: { line: 0 } } as never, { diagnostics: [] } as never)).toEqual([]);
  });
});
