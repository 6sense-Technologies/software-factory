export interface DiffFile {
  path: string;
  additions: number;
  deletions: number;
  binary: boolean;
  sizeBytes: number;
}

export interface DiffStat {
  files: DiffFile[];
  patch: string;
}

export interface PullRequestRef {
  url: string;
  number: number;
  created: boolean;
  state: 'open' | 'closed' | 'merged';
}

export interface ScmPort {
  ensureCheckout(input: { baseBranch: string }): Promise<void>;
  ensureWorkBranch(input: {
    repo: string;
    baseBranch: string;
    branch: string;
  }): Promise<{ created: boolean }>;
  commitAll(input: {
    message: string;
    authorName: string;
    authorEmail: string;
  }): Promise<string | null>;
  integrateBase(input: { baseBranch: string }): Promise<{ conflicts: string[] }>;
  diffStat(input: { baseBranch: string }): Promise<DiffStat>;
  head(): Promise<string | null>;
  push(input: { branch: string }): Promise<void>;
  openOrUpdatePullRequest(input: {
    repo: string;
    branch: string;
    baseBranch: string;
    title: string;
    body: string;
  }): Promise<PullRequestRef>;
}
