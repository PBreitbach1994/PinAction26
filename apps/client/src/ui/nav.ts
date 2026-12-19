import { signal } from '@preact/signals';

export type Screen =
  | 'loading'
  | 'menu'
  | 'setup'
  | 'game'
  | 'settings'
  | 'help'
  | 'profile'
  | 'history'
  | 'admin'
  | 'balls'
  | 'career'
  | 'challenges'
  | 'online'
  | 'records'
  | 'look'
  | 'error';

export const screen = signal<Screen>('loading');
/** Where the settings / help screens go back to. */
export const returnTo = signal<Screen>('menu');

export function navigate(to: Screen) {
  if (to === 'settings' || to === 'help') returnTo.value = screen.value === 'game' ? 'game' : 'menu';
  screen.value = to;
}
