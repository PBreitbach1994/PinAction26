import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings } from '../src/settings';

describe('settings', () => {
  it('uses defaults when nothing is stored or the data is corrupt', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps stored values and fills in new ones', () => {
    const s = parseSettings(JSON.stringify({ sound: false, patternId: 'long-45' }));
    expect(s.sound).toBe(false);
    expect(s.patternId).toBe('long-45');
    expect(s.showAimLine).toBe(DEFAULT_SETTINGS.showAimLine);
  });

  it('never ends up with zero players', () => {
    expect(parseSettings(JSON.stringify({ players: [] })).players).toHaveLength(1);
  });
});
