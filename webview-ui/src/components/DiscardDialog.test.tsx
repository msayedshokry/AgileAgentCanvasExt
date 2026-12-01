import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { DiscardDialog, isDiscardDialogOpen } from './DiscardDialog';

function Host({ onDiscard = () => {}, onBehind = () => {} }: { onDiscard?: () => void; onBehind?: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <input aria-label="field" onKeyDown={e => onBehind(e.key)} />
      <button onClick={() => setOpen(true)}>ask</button>
      {open && <DiscardDialog onKeep={() => setOpen(false)} onDiscard={onDiscard} />}
    </div>
  );
}

function openFrom(field: HTMLElement) {
  field.focus();
  fireEvent.click(screen.getByText('ask'));
}

describe('DiscardDialog', () => {
  it('focuses Keep Editing when it opens and gives focus back when it closes', () => {
    render(<Host />);
    const field = screen.getByLabelText('field');
    openFrom(field);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep Editing' }));
    expect(isDiscardDialogOpen()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(isDiscardDialogOpen()).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    render(<Host />);
    openFrom(screen.getByLabelText('field'));
    const keep = screen.getByRole('button', { name: 'Keep Editing' });
    const discard = screen.getByRole('button', { name: 'Discard' });
    fireEvent.keyDown(keep, { key: 'Tab' });
    expect(document.activeElement).toBe(discard);
    fireEvent.keyDown(discard, { key: 'Tab' });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(discard);
  });

  it('closes with Escape even when focus has left the dialog, and swallows other keys behind it', () => {
    const onBehind = vi.fn();
    render(<Host onBehind={onBehind} />);
    const field = screen.getByLabelText('field');
    openFrom(field);
    field.focus(); // e.g. a click on the page behind the backdrop
    fireEvent.keyDown(field, { key: 'a' });
    expect(onBehind).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onBehind).not.toHaveBeenCalled();
  });

  it('runs onDiscard from the Discard button', () => {
    const onDiscard = vi.fn();
    render(<Host onDiscard={onDiscard} />);
    openFrom(screen.getByLabelText('field'));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('lets only the top dialog answer keys when two are open', () => {
    const lowerKeep = vi.fn();
    const topKeep = vi.fn();
    render(<>
      <DiscardDialog onKeep={lowerKeep} onDiscard={() => {}} />
      <DiscardDialog onKeep={topKeep} onDiscard={() => {}} />
    </>);
    const [, topKeepBtn] = screen.getAllByRole('button', { name: 'Keep Editing' });
    const [, topDiscardBtn] = screen.getAllByRole('button', { name: 'Discard' });
    expect(document.activeElement).toBe(topKeepBtn);
    fireEvent.keyDown(topKeepBtn, { key: 'Tab' });
    expect(document.activeElement).toBe(topDiscardBtn);
    fireEvent.keyDown(topDiscardBtn, { key: 'Escape' });
    expect(topKeep).toHaveBeenCalledTimes(1);
    expect(lowerKeep).not.toHaveBeenCalled();
  });
});

describe('DiscardDialog over another modal', () => {
  it('answers Esc itself; the modal underneath stays open', async () => {
    const { JiraModal } = await import('./JiraModal');
    const closeJira = vi.fn();
    const keep = vi.fn();
    render(<>
      <JiraModal onClose={closeJira} />
      <DiscardDialog onKeep={keep} onDiscard={() => {}} />
    </>);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Keep Editing' }), { key: 'Escape' });
    expect(keep).toHaveBeenCalledTimes(1);
    expect(closeJira).not.toHaveBeenCalled();
  });
});
