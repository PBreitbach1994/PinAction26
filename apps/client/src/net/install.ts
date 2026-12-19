import { signal } from '@preact/signals';

/**
 * Installing PinAction26 as an app: the service worker (offline play,
 * notifications) is registered on every visit to the built site, and when
 * the browser offers installation we keep the offer for the menu's
 * "Install app" button.
 */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const installPrompt = signal<InstallPrompt | null>(null);

export function setUpApp() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt.value = e as InstallPrompt;
  });
  window.addEventListener('appinstalled', () => (installPrompt.value = null));
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // No offline play this time (private window, or blocked): the game still works.
    });
}

export async function install() {
  const p = installPrompt.value;
  if (!p) return;
  await p.prompt();
  await p.userChoice;
  installPrompt.value = null;
}
