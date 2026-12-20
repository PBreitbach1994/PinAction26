import { useEffect, useState } from 'preact/hooks';
import {
  ATTRIBUTE_INFO,
  ATTRIBUTE_MAX,
  ATTRIBUTES,
  BOWLER_STYLES,
  centerForEvent,
  DEFAULT_LAYOUT,
  EVENTS,
  getBall,
  getEvent,
  getOilPattern,
  invalidRelease,
  MAX_LEVEL,
  getCompany,
  getShoe,
  makesPlastic,
  PART_PRICE,
  SHOE_COMPANY,
  SHOES,
  type Footwear,
  LEVEL_INFO,
  STEPLADDER_INCENTIVES,
  OTHER_INCENTIVES,
  SEASON_WEEKS,
  TOURS,
  TOUR_ORDER,
  type TourId,
  contractAverage,
  getSponsor,
  shopPrice,
  type ContractTerms,
  type Ladder,
  xpForLevel,
  type Attribute,
  type BallSpec,
  type Layout,
  type Release,
} from '@pinaction/core';
import { account } from '../net/account';
import { api, type Career as CareerData, type OwnedBall } from '../net/api';
import { BallWall } from './BallWall';
import { GritPicker, LayoutPicker } from './Equipment';
import { ReleaseEditor } from './ReleaseEditor';
import { settings, updateSettings } from '../settings';
import { navigate } from './nav';

type Tab = 'overview' | 'events' | 'bag' | 'contract' | 'shop';

