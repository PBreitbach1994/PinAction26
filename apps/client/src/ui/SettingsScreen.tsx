import { useEffect, useState } from 'preact/hooks';
import { account } from '../net/account';
import { api } from '../net/api';
import { disablePush, enablePush, pushError, pushState, refreshPush } from '../net/push';
import { settings, updateSettings, type QualitySetting } from '../settings';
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
      <label class="check">
        <input type="checkbox" checked={s.showBowler} onChange={(e) => updateSettings({ showBowler: e.currentTarget.checked })} />
        Show the bowler on the approach
      </label>
      <label>
        Graphics
        <select value={s.quality} onChange={(e) => updateSettings({ quality: e.currentTarget.value as QualitySetting })}>
          <option value="auto">Automatic (best this device can do smoothly)</option>
          <option value="high">High (shadows, full alley)</option>
          <option value="low">Low (older phones and laptops)</option>
        </select>
      </label>
      {account.value.status === 'signed-in' && <Notifications />}
      <button class="primary" onClick={() => navigate(returnTo.value)}>
        Done
      </button>
    </div>
  );
}

/** Turn notifications for this device. */
function Notifications() {
  const state = pushState.value;
  const [tested, setTested] = useState<string | null>(null);
  useEffect(() => void refreshPush().catch(() => {}), []);
  return (
    <section class="notifications">
      <h3>Notifications</h3>
      <p class="muted small">
        A notice on this device when it's your turn: a duel challenge or your opponent has bowled, a new league week, a tournament match
        ready.
      </p>
      {state === 'unsupported' && (
        <p class="muted small">
          This browser can't show notifications. On an iPhone or iPad, add PinAction26 to your home screen first (Share, then "Add to Home
          Screen") and open it from there.
        </p>
      )}
      {state === 'blocked' && (
        <p class="muted small">Notifications are blocked for this site. Allow them in your browser's site settings.</p>
      )}
      {(state === 'off' || state === 'working') && (
        <button class="primary" disabled={state === 'working'} onClick={() => void enablePush()}>
          Turn on notifications
        </button>
      )}
      {state === 'on' && (
        <div class="challenge-actions">
          <span class="ok">On for this device.</span>
          <button
            onClick={async () => {
              const r = await api.pushTest().catch((e: Error) => ({ error: e.message }));
              setTested('error' in r ? r.error : r.sent ? 'Sent: it should appear in a moment.' : 'Nothing was delivered.');
            }}
          >
            Send a test
          </button>
          <button onClick={() => void disablePush()}>Turn off</button>
        </div>
      )}
      {tested && <p class="muted small">{tested}</p>}
      {pushError.value && <p class="error">{pushError.value}</p>}
    </section>
  );
}
