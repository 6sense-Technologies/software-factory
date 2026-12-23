import type { ArtifactKind } from '../domain/states.js';

export interface ArtifactRef {
  storagePath: string;
  sha256: string;
  sizeBytes: number;
  kind: ArtifactKind;
  version: number;
}

export interface ArtifactStore {
  put(input: {
    issueKey: string;
    runId: string;
    kind: ArtifactKind;
    version: number;
    ext: string;
    content: Buffer;
  }): Promise<ArtifactRef>;
  get(storagePath: string): Promise<Buffer>;
  list(issueKey: string, kind?: ArtifactKind): Promise<ArtifactRef[]>;
}
