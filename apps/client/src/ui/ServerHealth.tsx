import { useEffect, useState } from 'preact/hooks';
import { api, type ServerHealth as Health } from '../net/api';

const ms = (v: number | null) => (v === null ? '–' : `${v} ms`);

/** Admin: how the server is doing (to find out where any lag comes from). */
export function ServerHealth() {
  const [h, setH] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const load = () => api.serverHealth().then(setH, (e: Error) => setError(e.message));
  useEffect(() => {
    if (open) void load();
  }, [open]);
  return (
    <section class="server-health">
      <details onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <h3>Server health</h3>
        </summary>
        {error && <p class="error">{error}</p>}
        {!h && !error && <p class="muted">Measuring…</p>}
        {h && (
          <>
            <table class="league-table">
              <tbody>
                <tr>
                  <td>CPU load (1, 5, 15 min)</td>
                  <td>
                    {h.load.join(' · ')} on {h.cpus} core{h.cpus > 1 ? 's' : ''}
                    {h.load[0] > h.cpus ? ' (busy)' : ''}
                  </td>
                </tr>
                <tr>
                  <td>Memory</td>
                  <td>
                    server {h.memory.serverMb} MB · machine {h.memory.machineFreeMb} MB free of {h.memory.machineTotalMb} MB
                  </td>
                </tr>
                <tr>
                  <td>Database</td>
                  <td>
                    read {h.dbPingMs} ms · save {h.dbWriteMs} ms
                  </td>
                </tr>
                <tr>
                  <td>Physics check per ball</td>
                  <td>
                    {ms(h.ballCheck.p50)} typical · {ms(h.ballCheck.p95)} slow ({h.ballCheck.count} balls)
                  </td>
                </tr>
                <tr>
                  <td>Up for</td>
                  <td>{h.uptimeMin} min</td>
                </tr>
              </tbody>
            </table>
            <h4>Slowest calls (since the server started)</h4>
            <table class="league-table">
              <thead>
                <tr>
                  <th>Call</th>
                  <th>Typical</th>
                  <th>Slow (95%)</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {h.slowest.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <code>{r.key}</code>
                    </td>
                    <td>{ms(r.p50)}</td>
                    <td>{ms(r.p95)}</td>
                    <td>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button onClick={() => void load()}>Measure again</button>
          </>
        )}
      </details>
    </section>
  );
}
