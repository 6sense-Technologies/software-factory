import type { EmbeddingClient } from '@factory/core';
import OpenAI from 'openai';

export interface OpenAiEmbeddingClient {
  create(body: { model: string; input: string[] }): Promise<{
    data: Array<{ embedding: number[]; index: number }>;
  }>;
}

export class OpenAiEmbeddings implements EmbeddingClient {
  constructor(
    private readonly client: OpenAiEmbeddingClient,
    private readonly model = 'text-embedding-3-small',
  ) {}

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const response = await this.client.create({ model: this.model, input: [...texts] });
    return [...response.data]
      .sort((left, right) => left.index - right.index)
      .map((item) => item.embedding);
  }
}

export function createOpenAiEmbeddings(
  apiKey: string,
  model = 'text-embedding-3-small',
): EmbeddingClient {
  const client = new OpenAI({ apiKey });
  return new OpenAiEmbeddings(
    {
      create: (body) => client.embeddings.create(body),
    },
    model,
  );
}

export function createEmbeddingClient(env: { OPENAI_API_KEY?: string }): EmbeddingClient | null {
  if (!env.OPENAI_API_KEY) return null;
  return createOpenAiEmbeddings(env.OPENAI_API_KEY);
}
