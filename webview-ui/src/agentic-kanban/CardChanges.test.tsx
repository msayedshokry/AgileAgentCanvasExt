// What a card's run changed in your checkout, with Show and Undo all.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CardChanges } from './CardChanges';

const postMessage = vi.fn();
vi.mock('../vscodeApi', () => ({ vscode: { postMessage: (m: unknown) => postMessage(m) } }));

beforeEach(() => { postMessage.mockClear(); cleanup(); });

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

describe("a card run's changes", () => {
  it('asks for them when no run is going, lists them, and shows or undoes them', () => {
    render(<CardChanges artifactId="S-1" running={false} />);
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:getCardChanges', artifactId: 'S-1' });
    send({ type: 'kanban:cardChanges', artifactId: 'S-1', undoable: true, changes: [{ file: 'src/graph.js', kind: 'added' }, { file: 'src/tasks.js', kind: 'modified' }] });
    expect(screen.getByText('src/graph.js')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the change to src/tasks.js' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:showCardChange', artifactId: 'S-1', file: 'src/tasks.js' });
    fireEvent.click(screen.getByRole('button', { name: 'Undo all' }));
    expect(postMessage).toHaveBeenCalledWith({ type: 'kanban:undoCardChanges', artifactId: 'S-1' });
  });

  it('says why changes it could not copy cannot be undone, and ignores other cards', () => {
    render(<CardChanges artifactId="S-1" running={false} />);
    send({ type: 'kanban:cardChanges', artifactId: 'S-2', undoable: true, changes: [{ file: 'x', kind: 'added' }] });
    expect(screen.queryByText('x')).toBeNull();
    send({ type: 'kanban:cardChanges', artifactId: 'S-1', undoable: false, changes: [{ file: 'big.bin', kind: 'modified' }] });
    expect(screen.queryByRole('button', { name: 'Undo all' })).toBeNull();
    expect(screen.getByText(/cannot be undone here/)).toBeTruthy();
  });

  it('shows nothing while a run is going, or when nothing changed', () => {
    const { container, rerender } = render(<CardChanges artifactId="S-1" running />);
    expect(postMessage).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
    rerender(<CardChanges artifactId="S-1" running={false} />);
    send({ type: 'kanban:cardChanges', artifactId: 'S-1', undoable: true, changes: [] });
    expect(container.innerHTML).toBe('');
  });
});
