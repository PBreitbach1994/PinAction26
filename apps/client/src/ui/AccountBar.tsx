import { account, saving } from '../net/account';

/** One line saying who is playing and whether games are being saved. */
export function AccountBar() {
  const a = account.value;
  const s = saving.value;
  let text: preact.ComponentChildren;
  if (a.status === 'loading') text = 'Checking sign-in…';
  else if (a.status === 'signed-in')
    text = (
      <>
        Signed in as <b>{a.user.displayName}</b> · games are saved{s.pending ? ` (uploading ${s.pending})` : ''}
      </>
    );
  else if (a.status === 'signed-out')
    text = (
      <>
        Playing as a guest. <a href="/api/auth/login">Sign in</a> to save your games and stats.
      </>
    );
  else if (a.status === 'not-invited') text = a.message;
  else if (a.status === 'unconfigured') text = 'Sign-in isn’t set up on this server yet: games are kept on this device only.';
  else text = 'Offline: games are kept on this device.';
  return <div class="account-bar">{text}</div>;
}

/** Small in-game indicator for uploads. */
export function SaveChip({ show = true }: { show?: boolean }) {
  const a = account.value;
  const s = saving.value;
  if (!show || a.status !== 'signed-in') return null;
  if (s.pending && s.error)
    return (
      <span class="save-chip warn" title={s.error}>
        Not saved yet · will retry
      </span>
    );
  if (s.pending) return <span class="save-chip">Saving…</span>;
  return <span class="save-chip ok">Saved</span>;
}