/** Career hub. `onBowl` starts or continues the event game with the given server id. */
export function Career({ onBowl }: { onBowl: (gameId: string, career: CareerData) => void }) {
  const a = account.value;
  const [career, setCareer] = useState<CareerData | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('overview');
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  /** A ball being bought: chosen in the shop, drilled here before paying. */
  const [buying, setBuying] = useState<{ ball: BallSpec; layout: Layout } | null>(null);

  useEffect(() => {
    if (a.status === 'signed-in') api.career().then(setCareer, (e: Error) => setMessage({ text: e.message, bad: true }));
  }, [a.status]);

  if (a.status !== 'signed-in')
    return (
      <div class="screen career">
        <h2>Career</h2>
        <p class="muted">Sign in to start a career: your bowler, money and equipment are saved on the server.</p>
        <button onClick={() => navigate('menu')}>Back</button>
      </div>
    );

  /** Runs a career action and shows the updated career (or the error). */
  const act = async (fn: () => Promise<CareerData>, done?: string) => {
    try {
      setCareer(await fn());
      setMessage(done ? { text: done } : null);
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  };

  if (career === undefined)
    return <div class="screen career">{message ? <p class="error">{message.text}</p> : <p class="muted">Loading…</p>}</div>;
  if (career === null) return <StartCareer onStart={(style, hand, age) => act(() => api.startCareer(style, hand, age))} />;

  if (tab === 'shop' && buying)
    return (
      <div class="screen career buy-ball">
        <h2>Drill your {buying.ball.name}</h2>
        <p class="muted">
          {buying.ball.brand} · {buying.ball.coverstockName ?? buying.ball.coverstock} · ${buying.ball.price ?? 0}. Choose where the pro
          shop drills the holes: the layout sets how much the core flares and when the ball turns. You can redrill later (it costs).
        </p>
        <LayoutPicker value={buying.layout} onChange={(layout) => setBuying({ ...buying, layout })} />
        {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}
        <div class="challenge-actions">
          <button
            class="primary"
            onClick={() =>
              void act(() => api.buyBall(buying.ball.id, buying.layout), `Bought the ${buying.ball.name}.`).then(() => {
                setBuying(null);
                setTab('bag');
              })
            }
          >
            Drill and buy for ${shopPrice(career.state, buying.ball.id)}
          </button>
          <button onClick={() => setBuying(null)}>Back to the shop</button>
        </div>
      </div>
    );

  if (tab === 'shop')
    return (
      <BallWall
        title="Pro shop"
        note={`You have $${career.state.money}. Pick a ball, then choose its layout.`}
        action={{
          label: (b) => {
            const p = shopPrice(career.state, b.id);
            return p < (b.price ?? 0) ? `Buy for $${p} (sponsor price, was $${b.price})` : `Buy for $${p}`;
          },
          disabled: (b) =>
            career.arsenal.length >= 8
              ? 'Your bag is full (8)'
              : shopPrice(career.state, b.id) > career.state.money
                ? `Needs $${shopPrice(career.state, b.id)}`
                : null,
          run: (b) => {
            setMessage(null);
            setBuying({ ball: b, layout: { ...DEFAULT_LAYOUT } });
          },
        }}
        onClose={() => setTab('bag')}
      />
    );

  const s = career.state;
  const startGame = async () => {
    try {
      const id = career.entry?.gameInProgress ?? (await api.startEventGame());
      onBowl(id, career);
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  };

  return (
    <div class="screen career">
      <div class="career-head">
        <div>
          <h2>{a.user.displayName}</h2>
          <div class="muted">
            Level {s.level} {BOWLER_STYLES.find((x) => x.id === s.styleId)?.name} · {s.hand}-handed · age {s.age ?? 30}
          </div>
          <div class="muted small">
            Season {s.season?.number ?? 1} · week {Math.min(s.season?.week ?? 1, SEASON_WEEKS)} of {SEASON_WEEKS}
          </div>
        </div>
        <div class="money">
          ${s.money}
          {!!s.staffCredit && <div class="muted small">+ ${s.staffCredit} staff credit</div>}
        </div>
      </div>
      <LevelProgress state={s} />
      <div class="tabs" role="tablist">
        {(['overview', 'events', 'bag', 'contract'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} class={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {{ overview: 'Bowler', events: 'Season', bag: 'Bag & pro shop', contract: 'Sponsor', shop: '' }[t]}
          </button>
        ))}
      </div>
      {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}

      {career.entry && (
        <ActiveEvent
          career={career}
          onBowl={startGame}
          onWithdraw={() => window.confirm('Withdraw? You lose the entry fee.') && act(() => api.withdraw())}
        />
      )}

      {tab === 'overview' && (
        <Overview
          career={career}
          onSpend={(pts) => act(() => api.spendPoints(pts))}
          onAge={(age) => act(() => api.setAge(age), `Age set to ${age}.`)}
          onRelease={(r) => act(() => api.setCareerRelease(r), r ? 'Saved your numbers.' : "Using the style's numbers again.")}
        />
      )}
      {tab === 'events' && (
        <Schedule
          career={career}
          onEnter={(id) => act(() => api.enterEvent(id), 'Entered! Bowl your first game when you are ready.')}
          onSkip={() => act(() => api.skipWeek())}
        />
      )}
      {tab === 'contract' && (
        <Contracts
          career={career}
          onSign={(id) => act(() => api.signContract(id), "Signed! In events you can only throw their company's balls now.")}
          onRelease={() =>
            window.confirm('End your contract? No more pay from this sponsor.') && act(() => api.releaseContract(), 'Contract ended.')
          }
        />
      )}
      {tab === 'bag' && (
        <Bag
          career={career}
          onShop={() => setTab('shop')}
          onRedrill={(b, layout) => act(() => api.redrill(b.id, layout), 'Redrilled.')}
          onResurface={(b, grit) => act(() => api.resurface(b.id, grit), 'Resurfaced.')}
          onDeoil={(b) => act(() => api.deoil(b.id), 'De-oiled.')}
          onSell={(b) => window.confirm(`Sell the ${getBall(b.ballId).name}?`) && act(() => api.sellBall(b.id), 'Sold.')}
        />
      )}
      {tab === 'bag' && (
        <Shoes
          career={career}
          onBuy={(id) => act(() => api.buyShoes(id), 'New shoes on.')}
          onPart={(shoeId, partId) => act(() => api.buyShoePart(shoeId, partId), 'Bought.')}
          onWear={(f) => act(() => api.wearShoes(f), 'Changed.')}
        />
      )}
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}

function StartCareer({ onStart }: { onStart: (styleId: string, hand: 'right' | 'left', age: number) => void }) {
  const [style, setStyle] = useState('tweener');
  const [hand, setHand] = useState<'right' | 'left'>('right');
  const [age, setAge] = useState(22);
  return (
    <div class="screen career">
      <h2>Start your career</h2>
      <p class="muted">
        Season by season from league night to the National Tour (and, from 50, the Senior Tour). Games earn experience that makes your
        bowler better; prize money and sponsors buy better equipment.
      </p>
      <label>
        Style
        <select value={style} onChange={(e) => setStyle(e.currentTarget.value)}>
          {BOWLER_STYLES.map((s) => (
            <option value={s.id} key={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <p class="muted small">{BOWLER_STYLES.find((s) => s.id === style)?.description}</p>
      <div class="toggle-group" role="group" aria-label="Hand">
        {(['right', 'left'] as const).map((h) => (
          <button class={hand === h ? 'on' : ''} onClick={() => setHand(h)} key={h}>
            {h === 'right' ? 'Right-handed' : 'Left-handed'}
          </button>
        ))}
      </div>
      <label>
        Starting age
        <input
          type="number"
          min={16}
          max={70}
          value={age}
          onInput={(e) => setAge(Number(e.currentTarget.value))}
          aria-label="Starting age"
        />
      </label>
      <p class="muted small">A year older every season. The Senior Tour opens at 50.</p>
      <div class="setup-actions">
        <button onClick={() => navigate('menu')}>Back</button>
        <button class="primary big" onClick={() => onStart(style, hand, Math.max(16, Math.min(70, Math.round(age) || 22)))}>
          Start career
        </button>
      </div>
    </div>
  );
}

/** Where the bowler is: XP to the next level, and the tiers unlocked so far. */
function LevelProgress({ state: s }: { state: CareerData['state'] }) {
  const need = xpForLevel(s.level);
  const maxed = s.level >= MAX_LEVEL;
  return (
    <div class="level-progress">
      <div class="level-line">
        <b>Level {s.level}</b>
        <span class="muted small">
          {maxed
            ? 'Top level'
            : `${s.xp.toLocaleString()} / ${need.toLocaleString()} XP · ${(need - s.xp).toLocaleString()} to level ${s.level + 1}`}
        </span>
      </div>
      <div
        class="xp-bar"
        role="progressbar"
        aria-label="Progress to the next level"
        aria-valuenow={maxed ? 100 : Math.floor((100 * s.xp) / need)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div style={{ width: `${maxed ? 100 : Math.min(100, (s.xp / need) * 100)}%` }} />
      </div>
    </div>
  );
}

/** The four tours: open, locked (and what opens them), titles won on each. */
function CareerPath({ career }: { career: CareerData }) {
  const s = career.state;
  const history = s.seasonHistory ?? [];
  return (
    <section class="career-path">
      <h3>Tours</h3>
      <p class="muted small">
        {s.eventsPlayed} event{s.eventsPlayed === 1 ? '' : 's'} played, {s.eventsWon} won · {s.majors ?? 0} major{s.majors === 1 ? '' : 's'}
        {history.length ? ` · ${history.length} season${history.length === 1 ? '' : 's'} completed` : ''}
      </p>
      <ol class="path">
        {TOUR_ORDER.map((id) => {
          const blocked = career.tours?.find((t) => t.id === id)?.blockedBy ?? null;
          const titles = s.titles?.[id] ?? 0;
          return (
            <li key={id} class={blocked ? 'locked' : 'open'}>
              <span class="path-dot">{blocked ? '🔒' : '✓'}</span>
              <span class="path-name">{TOURS[id].name}</span>
              <span class="muted small">
                {blocked ?? TOURS[id].description}
                {titles ? ` · ${titles} title${titles > 1 ? 's' : ''}` : ''}
              </span>
            </li>
          );
        })}
      </ol>
      {history.length > 0 && (
        <>
          <h4>Past seasons</h4>
          <ul class="game-list">
            {history.slice(0, 5).map((h) => (
              <li class="member" key={h.season}>
                <span>
                  <b>Season {h.season}</b> (age {h.age}) · {h.titles} title{h.titles === 1 ? '' : 's'} · ${h.earnings.toLocaleString()}
                  {h.awards.length > 0 && <div class="small">🏆 {h.awards.join(' · ')}</div>}
                </span>
                <span class="muted small">
                  {(Object.entries(h.ranks) as [TourId, { rank: number; of: number }][])
                    .map(([t, r]) => `${TOURS[t].name}: ${ordinal(r.rank)}`)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Overview({
  career,
  onSpend,
  onAge,
  onRelease,
}: {
  career: CareerData;
  onSpend: (pts: Partial<Record<Attribute, number>>) => void;
  onAge: (age: number) => void;
  onRelease: (r: Release | null) => void;
}) {
  const s = career.state;
  const [release, setRelease] = useState<Release | null>(s.release ?? null);
  const changed = JSON.stringify(release) !== JSON.stringify(s.release ?? null);
  const midGame = !!career.entry?.gameInProgress;
  const [plan, setPlan] = useState<Partial<Record<Attribute, number>>>({});
  const planned = Object.values(plan).reduce((x, y) => x + (y ?? 0), 0);
  const left = s.unspentPoints - planned;
  return (
    <section>
      {!s.ageSet && <AgeSetter age={s.age ?? 30} onAge={onAge} />}
      <CareerPath career={career} />
      <h3>Attributes</h3>
      {s.unspentPoints > 0 && (
        <p class="ok">
          {left} point{left === 1 ? '' : 's'} to spend.
        </p>
      )}
      <div class="attributes">
        {ATTRIBUTES.map((k) => {
          const value = s.attributes[k] + (plan[k] ?? 0);
          return (
            <div class="attribute" key={k}>
              <div class="attribute-head">
                <b>{ATTRIBUTE_INFO[k].name}</b>
                <span>{value}</span>
              </div>
              <div class="attr-bar">
                <div style={{ width: `${value}%` }} />
              </div>
              <div class="muted small">{ATTRIBUTE_INFO[k].description}</div>
              {s.unspentPoints > 0 && (
                <div class="aim-buttons">
                  <button disabled={!plan[k]} onClick={() => setPlan({ ...plan, [k]: (plan[k] ?? 0) - 1 })} aria-label={`Less ${k}`}>
                    −
                  </button>
                  <button
                    disabled={left <= 0 || value >= ATTRIBUTE_MAX}
                    onClick={() => setPlan({ ...plan, [k]: (plan[k] ?? 0) + 1 })}
                    aria-label={`More ${k}`}
                  >
                    +
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {planned > 0 && (
        <button
          class="primary"
          onClick={() => {
            onSpend(plan);
            setPlan({});
          }}
        >
          Spend {planned} point{planned === 1 ? '' : 's'}
        </button>
      )}
      <h3>Your release</h3>
      <p class="muted small">
        Your own numbers from a sensor or tracker (Storm Sensor, Specto...). They are your starting point: Power and Revs grow from them as
        you level up. Now: {Math.round(career.bowler.revRate)} rpm, tilt {career.bowler.axisTilt}°, rotation{' '}
        {career.bowler.defaultAim.axisRotationDeg}°.
      </p>
      <ReleaseEditor release={release} styleId={s.styleId} onChange={setRelease} />
      {midGame && <p class="muted small">Finish your event game in progress to change these.</p>}
      {changed && (
        <button class="primary" disabled={midGame || (!!release && !!invalidRelease(release))} onClick={() => onRelease(release)}>
          Save my numbers
        </button>
      )}
      <h3>Record</h3>
      <div class="stat-grid">
        <div class="stat">
          <div class="stat-value">{s.eventsPlayed}</div>
          <div class="stat-label">Events</div>
        </div>
        <div class="stat">
          <div class="stat-value">{s.eventsWon}</div>
          <div class="stat-label">Wins</div>
        </div>
        <div class="stat">
          <div class="stat-value">{career.bowler.revRate}</div>
          <div class="stat-label">Rev rate</div>
        </div>
        <div class="stat">
          <div class="stat-value">{career.bowler.speedRange[1].toFixed(1)}</div>
          <div class="stat-label">Top speed (mph)</div>
        </div>
      </div>
      {career.recent.length > 0 && (
        <>
          <h3>Recent events</h3>
          <ul class="game-list">
            {career.recent.map((r, i) => (
              <li key={i} class="member">
                <span>{getEvent(r.eventId)?.name}</span>
                <span>
                  {ordinal(r.place ?? 0)} · ${r.prize ?? 0} · {r.xp} XP
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** This week's events, what's coming up, the points races. */
function Schedule({ career, onEnter, onSkip }: { career: CareerData; onEnter: (id: string) => void; onSkip: () => void }) {
  const s = career.state;
  const week = Math.min(s.season?.week ?? 1, SEASON_WEEKS);
  const blockedBy = (id: string) => career.events.find((e) => e.id === id)?.blockedBy ?? null;
  const thisWeek = EVENTS.filter((e) => e.week === 'weekly' || e.week === week);
  const upcoming = EVENTS.filter((e) => e.week !== 'weekly' && e.week > week).sort((a, b) => (a.week as number) - (b.week as number));
  const last = s.seasonHistory?.[0];
  return (
    <section class="schedule">
      {week === 1 && last && (
        <div class="season-recap">
          <b>Season {last.season} is over.</b> {last.titles} title{last.titles === 1 ? '' : 's'}, ${last.earnings.toLocaleString()} won.
          {last.awards.length > 0 && <div>🏆 {last.awards.join(' · ')}</div>}
          <div class="muted small">You're {s.age} now.</div>
        </div>
      )}
      <h3>
        Week {week} of {SEASON_WEEKS}
      </h3>
      <ul class="challenge-list">
        {thisWeek.map((ev) => {
          const blocked = blockedBy(ev.id);
          return (
            <li class={`challenge-card tour-${ev.tour}`} key={ev.id}>
              <div class="challenge-head">
                <div>
                  <div class="ball-name">
                    {ev.name}
                    {ev.major && <span class="badge">major</span>}
                  </div>
                  <div class="muted small">
                    {TOURS[ev.tour].name}
                    {ev.place ? ` · ${ev.place}` : ''} · {ev.games} game{ev.games > 1 ? 's' : ''}
                    {ev.stepladder ? ' + stepladder' : ''} · {getOilPattern(ev.patternId).name} · {ev.field + 1} bowlers ·{' '}
                    {centerForEvent(ev.id, ev.tier).name}
                  </div>
                </div>
                <div class="challenge-best">
                  <div class="ball-price">${ev.prizes[0].toLocaleString()}</div>
                  <div class="muted small">to the winner</div>
                </div>
              </div>
              <p class="small">{ev.description}</p>
              <button class="primary" disabled={!!blocked || !!career.entry} onClick={() => onEnter(ev.id)}>
                {career.entry ? 'Finish your current event first' : (blocked ?? `Enter${ev.entryFee ? ` ($${ev.entryFee})` : ' (free)'}`)}
              </button>
            </li>
          );
        })}
      </ul>
      {!career.entry && <button onClick={onSkip}>{week === SEASON_WEEKS ? 'End the season' : `Skip to week ${week + 1}`}</button>}
      <PointsRaces career={career} />
      <h3>Coming up</h3>
      <ul class="game-list upcoming">
        {upcoming.map((ev) => {
          const blocked = blockedBy(ev.id);
          return (
            <li class={`member${blocked && !/^Held in week/.test(blocked) ? ' locked' : ''}`} key={ev.id}>
              <span>
                <span class="muted small">Week {ev.week}</span> {ev.name}
                {ev.major && <span class="badge">major</span>}
              </span>
              <span class="muted small">
                {TOURS[ev.tour].name}
                {blocked && !/^Held in week/.test(blocked) ? ` · ${blocked}` : ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The season's points races (Player of the Year). */
function PointsRaces({ career }: { career: CareerData }) {
  const races = Object.entries(career.points ?? {}) as [TourId, NonNullable<CareerData['points']>[TourId]][];
  if (!races.length) return null;
  return (
    <>
      {races.map(([tour, rows]) => (
        <section class="points-race" key={tour}>
          <h4>{TOURS[tour].name} points (Player of the Year)</h4>
          <table class="league-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Bowler</th>
                <th>Points</th>
                <th>Events</th>
                <th>Titles</th>
              </tr>
            </thead>
            <tbody>
              {rows!.map((r) => (
                <tr key={`${r.rank}-${r.name}`} class={r.isPlayer ? 'you' : ''}>
                  <td>{r.rank}</td>
                  <td>{r.name}</td>
                  <td>{r.points}</td>
                  <td>{r.events}</td>
                  <td>{r.titles || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </>
  );
}

/** Careers from before ages: choose your age once. */
function AgeSetter({ age, onAge }: { age: number; onAge: (age: number) => void }) {
  const [value, setValue] = useState(age);
  return (
    <div class="challenge-card age-setter">
      <b>How old is your bowler?</b>
      <p class="muted small">Careers now run in seasons, a year each. The Senior Tour opens at 50. You can set this once.</p>
      <div class="join-row">
        <input
          type="number"
          min={16}
          max={70}
          value={value}
          onInput={(e) => setValue(Number(e.currentTarget.value))}
          aria-label="Your age"
        />
        <button class="primary" onClick={() => onAge(value)}>
          Set age
        </button>
      </div>
    </div>
  );
}

function ActiveEvent({ career, onBowl, onWithdraw }: { career: CareerData; onBowl: () => void; onWithdraw: () => void }) {
  const e = career.entry!;
  const ev = getEvent(e.eventId)!;
  const place = e.standings.findIndex((r) => r.isPlayer) + 1;
  const qualifyingDone = e.gamesBowled >= ev.games;
  const ladder = e.ladder;
  const canBowl = e.gameInProgress || (e.stillToBowl ?? ev.games - e.gamesBowled) > 0;
  return (
    <section class="active-event">
      <h3>
        {ev.name}: {qualifyingDone ? 'stepladder final' : `${ev.stepladder ? 'qualifying ' : ''}game ${e.gamesBowled + 1} of ${ev.games}`}
      </h3>
      {career.state.contract && (
        <p class="small contract-note">
          🤝 {career.state.contract.title}: throw your {getSponsor(career.state.contract.sponsorId)?.brand} ball for your strike shots to
          get paid.
        </p>
      )}
      {ev.stepladder && !qualifyingDone && <p class="muted small">A major: after qualifying, the top five bowl a stepladder final.</p>}
      {e.gamesBowled > 0 && (
        <p>
          You {qualifyingDone ? 'qualified' : 'are'} <b>{ordinal(place)}</b> of {e.standings.length}
          {qualifyingDone ? '' : ` after ${e.gamesBowled} game${e.gamesBowled > 1 ? 's' : ''}`}.
        </p>
      )}
      {ladder && <LadderView ladder={ladder} />}
      <ol class="leaderboard standings">
        {e.standings.slice(0, 8).map((r, i) => (
          <li key={i} class={r.isPlayer ? 'me' : ''}>
            <span>
              {i + 1}. {r.name}
            </span>
            <span class="muted small">{r.games.join(' · ')}</span>
            <b>{r.total}</b>
          </li>
        ))}
      </ol>
      <div class="challenge-actions">
        {canBowl && (
          <button class="primary big" onClick={onBowl}>
            {e.gameInProgress
              ? 'Continue game'
              : qualifyingDone && ladder?.nextOpponent
                ? `Bowl your stepladder match v ${ladder.nextOpponent}`
                : `Bowl game ${e.gamesBowled + 1}`}
          </button>
        )}
        <button class="danger" onClick={onWithdraw}>
          Withdraw
        </button>
      </div>
    </section>
  );
}

/** Sponsorship: the contract you have (and how it's going), offers, and past deals. */
function Contracts({ career, onSign, onRelease }: { career: CareerData; onSign: (id: string) => void; onRelease: () => void }) {
  const s = career.state;
  const c = s.contract;
  const offers = career.offers ?? [];
  const wear = (kit: [string, string]) => updateSettings({ look: { ...settings.value.look, jersey: kit[0], accent: kit[1] } });
  const terms = (t: ContractTerms) => {
    const company = getCompany(t.companyId);
    const primary = getSponsor(t.sponsorId)?.brand;
    return (
      <ul class="contract-terms small">
        <li>
          {LEVEL_INFO[t.level].name} · {t.seasons} season{t.seasons > 1 ? 's' : ''}
        </li>
        <li>
          <b>${t.budget.toLocaleString()}</b> staff budget a season (half at the start, half at week 9) for {company?.name} balls; unspent
          credit is lost at season end
        </li>
        <li>
          Staff price: <b>{t.discountPct}% off</b> {company?.brands.join(', ')}
        </li>
        {t.retainer > 0 && (
          <li>
            <b>${t.retainer.toLocaleString()}</b> retainer each season
          </li>
        )}
        <li>
          Incentives: TV stepladder finish up to <b>${STEPLADDER_INCENTIVES.network.major[0].toLocaleString()}</b> (a major on network TV),
          televised 300 ${OTHER_INCENTIVES.televised300.toLocaleString()}, regional title ${OTHER_INCENTIVES.regionalTitle}, Player of the
          Year up to ${OTHER_INCENTIVES.poy.national.toLocaleString()}, Rookie of the Year ${OTHER_INCENTIVES.roy.toLocaleString()}
        </li>
        <li>
          <b>Exclusive:</b> in events you throw only {company?.name} balls (spare ball included
          {company && !makesPlastic(company) ? ': they make none, so any spare ball' : ''}); at least half of their balls in your bag must
          be {primary}
        </li>
        <li>Target: a {t.goalAverage} average for a renewal on better terms</li>
      </ul>
    );
  };
  return (
    <section class="contracts">
      {c ? (
        <div class="challenge-card contract-card">
          <div class="challenge-head">
            <div>
              <div class="ball-name">
                <Kit sponsorId={c.sponsorId} /> {c.title}
              </div>
              <div class="muted small">
                {getCompany(c.companyId)?.name} · {c.seasonsLeft} season{c.seasonsLeft === 1 ? '' : 's'} left · earned $
                {c.earned.toLocaleString()} · staff credit ${(s.staffCredit ?? 0).toLocaleString()}
              </div>
            </div>
            <div class="challenge-best">
              <div class="ball-price">{contractAverage(c) ?? '–'}</div>
              <div class="muted small">avg (target {c.goalAverage})</div>
            </div>
          </div>
          {career.arsenalRule && <p class="error small">{career.arsenalRule}</p>}
          {terms(c)}
          {c.incentives.length > 0 && (
            <>
              <h4>Incentives paid</h4>
              <ul class="game-list">
                {c.incentives.map((i, n) => (
                  <li class="member" key={n}>
                    <span>{i.label}</span>
                    <b>${i.amount.toLocaleString()}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div class="challenge-actions">
            <button onClick={() => wear(getSponsor(c.sponsorId)!.kit)}>Wear their colours</button>
            <button class="danger" onClick={onRelease}>
              End contract
            </button>
          </div>
        </div>
      ) : offers.length ? (
        <>
          <h3>Offers</h3>
          <p class="muted small">
            Each company offers the staff level you've earned. One contract at a time; new offers come after each event.
          </p>
          <ul class="challenge-list">
            {offers.map((o) => (
              <li class="challenge-card" key={o.id}>
                <div class="challenge-head">
                  <div>
                    <div class="ball-name">
                      <Kit sponsorId={o.sponsorId} /> {o.title}
                      {o.renewal && <span class="badge">renewal</span>}
                    </div>
                    <div class="muted small">{getCompany(o.companyId)?.name}</div>
                  </div>
                  <div class="challenge-best">
                    <div class="ball-price">${o.budget.toLocaleString()}</div>
                    <div class="muted small">a season</div>
                  </div>
                </div>
                {terms(o)}
                <button class="primary" onClick={() => onSign(o.id)}>
                  Sign with {getSponsor(o.sponsorId)?.brand}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p class="muted">
          No offers yet. Companies start calling at level 3, or once you've played two events: first as pro shop / advisory staff, then
          regional, national and pro staff as you climb the tours.
        </p>
      )}
      {!!s.contractHistory?.length && (
        <>
          <h3>Past contracts</h3>
          <ul class="game-list">
            {s.contractHistory.map((h, i) => (
              <li class="member" key={i}>
                <span>
                  <Kit sponsorId={h.sponsorId} /> {h.title}
                </span>
                <span class="muted small">
                  ${h.earned.toLocaleString()} · {h.outcome}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** A sponsor's colours, as a little badge. */
function Kit({ sponsorId }: { sponsorId: string }) {
  const kit = getSponsor(sponsorId)?.kit ?? ['#888888', '#ffffff'];
  return <span class="kit" style={{ background: `linear-gradient(135deg, ${kit[0]} 50%, ${kit[1]} 50%)` }} aria-hidden="true" />;
}

/** The stepladder: each match, top to bottom, with the climber's path. */
function LadderView({ ladder }: { ladder: Ladder }) {
  const side = (x: Ladder['matches'][number]['b'] | null, won: boolean) =>
    x ? (
      <span class={`ladder-side${x.isPlayer ? ' me' : ''}${won ? ' won' : ''}`}>
        <span class="muted small">#{x.seed}</span> {x.name} <b>{x.score ?? ''}</b>
      </span>
    ) : (
      <span class="ladder-side muted">winner of the match before</span>
    );
  return (
    <div class="ladder" aria-label="Stepladder final">
      {ladder.matches.map((m) => (
        <div class="ladder-match" key={m.round}>
          <div class="ladder-name">{m.name}</div>
          {side(m.a, m.winner === 'a')}
          <span class="muted small">v</span>
          {side(m.b, m.winner === 'b')}
        </div>
      ))}
      {ladder.champion && <p class="champion">🏆 {ladder.champion} wins!</p>}
    </div>
  );
}

function Bag({
  career,
  onShop,
  onRedrill,
  onResurface,
  onDeoil,
  onSell,
}: {
  career: CareerData;
  onShop: () => void;
  onRedrill: (b: OwnedBall, l: Layout) => void;
  onResurface: (b: OwnedBall, grit: number) => void;
  onDeoil: (b: OwnedBall) => void;
  onSell: (b: OwnedBall) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [grit, setGrit] = useState<number | null>(null);
  return (
    <section>
      <h3>Your bag ({career.arsenal.length}/8)</h3>
      <p class="muted small">
        You can switch between these during an event. The first one {career.state.contract ? 'your contract allows ' : ''}is your starting
        ball.
      </p>
      {career.arsenalRule && <p class="error small">{career.arsenalRule}</p>}
      <ul class="game-list">
        {career.arsenal.map((b) => {
          const spec = getBall(b.ballId);
          const isOpen = open === b.id;
          return (
            <li key={b.id} class="member owned-ball">
              <div class="bag-ball-row">
                <span class="ball-dot" style={{ background: spec.colors[0] }} />
                <span class="bag-ball-name">
                  {spec.brand} {spec.name}
                  {b.allowed === false && <span class="badge off">not allowed by your contract</span>}
                </span>
                <span class="muted small">
                  {b.layout.drillAngleDeg}° x {b.layout.pinToPapIn}" · {b.grit} grit{b.wornGrit !== b.grit ? ` (now ${b.wornGrit})` : ''}
                </span>
                <button
                  class="link"
                  onClick={() => {
                    setOpen(isOpen ? null : b.id);
                    setLayout(b.layout);
                    setGrit(b.grit);
                  }}
                >
                  {isOpen ? 'Close' : 'Pro shop work'}
                </button>
              </div>
              <BallCondition ball={b} />
              {isOpen && layout && grit && (
                <div class="bag-ball-edit">
                  <LayoutPicker value={layout} onChange={setLayout} />
                  <button onClick={() => onRedrill(b, layout)}>Redrill ($40)</button>
                  <GritPicker value={grit} onChange={setGrit} />
                  <button onClick={() => onResurface(b, grit)}>Resurface ($15)</button>
                  <button disabled={b.soak < 0.02} onClick={() => onDeoil(b)}>
                    De-oil ($10)
                  </button>
                  <button class="danger" onClick={() => onSell(b)}>
                    Sell (${Math.floor((spec.price ?? 0) / 3)})
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <button class="primary" onClick={onShop}>
        Visit the pro shop
      </button>
    </section>
  );
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/**
 * How worn a ball is: games on its surface (it smooths out, so it reads the
 * lane later) and oil soaked into the cover (it hooks less until de-oiled).
 */
function BallCondition({ ball }: { ball: OwnedBall }) {
  const soakPct = Math.round(ball.soak * 100);
  const advice =
    ball.soak >= 0.5
      ? 'Losing its hook: de-oil it.'
      : ball.gamesOnCover >= 60
        ? 'Due a resurface.'
        : ball.soak >= 0.25
          ? 'Getting oily.'
          : 'Good shape.';
  return (
    <div class="ball-condition">
      <span class="muted small">
        {ball.gamesOnCover} game{ball.gamesOnCover === 1 ? '' : 's'} on this surface · {soakPct}% oil soaked · {advice}
      </span>
      <div class="condition-bar" title={`${soakPct}% oil soaked`}>
        <div style={{ width: `${100 - soakPct}%` }} />
      </div>
    </div>
  );
}

/** Career shoes: what you own (and their soles and heels), what's on, the shoe wall. */
function Shoes({
  career,
  onBuy,
  onPart,
  onWear,
}: {
  career: CareerData;
  onBuy: (shoeId: string) => void;
  onPart: (shoeId: string, partId: string) => void;
  onWear: (f: Footwear) => void;
}) {
  const s = career.state;
  const shoes = s.shoes;
  const [shopping, setShopping] = useState(false);
  if (!shoes) return null;
  const staffShoe = (brand: string) => !!s.contract && SHOE_COMPANY[brand] === s.contract.companyId;
  const priceOf = (brand: string, list: number) => (staffShoe(brand) ? Math.round(list * (1 - s.contract!.discountPct / 100)) : list);
  const wearing = shoes.wearing;
  return (
    <section class="shoes">
      <h3>Shoes</h3>
      <p class="muted small">
        Match your slide sole to the approaches: too much grip and you stick and pull the ball, too much slide and you push it. Performance
        shoes take interchangeable soles (a higher number slides more) and heels (a lower number brakes harder); change them between shots
        in the game.
      </p>
      {career.shoeRule && <p class="error small">{career.shoeRule}</p>}
      <ul class="game-list">
        {shoes.owned.map((o) => {
          const shoe = getShoe(o.shoeId);
          const on = wearing.shoeId === o.shoeId;
          const missingSoles = shoe.soles.filter((x) => !o.soleIds.includes(x.id));
          const missingHeels = shoe.heels.filter((x) => !o.heelIds.includes(x.id));
          return (
            <li class="member owned-shoe" key={o.shoeId}>
              <div>
                <b>
                  {shoe.brand} {shoe.name}
                </b>{' '}
                {on && <span class="badge">wearing</span>}
                <div class="muted small">
                  Soles:{' '}
                  {shoe.soles
                    .filter((x) => o.soleIds.includes(x.id))
                    .map((x) => x.name)
                    .join(', ')}{' '}
                  · heels:{' '}
                  {shoe.heels
                    .filter((x) => o.heelIds.includes(x.id))
                    .map((x) => x.name)
                    .join(', ')}
                </div>
                {shoe.interchangeable && (missingSoles.length > 0 || missingHeels.length > 0) && (
                  <select
                    aria-label={`Buy a sole or heel for the ${shoe.name}`}
                    value=""
                    onChange={(e) => e.currentTarget.value && onPart(o.shoeId, e.currentTarget.value)}
                  >
                    <option value="">Buy a sole or heel (${priceOf(shoe.brand, PART_PRICE)})…</option>
                    {missingSoles.map((x) => (
                      <option value={x.id} key={x.id}>
                        Sole {x.name} (slide {x.slide})
                      </option>
                    ))}
                    {missingHeels.map((x) => (
                      <option value={x.id} key={x.id}>
                        Heel {x.name} (brake {x.brake})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {!on && <button onClick={() => onWear({ shoeId: o.shoeId, soleId: o.soleIds[0], heelId: o.heelIds[0] })}>Wear these</button>}
            </li>
          );
        })}
      </ul>
      <button onClick={() => setShopping(!shopping)}>{shopping ? 'Close the shoe wall' : 'Shoe wall'}</button>
      {shopping && (
        <ul class="challenge-list shoe-wall">
          {SHOES.filter((x) => x.price > 0).map((x) => {
            const owned = shoes.owned.some((o) => o.shoeId === x.id);
            const price = priceOf(x.brand, x.price);
            return (
              <li class="challenge-card" key={x.id}>
                <div class="challenge-head">
                  <div>
                    <div class="ball-name">
                      {x.brand} {x.name}
                    </div>
                    <div class="muted small">
                      {x.interchangeable
                        ? `Interchangeable: ${x.included.soles} sole${x.included.soles > 1 ? 's' : ''} and ${x.included.heels} heel${x.included.heels > 1 ? 's' : ''} in the box`
                        : 'Fixed sole and heel'}
                    </div>
                  </div>
                  <div class="challenge-best">
                    <div class="ball-price">${price}</div>
                    {price < x.price && <div class="muted small">staff price</div>}
                  </div>
                </div>
                <p class="small">{x.description}</p>
                <button
                  class="primary"
                  disabled={owned || price > s.money + (staffShoe(x.brand) ? (s.staffCredit ?? 0) : 0)}
                  onClick={() => onBuy(x.id)}
                >
                  {owned ? 'You have these' : `Buy for $${price}`}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
