// /convert-to-json reads the model's answer as one epics document.
import { describe, it, expect } from 'vitest';
import { readConversion } from './convert-to-json';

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
