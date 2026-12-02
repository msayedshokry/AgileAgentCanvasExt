import { describe, expect, it } from 'vitest';
import { captureDraft, isTodoLine, lineRange, todoText } from './capture-draft';

describe('todoText', () => {
  it.each([
    ['  // TODO: handle the empty list', 'handle the empty list'],
    ['# FIXME(alice): retry on timeout', 'retry on timeout'],
    ['/* TODO - cache this */', 'cache this'],
    ['<!-- XXX: remove before release -->', 'remove before release'],
    ['// TODO', 'TODO'],
  ])('%s → %s', (line, expected) => {
    expect(todoText(line)).toBe(expected);
  });

  it('ignores words that only contain the marker', () => {
    expect(todoText('const todoList = [];')).toBeNull();
    expect(isTodoLine('const TODOS = 3;')).toBe(false);
  });
});

describe('lineRange', () => {
  it('uses one line or a span, 1-based', () => {
    expect(lineRange({ startLine: 4, endLine: 4 })).toBe('L5');
    expect(lineRange({ startLine: 4, endLine: 9 })).toBe('L5-L10');
  });
});

describe('captureDraft', () => {
  it('names a TODO card by the comment and points at the file', () => {
    const draft = captureDraft({ file: 'src/list.ts', startLine: 11, endLine: 11, text: '  // TODO: handle the empty list' });
    expect(draft?.title).toBe('handle the empty list');
    expect(draft?.references).toEqual([{
      source: 'src/list.ts', section: 'L12', relevance: 'The code this card is about', quote: '  // TODO: handle the empty list',
    }]);
    expect(draft?.notes).toContain('From src/list.ts:12.');
  });

  it('names a selection card by its first non-empty line', () => {
    expect(captureDraft({ file: 'a.ts', startLine: 0, endLine: 2, text: '\nfunction slow() {\n}' })?.title).toBe('function slow() {');
  });

  it('names a problem card after the problem', () => {
    const draft = captureDraft({ file: 'a.ts', startLine: 2, endLine: 2, text: 'x.foo()', problem: "Property 'foo' does not exist\nmore" });
    expect(draft?.title).toBe("Fix: Property 'foo' does not exist");
    expect(draft?.references?.[0].relevance).toBe('Where the problem is reported');
  });

  it('caps the quoted code', () => {
    const draft = captureDraft({ file: 'a.ts', startLine: 0, endLine: 99, text: `start\n${'x'.repeat(5000)}` });
    expect(draft?.references?.[0].quote?.length).toBe(2001);
  });

  it('returns null for blank text', () => {
    expect(captureDraft({ file: 'a.ts', startLine: 0, endLine: 0, text: '   ' })).toBeNull();
  });
});
