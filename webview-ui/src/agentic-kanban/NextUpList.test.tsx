import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const posted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: (m: Record<string, unknown>) => posted.push(m) } }));

import { NextUpList, readNextUp } from './NextUpList';
import { InboxView } from './Inbox';

const data = readNextUp({
  total: 11,
  items: [
    { rank: 3, gap: 'plan the delivery', role: 'pm', id: 'FR-2', title: 'Refund', startable: true, boardRun: false },
    { rank: 10, gap: 'implement', role: 'dev', id: 'S-1.1', title: 'Place order', startable: true, boardRun: true },
    { rank: 1, gap: 'fix the model', role: 'pm', id: 'S-9', title: '', startable: false, boardRun: false },
  ],
});
const noop = () => undefined;

beforeEach(() => { posted.length = 0; });

describe('Next up list', () => {
  it('lists the waiting steps with their place in the process and how many more there are', () => {
    render(<NextUpList data={data} onOpenCard={noop} />);
    expect(screen.getByRole('region', { name: 'Next up in the process' })).toBeTruthy();
    expect(screen.getByText('Plan the delivery')).toBeTruthy();
    expect(screen.getByText('8 more in the Next Up view in the sidebar.')).toBeTruthy();
  });

  it('starts a step by id and step only: Run for a ready story, Start for the rest, nothing for model errors', () => {
    const open = vi.fn();
    render(<NextUpList data={data} onOpenCard={open} />);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(posted).toEqual([
      { type: 'kanban:nextUpStart', id: 'S-1.1', gap: 'implement' },
      { type: 'kanban:nextUpStart', id: 'FR-2', gap: 'plan the delivery' },
    ]);
    expect(screen.getAllByRole('button', { name: /^(Run|Start)$/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'S-1.1' }));
    expect(open).toHaveBeenCalledWith('S-1.1');
  });

  it('drops malformed items from the message and shows nothing when the queue is empty', () => {
    expect(readNextUp({ items: [{ id: 1 }, null, 'x'], total: 'many' })).toEqual({ items: [], total: 0 });
    const { container } = render(<NextUpList data={{ items: [], total: 0 }} onOpenCard={noop} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows under what needs you in the Inbox', () => {
    render(<InboxView entries={[]} approval={null} onRespondApproval={noop} onOpenCard={noop} nextUp={data} />);
    expect(screen.getByText(/Nothing needs you/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Next up in the process' })).toBeTruthy();
  });
});
