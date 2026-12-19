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
  TIERS,
  MAX_LEVEL,
  BRAND_SHARE,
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
  if (career === null) return <StartCareer onStart={(style, hand) => act(() => api.startCareer(style, hand))} />;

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
            Level {s.level} {BOWLER_STYLES.find((x) => x.id === s.styleId)?.name} · {s.hand}-handed · {currentTier(s.level)}
          </div>
        </div>
        <div class="money">${s.money}</div>
      </div>
      <LevelProgress state={s} />
      <div class="tabs" role="tablist">
        {(['overview', 'events', 'bag', 'contract'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} class={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {{ overview: 'Bowler', events: 'Events', bag: 'Bag & pro shop', contract: 'Sponsor', shop: '' }[t]}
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
          onRelease={(r) => act(() => api.setCareerRelease(r), r ? 'Saved your numbers.' : "Using the style's numbers again.")}
        />
      )}
      {tab === 'events' && (
        <Events career={career} onEnter={(id) => act(() => api.enterEvent(id), 'Entered! Bowl your first game when you are ready.')} />
      )}
      {tab === 'contract' && (
        <Contracts
          career={career}
          onSign={(id) => act(() => api.signContract(id), 'Signed! Throw their ball in your events to get paid.')}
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
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}

function StartCareer({ onStart }: { onStart: (styleId: string, hand: 'right' | 'left') => void }) {
  const [style, setStyle] = useState('tweener');
  const [hand, setHand] = useState<'right' | 'left'>('right');
  return (
    <div class="screen career">
      <h2>Start your career</h2>
      <p class="muted">
        Begin on league night and work up to the PinAction Pro Tour. Games earn experience that makes your bowler better, and prize money
        buys better equipment.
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
      <div class="setup-actions">
        <button onClick={() => navigate('menu')}>Back</button>
        <button class="primary big" onClick={() => onStart(style, hand)}>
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

/** The level each tier opens at (its first event). */
function tierUnlocks(): { tier: string; level: number }[] {
  return TIERS.map((tier, t) => ({ tier, level: Math.min(...EVENTS.filter((e) => e.tier === t).map((e) => e.minLevel)) }));
}

/** The highest tier this level has opened. */
function currentTier(level: number): string {
  return [...tierUnlocks()].reverse().find((t) => level >= t.level)?.tier ?? TIERS[0];
}

/** The road from league night to the Pro Tour: done, current and locked tiers. */
function CareerPath({ career }: { career: CareerData }) {
  const s = career.state;
  const tiers = tierUnlocks();
  const next = tiers.find((t) => t.level > s.level);
  const wins = (t: number) => career.recent.filter((r) => r.place === 1 && getEvent(r.eventId)?.tier === t).length;
  return (
    <section class="career-path">
      <h3>Career path</h3>
      <p class="muted small">
        {next
          ? `Next: ${next.tier} at level ${next.level} (${next.level - s.level} level${next.level - s.level === 1 ? '' : 's'} to go).`
          : 'Every tier is open: the Pro Tour awaits.'}{' '}
        {s.eventsPlayed} event{s.eventsPlayed === 1 ? '' : 's'} played, {s.eventsWon} won.
      </p>
      <ol class="path">
        {tiers.map((t, i) => {
          const open = s.level >= t.level;
          const current = open && (i === tiers.length - 1 || s.level < tiers[i + 1].level);
          const w = wins(i);
          return (
            <li key={t.tier} class={`${open ? 'open' : 'locked'}${current ? ' current' : ''}`}>
              <span class="path-dot">{open ? (current ? '●' : '✓') : '🔒'}</span>
              <span class="path-name">
                {t.tier}
                {current && <span class="badge">you are here</span>}
              </span>
              <span class="muted small">
                {open ? `from level ${t.level}` : `level ${t.level}`}
                {w ? ` · ${w} recent win${w > 1 ? 's' : ''}` : ''}
                {EVENTS.some((e) => e.tier === i && e.stepladder) ? ' · stepladder finals' : ''}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Overview({
  career,
  onSpend,
  onRelease,
}: {
  career: CareerData;
  onSpend: (pts: Partial<Record<Attribute, number>>) => void;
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

function Events({ career, onEnter }: { career: CareerData; onEnter: (id: string) => void }) {
  return (
    <section>
      {TIERS.map((tier, t) => (
        <div key={tier}>
          <h3>{tier}</h3>
          <ul class="challenge-list">
            {EVENTS.filter((e) => e.tier === t).map((ev) => {
              const blocked = career.events.find((e) => e.id === ev.id)?.blockedBy ?? null;
              return (
                <li class="challenge-card" key={ev.id}>
                  <div class="challenge-head">
                    <div>
                      <div class="ball-name">{ev.name}</div>
                      <div class="muted small">
                        {ev.games} game{ev.games > 1 ? 's' : ''} · {getOilPattern(ev.patternId).name} · {ev.field + 1} bowlers ·{' '}
                        {centerForEvent(ev.id, ev.tier).name}
                      </div>
                    </div>
                    <div class="challenge-best">
                      <div class="ball-price">${ev.prizes[0]}</div>
                      <div class="muted small">to the winner</div>
                    </div>
                  </div>
                  <p class="small">{ev.description}</p>
                  <button class="primary" disabled={!!blocked || !!career.entry} onClick={() => onEnter(ev.id)}>
                    {career.entry
                      ? 'Finish your current event first'
                      : (blocked ?? `Enter${ev.entryFee ? ` ($${ev.entryFee})` : ' (free)'}`)}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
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
  const terms = (t: ContractTerms) => (
    <ul class="contract-terms small">
      <li>
        <b>${t.signingBonus}</b> to sign, <b>${t.perEvent}</b> an event for {t.events} events
      </li>
      <li>
        Bonus: <b>${t.winBonus}</b> for a win, <b>${t.topThreeBonus}</b> for a top-3 finish
      </li>
      <li>
        <b>{t.discountPct}% off</b> {getSponsor(t.sponsorId)?.brand} balls in the pro shop
      </li>
      <li>Target: a {t.goalAverage} average over the contract (for a renewal on better terms)</li>
      <li>
        The deal: throw their ball for at least {Math.round(BRAND_SHARE * 100)}% of your strike shots (spare balls don't count). Miss that
        in an event and it isn't paid; twice, and the contract ends.
      </li>
    </ul>
  );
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
                Event {Math.min(c.eventsDone + 1, c.events)} of {c.events} · earned ${c.earned}
                {c.strikes ? ` · ${c.strikes} strike${c.strikes > 1 ? 's' : ''} (ball rule)` : ''}
              </div>
            </div>
            <div class="challenge-best">
              <div class="ball-price">{contractAverage(c) ?? '–'}</div>
              <div class="muted small">avg (target {c.goalAverage})</div>
            </div>
          </div>
          <div class="xp-bar" role="progressbar" aria-label="Contract progress" aria-valuenow={Math.round((100 * c.eventsDone) / c.events)}>
            <div style={{ width: `${(100 * c.eventsDone) / c.events}%` }} />
          </div>
          {terms(c)}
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
          <p class="muted small">Sponsors have noticed you. One contract at a time; new offers come after each event.</p>
          <ul class="challenge-list">
            {offers.map((o) => (
              <li class="challenge-card" key={o.id}>
                <div class="challenge-head">
                  <div>
                    <div class="ball-name">
                      <Kit sponsorId={o.sponsorId} /> {o.title}
                      {o.renewal && <span class="badge">renewal</span>}
                    </div>
                    <div class="muted small">{o.events} events</div>
                  </div>
                  <div class="challenge-best">
                    <div class="ball-price">${o.perEvent}</div>
                    <div class="muted small">an event</div>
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
          No offers yet. Sponsors start calling at level 3, or once you've played two events. Win and bowl well for better deals.
        </p>
      )}
      {!!s.contractHistory?.length && (
        <>
          <h3>Past contracts</h3>
          <ul class="game-list">
            {s.contractHistory.map((h, i) => (
              <li class="member" key={i}>
                <span>
                  <Kit sponsorId={h.sponsorId} /> {h.title} · {h.events} event{h.events === 1 ? '' : 's'}
                </span>
                <span class="muted small">
                  ${h.earned} · {h.outcome}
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
      <p class="muted small">You can switch between these during an event. The first is your starting ball.</p>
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
