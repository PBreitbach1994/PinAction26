import { useState } from 'preact/hooks';
import { framesDone, liveStandings, rivalSheet, type FieldRow, type Match } from '@pinaction/core';
import { game } from '../game/controller';
import { ScoreRow } from './Scoreboard';

/**
 * The field, re-read after every ball: the match changes in place, so a
 * component has to watch the version to see it.
 */
function useField() {
  void game.version.value;
  return game.field.value;
}

/** Your opponent's scoresheet under yours, in a match (TV finals, duels, tournament matches). */
export function OpponentRow({ match }: { match: Match }) {
  const field = useField();
  if (field?.kind !== 'match' || !field.rivals[0]) return null;
  return <ScoreRow name={field.rivals[0].name} game={rivalSheet(field.rivals[0], match.players[0].game)} state="rival" />;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** 1st, 2nd, 3rd... */
function ordinal(n: number): string {
  const t = n % 100;
  return `${n}${t > 10 && t < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/** The rows for the strip: the leader, and the bowlers around you. */
function around(rows: FieldRow[]): FieldRow[] {
  const me = rows.findIndex((r) => r.isMe);
  const from = Math.max(0, Math.min(me - 1, rows.length - 3));
  const near = rows.slice(from, from + 3);
  return near[0].place === 1 ? near : [rows[0], ...near];
}

/** Where you stand, updated after every frame: a line under the scoreboard that opens the full standings. */
export function LiveField({ match }: { match: Match }) {
  const field = useField();
  const [open, setOpen] = useState(false);
  if (!field || !field.rivals.length) return null;
  const mine = match.players[0];
  const frames = framesDone(mine.game);
  const rows = liveStandings(field, mine.setup.name, mine.game);
  const me = rows.find((r) => r.isMe)!;

  if (field.kind === 'match') {
    const rival = field.rivals[0];
    const them = rows.find((r) => !r.isMe)!;
    const lead = me.total - them.total;
    const handicap = field.before || rival.before ? ` (handicap: you ${field.before}, ${rival.name} ${rival.before})` : '';
    return (
      <div class="field-strip" role="status" aria-label="Match score">
        <b>{field.title}</b>
        <span class={lead > 0 ? 'ahead' : lead < 0 ? 'behind' : ''}>
          {!frames
            ? `v ${rival.name}`
            : them.thru < frames
              ? `${rival.name} has bowled ${plural(them.thru, 'frame')} so far`
              : lead
                ? `${lead > 0 ? 'You lead' : `${rival.name} leads`} by ${Math.abs(lead)} after ${plural(frames, 'frame')}`
                : `Tied after ${plural(frames, 'frame')}`}
          {handicap}
        </span>
      </div>
    );
  }

  const cutRow = field.cut && rows.length > field.cut ? (me.place <= field.cut ? rows[field.cut] : rows[field.cut - 1]) : null;
  return (
    <>
      <button class="field-strip" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Standings">
        <b>
          {ordinal(me.place)} of {rows.length}
        </b>
        {around(rows).map((r) => (
          <span class={r.isMe ? 'me' : ''} key={r.place}>
            {r.place}. {r.isMe ? 'You' : r.name} {r.total}
          </span>
        ))}
        {cutRow && (
          <span class={me.place <= field.cut ? 'ahead' : 'behind'}>
            {me.place <= field.cut
              ? `${me.total - cutRow.total} inside the top ${field.cut}`
              : `${cutRow.total - me.total} off the top ${field.cut}`}
          </span>
        )}
        <span class="muted">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div class="field-panel" role="dialog" aria-label="Full standings">
          <div class="field-title">
            <b>{field.title}</b>
            <span class="muted small">{frames ? `after ${plural(frames, 'frame')}` : 'before the first frame'}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th />
                <th>Bowler</th>
                <th>This game</th>
                <th>Total</th>
                <th>+/-</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr class={`${r.isMe ? 'me' : ''}${field.cut === r.place ? ' cut' : ''}`} key={r.place}>
                  <td>{r.place}</td>
                  <td>{r.name}</td>
                  <td>
                    {r.score}
                    {r.thru < frames ? <span class="muted small"> (thru {r.thru})</span> : null}
                  </td>
                  <td>
                    <b>{r.total}</b>
                  </td>
                  <td>{r.total === rows[0].total ? '' : r.total - rows[0].total}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {field.cut > 0 && rows.length > field.cut && <p class="muted small">The top {field.cut} go through to the stepladder final.</p>}
          <p class="muted small">Pins so far, frame for frame: strikes and spares gain their bonus as it is bowled.</p>
        </div>
      )}
    </>
  );
}

/** How the game left you, on the results screen. */
export function FieldResult({ match }: { match: Match }) {
  const field = useField();
  if (!field?.rivals.length) return null;
  const rows = liveStandings(field, match.players[0].setup.name, match.players[0].game);
  const me = rows.find((r) => r.isMe)!;
  if (field.kind === 'match') {
    const them = rows.find((r) => !r.isMe)!;
    const name = field.rivals[0].name;
    const text =
      them.thru < 10
        ? `${name} hasn't finished yet.`
        : me.total === them.total
          ? `Tied ${me.total}-${them.total} with ${name}.`
          : `You ${me.total > them.total ? 'beat' : 'lost to'} ${name}, ${me.total}-${them.total}.`;
    return (
      <p class="field-result">
        <b>{field.title}:</b> {text}
      </p>
    );
  }
  return (
    <p class="field-result">
      <b>{field.title}:</b> you're {ordinal(me.place)} of {rows.length} with {me.total}
      {rows[0].isMe ? '.' : `, ${rows[0].total - me.total} behind ${rows[0].name}.`}
    </p>
  );
}
