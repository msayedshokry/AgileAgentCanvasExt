// ─── The board's Inbox request also returns the process's next steps ─────────
// A board opened after the last Next Up change only learns the queue when it
// asks for its Inbox, so the answer must carry both.

import { describe, it, expect, vi } from 'vitest';

vi.mock('./needs-you', () => ({ needsYouList: () => [{ artifactId: 'S-1' }], dismissNeedsYou: () => undefined }));
vi.mock('../validation/next-up-view', () => ({
  boardNextUp: () => ({ items: [{ rank: 3, gap: 'plan the delivery', role: 'pm', id: 'FR-2', title: 'Refund', startable: true, boardRun: false }], total: 4 }),
}));

import { handleAgentUxMessage } from './agent-ux-messages';
import type { ArtifactStore } from '../state/artifact-store';

describe('kanban:getInbox', () => {
  it('posts the Inbox and the Next up list', async () => {
    const posted: unknown[] = [];
    const webview = { postMessage: async (m: unknown) => { posted.push(m); return true; } };
    expect(await handleAgentUxMessage({ type: 'kanban:getInbox' }, {} as ArtifactStore, webview as never)).toBe(true);
    expect(posted).toEqual([
      { type: 'kanban:inbox', items: [{ artifactId: 'S-1' }] },
      { type: 'kanban:nextUp', items: [expect.objectContaining({ id: 'FR-2', gap: 'plan the delivery' })], total: 4 },
    ]);
  });
});
