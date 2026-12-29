import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyOperatorConfig, patchEnvFile, publicConfig } from './operator.js';
import { loadProjects } from './load.js';
import { saveProjects } from './operator.js';

describe('operator config', () => {
  it('maps a Jira board and GitHub repo without returning secrets', async () => {
    const applied = applyOperatorConfig(
      {
        connections: {
          jira: {
            baseUrl: 'https://acme.atlassian.net',
            botEmail: 'bot@acme.test',
            botAccountId: 'bot-1',
            apiToken: 'jira-secret-token',
            webhookSecret: 'webhook-secret',
          },
          github: { authMode: 'pat', pat: 'github-pat', webhookSecret: 'github-hook' },
        },
        projects: [
          {
            key: 'ACME',
            boardId: '42',
            boardName: 'Delivery',
            repo: 'acme/api',
            baseBranch: 'main',
            testCommand: 'pnpm test',
            lintCommand: 'pnpm lint',
            typecheckCommand: 'pnpm typecheck',
            allowedPaths: 'src/, test/',
            forbiddenPaths: '.env',
            sandboxImage: 'factory-sandbox:node22',
            triggerLabel: 'factory',
            readyStatus: 'Ready',
            allowedRequesters: 'human',
            specReview: 'Spec Review',
            specApproved: 'Spec Approved',
            inReview: 'In Review',
            needsHuman: 'Needs Human',
            changesRequested: 'Changes Requested',
            highRiskAreas: 'auth, payments',
            maxConcurrentRuns: 2,
            maxCostUsdPerRun: 5,
            maxRunsPerDay: 20,
            maxStageAttempts: 3,
            gateReminderDays: 2,
            gateStaleDays: 5,
            jiraBaseUrl: 'https://acme.atlassian.net',
            jiraBotEmail: 'bot@acme.test',
            jiraBotAccountId: 'bot-1',
            jiraApiToken: 'project-jira-token',
            githubAuthMode: 'pat',
            githubPat: 'project-github-pat',
          },
        ],
      },
      {},
    );
    expect(applied.projects.projects.ACME?.board).toEqual({ id: '42', name: 'Delivery' });
    expect(applied.projects.projects.ACME?.repos[0]?.repo).toBe('acme/api');
    expect(applied.projects.projects.ACME?.jira?.base_url).toBe('https://acme.atlassian.net');
    expect(JSON.stringify(applied.view)).not.toContain('jira-secret-token');
    expect(JSON.stringify(applied.view)).not.toContain('project-jira-token');
    expect(applied.view.connections.jira.tokenSet).toBe(true);
    expect(applied.view.connections.github.patSet).toBe(true);
    expect(applied.view.projects[0]?.jiraTokenSet).toBe(true);
    expect(applied.view.projects[0]?.githubPatSet).toBe(true);
    expect(applied.secrets.JIRA_API_TOKEN__ACME).toBe('project-jira-token');
    const dir = await mkdtemp(path.join(tmpdir(), 'factory-config-'));
    const projectsFile = path.join(dir, 'projects.yaml');
    await saveProjects(projectsFile, applied.projects);
    const loaded = await loadProjects(projectsFile);
    expect(publicConfig(applied.connections, loaded, applied.secrets).projects[0]?.repo).toBe(
      'acme/api',
    );
    const envFile = path.join(dir, '.env');
    const written = await patchEnvFile(envFile, { JIRA_API_TOKEN: 'kept' });
    expect(written.JIRA_API_TOKEN).toBe('kept');
    expect(await readFile(envFile, 'utf8')).toContain('JIRA_API_TOKEN=kept');
  });
});
