/**
 * Watching a finished game from anywhere in the menus (duels, leagues,
 * tournaments). App sets the handler, which loads the replay and returns to
 * the screen it was opened from.
 */
export const watchGame: { open: (gameId: string) => void } = { open: () => {} };

/** A small "watch this game" button. */
export function WatchButton({ gameId, label }: { gameId: string | null | undefined; label: string }) {
  if (!gameId) return null;
  return (
    <button class="small watch-btn" onClick={() => watchGame.open(gameId)} aria-label={label} title={label}>
      ▶
    </button>
  );
}
