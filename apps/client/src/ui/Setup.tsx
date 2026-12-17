import { useEffect, useState } from 'preact/hooks';
import {
  invalidRelease,
  physicalGame,
  RELEASE_LIMITS,
  type Release,
  BOWLER_STYLES,
  CENTERS,
  getCenter,
  describeTopography,
  getBall,
  laneSurfaceForLane,
  OIL_PATTERNS,
  getOilPattern,
  topographyForLane,
} from '@pinaction/core';
import { BallWall } from './BallWall';
import { GritPicker, LayoutPicker } from './Equipment';
import type { BagBall } from '../game/session';
import { account } from '../net/account';
import { settings, updateSettings, type SetupPlayer } from '../settings';
import { navigate } from './nav';

const MAX_PLAYERS = 4;

const MAX_BAG = 3;
const LANES = 24;

export function Setup({ onStart }: { onStart: (players: SetupPlayer[], patternId: string, lane: number) => void }) {
  const [picking, setPicking] = useState<number | null>(null);
  const s = settings.value;
  const players = s.players;
  const pattern = getOilPattern(s.patternId);
  const a = account.value;
  const user = a.status === 'signed-in' ? a.user : null;

  // Signed in for the first time: fill in the first bowler from the profile.
  useEffect(() => {
    if (!user || players.some((p) => p.isMe && p.name !== 'Player 1')) return;
    const me = players.findIndex((p) => p.isMe);
    const i = me < 0 ? 0 : me;
    const prefs = user.preferences;
    setPlayer(i, {
      isMe: true,
      name: user.displayName.slice(0, 16),
      ...(prefs.styleId && { styleId: prefs.styleId }),
      ...(prefs.hand && { hand: prefs.hand }),
      ...(prefs.ballId && { ballId: prefs.ballId }),
    });
  }, [user?.id]);

  const setPlayer = (i: number, patch: Partial<SetupPlayer>) =>
    updateSettings({ players: players.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const addPlayer = () =>
    updateSettings({
      players: [...players, { ...players[players.length - 1], name: `Player ${players.length + 1}`, isMe: false }],
    });
  const removePlayer = (i: number) => updateSettings({ players: players.filter((_, k) => k !== i) });

  if (picking !== null) {
    const p = players[picking];
    const bag = p.bag?.length ? p.bag : [{ ballId: p.ballId }];
    return (
      <BallWall
        title={`Add a ball to ${p.name}'s bag`}
        action={{
          label: () => 'Add to bag',
          disabled: (b) =>
            bag.length >= MAX_BAG ? `The bag holds ${MAX_BAG} balls` : bag.some((x) => x.ballId === b.id) ? 'Already in the bag' : null,
          run: (b) => {
            const next = [...bag, { ballId: b.id, grit: b.grit }];
            setPlayer(picking, { bag: next, ballId: next[0].ballId });
            setPicking(null);
          },
        }}
        onClose={() => setPicking(null)}
      />
    );
  }

  return (
    <div class="screen setup">
      <h2>New game</h2>
      <section>
        <h3>Lane conditions</h3>
        <select value={s.patternId} onChange={(e) => updateSettings({ patternId: e.currentTarget.value })} aria-label="Oil pattern">
          {(['recreational', 'challenge', 'sport'] as const).map((d) => (
            <optgroup label={{ recreational: 'House shots', challenge: 'Challenge', sport: 'Sport' }[d]} key={d}>
              {OIL_PATTERNS.filter((p) => p.difficulty === d).map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p class="muted">
          {pattern.description}
          {pattern.volumeMl && ` (${pattern.volumeMl} mL, ${pattern.ratio}:1)`}
        </p>
        <label>
          Bowling center
          <select value={s.centerId} onChange={(e) => updateSettings({ centerId: e.currentTarget.value })} aria-label="Bowling center">
            {CENTERS.map((c) => (
              <option value={c.id} key={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <p class="muted small">{getCenter(s.centerId).description}</p>
        <label>
          Lane
          <select value={String(s.lane)} onChange={(e) => updateSettings({ lane: Number(e.currentTarget.value) })} aria-label="Lane">
            <option value="0">Practice lane (perfectly flat)</option>
            {Array.from({ length: LANES }, (_, i) => (
              <option value={String(i + 1)} key={i}>
                Lane {i + 1}
              </option>
            ))}
          </select>
        </label>
        <p class="muted small">
          {s.lane
            ? `${laneSurfaceForLane(s.lane).name}: ${laneSurfaceForLane(s.lane).description} ${describeTopography(topographyForLane(s.lane))}`
            : 'Synthetic, with no tilt or crown: the lane plays exactly as the oil says.'}
        </p>
      </section>
      <section>
        <h3>Bowlers</h3>
        <p class="muted">Take turns on this device. Up to {MAX_PLAYERS} players.</p>
        {players.map((p, i) => (
          <div class="player-card" key={i}>
            <input
              value={p.name}
              maxLength={16}
              aria-label={`Player ${i + 1} name`}
              onInput={(e) => setPlayer(i, { name: e.currentTarget.value || `Player ${i + 1}` })}
            />
            <label>
              Style
              <select value={p.styleId} onChange={(e) => setPlayer(i, { styleId: e.currentTarget.value })}>
                {BOWLER_STYLES.map((st) => (
                  <option value={st.id} key={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </label>
            <ReleaseEditor release={p.release ?? null} styleId={p.styleId} onChange={(release) => setPlayer(i, { release })} />
            <BagEditor
              bag={p.bag?.length ? p.bag : [{ ballId: p.ballId }]}
              onChange={(bag) => setPlayer(i, { bag, ballId: bag[0].ballId })}
              onAdd={() => setPicking(i)}
            />
            <div class="toggle-group" role="group" aria-label="Hand">
              {(['right', 'left'] as const).map((h) => (
                <button class={p.hand === h ? 'on' : ''} onClick={() => setPlayer(i, { hand: h })} key={h}>
                  {h === 'right' ? 'Right-handed' : 'Left-handed'}
                </button>
              ))}
            </div>
            {user && (
              <label class="check">
                <input
                  type="checkbox"
                  checked={!!p.isMe}
                  onChange={(e) =>
                    updateSettings({ players: players.map((q, k) => ({ ...q, isMe: k === i ? e.currentTarget.checked : false })) })
                  }
                />
                This is me (counts towards my stats)
              </label>
            )}
            <label class="check">
              <input type="checkbox" checked={p.bumpers} onChange={(e) => setPlayer(i, { bumpers: e.currentTarget.checked })} />
              Bumpers
            </label>
            <p class="muted small">{BOWLER_STYLES.find((st) => st.id === p.styleId)?.description}</p>
            {players.length > 1 && (
              <button class="link" onClick={() => removePlayer(i)}>
                Remove
              </button>
            )}
          </div>
        ))}
        {players.length < MAX_PLAYERS && (
          <button class="secondary" onClick={addPlayer}>
            + Add bowler
          </button>
        )}
      </section>
      <div class="setup-actions">
        <button onClick={() => navigate('menu')}>Back</button>
        <button
          class="primary big"
          disabled={players.some((p) => p.release && invalidRelease(p.release))}
          onClick={() => onStart(players, s.patternId, s.lane)}
        >
          Start game
        </button>
      </div>
    </div>
  );
}

/** A bowler's bag: up to three balls, each with its drilling and surface. */
function BagEditor({ bag, onChange, onAdd }: { bag: BagBall[]; onChange: (b: BagBall[]) => void; onAdd: () => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const set = (i: number, patch: Partial<BagBall>) => onChange(bag.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  return (
    <div class="bag">
      <div class="bag-title">Bag</div>
      {bag.map((b, i) => {
        const spec = getBall(b.ballId);
        return (
          <div class="bag-ball" key={i}>
            <div class="bag-ball-row">
              <span class="ball-dot" style={{ background: spec.colors[0] }} />
              <span class="bag-ball-name">
                {spec.brand} {spec.name}
              </span>
              <button class="link" onClick={() => setOpen(open === i ? null : i)}>
                {open === i ? 'Done' : 'Drill & surface'}
              </button>
              {bag.length > 1 && (
                <button class="link" onClick={() => onChange(bag.filter((_, k) => k !== i))} aria-label={`Remove ${spec.name}`}>
                  Remove
                </button>
              )}
            </div>
            {open === i && (
              <div class="bag-ball-edit">
                <LayoutPicker value={b.layout} onChange={(layout) => set(i, { layout })} />
                <GritPicker value={b.grit ?? spec.grit} onChange={(grit) => set(i, { grit })} />
              </div>
            )}
          </div>
        );
      })}
      {bag.length < MAX_BAG && (
        <button class="secondary" onClick={onAdd}>
          + Add a ball
        </button>
      )}
    </div>
  );
}

/**
 * A bowler's own numbers from a sensor or tracker (Storm Sensor, Specto...).
 * Without them the style's typical numbers are used.
 */
function ReleaseEditor({
  release,
  styleId,
  onChange,
}: {
  release: Release | null;
  styleId: string;
  onChange: (r: Release | null) => void;
}) {
  const g = physicalGame({ styleId });
  const fields: { key: keyof Release; label: string; unit: string; step: number }[] = [
    { key: 'speedMph', label: 'Release speed', unit: 'mph', step: 0.1 },
    { key: 'revRpm', label: 'Rev rate', unit: 'rpm', step: 5 },
    { key: 'axisTiltDeg', label: 'Axis tilt', unit: '°', step: 1 },
    { key: 'axisRotationDeg', label: 'Axis rotation', unit: '°', step: 1 },
  ];
  const error = release ? invalidRelease(release) : null;
  return (
    <div class="release-editor">
      <label class="check">
        <input
          type="checkbox"
          checked={!!release}
          onChange={(e) =>
            onChange(
              e.currentTarget.checked
                ? {
                    speedMph: (g.speedRange[0] + g.speedRange[1]) / 2,
                    revRpm: g.revRate,
                    axisTiltDeg: g.axisTilt,
                    axisRotationDeg: g.axisRotationDeg,
                  }
                : null,
            )
          }
        />
        Use my own numbers (from a sensor or tracker)
      </label>
      {release ? (
        <>
          <div class="release-grid">
            {fields.map((f) => (
              <label key={f.key}>
                {f.label} ({f.unit})
                <input
                  type="number"
                  inputMode="decimal"
                  step={f.step}
                  min={RELEASE_LIMITS[f.key][0]}
                  max={RELEASE_LIMITS[f.key][1]}
                  value={release[f.key]}
                  onInput={(e) => onChange({ ...release, [f.key]: Number(e.currentTarget.value) })}
                />
              </label>
            ))}
          </div>
          {error ? (
            <p class="error small">{error}</p>
          ) : (
            <p class="muted small">
              Your usual speed is a normal (70%) shot on the power meter. Hook comes from your ball (cover, surface, layout) and your line.
            </p>
          )}
        </>
      ) : (
        <p class="muted small">
          Using the style's numbers: {g.revRate} rpm, tilt {g.axisTilt}°, rotation {g.axisRotationDeg}°.
        </p>
      )}
    </div>
  );
}
