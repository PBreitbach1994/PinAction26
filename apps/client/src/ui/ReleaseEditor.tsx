import { invalidRelease, physicalGame, RELEASE_LIMITS, type Release } from '@pinaction/core';

/**
 * A bowler's own numbers from a sensor or tracker (Storm Sensor, Specto...).
 * Without them the style's typical numbers are used.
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
