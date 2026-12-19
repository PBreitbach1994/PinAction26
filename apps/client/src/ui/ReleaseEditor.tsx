import { useState } from 'preact/hooks';
import {
  invalidRelease,
  physicalGame,
  RELEASE_LIMITS,
  releaseFromShots,
  SPREAD_LIMITS,
  type Release,
  type ReleaseNumbers,
} from '@pinaction/core';

const FIELDS: { key: keyof ReleaseNumbers; label: string; unit: string; step: number }[] = [
  { key: 'speedMph', label: 'Release speed', unit: 'mph', step: 0.1 },
  { key: 'revRpm', label: 'Rev rate', unit: 'rpm', step: 5 },
  { key: 'axisTiltDeg', label: 'Axis tilt', unit: '°', step: 1 },
  { key: 'axisRotationDeg', label: 'Axis rotation', unit: '°', step: 1 },
];

/**
 * A bowler's own numbers from a sensor or tracker (Storm Sensor, Specto...),
 * and optionally how much they vary from shot to shot. Without them the
 * style's typical numbers are used.
 */
export function ReleaseEditor({
  release,
  styleId,
  onChange,
}: {
  release: Release | null;
  styleId: string;
  onChange: (r: Release | null) => void;
}) {
  const g = physicalGame({ styleId });
  const [enteringShots, setEnteringShots] = useState(false);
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
          {enteringShots ? (
            <ShotsEntry
              onDone={(r) => {
                setEnteringShots(false);
                if (r) onChange(r);
              }}
            />
          ) : (
            <>
              <div class="release-grid">
                {FIELDS.map((f) => (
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
              <label class="check">
                <input
                  type="checkbox"
                  checked={!!release.spread}
                  onChange={(e) =>
                    onChange({
                      ...release,
                      spread: e.currentTarget.checked ? { speedMph: 0.2, revRpm: 10, axisTiltDeg: 1, axisRotationDeg: 5 } : null,
                    })
                  }
                />
                I'm not the same every shot (consistency)
              </label>
              {release.spread && (
                <div class="release-grid spread">
                  {FIELDS.map((f) => (
                    <label key={f.key}>
                      ± {f.label.toLowerCase()} ({f.unit})
                      <input
                        type="number"
                        inputMode="decimal"
                        step={f.step / 2}
                        min={0}
                        max={SPREAD_LIMITS[f.key]}
                        value={release.spread![f.key]}
                        onInput={(e) => onChange({ ...release, spread: { ...release.spread!, [f.key]: Number(e.currentTarget.value) } })}
                      />
                    </label>
                  ))}
                </div>
              )}
              <button class="link" onClick={() => setEnteringShots(true)}>
                Work them out from several shots…
              </button>
              {error ? (
                <p class="error small">{error}</p>
              ) : (
                <p class="muted small">
                  Your usual speed is a normal (70%) shot on the power meter. Hook comes from your ball (cover, surface, layout) and your
                  line.
                  {release.spread && ' Each throw varies by about this much (one standard deviation, never more than three).'}
                </p>
              )}
            </>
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

/** Enter a few shots from a sensor session; the average and spread come from them. */
function ShotsEntry({ onDone }: { onDone: (r: Release | null) => void }) {
  const blank: Record<keyof ReleaseNumbers, string> = { speedMph: '', revRpm: '', axisTiltDeg: '', axisRotationDeg: '' };
  const [rows, setRows] = useState([{ ...blank }, { ...blank }]);
  const parsed = rows
    .map((r) => FIELDS.map((f) => Number(r[f.key])))
    .filter((v) => v.every((x) => Number.isFinite(x) && x > 0))
    .map(([speedMph, revRpm, axisTiltDeg, axisRotationDeg]) => ({ speedMph, revRpm, axisTiltDeg, axisRotationDeg }));
  const result = parsed.length ? releaseFromShots(parsed) : null;
  const problem = result ? invalidRelease(result) : null;
  return (
    <div class="shots-entry">
      <p class="muted small">One row per shot, as your sensor showed it. Two or more shots give your consistency too.</p>
      <table class="shots-table">
        <thead>
          <tr>
            {FIELDS.map((f) => (
              <th key={f.key}>
                {f.label.replace('Release ', '')} ({f.unit})
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {FIELDS.map((f) => (
                <td key={f.key}>
                  <input
                    type="number"
                    inputMode="decimal"
                    step={f.step}
                    aria-label={`Shot ${i + 1} ${f.label.toLowerCase()}`}
                    value={row[f.key]}
                    onInput={(e) => setRows(rows.map((r, k) => (k === i ? { ...r, [f.key]: e.currentTarget.value } : r)))}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button class="link" onClick={() => setRows([...rows, { ...blank }])}>
        + Another shot
      </button>
      {result && (
        <p class="small">
          From {parsed.length} shot{parsed.length === 1 ? '' : 's'}: {result.speedMph} mph, {result.revRpm} rpm, tilt {result.axisTiltDeg}°,
          rotation {result.axisRotationDeg}°
          {result.spread &&
            ` (± ${result.spread.speedMph} mph, ${result.spread.revRpm} rpm, ${result.spread.axisTiltDeg}°, ${result.spread.axisRotationDeg}°)`}
        </p>
      )}
      {problem && <p class="error small">{problem}</p>}
      <div class="challenge-actions">
        <button class="primary" disabled={!result || !!problem} onClick={() => onDone(result)}>
          Use these numbers
        </button>
        <button onClick={() => onDone(null)}>Cancel</button>
      </div>
    </div>
  );
}
