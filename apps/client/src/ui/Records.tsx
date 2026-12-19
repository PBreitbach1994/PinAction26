import { useEffect, useState } from 'preact/hooks';
import { HONORS, type HonorId } from '@pinaction/core';
import { api, type HouseRecords, type RecordEntry } from '../net/api';
import { navigate } from './nav';
import { WatchButton } from './watch';

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** The house records and the honor board: everyone's best games and honor scores. */
export function Records() {
  const [r, setR] = useState<HouseRecords | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.records().then(setR, (e: Error) => setError(e.message));
  }, []);
  const monthName = r ? new Date(`${r.month}-01T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : '';
  return (
    <div class="screen records">
      <h2>Honor board</h2>
      <p class="muted">Everyone's best games and honor scores. Games bowled with bumpers don't count.</p>
      {error && <p class="error">{error}</p>}
      {!r && !error && <p class="muted">Loading…</p>}
      {r && (
        <>
          <div class="records-grid">
            <RecordList title="High game" entries={r.highGame.allTime} />
            <RecordList title={`High game: ${monthName}`} entries={r.highGame.month} />
            <RecordList title="High series" entries={r.highSeries.allTime} />
            <RecordList title={`High series: ${monthName}`} entries={r.highSeries.month} />
          </div>
          <h3>Honor scores</h3>
          {r.honorRoll.length === 0 ? (
            <p class="muted">No honor scores yet. Who'll be first?</p>
          ) : (
            <ul class="game-list honor-roll">
              {r.honorRoll.map((h, i) => (
                <li class="member" key={i}>
                  <span>
                    <b>{HONORS[h.id as HonorId]?.name ?? h.id}</b> · {h.name} · {h.score}
                    <br />
                    <span class="muted small">{day(h.date)}</span>
                  </span>
                  <WatchButton gameId={h.gameIds[h.gameIds.length - 1]} label={`Watch ${h.name}'s game`} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}

function RecordList({ title, entries }: { title: string; entries: RecordEntry[] }) {
  return (
    <section class="record-list">
      <h4>{title}</h4>
      {entries.length === 0 ? (
        <p class="muted small">Nothing yet.</p>
      ) : (
        <ol>
          {entries.map((e, i) => (
            <li key={i}>
              <span class="record-score">{e.score}</span> {e.name} <span class="muted small">{day(e.date)}</span>
              {e.gameIds.length === 1 && <WatchButton gameId={e.gameIds[0]} label={`Watch ${e.name}'s ${e.score}`} />}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
