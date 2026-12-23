import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ArtifactKind, ArtifactRef, ArtifactStore } from '@factory/core';

export class FilesystemArtifactStore implements ArtifactStore {
  constructor(private readonly root: string) {}

  async put(input: {
    issueKey: string;
    runId: string;
    kind: ArtifactKind;
    version: number;
    ext: string;
    content: Buffer;
  }): Promise<ArtifactRef> {
    const relative = path.join(input.issueKey, input.runId, `${input.kind}-v${input.version}.${input.ext}`);
    const full = this.safe(relative);
    await mkdir(path.dirname(full), { recursive: true });
    try {
      await stat(full);
      throw new Error(`artifact version is immutable: ${relative}`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('artifact version')) throw error;
    }
    await writeFile(full, input.content, { flag: 'wx' });
    return {
      storagePath: relative,
      sha256: createHash('sha256').update(input.content).digest('hex'),
      sizeBytes: input.content.byteLength,
      kind: input.kind,
      version: input.version,
    };
  }

  async get(storagePath: string): Promise<Buffer> {
    return readFile(this.safe(storagePath));
  }

  async list(issueKey: string, kind?: ArtifactKind): Promise<ArtifactRef[]> {
    const issueDir = this.safe(issueKey);
    const refs: ArtifactRef[] = [];
    let runs: string[] = [];
    try {
      runs = await readdir(issueDir);
    } catch {
      return [];
    }
    for (const runId of runs) {
      const files = await readdir(path.join(issueDir, runId));
      for (const file of files) {
        const match = /^([a-z_]+)-v(\d+)\.[^.]+$/.exec(file);
        if (!match?.[1] || !match[2]) continue;
        const artifactKind = match[1] as ArtifactKind;
        if (kind && artifactKind !== kind) continue;
        const relative = path.join(issueKey, runId, file);
        const content = await readFile(this.safe(relative));
        refs.push({
          storagePath: relative,
          sha256: createHash('sha256').update(content).digest('hex'),
          sizeBytes: content.byteLength,
          kind: artifactKind,
          version: Number(match[2]),
        });
      }
    }
    return refs;
  }

  private safe(relative: string): string {
    const root = path.resolve(this.root);
    const full = path.resolve(root, relative);
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error('artifact path escapes the store');
    return full;
  }
}
