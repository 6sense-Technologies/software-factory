import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderStateMachine } from '../packages/core/src/orchestrator/render.ts';

const target = fileURLToPath(new URL('../docs/state-machine.md', import.meta.url));
writeFileSync(target, renderStateMachine());
console.log(`wrote ${target}`);
