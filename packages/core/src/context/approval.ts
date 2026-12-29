import type { Artifact, Feedback, RunEvent } from '../domain/types.js';
import { orderByPosition, payloadReason, payloadSpecs, type SpecPointer } from './events.js';

export function approvalAuthorizes(
  approval: Pick<Feedback, 'decision' | 'specVersion' | 'specSha256'> | null,
  spec: { version: number; sha256: string } | null,
): boolean {
  if (!approval || !spec) return false;
  return (
    approval.decision === 'approved' &&
    approval.specVersion === spec.version &&
    approval.specSha256 === spec.sha256 &&
    spec.sha256.length > 0
  );
}

export function authorizedSpec(
  specs: readonly Artifact[],
  events: readonly RunEvent[],
): SpecPointer | null {
  const latest = [...specs]
    .filter((item) => item.kind === 'spec')
    .sort((a, b) => a.version - b.version)
    .at(-1);
  if (!latest) return null;
  const ordered = orderByPosition(events);
  const readyIndex = lastIndex(ordered, (event) => {
    if (event.kind !== 'spec_ready') return false;
    return payloadSpecs(event.payload).some(
      (pointer) => pointer.sha256 === latest.sha256 && pointer.version === latest.version,
    );
  });
  if (readyIndex < 0) {
    const approvedIndex = lastIndex(ordered, (event) => event.kind === 'spec_approved');
    if (approvedIndex < 0) return null;
    if (ordered.slice(approvedIndex + 1).some((event) => event.kind === 'spec_rejected'))
      return null;
    const answered = ordered
      .slice(approvedIndex + 1)
      .some((event) => event.kind === 'info_provided');
    if (!answered && specs.filter((item) => item.kind === 'spec').length !== 1) return null;
    return { version: latest.version, sha256: latest.sha256 };
  }
  const afterReady = ordered.slice(readyIndex + 1);
  const approvedOffset = afterReady.findIndex((event) => event.kind === 'spec_approved');
  if (approvedOffset < 0) return null;
  const between = afterReady.slice(0, approvedOffset);
  if (between.some((event) => event.kind === 'spec_rejected' || event.kind === 'spec_ready'))
    return null;
  const afterApproval = afterReady.slice(approvedOffset + 1);
  if (afterApproval.some((event) => event.kind === 'spec_rejected' || event.kind === 'spec_ready')) {
    return null;
  }
  return { version: latest.version, sha256: latest.sha256 };
}

export function specWasApproved(events: readonly RunEvent[]): boolean {
  const ordered = orderByPosition(events);
  const approvedIndex = lastIndex(ordered, (event) => event.kind === 'spec_approved');
  if (approvedIndex < 0) return false;
  return !ordered.slice(approvedIndex + 1).some((event) => event.kind === 'spec_rejected');
}

export interface RejectedSpec {
  version: number;
  sha256: string;
  comment: string;
}

export function rejectedSpec(
  specs: readonly Artifact[],
  events: readonly RunEvent[],
): RejectedSpec | null {
  const ordered = orderByPosition(events);
  const rejectionIndex = lastIndex(ordered, (event) => event.kind === 'spec_rejected');
  if (rejectionIndex < 0) return null;
  const rejection = ordered[rejectionIndex];
  if (!rejection) return null;
  const ready = [...ordered.slice(0, rejectionIndex)]
    .reverse()
    .find((event) => event.kind === 'spec_ready');
  const pointer = ready ? payloadSpecs(ready.payload).at(-1) : undefined;
  const fallback = [...specs]
    .filter((item) => item.kind === 'spec')
    .sort((a, b) => a.version - b.version)
    .at(-1);
  const version = pointer?.version ?? fallback?.version;
  const hash = pointer?.sha256 ?? fallback?.sha256;
  if (version === undefined || !hash) return null;
  return {
    version,
    sha256: hash,
    comment: payloadReason(rejection.payload) ?? 'specification rejected',
  };
}

function lastIndex<T>(items: readonly T[], predicate: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item && predicate(item)) return index;
  }
  return -1;
}
