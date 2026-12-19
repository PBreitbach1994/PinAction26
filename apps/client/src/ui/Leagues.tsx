import { useEffect, useState } from 'preact/hooks';
import { getOilPattern, OIL_PATTERNS } from '@pinaction/core';
import {
  api,
  type BracketMatch,
  type LeagueDetail,
  type LeagueSummary,
  type LeagueTeam,
  type TournamentDetail,
  type TournamentSummary,
  type TournamentFormat,
} from '../net/api';
import { settings } from '../settings';
import { WatchButton } from './watch';

/** What App needs to start (or continue) a server game: a way to get its id, and where to go after. */
export type BowlRequest = { getGameId: () => Promise<string>; backLabel: string };

type Msg = { text: string; bad?: boolean } | null;
const errorOf = (e: unknown) => ({ text: (e as Error).message, bad: true });
const today = () => new Date().toISOString().slice(0, 10);

function PatternSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label>
      Oil
      <select value={value} onChange={(e) => onChange(e.currentTarget.value)} aria-label={label}>
        {OIL_PATTERNS.map((p) => (
          <option value={p.id} key={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// ---------------------------------------------------------------- Leagues

export function Leagues({
  onBowl,
  setup,
}: {
  onBowl: (r: BowlRequest) => void;
  setup: () => { styleId: string; hand: string; ballId: string };
}) {
  const [list, setList] = useState<LeagueSummary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<Msg>(null);
  const load = () => api.leagues().then(setList, (e) => setMessage(errorOf(e)));
  useEffect(() => void load(), []);

  if (open) return <LeagueView id={open} onBack={() => (setOpen(null), void load())} onBowl={onBowl} setup={setup} />;
  return (
    <section class="leagues">
      <p class="muted">
        A league night every week: bowl your games any time that week. Each week you face one opponent, game by game, with handicap. A win
        is 1 point a game plus 1 for the series.
      </p>
      {creating ? (
        <NewLeagueForm
          onCancel={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpen(id);
          }}
        />
      ) : (
        <button onClick={() => setCreating(true)}>Start a league</button>
      )}
      {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}
      <h3>Leagues</h3>
      {list?.length === 0 && <p class="muted">No leagues yet. Start one!</p>}
      <ul class="challenge-list">
        {list?.map((l) => (
          <li class="challenge-card league" key={l.id}>
            <div class="challenge-head">
              <div>
                <div class="ball-name">{l.name}</div>
                <div class="muted small">
                  {getOilPattern(l.patternId).name} · {l.gamesPerWeek} {l.gamesPerWeek === 1 ? 'game' : 'games'} a week · {l.members}{' '}
                  {l.members === 1 ? 'bowler' : 'bowlers'}
                  {l.teamSize ? ` · teams of ${l.teamSize}` : ''}
                </div>
              </div>
              <div class="challenge-best small">{weekLabel(l)}</div>
            </div>
            <div class="challenge-actions">
              <button class={l.joined ? 'primary' : ''} onClick={() => setOpen(l.id)}>
                {l.joined ? 'Open' : 'View'}
              </button>
              {!l.joined && l.week <= l.weeks && (
                <button
                  class="primary"
                  onClick={async () => {
                    // A team league: pick (or start) a team on the league's page.
                    if (l.teamSize) return setOpen(l.id);
                    try {
                      await api.joinLeague(l.id);
                      setOpen(l.id);
                    } catch (e) {
                      setMessage(errorOf(e));
                    }
                  }}
                >
                  Join
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function weekLabel(l: { week: number; weeks: number; startDate: string }) {
  if (l.week < 1) return `Starts ${new Date(l.startDate + 'T00:00:00').toLocaleDateString()}`;
  if (l.week > l.weeks) return 'Finished';
  return `Week ${l.week} of ${l.weeks}`;
}

function NewLeagueForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const [form, setForm] = useState({
    name: '',
    patternId: settings.value.patternId,
    gamesPerWeek: 3,
    weeks: 10,
    startDate: today(),
    handicapBase: 220,
    handicapPct: 90,
    teamSize: 0,
    teamName: '',
  });
  const [message, setMessage] = useState<Msg>(null);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm({ ...form, [k]: v });
  const num = (k: 'gamesPerWeek' | 'weeks' | 'handicapBase' | 'handicapPct', label: string, min: number, max: number) => (
    <label>
      {label}
      <input type="number" min={min} max={max} value={form[k]} onInput={(e) => set(k, Number(e.currentTarget.value))} />
    </label>
  );
  return (
    <form
      class="new-league"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const { teamSize, teamName, ...rest } = form;
          onCreated(await api.createLeague(teamSize ? { ...rest, teamSize, teamName } : rest));
        } catch (err) {
          setMessage(errorOf(err));
        }
      }}
    >
      <h3>New league</h3>
      <label>
        Name
        <input
          value={form.name}
          maxLength={40}
          required
          onInput={(e) => set('name', e.currentTarget.value)}
          placeholder="Tuesday Night Mixed"
        />
      </label>
      <PatternSelect value={form.patternId} onChange={(v) => set('patternId', v)} label="League oil pattern" />
      <label>
        Teams
        <select value={String(form.teamSize)} onChange={(e) => set('teamSize', Number(e.currentTarget.value))} aria-label="League teams">
          <option value="0">No teams: everyone bowls for themselves</option>
          {[2, 3, 4, 5].map((n) => (
            <option value={String(n)} key={n}>
              Teams of {n}
            </option>
          ))}
        </select>
      </label>
      {form.teamSize > 0 && (
        <label>
          Your team's name
          <input
            value={form.teamName}
            maxLength={30}
            required
            onInput={(e) => set('teamName', e.currentTarget.value)}
            placeholder="Pin Pals"
          />
        </label>
      )}
      {num('gamesPerWeek', 'Games a week', 1, 5)}
      {num('weeks', 'Weeks', 1, 52)}
      <label>
        First week starts
        <input type="date" value={form.startDate} required onInput={(e) => set('startDate', e.currentTarget.value)} />
      </label>
      {num('handicapPct', 'Handicap %', 0, 100)}
      {num('handicapBase', 'Handicap of (base)', 150, 300)}
      <p class="muted small">
        Handicap = {form.handicapPct}% of the gap between your average and {form.handicapBase}. Set % to 0 for a scratch league.
      </p>
      {message && <p class="error">{message.text}</p>}
      <div class="challenge-actions">
        <button type="submit" class="primary">
          Create league
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function LeagueView({
  id,
  onBack,
  onBowl,
  setup,
}: {
  id: string;
  onBack: () => void;
  onBowl: (r: BowlRequest) => void;
  setup: () => { styleId: string; hand: string; ballId: string };
}) {
  const [l, setL] = useState<LeagueDetail | null>(null);
  const [message, setMessage] = useState<Msg>(null);
  const load = () => api.league(id).then(setL, (e) => setMessage(errorOf(e)));
  useEffect(() => void load(), [id]);
  if (!l) return <p class="muted">{message?.text ?? 'Loading…'}</p>;
  const running = l.week >= 1 && l.week <= l.weeks;
  const left = l.gamesPerWeek - l.myGamesThisWeek.length;
  return (
    <section class="league-view">
      <h3>{l.name}</h3>
      <p class="muted small">
        {getOilPattern(l.patternId).name} · {weekLabel(l)} · {l.gamesPerWeek} {l.gamesPerWeek === 1 ? 'game' : 'games'} a week ·{' '}
        {l.handicapPct ? `handicap ${l.handicapPct}% of ${l.handicapBase}` : 'scratch'}
      </p>
      {!l.isMember && running && !l.teamSize && (
        <button
          class="primary"
          onClick={async () => {
            try {
              await api.joinLeague(id);
              await load();
            } catch (e) {
              setMessage(errorOf(e));
            }
          }}
        >
          Join this league
        </button>
      )}
      {l.teams && (
        <Teams
          teams={l.teams}
          size={l.teamSize!}
          canJoin={!l.isMember && running}
          onJoin={async (team) => {
            try {
              await api.joinLeague(id, team);
              await load();
            } catch (e) {
              setMessage(errorOf(e));
            }
          }}
        />
      )}
      {l.champion && <p class="champion">🏆 League champion: {l.champion}</p>}
      {l.isMember && running && !l.inThisWeek && (
        <p class="muted">You joined this week, so your first league night is next week. The weeks already under way stay as they were.</p>
      )}
      {l.isMember && running && l.inThisWeek && (
        <div class="league-week">
          <p>
            This week: {l.myGamesThisWeek.length ? l.myGamesThisWeek.join(', ') : 'no games yet'}
            {l.myHandicap ? ` · your handicap ${l.myHandicap}` : ''}
          </p>
          {(left > 0 || l.myGameInProgress) && (
            <button class="primary" onClick={() => onBowl({ getGameId: () => api.leagueGame(id, setup()), backLabel: 'Back to league' })}>
              {l.myGameInProgress ? 'Continue your game' : `Bowl game ${l.myGamesThisWeek.length + 1} of ${l.gamesPerWeek}`}
            </button>
          )}
          {left <= 0 && !l.myGameInProgress && <p class="ok">All bowled for this week.</p>}
        </div>
      )}
      {message && <p class="error">{message.text}</p>}
      {l.history.map((w, i) => (
        <details class="league-week-results" key={w.week} open={i === 0}>
          <summary>
            Week {w.week}
            {w.week === l.week ? ' (this week)' : ''}
          </summary>
          <ul class="pairings">
            {w.pairs.map((p, j) => (
              <li key={j}>
                {p.b ? (
                  <>
                    {p.a} <b>{p.pointsA}</b> – <b>{p.pointsB}</b> {p.b}
                  </>
                ) : (
                  <>{p.a} has a bye (bowls against their average)</>
                )}
                <PlayedGames name={p.a} games={p.gamesA} />
                {p.b && <PlayedGames name={p.b} games={p.gamesB} />}
              </li>
            ))}
          </ul>
        </details>
      ))}
      <h4>Standings</h4>
      <table class="league-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Bowler</th>
            <th>Pts</th>
            <th>Avg</th>
            <th>Pins+hdcp</th>
            <th>High</th>
          </tr>
        </thead>
        <tbody>
          {l.standings.map((s, i) => (
            <tr key={s.name + i} class={s.isYou ? 'you' : ''}>
              <td>{i + 1}</td>
              <td>{s.name}</td>
              <td>{s.points}</td>
              <td>{s.average ?? '–'}</td>
              <td>{s.pinsWithHandicap}</td>
              <td>{s.highGame || '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div class="challenge-actions">
        {l.canLeave && (
          <button
            onClick={async () => {
              if (!window.confirm(`Leave ${l.name}?`)) return;
              try {
                await api.leaveLeague(id);
                onBack();
              } catch (e) {
                setMessage(errorOf(e));
              }
            }}
          >
            Leave league
          </button>
        )}
        {l.isOrganiser && (
          <button
            class="danger"
            onClick={async () => {
              if (!window.confirm(`Delete ${l.name} for everyone? The games bowled stay in each bowler's history.`)) return;
              try {
                await api.deleteLeague(id);
                onBack();
              } catch (e) {
                setMessage(errorOf(e));
              }
            }}
          >
            Delete league
          </button>
        )}
      </div>
      <button onClick={onBack}>All leagues</button>
    </section>
  );
}

// ---------------------------------------------------------------- Tournaments

export function Tournaments({
  onBowl,
  setup,
}: {
  onBowl: (r: BowlRequest) => void;
  setup: () => { styleId: string; hand: string; ballId: string };
}) {
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [patternId, setPatternId] = useState(settings.value.patternId);
  const [handicap, setHandicap] = useState(false);
  const [format, setFormat] = useState<TournamentFormat>('bracket');
  const [message, setMessage] = useState<Msg>(null);
  const load = () => api.tournaments().then(setList, (e) => setMessage(errorOf(e)));
  useEffect(() => void load(), []);

  if (open) return <TournamentView id={open} onBack={() => (setOpen(null), void load())} onBowl={onBowl} setup={setup} />;
  return (
    <section class="tournaments">
      <p class="muted">
        Sign up, and the organiser starts it. Every match is one game each, bowled whenever you like. <b>Knockout</b>: seeded by average,
        the winner of each match moves on. <b>Stepladder</b>: everyone bowls a qualifying game, then the top five bowl a TV-style final: 5th
        v 4th, the winner v 3rd, then 2nd, then the title match against the top qualifier.
      </p>
      <h3>New tournament</h3>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const id = await api.createTournament({ name, patternId, handicap, format });
            setName('');
            setOpen(id);
          } catch (err) {
            setMessage(errorOf(err));
          }
        }}
      >
        <label>
          Name
          <input value={name} maxLength={40} required onInput={(e) => setName(e.currentTarget.value)} placeholder="Holiday Open" />
        </label>
        <PatternSelect value={patternId} onChange={setPatternId} label="Tournament oil pattern" />
        <label>
          Format
          <select value={format} onChange={(e) => setFormat(e.currentTarget.value as TournamentFormat)} aria-label="Tournament format">
            <option value="bracket">Knockout bracket</option>
            <option value="stepladder">Qualifying + stepladder final</option>
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={handicap} onChange={(e) => setHandicap(e.currentTarget.checked)} /> Handicap (90% of 220)
        </label>
        <button type="submit" class="primary">
          Create tournament
        </button>
      </form>
      {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}
      <h3>Tournaments</h3>
      {list?.length === 0 && <p class="muted">No tournaments yet.</p>}
      <ul class="challenge-list">
        {list?.map((t) => (
          <li class="challenge-card tournament" key={t.id}>
            <div class="challenge-head">
              <div>
                <div class="ball-name">{t.name}</div>
                <div class="muted small">
                  {getOilPattern(t.patternId).name} · {t.entrants} {t.entrants === 1 ? 'bowler' : 'bowlers'}
                  {t.handicap ? ' · handicap' : ''}
                  {t.format === 'stepladder' ? ' · stepladder' : ''}
                </div>
              </div>
              <div class="challenge-best small">
                {t.status === 'registration' ? 'Sign-up open' : t.status === 'running' ? 'Under way' : `Champion: ${t.champion}`}
              </div>
            </div>
            <div class="challenge-actions">
              <button onClick={() => setOpen(t.id)}>{t.joined ? 'Open' : 'View'}</button>
              {!t.joined && t.status === 'registration' && (
                <button
                  class="primary"
                  onClick={async () => {
                    try {
                      await api.joinTournament(t.id);
                      setOpen(t.id);
                    } catch (e) {
                      setMessage(errorOf(e));
                    }
                  }}
                >
                  Sign up
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TournamentView({
  id,
  onBack,
  onBowl,
  setup,
}: {
  id: string;
  onBack: () => void;
  onBowl: (r: BowlRequest) => void;
  setup: () => { styleId: string; hand: string; ballId: string };
}) {
  const [t, setT] = useState<TournamentDetail | null>(null);
  const [message, setMessage] = useState<Msg>(null);
  const load = () => api.tournament(id).then(setT, (e) => setMessage(errorOf(e)));
  useEffect(() => void load(), [id]);
  if (!t) return <p class="muted">{message?.text ?? 'Loading…'}</p>;
  const act = (f: () => Promise<void>) => async () => {
    try {
      await f();
      await load();
    } catch (e) {
      setMessage(errorOf(e));
    }
  };
  const joined = t.entrants.some((e) => e.isYou);
  const myMatch = t.rounds.flatMap((r) => r.matches).find((m) => m.isMine && !m.winner && m.player1 && m.player2 && !m.myGameDone);
  return (
    <section class="tournament-view">
      <h3>{t.name}</h3>
      <p class="muted small">
        {getOilPattern(t.patternId).name} · {t.handicap ? 'handicap' : 'scratch'} · {t.format === 'stepladder' ? 'stepladder · ' : ''}
        {t.entrants.length} {t.entrants.length === 1 ? 'bowler' : 'bowlers'}
      </p>
      {t.champion && <p class="champion">🏆 Champion: {t.champion}</p>}
      {t.status === 'registration' && (
        <div class="challenge-actions">
          {!joined && (
            <button class="primary" onClick={act(() => api.joinTournament(id))}>
              Sign up
            </button>
          )}
          {joined && <button onClick={act(() => api.leaveTournament(id))}>Drop out</button>}
          {t.isOrganiser && (
            <button class="primary" disabled={t.entrants.length < 2} onClick={act(() => api.startTournament(id))}>
              Start the tournament
            </button>
          )}
          {t.isOrganiser && t.entrants.length < 2 && <p class="muted small">Needs at least two bowlers.</p>}
        </div>
      )}
      {myMatch && (
        <button
          class="primary"
          onClick={() => onBowl({ getGameId: () => api.matchGame(id, myMatch.id, setup()), backLabel: 'Back to tournament' })}
        >
          Bowl your match vs{' '}
          {myMatch.player1 && t.entrants.find((e) => e.isYou)?.name === myMatch.player1 ? myMatch.player2 : myMatch.player1}
        </button>
      )}
      {t.myQualifier && (
        <button
          class="primary"
          onClick={() => onBowl({ getGameId: () => api.matchGame(id, t.myQualifier!.matchId, setup()), backLabel: 'Back to tournament' })}
        >
          {t.myQualifier.started ? 'Continue your qualifying game' : 'Bowl your qualifying game'}
        </button>
      )}
      {message && <p class="error">{message.text}</p>}
      {t.qualifying && t.status !== 'registration' && (
        <Qualifying
          t={t}
          onClose={
            t.canManage && t.qualifyingOpen
              ? () => {
                  if (window.confirm("Close qualifying now? Anyone who hasn't bowled is out, and the top five bowl the final."))
                    void act(() => api.closeQualifying(id))();
                }
              : undefined
          }
        />
      )}
      {t.rounds.length > 0 ? (
        <div class="bracket">
          {t.rounds.map((r) => (
            <div class="bracket-round" key={r.round}>
              <h4>{r.name}</h4>
              <div class="bracket-matches">
                {r.matches.map((m) => (
                  <MatchCard
                    m={m}
                    handicap={t.handicap}
                    key={m.id}
                    onWalkover={
                      t.canManage && !m.winner && m.player1 && m.player2
                        ? (side) => {
                            const name = side === 1 ? m.player1 : m.player2;
                            if (window.confirm(`Put ${name} through without the match being finished?`))
                              void act(() => api.walkover(id, m.id, side))();
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : t.qualifying && t.status !== 'registration' ? null : (
        <>
          <h4>Signed up</h4>
          <ul class="pairings">
            {t.entrants.map((e) => (
              <li key={e.name} class={e.isYou ? 'you' : ''}>
                {e.name}
              </li>
            ))}
          </ul>
        </>
      )}
      {t.canManage && (
        <div class="challenge-actions">
          <button
            class="danger"
            onClick={async () => {
              if (!window.confirm(`Delete ${t.name} for everyone? The games bowled stay in each bowler's history.`)) return;
              try {
                await api.deleteTournament(id);
                onBack();
              } catch (e) {
                setMessage(errorOf(e));
              }
            }}
          >
            Delete tournament
          </button>
        </div>
      )}
      {t.canManage && t.status === 'running' && (
        <p class="muted small">
          Organiser: if a match has stalled because someone hasn't bowled, use "Walkover" to put the other bowler through.
        </p>
      )}
      <button onClick={onBack}>All tournaments</button>
    </section>
  );
}

/** Team league: the teams (standings), and joining one or starting a new one. */
function Teams({
  teams,
  size,
  canJoin,
  onJoin,
}: {
  teams: LeagueTeam[];
  size: number;
  canJoin: boolean;
  onJoin: (t: { teamId?: string; teamName?: string }) => void;
}) {
  const [name, setName] = useState('');
  return (
    <section class="league-teams">
      <h4>Teams (of {size})</h4>
      <table class="league-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Team</th>
            <th>Points</th>
            <th>Pins+hdcp</th>
            {canJoin && <th />}
          </tr>
        </thead>
        <tbody>
          {teams.map((t, i) => (
            <tr key={t.id} class={t.isYours ? 'you' : ''}>
              <td>{i + 1}</td>
              <td>
                <b>{t.name}</b>
                <div class="muted small">{t.members.join(', ')}</div>
              </td>
              <td>{t.points}</td>
              <td>{t.pinsWithHandicap}</td>
              {canJoin && (
                <td>
                  {t.full ? (
                    <span class="muted small">full</span>
                  ) : (
                    <button class="small primary" onClick={() => onJoin({ teamId: t.id })} aria-label={`Join ${t.name}`}>
                      Join
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {canJoin && (
        <form
          class="join-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onJoin({ teamName: name.trim() });
          }}
        >
          <input
            value={name}
            maxLength={30}
            placeholder="New team name"
            aria-label="New team name"
            onInput={(e) => setName(e.currentTarget.value)}
          />
          <button type="submit" class="primary" disabled={!name.trim()}>
            Start a team
          </button>
        </form>
      )}
    </section>
  );
}

/** Stepladder qualifying: everyone's game, best first; the top five make the final. */
function Qualifying({ t, onClose }: { t: TournamentDetail; onClose?: () => void }) {
  const q = t.qualifying ?? [];
  const cut = t.finalists ?? 5;
  return (
    <section class="qualifying">
      <h4>Qualifying{t.qualifyingOpen ? '' : ' (final)'}</h4>
      <table class="league-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Bowler</th>
            <th>Score</th>
            {t.handicap && <th>Hdcp</th>}
            {t.handicap && <th>Total</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {q.map((e, i) => (
            <tr key={e.name} class={`${e.isYou ? 'you' : ''}${e.total != null && i < cut ? ' finalist' : ''}`}>
              <td>{e.total != null ? i + 1 : ''}</td>
              <td>{e.name}</td>
              <td>{e.score ?? (e.pending ? 'to bowl' : 'did not bowl')}</td>
              {t.handicap && <td>{e.total != null ? e.handicap : ''}</td>}
              {t.handicap && <td>{e.total ?? ''}</td>}
              <td>
                <WatchButton gameId={e.gameId} label={`Watch ${e.name}'s qualifying game`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="muted small">
        {t.qualifyingOpen
          ? 'The top five make the stepladder final, which starts when everyone has bowled.'
          : 'The top five bowl the stepladder final below.'}
      </p>
      {onClose && (
        <button class="small" onClick={onClose}>
          Close qualifying now
        </button>
      )}
    </section>
  );
}

/** A bowler's finished games in a league week, each with a watch button. */
function PlayedGames({ name, games }: { name: string; games?: { id: string; score: number; bowler?: string }[] }) {
  if (!games?.length) return null;
  return (
    <div class="played-games small muted">
      {name}:{' '}
      {games.map((g, i) => (
        <span key={g.id}>
          {g.bowler ? `${g.bowler} ` : ''}
          {g.score} <WatchButton gameId={g.id} label={`Watch ${g.bowler ?? name}'s game ${i + 1}`} />{' '}
        </span>
      ))}
    </div>
  );
}

function MatchCard({ m, handicap, onWalkover }: { m: BracketMatch; handicap: boolean; onWalkover?: (side: 1 | 2) => void }) {
  const line = (name: string | null, score: number | null, hdcp: number, gameId?: string | null) => (
    <div class={`bracket-line ${m.winner && m.winner === name ? 'won' : ''}`}>
      <span class="bracket-name">{name ?? (m.bye ? 'bye' : 'TBD')}</span>
      <span>
        {score ?? ''}
        {handicap && score != null && hdcp ? <small> +{hdcp}</small> : null}
        <WatchButton gameId={gameId} label={`Watch ${name}'s game`} />
      </span>
    </div>
  );
  return (
    <div class={`bracket-match ${m.isMine ? 'mine' : ''}`}>
      {line(m.player1, m.score1, m.handicap1, m.game1)}
      {line(m.player2, m.score2, m.handicap2, m.game2)}
      {onWalkover && (
        <div class="walkover">
          Walkover:
          <button class="small" onClick={() => onWalkover(1)}>
            {m.player1}
          </button>
          <button class="small" onClick={() => onWalkover(2)}>
            {m.player2}
          </button>
        </div>
      )}
    </div>
  );
}
