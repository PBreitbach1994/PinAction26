import { useEffect, useRef, useState } from 'preact/hooks';
import { frameMarks, frameTotals, Match, totalScore, type PlayerGame } from '@pinaction/core';
import type { Replay } from '../net/api';

/**
 * Shareable score cards: a picture of a game (or a three-game set) with the
 * scoresheet, to send to friends. Drawn on a canvas, shared with the phone's
 * share sheet where there is one, otherwise downloaded as a PNG.
 */

export interface CardSheet {
  /** Ten frames of marks, as on the scoreboard. */
  marks: { text: string; split?: boolean }[][];
  totals: (number | null)[];
  score: number;
}

export interface ScoreCard {
  /** The big line: "300 GAME", "812 SERIES", "245". */
  headline: string;
  name: string;
  /** Date, center, oil pattern... */
  details: string;
  sheets: CardSheet[];
}

export function sheetOf(game: PlayerGame): CardSheet {
  return {
    marks: Array.from({ length: 10 }, (_, f) => frameMarks(game, f).map((m) => ({ text: m.text, split: m.split }))),
    totals: frameTotals(game),
    score: totalScore(game),
  };
}

/** A saved game's sheet for one bowler (the signed-in bowler by default). */
export function sheetFromReplay(r: Replay, slot?: number): { sheet: CardSheet; name: string } {
  const m = Match.restore(
    r.players.map((p) => ({ ...p, bumpers: p.bumpers ?? false })),
    r.patternId,
    r.balls.map((b) => b.record),
    { pair: r.pair },
  );
  const i =
    slot ??
    Math.max(
      0,
      r.players.findIndex((p) => p.isMe),
    );
  return { sheet: sheetOf(m.players[i].game), name: r.players[i].name };
}

const W = 1200;
const SHEET_H = 150;

/** Draws the card. Returns the canvas size used. */
export function drawScoreCard(canvas: HTMLCanvasElement, card: ScoreCard) {
  const h = 250 + card.sheets.length * (SHEET_H + 20) + 70;
  canvas.width = W;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return;
  const bg = g.createLinearGradient(0, 0, W, h);
  bg.addColorStop(0, '#120a2b');
  bg.addColorStop(1, '#05202b');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, h);
  // Lane boards, faintly, for texture.
  g.globalAlpha = 0.05;
  for (let x = 0; x < W; x += 24) {
    g.fillStyle = x % 48 ? '#ffffff' : '#ffd27a';
    g.fillRect(x, 0, 12, h);
  }
  g.globalAlpha = 1;

  g.textBaseline = 'alphabetic';
  g.fillStyle = '#ffffff';
  g.font = '800 34px system-ui, sans-serif';
  g.fillText('PIN', 50, 70);
  const pin = g.measureText('PIN').width;
  g.fillStyle = '#ff3ea5';
  g.fillText('ACTION', 50 + pin, 70);
  const action = g.measureText('ACTION').width;
  g.fillStyle = '#ffffff';
  g.fillText('26', 50 + pin + action, 70);

  g.fillStyle = '#3ee6e0';
  g.font = '900 84px system-ui, sans-serif';
  g.fillText(card.headline, 50, 165);
  g.fillStyle = '#ffffff';
  g.font = '700 36px system-ui, sans-serif';
  g.fillText(card.name, 50, 215);
  g.fillStyle = 'rgba(255,255,255,0.65)';
  g.font = '400 24px system-ui, sans-serif';
  g.textAlign = 'right';
  g.fillText(card.details, W - 50, 215);
  g.textAlign = 'left';

  card.sheets.forEach((s, i) => drawSheet(g, s, 50, 250 + i * (SHEET_H + 20)));

  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.font = '400 20px system-ui, sans-serif';
  g.fillText('Bowled in PinAction26', 50, h - 30);
}

function drawSheet(g: CanvasRenderingContext2D, s: CardSheet, x0: number, y0: number) {
  const frameW = 92;
  const totalW = W - 100 - frameW * 10;
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.fillRect(x0, y0, W - 100, SHEET_H);
  g.strokeStyle = '#1a1a2e';
  g.lineWidth = 2;
  for (let f = 0; f < 10; f++) {
    const x = x0 + f * frameW;
    g.strokeRect(x, y0, frameW, SHEET_H);
    g.fillStyle = '#555';
    g.font = '600 16px system-ui, sans-serif';
    g.fillText(String(f + 1), x + 6, y0 + 54);
    // Mark boxes along the top right.
    const boxes = f === 9 ? 3 : 2;
    const bw = 30;
    const marks = s.marks[f] ?? [];
    for (let b = 0; b < boxes; b++) {
      const bx = x + frameW - bw * (boxes - b);
      g.strokeRect(bx, y0, bw, 34);
      const m = f < 9 && marks[0]?.text === 'X' ? (b === 1 ? marks[0] : undefined) : marks[b];
      if (!m) continue;
      if (m.split) {
        g.beginPath();
        g.arc(bx + bw / 2, y0 + 17, 12, 0, Math.PI * 2);
        g.strokeStyle = '#d0105f';
        g.stroke();
        g.strokeStyle = '#1a1a2e';
      }
      g.fillStyle = m.text === 'X' ? '#d0105f' : '#1a1a2e';
      g.font = '800 22px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(m.text, bx + bw / 2, y0 + 26);
      g.textAlign = 'left';
    }
    const t = s.totals[f];
    if (t != null) {
      g.fillStyle = '#1a1a2e';
      g.font = '700 34px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(String(t), x + frameW / 2, y0 + SHEET_H - 30);
      g.textAlign = 'left';
    }
  }
  const tx = x0 + frameW * 10;
  g.fillStyle = '#1a1a2e';
  g.fillRect(tx, y0, totalW, SHEET_H);
  g.fillStyle = '#3ee6e0';
  g.font = '900 56px system-ui, sans-serif';
  g.textAlign = 'center';
  g.fillText(String(s.score), tx + totalW / 2, y0 + SHEET_H / 2 + 20);
  g.textAlign = 'left';
}

/** A preview of the card with Share / Download buttons. */
export function ScoreCardDialog({ card, onClose }: { card: ScoreCard; onClose: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    drawScoreCard(c, card);
    setUrl(c.toDataURL('image/png'));
  }, [card]);
  const fileName = `pinaction26-${card.headline.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  const share = async () => {
    const blob = await new Promise<Blob | null>((r) => ref.current?.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], fileName, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `${card.name}: ${card.headline}` });
        setStatus('Shared.');
      } catch {
        // Cancelled.
      }
    } else download();
  };
  const download = () => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setStatus('Saved as a picture.');
  };
  return (
    <div class="modal-backdrop" role="dialog" aria-label="Score card">
      <div class="modal score-card-modal">
        <canvas ref={ref} style={{ display: 'none' }} />
        {url && <img class="score-card-img" src={url} alt={`Score card: ${card.name}, ${card.headline}`} />}
        <div class="setup-actions">
          <button onClick={onClose}>Close</button>
          <button onClick={download}>Download</button>
          <button class="primary" onClick={() => void share()}>
            Share
          </button>
        </div>
        {status && <p class="muted small">{status}</p>}
      </div>
    </div>
  );
}
