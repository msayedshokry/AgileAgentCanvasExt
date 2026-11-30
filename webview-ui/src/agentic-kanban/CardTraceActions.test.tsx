import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const post = vi.hoisted(() => vi.fn());
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: post } }));

import { CardTraceActions } from './CardTraceActions';
import { CardSignalChips } from '../components/CardSignalChips';
import { traceState } from './kanban-helpers';
import type { KanbanItem } from '../components/kanban/KanbanTypes';

const story = (over: Partial<KanbanItem> = {}) => ({ id: 'S-1.1', key: 'S-1.1', title: 'S', status: 'done', type: 'story', ...over }) as KanbanItem;

describe('card trace actions', () => {
  beforeEach(() => post.mockClear());

  it('signs a story off, and shows an outdated sign-off', () => {
    render(<CardTraceActions item={story({ signOff: { by: 'Ada', at: '2026-11-01T09:00:00Z', outdated: true } })} />);
    expect(screen.getByText(/Signed off by Ada on 2026-11-01 — changed since/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign off again' }));
    expect(post).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-1.1', signal: 'sign-off' });
  });

  it('offers the confirm fix for a suspect link, and leaves draft tests to the thread view', () => {
    const fixes = [
      { message: 'S-1.1: FR-1 changed after S-1.1 was done against it', kind: 'fix' as const, title: 'Confirm S-1.1 still fits FR-1' },
      { message: 'S-1.1: AC-2 untested', kind: 'draft-test' as const, title: 'Create a draft test case for AC-2 of S-1.1' },
    ];
    render(<CardTraceActions item={story({ fixes })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm still fits FR-1' }));
    expect(post).toHaveBeenCalledWith({ type: 'applyCardFix', id: 'S-1.1', message: fixes[0].message, kind: 'fix' });
    expect(screen.queryByText(/draft test case/)).toBeNull();
  });

  it('reads sign-off and fixes from the artifact, ignoring junk', () => {
    expect(traceState({ id: 'S', signOff: { by: 'A', at: 't' }, fixes: [{ message: 'm', kind: 'fix', title: 't' }, { kind: 'nope' }] } as never))
      .toEqual({ signOff: { by: 'A', at: 't', outdated: false }, fixes: [{ message: 'm', kind: 'fix', title: 't' }] });
  });

  it('shows suspect, quarantine and sign-off chips on canvas cards', () => {
    render(<CardSignalChips artifact={{ id: 'S-1.1', suspect: ['FR-1'], quarantined: ['TC-2'], signOff: { by: 'A', at: '2026-11-01', outdated: false } } as never} />);
    expect(screen.getByText('⚠ changed 1')).toBeTruthy();
    expect(screen.getByText('⏸ 1')).toBeTruthy();
    fireEvent.click(screen.getByText('✓ signed'));
    expect(post).toHaveBeenCalledWith({ type: 'cardSignal', id: 'S-1.1', signal: 'sign-off' });
  });
});
