import { signal } from '@preact/signals';
import { api } from './api';

/**
 * Turn notifications on this device: registers the service worker, asks the
 * browser for permission, subscribes with the server's key and tells the
 * server where to send notices.
 */

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on' | 'working';
export const pushState = signal<PushState>('off');
export const pushError = signal<string | null>(null);

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (await navigator.serviceWorker.getRegistration('/')) ?? navigator.serviceWorker.register('/sw.js', { scope: '/' });
}

/** Works out whether this device is subscribed. */
export async function refreshPush() {
  if (!pushSupported()) return void (pushState.value = 'unsupported');
  if (Notification.permission === 'denied') return void (pushState.value = 'blocked');
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  pushState.value = sub ? 'on' : 'off';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function enablePush() {
  pushError.value = null;
  pushState.value = 'working';
  try {
    if ((await Notification.requestPermission()) !== 'granted') {
      pushState.value = Notification.permission === 'denied' ? 'blocked' : 'off';
      return;
    }
    const reg = await registration();
    await navigator.serviceWorker.ready;
    const { publicKey } = await api.pushKey();
    let sub = await reg.pushManager.getSubscription();
    // A subscription made with another server key can't be used: start again.
    const current = sub?.options.applicationServerKey;
    if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))) !== btoa(String.fromCharCode(...keyBytes(publicKey)))) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    await api.pushSubscribe(sub.toJSON());
    pushState.value = 'on';
  } catch (e) {
    pushError.value = (e as Error).message;
    await refreshPush().catch(() => (pushState.value = 'off'));
  }
}

export async function disablePush() {
  pushError.value = null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  }
  pushState.value = 'off';
}
