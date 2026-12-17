import { useEffect, useState } from 'preact/hooks';
import { account } from '../net/account';
import { api, parseEmails, type Member } from '../net/api';
import { navigate } from './nav';

/** Admins: who may play, and who else can manage the list. */
export function Admin() {
  const a = account.value;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [playerList, setPlayerList] = useState(true);
  const [text, setText] = useState('');
  const [asAdmin, setAsAdmin] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [filter, setFilter] = useState('');

  const load = () =>
    api.members().then(
      (r) => {
        setMembers(r.members);
        setPlayerList(r.playerList);
      },
      (e: Error) => setMessage({ text: e.message, bad: true }),
    );
  useEffect(() => void load(), []);

  if (a.status !== 'signed-in' || !a.user.admin) {
    return (
      <div class="screen admin">
        <h2>Admin</h2>
        <p class="muted">Admins only.</p>
        <button onClick={() => navigate('menu')}>Back</button>
      </div>
    );
  }

  const run = async (fn: () => Promise<string>) => {
    try {
      setMessage({ text: await fn() });
      await load();
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
    }
  };

  const emails = parseEmails(text);
  const add = () =>
    run(async () => {
      const { added } = await api.addMembers(emails, asAdmin);
      setText('');
      const skipped = emails.length - added;
      return `Added ${added} ${added === 1 ? 'person' : 'people'}${skipped ? ` (${skipped} already on the list)` : ''}.`;
    });

  const shown = (members ?? []).filter(
    (m) => !filter || m.email.includes(filter.toLowerCase()) || (m.displayName ?? '').toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <div class="screen admin">
      <h2>Player list</h2>
      <p class="muted">
        {playerList
          ? 'Only people on this list can play. They sign in with their email (Cloudflare sends them a one-time code).'
          : 'The player list is turned off on the server (PLAYER_LIST=off): anyone who signs in can play.'}
      </p>

      <section>
        <h3>Add people</h3>
        <textarea
          rows={3}
          placeholder="Paste one or more email addresses (commas, spaces or new lines)"
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          aria-label="Email addresses to add"
        />
        <div class="admin-add">
          <label class="check">
            <input type="checkbox" checked={asAdmin} onChange={(e) => setAsAdmin(e.currentTarget.checked)} />
            Make them admins too
          </label>
          <button class="primary" disabled={!emails.length} onClick={add}>
            Add {emails.length || ''} {emails.length === 1 ? 'person' : 'people'}
          </button>
        </div>
        {message && <p class={message.bad ? 'error' : 'ok'}>{message.text}</p>}
      </section>

      <section>
        <h3>On the list ({members?.length ?? '…'})</h3>
        {members && members.length > 8 && (
          <input placeholder="Search" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} aria-label="Search" />
        )}
        <ul class="member-list">
          {shown.map((m) => (
            <li key={m.email} class="member">
              <div>
                <div class="member-email">
                  {m.email} {m.admin && <span class="badge">admin</span>}
                </div>
                <div class="muted small">
                  {m.displayName ? `${m.displayName} · ${m.games} game${m.games === 1 ? '' : 's'}` : 'Hasn’t signed in yet'}
                  {m.lastSeenAt && ` · last seen ${new Date(m.lastSeenAt).toLocaleDateString()}`}
                  {m.fromConfig && ' · set in server config'}
                </div>
              </div>
              {!m.fromConfig && (
                <div class="member-actions">
                  <button
                    onClick={() =>
                      run(async () => (await api.setAdmin(m.email, !m.admin), `${m.email} is ${m.admin ? 'no longer' : 'now'} an admin.`))
                    }
                  >
                    {m.admin ? 'Remove admin' : 'Make admin'}
                  </button>
                  <button
                    class="danger"
                    onClick={() =>
                      window.confirm(`Remove ${m.email}? They won't be able to play, but their games are kept.`) &&
                      run(async () => (await api.removeMember(m.email), `Removed ${m.email}.`))
                    }
                  >
                    Remove
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
      <button onClick={() => navigate('menu')}>Back</button>
    </div>
  );
}
