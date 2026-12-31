import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import {
  ApiError,
  PIPELINE,
  cancelRun,
  clearToken,
  formatCost,
  formatWhen,
  getArtifact,
  getHealth,
  getMetrics,
  getOverview,
  getProjects,
  getRun,
  readToken,
  resumeRun,
  stateTone,
  writeToken,
  type Artifact,
  type Overview,
  type ProjectsFile,
  type RunSummary,
} from './api.js';

function usePoll<T>(
  loader: () => Promise<T>,
  ms: number,
  enabled = true,
): {
  data: T | null;
  error: string | null;
  reload: () => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await loader();
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      } catch (caught) {
        if (cancelled) return;
        if (caught instanceof ApiError && caught.status === 401) {
          setError('unauthorized');
          return;
        }
        setError(caught instanceof Error ? caught.message : 'request failed');
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), ms);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, loader, ms, tick]);

  return { data, error, reload: () => setTick((value) => value + 1) };
}

function Badge({ state }: { state: string }) {
  return <span className={`badge tone-${stateTone(state)}`}>{state.replaceAll('_', ' ')}</span>;
}

function Shell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <span className="mark">SF</span>
          <div>
            <strong>Factory</strong>
            <small>operator floor</small>
          </div>
        </div>
        <nav>
          <NavLink to="/" end>
            Floor
          </NavLink>
          <NavLink to="/projects">Projects</NavLink>
          <NavLink to="/metrics">Metrics</NavLink>
        </nav>
        <button
          className="ghost"
          type="button"
          onClick={() => {
            clearToken();
            navigate('/login');
          }}
        >
          Sign out
        </button>
      </aside>
      <main className="stage">{children}</main>
    </div>
  );
}

function Guard({ children }: { children: ReactNode }) {
  if (!readToken()) return <Navigate to="/login" replace />;
  return <Shell>{children}</Shell>;
}

function LoginPage() {
  const navigate = useNavigate();
  const [token, setToken] = useState(readToken());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    writeToken(token.trim());
    try {
      await getOverview();
      navigate('/');
    } catch (caught) {
      clearToken();
      setError(caught instanceof Error ? caught.message : 'could not sign in');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={(event) => void onSubmit(event)}>
        <p className="eyebrow">Software factory</p>
        <h1>Open the floor</h1>
        <p className="lede">
          Paste the admin API token. The console reads runs, artifacts, and project limits from the
          factory API.
        </p>
        <label>
          Admin token
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="current-password"
            required
            minLength={16}
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Enter'}
        </button>
      </form>
    </div>
  );
}

