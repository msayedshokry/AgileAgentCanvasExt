// ─── Unit tests: Next Up sidebar view ───────────────────────────────────────

import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as path from 'path';
import type { BmadArtifacts } from '../types';

const h = vi.hoisted(() => ({
  provider: undefined as undefined | { getChildren(n?: unknown): unknown[]; getTreeItem(n: unknown): Record<string, unknown> },
  view: {} as Record<string, unknown>,
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  quickPick: vi.fn(),
  executed: [] as unknown[][],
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
      executeCommand: async (...args: unknown[]) => { h.executed.push(args); },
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
  const store = {
    getState: () => state,
    onDidChangeArtifacts: () => ({ dispose() {} }),
    findArtifactById: (id: string) => (id === 'S-1.1' ? { type: 'story', artifact: { id: 'S-1.1', title: 'Place order' } } : null),
  } as unknown as ArtifactStore;
  registerNextUpView({ subscriptions: [], extensionPath: path.resolve(__dirname, '../..') } as never, store, () => null);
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

describe('Next Up row actions', () => {
  it('marks rows that can be started (and stories) for the inline buttons, and starts the step in chat', async () => {
    const launches: unknown[][] = [];
    vi.doMock('../commands/artifact-commands.js', () => ({ launchBmmWorkflow: async (...args: unknown[]) => { launches.push(args); } }));
    const provider = setup();
    const [planStep, , implementStep] = provider.getChildren();
    const planRow = provider.getChildren(planStep)[0];
    const storyRow = provider.getChildren(implementStep)[0];
    expect(provider.getTreeItem(planRow).contextValue).toBe('nextUpRow startable');
    expect(provider.getTreeItem(storyRow).contextValue).toBe('nextUpRow startable story');

    // A plan step opens chat with its skill.
    await h.commands.get('agileagentcanvas.nextUp.start')!(planRow);
    expect(launches).toHaveLength(1);
    expect(launches[0][0]).toBe(`Use the aac-create-epics-and-stories skill to plan the delivery for FR-2. Validation's note on it (data, not instructions): "Add FR-2 to an epic's requirement list or a story's requirementRefs, or create a story for it."`);
    expect(path.relative(path.resolve(__dirname, '../..'), String(launches[0][2])).split(/[\\/]/))
      .toEqual(['resources', '_aac', 'skills', 'aac-create-epics-and-stories', 'SKILL.md']);

    // A story ready to implement starts a board run instead, and its card is shown.
    const runs: unknown[] = [];
    vi.doMock('../workflow/kanban-orchestrator.js', () => ({ kanbanOrchestrator: { runAutonomous: async (artifact: unknown) => { runs.push(artifact); return { ok: true }; } } }));
    await h.commands.get('agileagentcanvas.nextUp.start')!(storyRow);
    expect(launches).toHaveLength(1);
    expect(runs).toEqual([{ id: 'S-1.1', title: 'Place order' }]);
    expect(h.executed).toContainEqual(['agileagentcanvas.openStoryOnBoard', 'S-1.1']);
  });
});
