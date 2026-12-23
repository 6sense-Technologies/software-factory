import { canonicalEvent, payloadRecord } from '../context/events.js';
import { FactoryError, IllegalTransitionError } from '../domain/errors.js';
import type { RunState } from '../domain/states.js';
import type { Run, TransitionWrite } from '../domain/types.js';
import { findEdge, type RunEventName, type SideEffect } from './table.js';

export interface TransitionEvent {
  type: RunEventName;
  actor: string;
  reason?: string | null;
  target?: RunState;
  payload?: Record<string, unknown>;
}

export interface TransitionResult {
  run: Run;
  sideEffects: readonly SideEffect[];
}

export interface PlannedTransition {
  to: RunState;
  stateReason: string | null;
  sideEffects: readonly SideEffect[];
}

export function planTransition(run: Run, event: TransitionEvent): PlannedTransition {
  if (event.actor.trim().length === 0) {
    throw new FactoryError('transition actor is required');
  }
  const edge = findEdge(run.state, event.type);
  if (!edge) throw new IllegalTransitionError(run.state, event.type);
  if (edge.to === 'SAME') {
    return { to: run.state, stateReason: event.reason ?? null, sideEffects: edge.sideEffects };
  }
  if (edge.to === 'TARGET') {
    const allowed = edge.targets ?? [];
    if (!event.target || !allowed.includes(event.target)) {
      throw new IllegalTransitionError(run.state, `${event.type}:${event.target ?? 'missing'}`);
    }
    return { to: event.target, stateReason: event.reason ?? null, sideEffects: edge.sideEffects };
  }
  return { to: edge.to, stateReason: event.reason ?? null, sideEffects: edge.sideEffects };
}

export interface TransitionStore {
  commitTransition(input: TransitionWrite): Promise<Run>;
}

export async function transition(
  run: Run,
  event: TransitionEvent,
  store: TransitionStore,
): Promise<TransitionResult> {
  const planned = planTransition(run, event);
  const payload = {
    ...payloadRecord(event.payload),
    ...(event.reason ? { reason: event.reason } : {}),
    ...(event.target ? { target: event.target } : {}),
  };
  const named = canonicalEvent(event.type, payload);
  const saved = await store.commitTransition({
    runId: run.id,
    fromState: run.state,
    toState: planned.to,
    stateReason: planned.stateReason,
    actor: event.actor,
    kind: event.type,
    eventType: named.eventType,
    stage: named.stage,
    payload,
  });
  return { run: saved, sideEffects: planned.sideEffects };
}
