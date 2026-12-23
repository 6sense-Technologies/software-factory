import path from 'node:path';
import { FactoryError } from '../domain/errors.js';

export class PermissionError extends FactoryError {}

export interface CommandArg {
  kind: 'exact' | 'any';
  value?: string;
}

export interface CommandRule {
  program: string;
  args: readonly CommandArg[];
}

const SHELL_META = /[;&|`$<>\n\\]/;

export function globMatch(pattern: string, value: string): boolean {
  if (pattern.endsWith('/')) {
    const prefix = pattern.slice(0, -1);
    return globMatch(prefix, value) || globMatch(`${prefix}/**`, value);
  }
  return matchParts(
    pattern.split('/').filter((part) => part.length > 0),
    value.split('/').filter((part) => part.length > 0),
  );
}

function matchParts(pattern: string[], value: string[]): boolean {
  if (pattern.length === 0) return value.length === 0;
  const head = pattern[0];
  const rest = pattern.slice(1);
  if (head === '**') {
    if (rest.length === 0) return true;
    for (let index = 0; index <= value.length; index += 1) {
      if (matchParts(rest, value.slice(index))) return true;
    }
    return false;
  }
  if (!head || value.length === 0) return false;
  const segment = value[0];
  if (segment === undefined || !segmentMatch(head, segment)) return false;
  return matchParts(rest, value.slice(1));
}

function segmentMatch(pattern: string, segment: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${source}$`).test(segment);
}

export function resolveSafePath(input: {
  root: string;
  requested: string;
  allow: readonly string[];
  deny: readonly string[];
  realpath: (candidate: string) => string;
}): string {
  if (input.requested.includes('\0')) throw new PermissionError('path contains a null byte');
  const root = path.resolve(input.root);
  const absolute = path.resolve(root, input.requested);
  if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
    throw new PermissionError(`path escapes workspace: ${input.requested}`);
  }
  const existing = nearestExisting(absolute, root, input.realpath);
  const real = input.realpath(existing);
  const realRoot = input.realpath(root);
  if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) {
    throw new PermissionError(`symlink escapes workspace: ${input.requested}`);
  }
  const relative = path.relative(root, absolute);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PermissionError(`path escapes workspace: ${input.requested}`);
  }
  if (input.deny.some((pattern) => globMatch(pattern, relative))) {
    throw new PermissionError(`path denied: ${relative}`);
  }
  if (input.allow.length > 0 && !input.allow.some((pattern) => globMatch(pattern, relative))) {
    throw new PermissionError(`path not allowed: ${relative}`);
  }
  return absolute;
}

function nearestExisting(
  absolute: string,
  root: string,
  realpath: (candidate: string) => string,
): string {
  let current = absolute;
  while (true) {
    try {
      realpath(current);
      return current;
    } catch {
      if (current === root) return root;
      const parent = path.dirname(current);
      if (parent === current) return root;
      current = parent;
    }
  }
}

export function assertCommandAllowed(argv: readonly string[], rules: readonly CommandRule[]): void {
  const program = argv[0];
  if (!program) throw new PermissionError('empty command');
  for (const arg of argv) {
    if (SHELL_META.test(arg)) throw new PermissionError(`shell metacharacter in argument: ${arg}`);
  }
  const allowed = rules.some((rule) => {
    if (argv[0] !== rule.program) return false;
    if (argv.length - 1 !== rule.args.length) return false;
    return rule.args.every((arg, index) => {
      const value = argv[index + 1];
      if (arg.kind === 'any') return value !== undefined;
      return value === arg.value;
    });
  });
  if (!allowed) throw new PermissionError(`command not allowed: ${argv.join(' ')}`);
}
