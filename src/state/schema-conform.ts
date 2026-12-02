// ─── Bring an artifact document in line with its schema before it is saved ──
// Every save from the canvas, the chat tools and load-time migrations goes
// through writeJsonFile; agent edits made straight on disk go through
// conformArtifactFile. Both use the same repair the "Fix Schemas" button runs,
// so a file the extension writes passes its schema whenever repair can manage.

import { createLogger } from '../utils/logger';
import { schemaValidator } from './schema-validator';
import { repairArtifactData } from './schema-artifact-mapper';

const conformLogger = createLogger('schema-conform');

export interface ConformResult {
    /** The document to write: repaired when that removed problems, else the input. */
    readonly doc: Record<string, unknown>;
    /** True when `doc` is the repaired copy. */
    readonly repaired: boolean;
    /** Problems still left in `doc` (empty when it passes, or when it has no schema). */
    readonly errors: readonly string[];
}

/**
 * `doc` checked against the schema for `type`. The validator rewrites alias
 * values (`approved` → `ready`) to their canonical form in place, so it works
 * on a copy, which is returned as the canonical document.
 */
function check(type: string, doc: Record<string, unknown>, fileName: string): { canonical: Record<string, unknown>; errors: string[] } {
    const canonical = structuredClone(doc);
    return { canonical, errors: schemaValidator.validate(type, canonical, fileName).errors };
}

/**
 * The document as it should be saved. Unchanged when the validator is not set
 * up or its type has no schema. A passing document is saved with alias values
 * in their canonical form; a failing one is repaired, and the repaired copy is
 * used if it has fewer problems than the original.
 */
export function conformToSchema(doc: Record<string, unknown>, type: string | undefined, fileName = ''): ConformResult {
    if (!type || !schemaValidator.isInitialized() || !schemaValidator.getSchemaRelPath(type)) {
        return { doc, repaired: false, errors: [] };
    }
    const { canonical, errors: before } = check(type, doc, fileName);
    if (before.length === 0) return { doc: canonical, repaired: false, errors: [] };

    const repaired = check(type, repairArtifactData(doc, type, fileName) as Record<string, unknown>, fileName);
    const fixed = repaired.canonical;
    const after = repaired.errors;
    if (after.length >= before.length) {
        conformLogger.warn(`${fileName || type}: saved with ${before.length} schema problem(s) repair could not fix: ${before.slice(0, 3).join('; ')}`);
        return { doc, repaired: false, errors: before };
    }
    if (after.length > 0) {
        conformLogger.warn(`${fileName || type}: repaired ${before.length - after.length} schema problem(s); ${after.length} left: ${after.slice(0, 3).join('; ')}`);
    } else {
        conformLogger.debug(`${fileName || type}: repaired ${before.length} schema problem(s) before saving`);
    }
    return { doc: fixed, repaired: true, errors: after };
}

/** The artifact type a document declares, if any. */
export function declaredType(doc: Record<string, unknown>): string | undefined {
    const meta = doc.metadata;
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return undefined;
    const type = (meta as { artifactType?: unknown }).artifactType;
    return typeof type === 'string' && type ? type : undefined;
}
