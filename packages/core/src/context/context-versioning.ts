import { sha256 } from './hash.js';
import type { ContextItem, ContextItemRef } from './context-types.js';

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function itemRef(item: ContextItem | ContextItemRef): ContextItemRef {
  return {
    id: item.id,
    kind: item.kind,
    version: item.version,
    sha256: item.sha256,
    provenance: item.provenance,
  };
}

export function hashContext(items: readonly ContextItemRef[]): string {
  const canonical = [...items]
    .map((item) => `${item.id}@${item.version}:${item.sha256}:${item.provenance}`)
    .sort()
    .join('\n');
  return sha256(canonical);
}
