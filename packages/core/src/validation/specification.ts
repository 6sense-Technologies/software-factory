import { z } from 'zod';

const criterionSchema = z.object({
  id: z.string().min(1),
  given: z.string().min(1),
  when: z.string().min(1),
  then: z.string().min(1),
});

const testSchema = z.object({
  id: z.string().min(1),
  level: z.enum(['unit', 'integration', 'contract', 'E2E', 'performance']),
  scenario: z.string().min(1),
  expected: z.string().min(1),
});

export const specificationSchema = z.object({
  architect: z.object({
    requirement: z.object({
      id: z.string().regex(/^REQ-[A-Z0-9]+(?:-[A-Z0-9]+)*$/),
      statement: z.string().min(1),
      rationale: z.string().min(1),
    }),
    scope: z.object({
      inScope: z.array(z.string()),
      outOfScope: z.array(z.string()),
    }),
    interfaceContract: z
      .object({
        backend: z.string().optional(),
        frontend: z.string().optional(),
      })
      .optional(),
    businessRules: z.object({
      rules: z.array(z.object({ id: z.string().min(1), text: z.string().min(1) })),
    }),
    dataModel: z.object({
      fields: z.array(
        z.object({
          name: z.string().min(1),
          type: z.string().min(1),
          nullable: z.boolean(),
          source: z.string().min(1),
        }),
      ),
    }),
    nonFunctionalRequirements: z.unknown(),
    acceptanceCriteria: z.object({
      criteria: z.array(criterionSchema).min(1),
    }),
    testSpecification: z.object({
      tests: z.array(testSchema).min(1),
    }),
    traceability: z.object({
      rows: z.array(
        z.object({
          requirementId: z.string().min(1),
          sections: z.array(z.string()),
          acceptanceIds: z.array(z.string()),
          testIds: z.array(z.string()),
        }),
      ),
    }),
    openQuestions: z.array(z.string()),
  }),
  summary: z.string().min(1),
  requirements: z
    .array(
      z.object({
        id: z.string().regex(/^FR-\d+$/),
        priority: z.enum(['P0', 'P1', 'P2']),
        kind: z.enum(['behavioral', 'technical', 'nonfunctional']),
        statement: z.string().min(1),
      }),
    )
    .min(1),
  nonGoals: z.array(z.string()),
  requestCoverage: z.array(
    z.object({
      id: z.string().min(1),
      requirementIds: z.array(z.string()).optional(),
      nonGoal: z.string().optional(),
      question: z.string().optional(),
    }),
  ),
  userFlow: z.unknown().optional(),
  testIntent: z.array(z.string()).optional(),
});

export type Specification = z.infer<typeof specificationSchema>;

export interface SpecificationValidation {
  ok: boolean;
  errors: string[];
  data?: Specification;
}

function jsonObject(text: string): unknown {
  const withoutFence = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  const body = start >= 0 && end > start ? withoutFence.slice(start, end + 1) : withoutFence;
  return JSON.parse(body) as unknown;
}

export function parseSpecification(
  text: string,
): { ok: true; data: Specification } | { ok: false; reason: string } {
  try {
    const parsed = specificationSchema.safeParse(jsonObject(text));
    if (!parsed.success) return { ok: false, reason: 'invalid specification json' };
    return { ok: true, data: parsed.data };
  } catch {
    return { ok: false, reason: 'invalid specification json' };
  }
}

export function validateSpecification(spec: Specification): SpecificationValidation {
  const errors: string[] = [];
  const criteria = spec.architect.acceptanceCriteria.criteria;
  const tests = spec.architect.testSpecification.tests;
  const criterionIds = new Set(criteria.map((item) => item.id));
  const testIds = new Set(tests.map((item) => item.id));
  const requirementIds = new Set(spec.requirements.map((item) => item.id));

  if (spec.requirements.every((item) => item.priority !== 'P0')) {
    errors.push('at least one P0 requirement is required');
  }
  for (const criterion of criteria) {
    const covered = spec.architect.traceability.rows.some(
      (row) =>
        row.acceptanceIds.includes(criterion.id) && row.testIds.some((id) => testIds.has(id)),
    );
    if (!covered) errors.push(`${criterion.id} needs a mapped test`);
  }
  for (const rule of spec.architect.businessRules.rules) {
    const covered =
      spec.requirements.length > 0 &&
      criteria.length > 0 &&
      spec.architect.traceability.rows.some((row) => row.acceptanceIds.length > 0);
    if (!covered) errors.push(`${rule.id} needs a mapped requirement`);
  }
  for (const requirement of spec.requirements) {
    const covered = spec.architect.traceability.rows.some(
      (row) =>
        (row.requirementId === requirement.id ||
          row.requirementId === spec.architect.requirement.id ||
          requirementIds.has(row.requirementId)) &&
        row.testIds.some((id) => testIds.has(id)),
    );
    if (!covered) errors.push(`${requirement.id} needs a mapped test`);
  }
  for (const row of spec.architect.traceability.rows) {
    for (const id of row.acceptanceIds) {
      if (!criterionIds.has(id)) errors.push(`traceability references missing criterion ${id}`);
    }
    for (const id of row.testIds) {
      if (!testIds.has(id)) errors.push(`traceability references missing test ${id}`);
    }
  }
  return { ok: errors.length === 0, errors, data: spec };
}

function bullets(items: readonly string[], empty: string): string {
  return items.length > 0 ? items.map((item) => `- ${item}`).join('\n') : empty;
}

function nfrText(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') return JSON.stringify(value, null, 2);
  return 'None stated.';
}

export function renderSpecificationMarkdown(spec: Specification): string {
  const requirement = spec.architect.requirement;
  const criteria = [
    `### ${requirement.id}`,
    ...spec.architect.acceptanceCriteria.criteria.map(
      (item) => `Given ${item.given}, When ${item.when}, Then ${item.then}.`,
    ),
  ].join('\n');
  const rules = spec.architect.businessRules.rules.map((rule) => `- ${rule.id}: ${rule.text}`);
  const fields = spec.architect.dataModel.fields.map(
    (field) =>
      `- ${field.name} (${field.type}${field.nullable ? ', nullable' : ''}) from ${field.source}`,
  );
  const contract = [
    spec.architect.interfaceContract?.backend
      ? `Backend: ${spec.architect.interfaceContract.backend}`
      : '',
    spec.architect.interfaceContract?.frontend
      ? `Frontend: ${spec.architect.interfaceContract.frontend}`
      : '',
  ].filter((part) => part.length > 0);
  const questions = spec.architect.openQuestions.filter((item) => item.trim().length > 0);
  return [
    '# Overview',
    spec.summary,
    '',
    requirement.statement,
    '',
    requirement.rationale,
    '',
    '# Requirements',
    criteria,
    '',
    '# Constraints',
    bullets([...rules, ...fields], 'None.'),
    '',
    '# Out of Scope',
    bullets(spec.nonGoals.length > 0 ? spec.nonGoals : spec.architect.scope.outOfScope, 'None.'),
    '',
    '# Affected Components',
    bullets(
      [...spec.architect.scope.inScope, ...contract],
      'The components named in the requirement.',
    ),
    '',
    '# Risks',
    nfrText(spec.architect.nonFunctionalRequirements),
    '',
    '# Open Questions',
    questions.length > 0 ? questions.map((item) => `- ${item}`).join('\n') : 'None.',
    '',
  ].join('\n');
}
