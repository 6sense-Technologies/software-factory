import { FactoryError } from '../domain/errors.js';
import type { DiffStat } from '../ports/scm.js';
import { globMatch } from '../agent/permissions.js';
import { findSecrets } from '../security/secrets.js';

export class DiffGuardError extends FactoryError {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export interface DiffPolicy {
  maxFiles: number;
  maxLines: number;
  maxBinaryBytes: number;
  forbidden: readonly string[];
  extraSecrets?: readonly string[];
}

export function assertDiffAllowed(diff: DiffStat, policy: DiffPolicy): void {
  if (diff.files.length > policy.maxFiles) throw new DiffGuardError('too many files changed');
  const lines = diff.files.reduce((sum, file) => sum + file.additions + file.deletions, 0);
  if (lines > policy.maxLines) throw new DiffGuardError('too many lines changed');
  for (const file of diff.files) {
    if (policy.forbidden.some((pattern) => globMatch(pattern, file.path))) {
      throw new DiffGuardError(`forbidden path ${file.path}`);
    }
    if (file.binary && file.sizeBytes > policy.maxBinaryBytes) {
      throw new DiffGuardError(`binary too large ${file.path}`);
    }
  }
  if (findSecrets(diff.patch, policy.extraSecrets ?? []).length > 0) {
    throw new DiffGuardError('secret in diff');
  }
}
