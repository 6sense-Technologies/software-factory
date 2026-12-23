import type { EmbeddingClient } from '@factory/core';

export class FakeEmbeddings implements EmbeddingClient {
  constructor(private readonly table: Record<string, number[]> = {}) {}

  async embed(texts: readonly string[]): Promise<number[][]> {
    return texts.map((text) => this.table[text] ?? hashVector(text));
  }
}

function hashVector(text: string): number[] {
  const vector = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let index = 0; index < text.length; index += 1) {
    const slot = index % vector.length;
    vector[slot] = (vector[slot] ?? 0) + text.charCodeAt(index) / 255;
  }
  return vector;
}