function FloorPage() {
  const loader = useMemo(() => () => getOverview(), []);
  const { data, error } = usePoll(loader, 4000);
  const [health, setHealth] = useState('checking');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    void getHealth()
      .then(setHealth)
      .catch(() => setHealth('down'));
  }, [data]);

  if (error === 'unauthorized') return <Navigate to="/login" replace />;

  const runs = (data?.runs ?? []).filter((run) => {
    const hay = `${run.issue?.jiraKey ?? ''} ${run.state} ${run.id}`.toLowerCase();
    if (query && !hay.includes(query.toLowerCase())) return false;
    if (filter === 'attention') {
      return ['NEEDS_HUMAN', 'NEEDS_INFO', 'STALE', 'FAILED'].includes(run.state);
    }
    if (filter === 'running') return run.state.endsWith('_RUNNING') || run.state === 'PR_OPENING';
    if (filter === 'waiting') {
      return ['AWAITING_SPEC_APPROVAL', 'AWAITING_MERGE', 'NEEDS_INFO', 'STALE'].includes(
        run.state,
      );
    }
    return true;
  });

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Live floor</p>
          <h1>Runs moving through the factory</h1>
        </div>
        <div className={`health ${health === 'ok' ? 'up' : 'down'}`}>API {health}</div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      <section className="stats">
        <Stat label="Runs" value={data?.total ?? '—'} />
        <Stat label="Running" value={data?.running ?? '—'} />
        <Stat label="Waiting" value={data?.waiting ?? '—'} />
        <Stat label="Attention" value={data?.attention ?? '—'} />
        <Stat label="Spend" value={data ? formatCost(data.costUsd) : '—'} />
      </section>
      <PipelineStrip overview={data} />
      <div className="toolbar">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter by issue, state, or run id"
        />
        <div className="filters">
          {['all', 'running', 'waiting', 'attention'].map((item) => (
            <button
              key={item}
              type="button"
              className={filter === item ? 'chip on' : 'chip'}
              onClick={() => setFilter(item)}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="table-wrap">
        <RunTable runs={runs} />
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function PipelineStrip({ overview }: { overview: Overview | null }) {
  return (
    <ol className="pipeline">
      {PIPELINE.map((state) => (
        <li key={state}>
          <span>{state.replaceAll('_', ' ')}</span>
          <strong>{overview?.counts[state] ?? 0}</strong>
        </li>
      ))}
    </ol>
  );
}

function RunTable({ runs }: { runs: RunSummary[] }) {
  if (runs.length === 0) {
    return <p className="empty">No runs match this view.</p>;
  }
  return (
    <table className="runs">
      <thead>
        <tr>
          <th>Issue</th>
          <th>State</th>
          <th>Type</th>
          <th>Cost</th>
          <th>Updated</th>
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => (
          <tr key={run.id}>
            <td>
              <Link to={`/runs/${run.id}`}>{run.issue?.jiraKey ?? run.issueId}</Link>
              <small>{run.issue?.repo ?? 'no repo yet'}</small>
            </td>
            <td>
              <Badge state={run.state} />
              {run.stateReason ? <small>{run.stateReason}</small> : null}
            </td>
            <td>{run.type}</td>
            <td>{formatCost(run.costUsd)}</td>
            <td>{formatWhen(run.updatedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RunPage() {
  const { id } = useParams();
  const loader = useMemo(() => () => getRun(id ?? ''), [id]);
  const { data, error, reload } = usePoll(loader, 4000, Boolean(id));
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [content, setContent] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const navigate = useNavigate();

  if (error === 'unauthorized') return <Navigate to="/login" replace />;
  if (!id) return <Navigate to="/" replace />;

  async function openArtifact(item: Artifact) {
    setArtifact(item);
    try {
      const loaded = await getArtifact(id!, item.id);
      setContent(loaded.content);
    } catch (caught) {
      setContent(caught instanceof Error ? caught.message : 'could not read artifact');
    }
  }

  async function onCancel() {
    setActionError(null);
    try {
      await cancelRun(id!);
      reload();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'cancel failed');
    }
  }

  async function onResume() {
    setActionError(null);
    try {
      await resumeRun(id!);
      reload();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : 'resume failed');
    }
  }

  const run = data?.run;
  const issue = data?.issue;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <button className="text-link" type="button" onClick={() => navigate('/')}>
              Floor
            </button>
            {' / '}
            {issue?.jiraKey ?? 'Run'}
          </p>
          <h1>{issue?.jiraKey ?? id}</h1>
        </div>
        {run ? <Badge state={run.state} /> : null}
      </header>
      {error ? <p className="error">{error}</p> : null}
      {actionError ? <p className="error">{actionError}</p> : null}
      {run ? (
        <>
          <section className="stats">
            <Stat label="Cost" value={formatCost(run.costUsd)} />
            <Stat label="Tokens in" value={run.tokensIn} />
            <Stat label="Tokens out" value={run.tokensOut} />
            <Stat label="Budget" value={formatCost(run.budgetLimits.maxCostUsd)} />
            <Stat label="Cancel flag" value={run.cancelRequested ? 'set' : 'clear'} />
          </section>
          <div className="actions">
            <button type="button" onClick={() => void onResume()}>
              Resume
            </button>
            <button type="button" className="danger" onClick={() => void onCancel()}>
              Request cancel
            </button>
            {issue?.prUrl ? (
              <a className="ghost" href={issue.prUrl} target="_blank" rel="noreferrer">
                Open pull request
              </a>
            ) : null}
          </div>
          <dl className="meta">
            <div>
              <dt>Repository</dt>
              <dd>{issue?.repo ?? '—'}</dd>
            </div>
            <div>
              <dt>Branch</dt>
              <dd>{issue?.workBranch ?? '—'}</dd>
            </div>
            <div>
              <dt>Reason</dt>
              <dd>{run.stateReason ?? '—'}</dd>
            </div>
            <div>
              <dt>Lock</dt>
              <dd>{run.lockedBy ?? 'free'}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd>{formatWhen(run.startedAt)}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>{formatWhen(run.updatedAt)}</dd>
            </div>
          </dl>
          <div className="split">
            <section>
              <h2>Timeline</h2>
              <ol className="timeline">
                {(data?.events ?? []).map((event) => (
                  <li key={event.id}>
                    <strong>{event.eventType ?? event.kind}</strong>
                    <span>
                      {event.fromState ?? '—'} → {event.toState ?? event.stage ?? '—'}
                    </span>
                    <small>
                      {event.actor} · {formatWhen(event.createdAt)}
                    </small>
                  </li>
                ))}
              </ol>
            </section>
            <section>
              <h2>Artifacts</h2>
              <ul className="artifact-list">
                {(data?.artifacts ?? []).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => void openArtifact(item)}
                    >
                      {item.kind} v{item.version}
                    </button>
                    <small>{item.sizeBytes} bytes</small>
                  </li>
                ))}
              </ul>
              {artifact ? (
                <pre className="artifact-body">
                  <strong>
                    {artifact.kind} v{artifact.version}
                  </strong>
                  {'\n'}
                  {content}
                </pre>
              ) : (
                <p className="empty">Select an artifact to read it.</p>
              )}
              <h2>Feedback</h2>
              <ul className="plain">
                {(data?.feedback ?? []).map((item) => (
                  <li key={item.id}>
                    <strong>
                      {item.gate} {item.decision}
                    </strong>
                    <p>{item.comment}</p>
                    <small>
                      {item.actor} · {formatWhen(item.createdAt)}
                    </small>
                  </li>
                ))}
              </ul>
              <h2>Context snapshots</h2>
              <ul className="plain">
                {(data?.snapshots ?? []).map((item) => (
                  <li key={item.id}>
                    {item.stage} attempt {item.attempt}
                    <small>
                      {item.model ?? 'no model'} · prompt {item.promptVersion}
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      ) : (
        <p className="empty">Loading run…</p>
      )}
    </>
  );
}

function ProjectsPage() {
  const loader = useMemo(() => () => getProjects(), []);
  const { data, error } = usePoll(loader, 15000);
  if (error === 'unauthorized') return <Navigate to="/login" replace />;
  const entries = Object.entries(data?.projects ?? {}) as Array<
    [string, ProjectsFile['projects'][string]]
  >;
  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Configuration</p>
          <h1>Projects the factory will accept</h1>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      <div className="project-grid">
        {entries.map(([key, project]) => (
          <article key={key} className="project-card">
            <h2>{key}</h2>
            <p>
              Trigger label <code>{project.trigger.label}</code> at{' '}
              <code>{project.trigger.ready_status}</code>
            </p>
            <ul>
              {project.repos.map((repo) => (
                <li key={repo.repo}>
                  <strong>{repo.repo}</strong>
                  <small>
                    {repo.base_branch} · {repo.sandbox_image}
                  </small>
                  <small>tests: {repo.test_command}</small>
                </li>
              ))}
            </ul>
            <dl className="meta compact">
              {Object.entries(project.limits).map(([name, value]) => (
                <div key={name}>
                  <dt>{name.replaceAll('_', ' ')}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p className="risk">High risk: {project.high_risk_areas.join(', ')}</p>
          </article>
        ))}
      </div>
    </>
  );
}

function MetricsPage() {
  const loader = useMemo(() => () => getMetrics(), []);
  const { data, error } = usePoll(loader, 8000);
  if (error === 'unauthorized') return <Navigate to="/login" replace />;
  return (
    <>
      <header className="page-head">
        <div>
          <p className="eyebrow">Prometheus</p>
          <h1>Factory metrics</h1>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      <pre className="metrics">{data ?? 'Loading metrics…'}</pre>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <Guard>
            <FloorPage />
          </Guard>
        }
      />
      <Route
        path="/runs/:id"
        element={
          <Guard>
            <RunPage />
          </Guard>
        }
      />
      <Route
        path="/projects"
        element={
          <Guard>
            <ProjectsPage />
          </Guard>
        }
      />
      <Route
        path="/metrics"
        element={
          <Guard>
            <MetricsPage />
          </Guard>
        }
      />
    </Routes>
  );
}
