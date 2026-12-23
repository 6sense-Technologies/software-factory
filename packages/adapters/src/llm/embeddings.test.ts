import { describe, expect, it } from 'vitest';
import { OpenAiEmbeddings, createEmbeddingClient } from './embeddings.js';

describe('openai embeddings', () => {
  it('returns vectors in input order', async () => {
    const client = new OpenAiEmbeddings({
      async create(body) {
        expect(body.model).toBe('text-embedding-3-small');
        expect(body.input).toEqual(['alpha', 'beta']);
        return {
          data: [
            { index: 1, embedding: [0, 1] },
            { index: 0, embedding: [1, 0] },
          ],
        };
      },
    });
    await expect(client.embed(['alpha', 'beta'])).resolves.toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  it('returns null when no OpenAI key is configured', () => {
    expect(createEmbeddingClient({})).toBeNull();
  });
});
