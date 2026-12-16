import { frameMarks, frameTotals, currentFrameIndex, maxPossibleScore, totalScore, type Match } from '@pinaction/core';

/** Classic bowling scoresheet: one row per player, ten frames, running totals. */
export function Scoreboard({ match }: { match: Match }) {
  return (
    <div class="scoreboard" role="table" aria-label="Scores">
      {match.players.map((p, pi) => {
        const totals = frameTotals(p.game);
        const active = pi === match.current && !match.isOver;
        const cur = currentFrameIndex(p.game);
        return (
          <div class={`score-row${active ? ' active' : ''}`} role="row" key={pi}>
            <div class="score-name" role="rowheader">
              {p.setup.name}
            </div>
            {Array.from({ length: 10 }, (_, f) => {
              const marks = frameMarks(p.game, f);
              const boxes = f === 9 ? 3 : 2;
              return (
                <div class={`frame${f === cur && active ? ' current' : ''}`} role="cell" key={f}>
                  <div class="frame-no">{f + 1}</div>
                  <div class="balls">
                    {Array.from({ length: boxes }, (_, b) => {
                      // Strikes in frames 1-9 go in the right-hand box.
                      const m = f < 9 && marks[0]?.text === 'X' ? (b === 1 ? marks[0] : undefined) : marks[b];
                      return (
                        <span class={`ball${m?.split ? ' split' : ''}${m?.text === 'X' ? ' x' : ''}`} key={b}>
                          {m?.text ?? ''}
                        </span>
                      );
                    })}
                  </div>
                  <div class="frame-total">{totals[f] ?? ''}</div>
                </div>
              );
            })}
            <div class="score-total" role="cell">
              <div class="total">{totalScore(p.game)}</div>
              <div class="max" title="Highest score still possible">
                max {maxPossibleScore(p.game)}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
