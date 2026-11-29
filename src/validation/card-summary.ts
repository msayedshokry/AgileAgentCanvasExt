// ─── Per-card validation summaries ──────────────────────────────────────────
// Adds `validation: { errors, warnings, messages }` to canvas cards whose
// artifact has findings, so the card can show a badge. Returns new objects.

import type { ValidationReport } from './types';

export interface CardValidationSummary {
  errors: number;
  warnings: number;
  messages: string[];
}

export function attachValidationSummaries<T extends { id: string; validation?: unknown }>(
  cards: readonly T[],
  report: Readonly<ValidationReport>,
): (T | Omit<T, 'validation'> | (T & { validation: CardValidationSummary }))[] {
  const byId = new Map<string, CardValidationSummary>();
  for (const f of report.findings) {
    const current = byId.get(f.artifactId) ?? { errors: 0, warnings: 0, messages: [] };
    byId.set(f.artifactId, {
      errors: current.errors + (f.severity === 'error' ? 1 : 0),
      warnings: current.warnings + (f.severity === 'warning' ? 1 : 0),
      messages: [...current.messages, f.message],
    });
  }
  return cards.map(card => {
    const summary = byId.get(card.id);
    if (summary) return { ...card, validation: summary };
    if (card.validation === undefined) return card;
    const rest: Partial<T> = { ...card };
    delete rest.validation;
    return rest as Omit<T, 'validation'>;
  });
}
