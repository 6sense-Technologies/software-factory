export interface StatusMap {
  spec_review?: string;
  spec_approved?: string;
  in_review?: string;
  needs_human?: string;
  changes_requested?: string;
}

export function statusNameFor(statusKey: string, statuses: StatusMap): string | undefined {
  if (statusKey === 'spec_review') return statuses.spec_review;
  if (statusKey === 'in_review') return statuses.in_review;
  if (statusKey === 'needs_human') return statuses.needs_human;
  if (statusKey === 'spec_approved') return statuses.spec_approved;
  if (statusKey === 'changes_requested') return statuses.changes_requested;
  return undefined;
}
