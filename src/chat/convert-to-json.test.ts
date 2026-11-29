// /convert-to-json asks the board's agent and reads its answer as one epics document.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../workflow/harness/board-ask', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workflow/harness/board-ask')>()),
  askBoardModel: vi.fn(),
}));

import { askBoardModel, NO_MODEL_ERROR } from '../workflow/harness/board-ask';
import { convertWithBoardAgent, readConversion, withEpicsMetadata } from './convert-to-json';

const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) } as never;
const doc = { metadata: { schemaVersion: '1.0.0' }, content: { epics: [{ id: 'EPIC-1', title: 'Core', stories: [{ id: 'S-1', title: 'CRUD' }] }] } };

describe('reading a converted epics document', () => {
  it('accepts the epics object, fenced or bare', () => {
    expect(readConversion(JSON.stringify(doc))).toEqual({ ok: true, data: doc });
    expect(readConversion('```json\n' + JSON.stringify(doc) + '\n```')).toEqual({ ok: true, data: doc });
  });

  it('rejects a list, an object without content.epics, and text that is not JSON', () => {
    expect(readConversion(JSON.stringify([doc]))).toEqual({ ok: false, error: 'expected one JSON object, got a list' });
    expect(readConversion(JSON.stringify({ metadata: {} }))).toEqual({ ok: false, error: 'the JSON has no content.epics list' });
    expect(readConversion('Sorry, I cannot do that.')).toMatchObject({ ok: false });
  });
});

describe('the metadata the epics schema requires', () => {
  it('is set by the extension, keeping what the model added', () => {
    const now = new Date('2026-11-29T12:00:00.000Z');
    expect(withEpicsMetadata({ metadata: { projectName: 'TaskFlow', schemaVersion: 'v1' }, content: doc.content }, now).metadata).toEqual({
      projectName: 'TaskFlow', schemaVersion: '1.0.0', artifactType: 'epics',
      timestamps: { created: '2026-11-29T12:00:00.000Z', lastModified: '2026-11-29T12:00:00.000Z' },
    });
    expect(withEpicsMetadata({ metadata: { schemaVersion: '2.1.0' }, content: doc.content }, now).metadata?.schemaVersion).toBe('2.1.0');
  });
});

describe("converting with the board's agent", () => {
  it('asks for the epics schema under the convert-to-json workflow and says who converted', async () => {
    vi.mocked(askBoardModel).mockResolvedValueOnce({ ok: true, text: JSON.stringify(doc), via: 'Claude Code' });
    expect(await convertWithBoardAgent('Convert', token)).toMatchObject({ ok: true, data: { content: doc.content }, via: 'Claude Code' });
    expect(vi.mocked(askBoardModel).mock.calls[0][1]).toMatchObject({ workflowId: 'convert-to-json', artifactType: 'epics' });
  });

  it("passes on the agent's error, and marks when there is no agent or model", async () => {
    vi.mocked(askBoardModel).mockResolvedValueOnce({ ok: false, error: 'Claude Code gave no answer: not signed in' });
    expect(await convertWithBoardAgent('Convert', token)).toEqual({ ok: false, error: 'Claude Code gave no answer: not signed in', noModel: false });
    vi.mocked(askBoardModel).mockResolvedValueOnce({ ok: false, error: NO_MODEL_ERROR });
    expect(await convertWithBoardAgent('Convert', token)).toMatchObject({ ok: false, noModel: true });
  });
});
