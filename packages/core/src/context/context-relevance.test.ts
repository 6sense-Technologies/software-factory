import { describe, expect, it } from 'vitest';
import { FakeEmbeddings } from '../../../adapters/src/fakes/fake-embeddings.js';
import { selectRelevantContext } from './context-relevance.js';
import type { ContextItem } from './context-types.js';

function item(
  partial: Partial<ContextItem> & Pick<ContextItem, 'id' | 'kind' | 'text'>,
): ContextItem {
  return {
    role: 'received',
    version: 1,
    sha256: partial.id,
    provenance: partial.id,
    required: false,
    score: 0,
    truncated: false,
    ...partial,
  };
}

describe('context relevance', () => {
  it('always keeps required items and ranks optional items into the remaining budget', async () => {
    const selected = await selectRelevantContext({
      stage: 'BUILD_RUNNING',
      query: 'health check session middleware',
      budget: 12,
      embeddings: new FakeEmbeddings({
        'health check session middleware': [1, 0],
        'approved spec for health': [1, 0],
        'session middleware notes': [0.9, 0.1],
        'payroll export notes': [0, 1],
      }),
      candidates: [
        item({ id: 'spec', kind: 'spec', text: 'approved spec for health' }),
        item({ id: 'know-session', kind: 'knowledge', text: 'session middleware notes' }),
        item({ id: 'know-payroll', kind: 'knowledge', text: 'payroll export notes' }),
      ],
    });
    expect(selected.selected.some((entry) => entry.id === 'spec' && entry.required)).toBe(true);
    expect(selected.retrievalMode).toBe('embedding');
    expect(selected.selected.some((entry) => entry.id === 'know-session')).toBe(true);
    expect(selected.omitted.some((entry) => entry.id === 'know-payroll')).toBe(true);
  });

  it('falls back to lexical ranking when embeddings are unavailable', async () => {
    const selected = await selectRelevantContext({
      stage: 'BUILD_RUNNING',
      query: 'health check endpoint',
      budget: 30,
      candidates: [
        item({ id: 'spec', kind: 'spec', text: 'health check endpoint' }),
        item({ id: 'know-health', kind: 'knowledge', text: 'health check handler lives in src' }),
        item({
          id: 'know-payroll',
          kind: 'knowledge',
          text: 'payroll export notes for finance only and unrelated',
        }),
      ],
    });
    expect(selected.retrievalMode).toBe('lexical');
    expect(selected.selected[0]?.id).toBe('spec');
    expect(selected.selected.some((entry) => entry.id === 'know-health')).toBe(true);
  });
});
