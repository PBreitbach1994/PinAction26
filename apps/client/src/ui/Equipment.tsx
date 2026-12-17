import { BALL_RATINGS, COVER_PHYSICS, DEFAULT_LAYOUT, LAYOUT_PRESETS, type BallSpec, type Layout } from '@pinaction/core';

export const GRITS = [
  { grit: 500, label: '500 sanded (most early read)' },
  { grit: 1000, label: '1000 sanded' },
  { grit: 1500, label: '1500' },
  { grit: 2000, label: '2000' },
  { grit: 3000, label: '3000' },
  { grit: 4000, label: '4000 polished' },
  { grit: 5000, label: '5000 high polish (most length)' },
];

/** The drilling layout: a preset, or the two numbers. */
export function LayoutPicker({ value, onChange }: { value: Layout | undefined; onChange: (l: Layout) => void }) {
  const v = value ?? DEFAULT_LAYOUT;
  const preset = LAYOUT_PRESETS.find((p) => p.layout.pinToPapIn === v.pinToPapIn && p.layout.drillAngleDeg === v.drillAngleDeg);
  return (
    <div class="layout-picker">
      <label>
        Drilling
        <select
          value={preset?.id ?? 'custom'}
          onChange={(e) => {
            const p = LAYOUT_PRESETS.find((x) => x.id === e.currentTarget.value);
            if (p) onChange(p.layout);
          }}
        >
          {LAYOUT_PRESETS.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
          {!preset && <option value="custom">Custom</option>}
        </select>
      </label>
      <p class="muted small">{preset?.description ?? 'Custom layout.'}</p>
      <div class="layout-numbers">
        <label>
          Drill angle {v.drillAngleDeg}°
          <input
            type="range"
            min={10}
            max={90}
            step={5}
            value={v.drillAngleDeg}
            onInput={(e) => onChange({ ...v, drillAngleDeg: Number(e.currentTarget.value) })}
          />
        </label>
        <label>
          Pin to PAP {v.pinToPapIn}"
          <input
            type="range"
            min={1}
            max={6.5}
            step={0.125}
            value={v.pinToPapIn}
            onInput={(e) => onChange({ ...v, pinToPapIn: Number(e.currentTarget.value) })}
          />
        </label>
      </div>
    </div>
  );
}

export function GritPicker({ value, onChange }: { value: number; onChange: (g: number) => void }) {
  return (
    <label>
      Surface
      <select value={String(value)} onChange={(e) => onChange(Number(e.currentTarget.value))}>
        {!GRITS.some((g) => g.grit === value) && <option value={String(value)}>{value} (factory)</option>}
        {GRITS.map((g) => (
          <option value={String(g.grit)} key={g.grit}>
            {g.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SpecTable({ ball }: { ball: BallSpec }) {
  return (
    <dl class="spec-table">
      <dt>Coverstock</dt>
      <dd>{ball.coverstockName || COVER_PHYSICS[ball.coverstock].label}</dd>
      <dt>Core</dt>
      <dd>
        {ball.coreName ? `${ball.coreName} ` : ''}({ball.coreType ?? 'symmetric'})
      </dd>
      <dt>RG</dt>
      <dd>{ball.rg.toFixed(3)}</dd>
      <dt>Differential</dt>
      <dd>{ball.differential.toFixed(3)}</dd>
      {ball.massBias != null && (
        <>
          <dt>Mass bias</dt>
          <dd>{ball.massBias.toFixed(3)}</dd>
        </>
      )}
      <dt>Finish</dt>
      <dd>{ball.finish ?? `${ball.grit} grit`}</dd>
      {ball.year && (
        <>
          <dt>Released</dt>
          <dd>{ball.year}</dd>
        </>
      )}
    </dl>
  );
}

/** Hook rating 0-100, measured by the physics (see core ratingsMeasure.ts). */
export function hookRating(b: BallSpec): number {
  return BALL_RATINGS[b.id]?.hook ?? 0;
}

/** Hook, length and backend, each 0-100, as bars. */
export function RatingBars({ ball }: { ball: BallSpec }) {
  const r = BALL_RATINGS[ball.id];
  if (!r) return null;
  const rows: [string, number, string][] = [
    ['Hook', r.hook, 'Total hook, from none to the strongest ball in the game'],
    ['Length', r.length, 'How far down the lane it goes before it turns'],
    ['Backend', r.backend, 'How sharply it enters the pins'],
  ];
  return (
    <div class="rating-bars">
      {rows.map(([label, v, title]) => (
        <div class="rating-row" key={label} title={title}>
          <span class="rating-label">{label}</span>
          <div class="attr-bar">
            <div style={{ width: `${v}%` }} />
          </div>
          <span class="rating-value">{v}</span>
        </div>
      ))}
      <p class="muted small">Measured by throwing every ball on the same shot: a tweener on a fresh 40 ft house shot.</p>
    </div>
  );
}
