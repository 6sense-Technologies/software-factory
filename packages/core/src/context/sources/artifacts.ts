import type { Artifact } from '../../domain/types.js';
import type { ArtifactStore } from '../../ports/artifacts.js';
import { latestArtifact, loadTextArtifact } from '../context-store.js';
import type { ContextItem, TextArtifact } from '../context-types.js';

const STAGE_KINDS = ['spec', 'diff', 'summary', 'test_report', 'ci_report', 'tests'] as const;

export interface ArtifactSourceResult {
  items: ContextItem[];
  spec: TextArtifact | null;
  diff: TextArtifact | null;
  buildSummary: TextArtifact | null;
  testReport: TextArtifact | null;
  ciReport: TextArtifact | null;
}

export async function loadArtifactSource(
  rows: readonly Artifact[],
  files: ArtifactStore,
): Promise<ArtifactSourceResult> {
  const spec = await loadKind(files, rows, 'spec');
  const diff = await loadKind(files, rows, 'diff');
  const buildSummary = await loadSummary(files, rows);
  const testReport = await loadKind(files, rows, 'test_report');
  const ciReport = await loadKind(files, rows, 'ci_report');
  const items: ContextItem[] = [];
  for (const artifact of [spec, diff, buildSummary, testReport, ciReport]) {
    if (!artifact) continue;
    items.push({
      id: artifact.ref.id,
      kind: artifact.ref.kind,
      role: 'received',
      version: artifact.ref.version,
      sha256: artifact.ref.sha256,
      provenance: `artifact:${artifact.ref.kind}:v${artifact.ref.version}`,
      text: artifact.text,
      required: false,
      score: 1,
      truncated: false,
      artifact,
    });
  }
  return { items, spec, diff, buildSummary, testReport, ciReport };
}

export function isStageArtifactKind(kind: string): boolean {
  return (STAGE_KINDS as readonly string[]).includes(kind);
}

async function loadKind(
  files: ArtifactStore,
  rows: readonly Artifact[],
  kind: 'spec' | 'diff' | 'test_report' | 'ci_report',
): Promise<TextArtifact | null> {
  const row = latestArtifact(rows, kind);
  if (!row) return null;
  return loadTextArtifact(files, row);
}

async function loadSummary(
  files: ArtifactStore,
  rows: readonly Artifact[],
): Promise<TextArtifact | null> {
  const row = latestArtifact(
    rows.filter((item) => item.kind !== 'summary' || item.version < 1_000),
    'summary',
  );
  if (!row) return null;
  return loadTextArtifact(files, row);
}
