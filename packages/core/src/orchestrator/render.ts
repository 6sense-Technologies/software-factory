import { RUN_STATES } from '../domain/states.js';
import { TRANSITIONS, type TransitionEdge } from './table.js';

function endpoint(edge: TransitionEdge, which: 'from' | 'to'): string {
  const value = edge[which];
  if (value === '*') return 'AnyNonTerminal';
  if (value === 'RUNNING') return 'AnyRunning';
  if (value === 'SAME') return edge.from === 'RUNNING' ? 'AnyRunning' : String(edge.from);
  if (value === 'TARGET') return 'ChosenTarget';
  return value;
}

export function renderStateMachine(): string {
  const lines = [
    '# Run state machine',
    '',
    'Generated from `packages/core/src/orchestrator/table.ts`. Do not edit by hand.',
    '',
    '```mermaid',
    'stateDiagram-v2',
  ];
  for (const edge of TRANSITIONS) {
    const label = edge.to === 'TARGET' ? `${edge.event} (target)` : edge.event;
    lines.push(`  ${endpoint(edge, 'from')} --> ${endpoint(edge, 'to')}: ${label}`);
  }
  lines.push('```', '', '## Edges', '');
  for (const state of RUN_STATES) {
    lines.push(`- \`${state}\``);
  }
  lines.push('');
  for (const edge of TRANSITIONS) {
    const to =
      edge.to === 'TARGET'
        ? `one of ${edge.targets?.join(', ')}`
        : edge.to === 'SAME'
          ? 'same state'
          : edge.to;
    const effects =
      edge.sideEffects.length === 0
        ? 'no side effects'
        : edge.sideEffects
            .map((effect) =>
              effect.kind === 'jira.comment'
                ? `comment:${effect.template}`
                : effect.kind === 'jira.transition'
                  ? `jira:${effect.statusKey}`
                  : `enqueue:${effect.job}`,
            )
            .join(', ');
    lines.push(`- \`${edge.from}\` + \`${edge.event}\` → ${to} (${effects})`);
  }
  lines.push('');
  return lines.join('\n');
}
