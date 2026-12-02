// What a save writes: the schema form of the document, repaired where repair helps.
import { describe, it, expect, beforeAll } from 'vitest';
import * as path from 'path';
import { schemaValidator } from './schema-validator';
import { conformToSchema, declaredType } from './schema-conform';

const meta = (artifactType: string) => ({ schemaVersion: '1.0.0', artifactType, timestamps: { created: '2026-12-02T00:00:00.000Z' } });
const story = (content: Record<string, unknown>): { metadata: Record<string, unknown>; content: Record<string, unknown> } => ({ metadata: meta('story'), content: { id: 'S-1.1', epicId: 'EPIC-1', title: 'A story', ...content } });

beforeAll(() => schemaValidator.init(path.resolve(__dirname, '..', '..', 'resources', '_aac')));

describe('conformToSchema', () => {
  it('leaves a passing document as it is', () => {
    const doc = story({ status: 'ready' });
    const result = conformToSchema(doc, 'story');
    expect(result).toMatchObject({ repaired: false, errors: [] });
    expect(result.doc).toEqual(doc);
  });

  it('saves alias values in their schema form, without changing the caller’s document', () => {
    const doc = story({ status: 'approved' });
    const result = conformToSchema(doc, 'story');
    expect((result.doc.content as { status: string }).status).toBe('ready');
    expect(doc.content.status).toBe('approved');
  });

  it('repairs what repair can fix', () => {
    const doc = { metadata: { artifactType: 'product-brief' }, content: { productName: 'P', targetUsers: ['Developers'] } };
    const result = conformToSchema(doc, 'product-brief');
    expect(result.repaired).toBe(true);
    expect(result.errors).toEqual([]);
    expect(schemaValidator.validate('product-brief', result.doc).errors).toEqual([]);
    expect((result.doc.content as { targetUsers: unknown[] }).targetUsers).toEqual([{ persona: 'Developers' }]);
  });

  it('keeps the document and reports the problem when repair cannot fix it', () => {
    const doc = story({ status: 'someday' });
    const result = conformToSchema(doc, 'story');
    expect(result.repaired).toBe(false);
    expect(result.doc).toBe(doc);
    expect(result.errors.join(' ')).toMatch(/status/);
  });

  it('leaves types without a schema alone', () => {
    const doc = { metadata: { artifactType: 'epic' }, content: { anything: true } };
    expect(conformToSchema(doc, 'epic')).toEqual({ doc, repaired: false, errors: [] });
    expect(conformToSchema(doc, undefined)).toEqual({ doc, repaired: false, errors: [] });
  });

  it('reads the declared type from metadata only', () => {
    expect(declaredType({ metadata: { artifactType: 'prd' } })).toBe('prd');
    expect(declaredType({ artifactType: 'prd' })).toBeUndefined();
    expect(declaredType({ metadata: { artifactType: '' } })).toBeUndefined();
  });
});
