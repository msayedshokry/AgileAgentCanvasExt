import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const posted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: (m: Record<string, unknown>) => posted.push(m) } }));

import { DodChecklist, readDod } from './DodChecklist';
import { cardBrief } from './kanban-helpers';

const items = readDod({ items: [
  { id: 'DOD-1', item: 'Types check', required: true },
  { id: 'DOD-2', item: 'Docs updated', required: false },
  { id: 'DOD-3', item: 'Reviewed', required: true },
] });

beforeEach(() => { posted.length = 0; });

describe('Definition of Done checklist', () => {
  it('shows each item, tags the required ones, and counts what is left', () => {
    render(<DodChecklist artifactId="S-1.1" items={items} confirmed={['DOD-1']} />);
    expect(screen.getByText('Definition of Done: 1 of 2 required to confirm')).toBeTruthy();
    expect(screen.getAllByText('required')).toHaveLength(2);
    expect((screen.getByRole('checkbox', { name: /Types check/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('sends each tick or clear as one change', () => {
    render(<DodChecklist artifactId="S-1.1" items={items} confirmed={['DOD-1']} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Reviewed/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Types check/ }));
    expect(posted).toEqual([
      { type: 'kanban:setDodConfirmed', artifactId: 'S-1.1', id: 'DOD-3', checked: true },
      { type: 'kanban:setDodConfirmed', artifactId: 'S-1.1', id: 'DOD-1', checked: false },
    ]);
  });

  it('says when every required item is confirmed, and shows nothing without a Definition of Done', () => {
    render(<DodChecklist artifactId="S-1.1" items={items} confirmed={['DOD-1', 'DOD-3']} />);
    expect(screen.getByText('Definition of Done: all 2 required confirmed')).toBeTruthy();
    const { container } = render(<DodChecklist artifactId="S-1.2" items={[]} confirmed={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('reads only well-formed items and the card\'s confirmed ids', () => {
    expect(readDod({ items: [{ id: 'X' }, null, { id: 'D', item: 'ok' }] })).toEqual([{ id: 'D', item: 'ok', required: false, personOnly: false }]);
    expect(cardBrief({ id: 'S-1', metadata: { dodConfirmed: ['DOD-1', 7] } } as never).dodConfirmed).toEqual(['DOD-1']);
    expect(cardBrief({ id: 'S-1', metadata: { dodConfirmedBy: { 'DOD-1': 'agent:Dev', 'DOD-2': 3 } } } as never).dodConfirmedBy)
      .toEqual({ 'DOD-1': 'agent:Dev' });
  });

  it('shows who confirmed each ticked item, and marks items only a person may confirm', () => {
    render(<DodChecklist artifactId="S-1" confirmed={['DOD-1', 'DOD-2']} confirmedBy={{ 'DOD-1': 'agent:Dev', 'DOD-2': 'you' }}
      items={[{ id: 'DOD-1', item: 'Types check', required: true }, { id: 'DOD-2', item: 'Reviewed', required: true, personOnly: true }]} />);
    expect(screen.getByText('by Dev')).toBeTruthy();
    expect(screen.getByText('by you')).toBeTruthy();
    expect(screen.getByText('person')).toBeTruthy();
  });
});
