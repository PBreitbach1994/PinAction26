import { settings, updateSettings } from '../settings';
import { navigate, returnTo } from './nav';

export function SettingsScreen() {
  const s = settings.value;
  return (
    <div class="screen settings">
      <h2>Settings</h2>
      <label class="check">
        <input type="checkbox" checked={s.sound} onChange={(e) => updateSettings({ sound: e.currentTarget.checked })} />
        Sound effects
      </label>
      <label>
        Volume
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={s.volume}
          disabled={!s.sound}
          onInput={(e) => updateSettings({ volume: Number(e.currentTarget.value) })}
        />
      </label>
      <label class="check">
        <input type="checkbox" checked={s.showAimLine} onChange={(e) => updateSettings({ showAimLine: e.currentTarget.checked })} />
        Show aim line
      </label>
      <label class="check">
        <input type="checkbox" checked={s.showOil} onChange={(e) => updateSettings({ showOil: e.currentTarget.checked })} />
        Show oil pattern on the lane
      </label>
      <label>
        Graphics
        <select value={s.quality} onChange={(e) => updateSettings({ quality: e.currentTarget.value as 'low' | 'high' })}>
          <option value="high">High (shadows, full alley)</option>
          <option value="low">Low (older phones and laptops)</option>
        </select>
      </label>
      <button class="primary" onClick={() => navigate(returnTo.value)}>
        Done
      </button>
    </div>
  );
}
