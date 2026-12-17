import { BALLS, COVERSTOCK_GRIP, DEFAULT_LAYOUT, LAYOUT_PRESETS, type BallSpec, type Layout } from '@pinaction/core';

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

const rawHook = (b: BallSpec) => {
  const cover = COVERSTOCK_GRIP[b.coverstock];
  return cover.dry * (1 + 8 * b.differential) * (1 + 3 * (b.massBias ?? 0)) * (1 + (2.6 - b.rg) * 1.5);
};
const REACTIVE = BALLS.filter((b) => b.coverstock.endsWith('reactive')).map(rawHook);
const R_MIN = Math.min(...REACTIVE);
const R_MAX = Math.max(...REACTIVE);

/**
 * A rough 1-10 hook rating from the specs, for sorting and comparing:
 * plastic is 1, urethane 3, and reactive balls spread from 4 to 10 across
 * the range of reactive balls in the game.
 */
export function hookRating(b: BallSpec): number {
  if (b.coverstock === 'plastic') return 1;
  if (b.coverstock === 'urethane') return 3;
  return 4 + Math.round((6 * (rawHook(b) - R_MIN)) / (R_MAX - R_MIN));
}

export function SpecTable({ ball }: { ball: BallSpec }) {
  return (
    <dl class="spec-table">
      <dt>Coverstock</dt>
      <dd>{ball.coverstockName || COVERSTOCK_GRIP[ball.coverstock].label}</dd>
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
