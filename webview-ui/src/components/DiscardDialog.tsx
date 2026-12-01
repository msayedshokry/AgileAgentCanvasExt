import { useEffect, useId, useRef } from 'react';

interface DiscardDialogProps {
  /** Close the dialog and keep the unsaved changes (also what Esc does). */
  onKeep: () => void;
  /** Drop the unsaved changes and carry on. */
  onDiscard: () => void;
  /** Stacking order; App's navigation guard sits above everything. */
  zIndex?: number;
}

/** Marks an open discard dialog, so window-level key handlers elsewhere can stand aside. */
export const DISCARD_DIALOG_ATTR = 'data-discard-dialog';

/** Open dialogs, oldest first: only the top one answers keys (App's guard can open over the card page's). */
const openDialogs: object[] = [];

/** True while any unsaved-changes dialog is open. */
export function isDiscardDialogOpen(): boolean {
  return document.querySelector(`[${DISCARD_DIALOG_ATTR}]`) !== null;
}

/**
 * The "You have unsaved changes. Discard them?" modal.
 * It takes focus (on the safe choice), keeps Tab inside, answers Esc wherever focus is,
 * swallows other keys aimed at the page behind it, and gives focus back when it closes.
 */
export function DiscardDialog({ onKeep, onDiscard, zIndex }: DiscardDialogProps) {
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const onKeepRef = useRef(onKeep);
  onKeepRef.current = onKeep;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const token = {};
    openDialogs.push(token);
    keepRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || openDialogs[openDialogs.length - 1] !== token) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onKeepRef.current();
        return;
      }
      const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
      if (e.key === 'Tab' && buttons.length > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next].focus();
        return;
      }
      // Keys typed while focus sits behind the modal (after a click on the backdrop) go nowhere.
      if (!dialog.contains(e.target as Node)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      openDialogs.splice(openDialogs.indexOf(token), 1);
      if (previous?.isConnected && document.activeElement !== previous) previous.focus();
    };
  }, []);

  return (
    <div className="discard-overlay" style={zIndex !== undefined ? { zIndex } : undefined} {...{ [DISCARD_DIALOG_ATTR]: '' }}>
      <div ref={dialogRef} className="discard-dialog" role="alertdialog" aria-modal="true" aria-labelledby={messageId}>
        <p className="discard-message" id={messageId}>You have unsaved changes. Discard them?</p>
        <div className="discard-actions">
          <button ref={keepRef} className="btn btn-secondary" onClick={onKeep}>Keep Editing</button>
          <button className="btn btn-danger" onClick={onDiscard}>Discard</button>
        </div>
      </div>
    </div>
  );
}
