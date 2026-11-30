// Readers for codeburn JSON. Samples are trimmed from real codeburn 0.9.28 output.
import { describe, it, expect } from 'vitest';
import { readSummary, readModelRows, readExportPeriods, normalizePeriod, formatUsd, formatCount } from './codeburn-json';

const report09 = {
  period: 'Last 7 Days',
  periodKey: 'week',
  overview: {
    cost: 2932.38, netCost: 2932.38, savings: 0, calls: 26456, sessions: 284,
    tokens: { input: 494547, output: 19097290, cacheRead: 9053343750, cacheWrite: 100617821 },
  },
};

const model09 = {
  provider: 'claude', providerDisplayName: 'Claude', model: 'claude-opus-5-5', modelDisplayName: 'Opus 5.5',
  inputTokens: 119348, outputTokens: 42088895, totalTokens: 20663576950, calls: 58806, costUSD: 6681.62,
};

describe('readSummary', () => {
  it('reads report JSON from overview, summing the token kinds (codeburn 0.9)', () => {
    expect(readSummary(report09)).toEqual({
      cost: 2932.38, sessions: 284, calls: 26456,
      tokens: 494547 + 19097290 + 9053343750 + 100617821,
    });
  });

  it("reads status JSON from today's totals", () => {
    expect(readSummary({ currency: 'USD', today: { cost: 736.21, calls: 5546 }, month: { cost: 7245.25 } }))
      .toEqual({ cost: 736.21, calls: 5546, tokens: undefined, sessions: undefined });
  });

  it('reads the 0.8 shape (cost.total, tokens.total)', () => {
    expect(readSummary({ cost: { total: 3.5 }, tokens: { total: 1200 }, sessions: 4 }))
      .toEqual({ cost: 3.5, tokens: 1200, sessions: 4, calls: undefined });
  });

  it('returns undefined when no cost is present', () => {
    expect(readSummary({ overview: {} })).toBeUndefined();
    expect(readSummary('not json')).toBeUndefined();
    expect(readSummary(null)).toBeUndefined();
  });
});

describe('readModelRows', () => {
  it('reads costUSD and display names from the 0.9 list', () => {
    expect(readModelRows([model09])).toEqual([
      { model: 'Opus 5.5', provider: 'Claude', tokens: 20663576950, cost: 6681.62, calls: 58806 },
    ]);
  });

  it('reads cost / totalCost from older rows wrapped in {models}', () => {
    expect(readModelRows({ models: [{ name: 'gpt-4o', provider: 'copilot', tokens: 10, totalCost: 0.5 }] }))
      .toEqual([{ model: 'gpt-4o', provider: 'copilot', tokens: 10, cost: 0.5, calls: 0 }]);
  });

  it('returns no rows for anything else', () => {
    expect(readModelRows(undefined)).toEqual([]);
    expect(readModelRows({ models: 'x' })).toEqual([]);
  });
});

describe('readExportPeriods', () => {
  it('reads the Today / 7 Days / 30 Days rows of an export file', () => {
    const file = {
      schema: 'codeburn.export.v3',
      summary: [
        { period: 'Today', cost: 735.19, saved: 0, apiCalls: 5538, sessions: 51, projects: 7 },
        { period: '7 Days', cost: 2928.55, apiCalls: 26000, sessions: 280 },
        { period: 'broken' },
      ],
    };
    expect(readExportPeriods(file)).toEqual([
      { period: 'Today', cost: 735.19, calls: 5538, sessions: 51, tokens: undefined },
      { period: '7 Days', cost: 2928.55, calls: 26000, sessions: 280, tokens: undefined },
    ]);
  });

  it('returns no rows without a summary list', () => {
    expect(readExportPeriods({})).toEqual([]);
  });
});

describe('normalizePeriod', () => {
  it('maps the old 7days / 30d names to what codeburn accepts', () => {
    expect(normalizePeriod('7days')).toBe('week');
    expect(normalizePeriod('7d')).toBe('week');
    expect(normalizePeriod('30d')).toBe('30days');
    expect(normalizePeriod(' Today ')).toBe('today');
    expect(normalizePeriod('month')).toBe('month');
  });
});

describe('formatting', () => {
  it('formats dollars and counts', () => {
    expect(formatUsd(6681.617)).toBe('$6,681.62');
    expect(formatCount(20663576950)).toBe('20,663,576,950');
    expect(formatCount(undefined)).toBe('-');
  });
});
