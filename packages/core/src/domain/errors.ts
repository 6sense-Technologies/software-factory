export class FactoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ActiveRunExistsError extends FactoryError {
  constructor(readonly issueId: string) {
    super(`issue ${issueId} already has a run in a non-terminal state`);
  }
}

export class DuplicateIssueError extends FactoryError {
  constructor(readonly jiraKey: string) {
    super(`issue ${jiraKey} already exists`);
  }
}

export class DuplicateWebhookError extends FactoryError {
  constructor(
    readonly source: string,
    readonly externalEventId: string,
  ) {
    super(`webhook ${source}:${externalEventId} already recorded`);
  }
}

export class ConcurrentModificationError extends FactoryError {
  constructor(readonly runId: string) {
    super(`run ${runId} changed before the transition committed`);
  }
}

export class NotFoundError extends FactoryError {
  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`${entity} ${id} not found`);
  }
}

export class IllegalTransitionError extends FactoryError {
  constructor(
    readonly from: string,
    readonly event: string,
  ) {
    super(`illegal transition from ${from} on ${event}`);
  }
}
