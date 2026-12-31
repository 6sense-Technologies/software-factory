import type { ContextItem, KnowledgeView } from '../context-types.js';

export function loadKnowledgeSource(knowledge: readonly KnowledgeView[]): ContextItem[] {
  return knowledge.map((item) => ({
    id: item.id,
    kind: 'knowledge',
    role: 'received' as const,
    version: item.version,
    sha256: item.contentSha256,
    provenance: `knowledge:${item.projectKey}:${item.slug}@${item.version}`,
    text: `# ${item.title}\nSource: ${item.source}\n\n${item.content}`,
    required: false,
    score: 0,
    truncated: false,
    knowledge: item,
  }));
}
