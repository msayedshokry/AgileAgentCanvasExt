// ─── Regression: findArtifactById resolves every requirement category ────────
// Stories reference additional requirements (e.g. ADD-1) via requirementRefs.
// The relational harness guard resolves those ids through findArtifactById,
// so a missing category would wrongly block a story transition.

import { describe, it, expect } from 'vitest';
import { findArtifactById } from './artifact-merge';
import type { BmadArtifacts } from '../types';

const state = {
    requirements: {
        functional: [{ id: 'FR-1' }],
        nonFunctional: [{ id: 'NFR-1' }],
        additional: [{ id: 'ADD-1' }],
    },
    epics: [],
} as unknown as BmadArtifacts;

describe('findArtifactById — requirements', () => {
    it.each(['FR-1', 'NFR-1', 'ADD-1'])('resolves %s as a requirement', (id) => {
        expect(findArtifactById(state, id)).toEqual({ type: 'requirement', artifact: { id } });
    });

    it('returns null for an unknown requirement id', () => {
        expect(findArtifactById(state, 'ADD-404')).toBeNull();
    });
});
