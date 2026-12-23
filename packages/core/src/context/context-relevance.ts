import { truncateMiddle } from '../agent/truncate.js';
import type { RunState } from '../domain/states.js';
import type { EmbeddingClient } from '../ports/embeddings.js';
import type { ContextItem, ContextItemRef, RetrievalMode } from './context-types.js';
import { estimateTokens, itemRef } from './context-versioning.js';
import { sha256 } from './hash.js';

const embeddingCache = new Map<string, number[]>();

const REQUIRED_KINDS: Readonly<Record<string, readonly string[]>> = {
  INPUT_CHECK: ['jira', 'srs', 'input_report'],
  SPEC_RUNNING: ['srs', 'input_report', 'jira', 'spec'],
  BUILD_RUNNING: ['spec', 'srs', 'input_report', 'jira'],
  TEST_RUNNING: ['spec', 'diff', 'summary'],
  CI_RUNNING: ['spec', 'diff', 'test_report'],
  PR_OPENING: ['spec', 'diff', 'test_report', 'ci_report'],
};

export interface RelevanceInput {
  stage: RunState;
  query: string;
  candidates: readonly ContextItem[];
  budget: number;
  embeddings?: EmbeddingClient | null;
  previousFailure?: string | null;
  changeRequest?: string | null;
  rejectionComment?: string | null;
}

export interface RelevanceResult {
  selected: ContextItem[];
  omitted: ContextItemRef[];
  tokenEstimate: number;
  retrievalMode: RetrievalMode;
}

export function requiredKindsFor(stage: RunState): readonly string[] {
  return REQUIRED_KINDS[stage] ?? [];
}

export async function selectRelevantContext(input: RelevanceInput): Promise<RelevanceResult> {
  const requiredKinds = new Set(requiredKindsFor(input.stage));
  const required: ContextItem[] = [];
  const optional: ContextItem[] = [];
  for (const candidate of input.candidates) {
    const requiredItem =
      requiredKinds.has(candidate.kind) ||
      (candidate.kind === 'event' &&
        ((input.previousFailure && candidate.text.includes(input.previousFailure.slice(0, 40))) ||
          (input.changeRequest && candidate.text === input.changeRequest) ||
          (input.rejectionComment && candidate.text === input.rejectionComment)));
    if (requiredItem) required.push({ ...candidate, required: true, role: 'received' });
    else optional.push({ ...candidate, required: false });
  }

  const ranked = await rankOptional(optional, input.query, input.embeddings);
  const selected: ContextItem[] = [];
  let used = 0;
  for (const item of required) {
    const fitted = fitRequired(item, Math.max(1, input.budget - used));
    selected.push(fitted);
    used += estimateTokens(fitted.text);
  }
  const omitted: ContextItemRef[] = [];
  for (const item of ranked.items) {
    const cost = estimateTokens(item.text);
    if (used + cost <= input.budget) {
      selected.push({ ...item, role: 'received' });
      used += cost;
    } else {
      omitted.push(itemRef(item));
    }
  }
  return {
    selected,
    omitted,
    tokenEstimate: used,
    retrievalMode: ranked.mode,
  };
}

async function rankOptional(
  items: readonly ContextItem[],
  query: string,
  embeddings?: EmbeddingClient | null,
): Promise<{ items: ContextItem[]; mode: RetrievalMode }> {
  if (items.length === 0) return { items: [], mode: embeddings ? 'embedding' : 'lexical' };
  if (embeddings) {
    try {
      const vectors = await embedCached(embeddings, [query, ...items.map((item) => item.text)]);
      const queryVector = vectors[0];
      if (queryVector) {
        const scored = items.map((item, index) => ({
          ...item,
          score: cosine(queryVector, vectors[index + 1] ?? []),
        }));
        scored.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
        return { items: scored, mode: 'embedding' };
      }
    } catch {
      // Fall through to lexical ranking when the embedding provider fails.
    }
  }
  const scored = items.map((item) => ({ ...item, score: lexicalScore(query, item.text) }));
  scored.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  return { items: scored, mode: 'lexical' };
}

function fitRequired(item: ContextItem, remaining: number): ContextItem {
  const maxChars = Math.max(48, remaining * 4);
  if (item.text.length <= maxChars) return { ...item, truncated: false };
  const clipped = truncateMiddle(item.text, maxChars);
  return { ...item, text: clipped.text, truncated: clipped.truncated };
}

export function lexicalScore(query: string, text: string): number {
  const queryTokens = tokens(query);
  if (queryTokens.size === 0) return 0;
  const textTokens = tokens(text);
  let hits = 0;
  for (const token of queryTokens) {
    if (textTokens.has(token)) hits += 1;
  }
  return hits / queryTokens.size;
}

export function cosine(left: readonly number[], right: readonly number[]): number {
  const length = Math.min(left.length, right.length);
  if (length === 0) return 0;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

async function embedCached(
  embeddings: EmbeddingClient,
  texts: readonly string[],
): Promise<number[][]> {
  const missing: string[] = [];
  const missingIndex: number[] = [];
  const vectors: Array<number[] | undefined> = texts.map((text, index) => {
    const cached = embeddingCache.get(sha256(text));
    if (cached) return cached;
    missing.push(text);
    missingIndex.push(index);
    return undefined;
  });
  if (missing.length > 0) {
    const fresh = await embeddings.embed(missing);
    for (let index = 0; index < missing.length; index += 1) {
      const text = missing[index];
      const vector = fresh[index];
      const slot = missingIndex[index];
      if (!text || !vector || slot === undefined) continue;
      embeddingCache.set(sha256(text), vector);
      vectors[slot] = vector;
    }
  }
  return vectors.map((vector) => vector ?? []);
}

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/i)
      .filter((token) => token.length > 2),
  );
}
