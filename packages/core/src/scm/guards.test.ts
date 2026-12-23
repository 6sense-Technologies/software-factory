import { describe, expect, it } from 'vitest';
import type { DiffStat } from '../ports/scm.js';
import { assertPushable, workBranch } from './branch.js';
import { assertDiffAllowed } from './guards.js';

const policy = {
  maxFiles: 2,
  maxLines: 50,
  maxBinaryBytes: 100,
  forbidden: ['.github/', '**/*.env*'],
};

function diff(partial: Partial<DiffStat> = {}): DiffStat {
  return {
    files: [{ path: 'src/app.ts', additions: 3, deletions: 1, binary: false, sizeBytes: 10 }],
    patch: 'ok',
    ...partial,
  };
}

describe('diff guards', () => {
  it('accepts a small source diff and rejects guard violations', () => {
    expect(() => assertDiffAllowed(diff(), policy)).not.toThrow();
    expect(() =>
      assertDiffAllowed(
        diff({ files: [diff().files[0]!, diff().files[0]!, diff().files[0]!] }),
        policy,
      ),
    ).toThrow(/too many files/);
    expect(() =>
      assertDiffAllowed(
        diff({
          files: [
            {
              path: '.github/workflows/ci.yml',
              additions: 1,
              deletions: 0,
              binary: false,
              sizeBytes: 1,
            },
          ],
        }),
        policy,
      ),
    ).toThrow(/forbidden/);
    expect(() =>
      assertDiffAllowed(
        diff({
          files: [{ path: 'src/a.bin', additions: 0, deletions: 0, binary: true, sizeBytes: 500 }],
        }),
        policy,
      ),
    ).toThrow(/binary/);
    expect(() =>
      assertDiffAllowed(diff({ patch: 'ghp_abcdefghijklmnopqrstuvwxyz123456' }), policy),
    ).toThrow(/secret/);
  });

  it('reuses the factory branch and refuses protected branches', () => {
    expect(workBranch('PROJ-1')).toBe('factory/PROJ-1');
    expect(workBranch('PROJ-1', 'abcdef123456')).toBe('factory/PROJ-1-abcdef12');
    expect(() => assertPushable('factory/PROJ-1', 'main', ['main'])).not.toThrow();
    expect(() => assertPushable('main', 'main', ['main'])).toThrow(/protected/);
    expect(() => assertPushable('feature/x', 'main', ['main'])).toThrow(/protected/);
  });
});
