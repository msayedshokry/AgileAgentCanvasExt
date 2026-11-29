// ─── Unit tests: Next Up sidebar view ───────────────────────────────────────

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BmadArtifacts } from '../types';

const h = vi.hoisted(() => ({
  provider: undefined as undefined | { getChildren(n?: unknown): unknown[]; getTreeItem(n: unknown): Record<string, unknown> },
  view: {} as Record<string, unknown>,
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  quickPick: vi.fn(),
}));

vi.mock('vscode', () => {
  class EventEmitter { event = () => ({ dispose() {} }); fire() {} }
  class TreeItem { constructor(public label: string, public collapsibleState: number) {} }
  class ThemeIcon { constructor(public id: string) {} }
  class MarkdownString { constructor(public value: string) {} }
  return {
    EventEmitter, TreeItem, ThemeIcon, MarkdownString,
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    window: {
      createTreeView: (_id: string, opts: { treeDataProvider: typeof h.provider }) => {
        h.provider = opts.treeDataProvider;
        h.view = { dispose() {} };
        return h.view;
      },
      showQuickPick: h.quickPick,
      showInformationMessage: vi.fn(),
    },
    workspace: { onDidChangeConfiguration: () => ({ dispose() {} }) },
    commands: {
      registerCommand: (id: string, fn: (...args: unknown[]) => unknown) => { h.commands.set(id, fn); return { dispose() {} }; },
    },
  };
});

import { registerNextUpView } from './next-up-view';
import type { ArtifactStore } from '../state/artifact-store';

const state = {
  projectName: 'T',
  currentStep: 'vision',
  requirements: { functional: [{ id: 'FR-1', title: 'Order' }, { id: 'FR-2', title: 'Refund' }], nonFunctional: [], additional: [] },
  epics: [{ id: 'EPIC-1', title: 'E', status: 'in-progress', functionalRequirements: ['FR-1'], stories: [
    { id: 'S-1.1', title: 'Place order', status: 'ready-for-dev', acceptanceCriteria: [{ id: 'AC-1' }], requirementRefs: ['FR-1'] },
  ] }],
  testCases: [{ id: 'TC-1', title: 'T', status: 'passed', relatedRequirements: ['FR-1'] }],
} as unknown as BmadArtifacts;

function setup() {
  const store = { getState: () => state, onDidChangeArtifacts: () => ({ dispose() {} }) } as unknown as ArtifactStore;
  registerNextUpView({ subscriptions: [] } as never, store, () => null);
  return h.provider!;
}

function labels(provider: NonNullable<typeof h.provider>): string[] {
  return provider.getChildren().flatMap(step => {
    const item = provider.getTreeItem(step);
    return [`${item.label} (${item.description})`, ...provider.getChildren(step).map(row => {
      const r = provider.getTreeItem(row);
      return `  ${r.label} ${r.description} [${(r.iconPath as { id: string }).id}]`;
    })];
  });
}

describe('Next Up view', () => {
  beforeEach(() => { h.commands.clear(); h.quickPick.mockReset(); });

  it('groups waiting work by process step, with role, count and an icon per kind', () => {
    expect(labels(setup())).toEqual([
      '3. Plan the delivery (pm · 1)',
      '  FR-2 Refund [checklist]',
      '7. Design the tests (tester · 1)',
      '  FR-2 Refund [checklist]',
      '10. Implement (dev · 1)',
      '  S-1.1 Place order [book]',
    ]);
    expect(h.view.badge).toMatchObject({ value: 3 });
  });

  it('opens the artifact on click and filters to one role from the title bar', async () => {
    const provider = setup();
    const row = provider.getChildren(provider.getChildren()[0])[0];
    expect(provider.getTreeItem(row).command).toMatchObject({ command: 'agileagentcanvas.nextUp.open', arguments: ['FR-2'] });

    h.quickPick.mockResolvedValue('dev');
    await h.commands.get('agileagentcanvas.nextUp.filterRole')!();
    expect(labels(provider)).toEqual(['10. Implement (dev · 1)', '  S-1.1 Place order [book]']);
    expect(h.view.description).toBe('dev');

    h.quickPick.mockResolvedValue('reviewer');
    await h.commands.get('agileagentcanvas.nextUp.filterRole')!();
    expect(h.view.message).toBe('Nothing waiting on the reviewer.');
  });
});
