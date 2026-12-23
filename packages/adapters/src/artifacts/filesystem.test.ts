import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FilesystemArtifactStore } from './filesystem.js';

describe('filesystem artifacts', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('writes an immutable version and refuses a path that leaves the root', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'factory-artifacts-'));
    dirs.push(root);
    const store = new FilesystemArtifactStore(root);
    const saved = await store.put({
      issueKey: 'PROJ-1',
      runId: 'run',
      kind: 'spec',
      version: 1,
      ext: 'md',
      content: Buffer.from('# spec'),
    });
    expect((await store.get(saved.storagePath)).toString()).toBe('# spec');
    await expect(
      store.put({
        issueKey: 'PROJ-1',
        runId: 'run',
        kind: 'spec',
        version: 1,
        ext: 'md',
        content: Buffer.from('again'),
      }),
    ).rejects.toThrow(/immutable/);
    await expect(store.get('../secret')).rejects.toThrow(/escapes/);
  });
});
