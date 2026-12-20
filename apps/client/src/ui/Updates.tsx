import { useEffect, useRef, useState } from 'preact/hooks';
import { api, type UpdateStatus, type UpdateVersion } from '../net/api';

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
};

const CHECK: Record<UpdateVersion['quickChecks'], string> = {
  passed: '✓ passed',
  running: '⏳ running',
  failed: '✗ failed',
  none: '– not run',
};

/**
 * Admin: update the game from here. Lists the newer versions on GitHub with
 * their checks; installing one (or rolling back) asks the updater on the
 * machine, then shows its progress until the new version answers.
 */
export function Updates() {
  const [s, setS] = useState<UpdateStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The server restarts during an update: keep polling through it. */
  const [restarting, setRestarting] = useState(false);
  const started = useRef<string | null>(null);
  const load = () =>
    api.updates().then(
      (r) => {
        setS(r);
        setError(null);
        setRestarting(false);
      },
      (e: Error) => {
        if (started.current) setRestarting(true);
        else setError(e.message);
      },
    );
  useEffect(() => void load(), []);
  const busy = !!s?.job && (s.job.state === 'queued' || s.job.state === 'running');
  useEffect(() => {
    if (!busy && !restarting) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [busy, restarting]);

  const install = async (sha: string, label: string) => {
    if (!window.confirm(`${label}? Everyone's game pauses for a minute or two while it restarts. Games in progress are saved.`)) return;
    try {
      started.current = sha;
      setS(await api.requestUpdate(sha));
    } catch (e) {
      started.current = null;
      setError((e as Error).message);
    }
  };

  if (!s) return <section class="updates">{error ? <p class="error">{error}</p> : <p class="muted">Checking for updates…</p>}</section>;
  if (!s.enabled)
    return (
      <section class="updates">
        <h3>Updates</h3>
        <p class="muted small">In-game updates are off on this server (no shared folder). Update with deploy/update.sh.</p>
      </section>
    );
  const done = started.current && s.current === started.current;
  const newer = s.versions.filter((v) => !v.isCurrent);
  const current = s.versions.find((v) => v.isCurrent);
  return (
    <section class="updates">
      <h3>Updates</h3>
      <p class="small">
        Running <code>{s.current.slice(0, 7)}</code>
        {current ? ` · ${current.message} · ${ago(current.date)}` : ''}
      </p>
      {!s.updaterInstalled && (
        <p class="error small">
          The updater isn't installed on the machine yet. Run the usual update once (bash update-ct.sh on the Proxmox host); after that,
          updates can be done from here.
        </p>
      )}
      {error && <p class="error">{error}</p>}
      {s.error && <p class="error small">Couldn't reach GitHub: {s.error}</p>}
      {done && (
        <p class="ok">
          Updated. <button onClick={() => location.reload()}>Reload to get the new version</button>
        </p>
      )}
      {(busy || restarting || (s.job && !done && s.job.state !== 'succeeded')) && s.job && (
        <div class={`update-job ${s.job.state}`}>
          <b>
            {restarting
              ? 'The game is restarting…'
              : s.job.state === 'queued'
                ? 'Waiting for the updater…'
                : s.job.state === 'running'
                  ? `Updating to ${s.job.sha.slice(0, 7)}…`
                  : `Update to ${s.job.sha.slice(0, 7)} failed`}
          </b>
          {s.job.message && <p class="small">{s.job.message}</p>}
          {s.job.log.length > 0 && <pre class="update-log">{s.job.log.slice(-40).join('\n')}</pre>}
        </div>
      )}
      {newer.length === 0 ? (
        <p class="muted small">You're on the latest version.</p>
      ) : (
        <ul class="game-list update-versions">
          {newer.map((v) => (
            <li class="member" key={v.sha}>
              <span>
                <b>{v.message}</b>
                <br />
                <span class="muted small">
                  <code>{v.short}</code> · {ago(v.date)} · checks {CHECK[v.quickChecks]} · browser tests {CHECK[v.browserTests]}
                </span>
              </span>
              <button
                class="primary small"
                disabled={!v.installable || busy || !s.updaterInstalled}
                title={v.installable ? '' : 'Only versions whose quick checks passed can be installed'}
                onClick={() => void install(v.sha, `Update the game to ${v.short} (${v.message})`)}
              >
                Update
              </button>
            </li>
          ))}
        </ul>
      )}
      {s.previous && (
        <p class="small">
          <button
            disabled={busy || !s.updaterInstalled}
            onClick={() => void install(s.previous!, `Roll back to ${s.previous!.slice(0, 7)}`)}
          >
            Roll back to {s.previous.slice(0, 7)}
          </button>{' '}
          <span class="muted">(the version before this one)</span>
        </p>
      )}
      <p class="muted small">
        New versions appear here about 10 minutes after they're pushed, once their quick checks (type checks, tests, Docker build) pass.
      </p>
    </section>
  );
}
