export interface DoctorCheck {
  name: string;
  ok: boolean;
  fix: string;
}

export async function runDoctor(
  probes: Record<string, () => Promise<void>>,
): Promise<{ ok: boolean; checks: DoctorCheck[] }> {
  const checks: DoctorCheck[] = [];
  for (const [name, probe] of Object.entries(probes)) {
    try {
      await probe();
      checks.push({ name, ok: true, fix: '' });
    } catch (error) {
      checks.push({
        name,
        ok: false,
        fix: error instanceof Error ? error.message : 'check failed',
      });
    }
  }
  return { ok: checks.every((check) => check.ok), checks };
}

export function formatDoctor(report: { checks: DoctorCheck[] }): string {
  return report.checks
    .map(
      (check) => `${check.ok ? 'PASS' : 'FAIL'} ${check.name}${check.ok ? '' : `: ${check.fix}`}`,
    )
    .join('\n');
}
