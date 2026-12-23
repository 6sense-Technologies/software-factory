import { createHash } from 'node:crypto';
import type { ArtifactKind, ArtifactRef, ArtifactStore } from '@factory/core';

export class MemoryArtifactStore implements ArtifactStore {
  private readonly objects = new Map<string, Buffer>();

  async put(input: {
    issueKey: string;
    runId: string;
    kind: ArtifactKind;
    version: number;
    ext: string;
    content: Buffer;
  }): Promise<ArtifactRef> {
    const storagePath = `artifacts/${input.issueKey}/${input.runId}/${input.kind}-v${input.version}.${input.ext}`;
    if (this.objects.has(storagePath)) {
      throw new Error(`artifact version is immutable: ${storagePath}`);
    }
    this.objects.set(storagePath, Buffer.from(input.content));
    return {
      storagePath,
      sha256: createHash('sha256').update(input.content).digest('hex'),
      sizeBytes: input.content.byteLength,
      kind: input.kind,
      version: input.version,
    };
  }

  async get(storagePath: string): Promise<Buffer> {
    const content = this.objects.get(storagePath);
    if (!content) throw new Error(`artifact not found: ${storagePath}`);
    return Buffer.from(content);
  }

  async list(issueKey: string, kind?: ArtifactKind): Promise<ArtifactRef[]> {
    const prefix = `artifacts/${issueKey}/`;
    const refs: ArtifactRef[] = [];
    for (const [storagePath, content] of this.objects) {
      if (!storagePath.startsWith(prefix)) continue;
      const file = storagePath.slice(storagePath.lastIndexOf('/') + 1);
      const match = /^([a-z_]+)-v(\d+)\./.exec(file);
      if (!match?.[1] || !match[2]) continue;
      const foundKind = match[1] as ArtifactKind;
      if (kind && foundKind !== kind) continue;
      refs.push({
        storagePath,
        sha256: createHash('sha256').update(content).digest('hex'),
        sizeBytes: content.byteLength,
        kind: foundKind,
        version: Number(match[2]),
      });
    }
    return refs;
  }
}
