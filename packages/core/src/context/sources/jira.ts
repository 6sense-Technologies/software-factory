import type { Artifact } from '../../domain/types.js';
import type { ArtifactStore } from '../../ports/artifacts.js';
import { sha256 } from '../hash.js';
import { latestArtifact, loadTextArtifact } from '../context-store.js';
import type { ContextItem, TextArtifact } from '../context-types.js';

export interface JiraSourceInput {
  issueKey: string;
  summary?: string;
  description?: string;
  artifacts: readonly Artifact[];
  files: ArtifactStore;
}

export interface JiraSourceResult {
  items: ContextItem[];
  snapshot: TextArtifact | null;
  report: TextArtifact | null;
}

export async function loadJiraSource(input: JiraSourceInput): Promise<JiraSourceResult> {
  const reportRow = latestArtifact(input.artifacts, 'input_report');
  const snapshotRow = latestArtifact(input.artifacts, 'srs');
  const report = reportRow ? await loadTextArtifact(input.files, reportRow) : null;
  const snapshot = snapshotRow ? await loadTextArtifact(input.files, snapshotRow) : report;
  const items: ContextItem[] = [];
  if (snapshot) {
    items.push(
      artifactItem(
        snapshot,
        `jira:${input.issueKey}`,
        snapshotRow?.kind === 'srs' ? 'srs' : 'input_report',
      ),
    );
  } else if (input.description && input.description.trim().length > 0) {
    const text = `${input.summary ?? ''}\n${input.description}`.trim();
    items.push({
      id: `jira:${input.issueKey}`,
      kind: 'jira',
      role: 'received',
      version: 1,
      sha256: sha256(text),
      provenance: `jira:${input.issueKey}`,
      text,
      required: false,
      score: 1,
      truncated: false,
    });
  }
  if (report && report.ref.id !== snapshot?.ref.id) {
    items.push(artifactItem(report, `jira:${input.issueKey}:input_report`, 'input_report'));
  }
  return { items, snapshot, report };
}

function artifactItem(artifact: TextArtifact, provenance: string, kind: string): ContextItem {
  return {
    id: artifact.ref.id,
    kind,
    role: 'received',
    version: artifact.ref.version,
    sha256: artifact.ref.sha256,
    provenance,
    text: artifact.text,
    required: false,
    score: 1,
    truncated: false,
    artifact,
  };
}
