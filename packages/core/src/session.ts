import { getBall } from './balls';
import { getStyle, type Hand } from './bowler';
import { applyBreakdown, cloneOilGrid, createOilGrid, getOilPattern, type OilGrid } from './oil';
import { addRoll, currentFrameIndex, isGameComplete, newGame, pinsForNextBall, strikeStreak, type PlayerGame, type Roll } from './scoring';
import { LaneSim, type PinPlacement, type ShotResult } from './sim';

export interface PlayerSetup {
  name: string;
  styleId: string;
  hand: Hand;
  ballId: string;
  bumpers: boolean;
}

export interface PlayerState {
  setup: PlayerSetup;
  game: PlayerGame;
}

/** Things worth celebrating (or groaning about) after a ball. */
export type ShotEvent =
  'strike' | 'double' | 'turkey' | 'hambone' | 'bagger' | 'perfect' | 'spare' | 'split' | 'split-converted' | 'gutter' | 'miss';

export interface ShotOutcome {
  playerIndex: number;
  frameIndex: number;
  roll: Roll;
  events: ShotEvent[];
  /** Consecutive strikes after this ball. */
  streak: number;
  /** The player's turn is over (frame complete). */
  turnOver: boolean;
  /** Every player has finished. */
  matchOver: boolean;
}

/**
 * A match on one lane: players taking turns, the pins between balls and the
 * oil wearing down as the session goes on. Pure game logic, no rendering.
 */
export class Match {
  readonly players: PlayerState[];
  readonly patternId: string;
  oil: OilGrid;
  private freshOil: OilGrid;
  current = 0;
  /** Where the standing pins are before the next ball. */
  private leftovers: PinPlacement[] | null = null;

  constructor(setups: PlayerSetup[], patternId: string) {
    if (setups.length < 1 || setups.length > 8) throw new Error('A match needs 1 to 8 players');
    this.players = setups.map((setup) => ({ setup, game: newGame() }));
    this.patternId = patternId;
    this.freshOil = createOilGrid(getOilPattern(patternId));
    this.oil = cloneOilGrid(this.freshOil);
  }

  get currentPlayer(): PlayerState {
    return this.players[this.current];
  }

  get isOver(): boolean {
    return this.players.every((p) => isGameComplete(p.game));
  }

  /** Pin numbers standing for the next ball. */
  pinsForNextBall(): number[] {
    return pinsForNextBall(this.currentPlayer.game);
  }

  /** Where to stand the pins for the next ball. */
  placementsForNextBall(): PinPlacement[] {
    const pins = this.pinsForNextBall();
    if (pins.length === 10 || !this.leftovers) {
      const full = LaneSim.fullRack();
      return full.filter((p) => pins.includes(p.num));
    }
    return this.leftovers.filter((p) => pins.includes(p.num));
  }

  /** Records the result of a shot from the simulation and moves the game on. */
  recordShot(result: ShotResult): ShotOutcome {
    const player = this.currentPlayer;
    const before = this.pinsForNextBall();
    const fresh = before.length === 10;
    const frameIndex = currentFrameIndex(player.game);
    const frameBefore = player.game.frames[frameIndex];
    const prevRoll = frameBefore?.rolls[frameBefore.rolls.length - 1];

    const roll = addRoll(player.game, before, result.standing, result.analysis.gutter);
    applyBreakdown(this.oil, result.path);

    const events: ShotEvent[] = [];
    const streak = strikeStreak(player.game);
    if (fresh && roll.pins === 10) {
      events.push('strike');
      if (streak === 12) events.push('perfect');
      else if (streak === 2) events.push('double');
      else if (streak === 3) events.push('turkey');
      else if (streak === 4) events.push('hambone');
      else if (streak >= 5) events.push('bagger');
    } else if (!fresh && roll.standing.length === 0) {
      events.push('spare');
      if (prevRoll?.split) events.push('split-converted');
    } else {
      if (roll.split) events.push('split');
      if (roll.gutter) events.push('gutter');
      else if (roll.pins === 0) events.push('miss');
    }

    const frameNow = currentFrameIndex(player.game);
    const turnOver = frameNow !== frameIndex;
    this.leftovers = turnOver ? null : result.placements;
    if (turnOver) this.advanceTurn();

    return { playerIndex: this.players.indexOf(player), frameIndex, roll, events, streak, turnOver, matchOver: this.isOver };
  }

  private advanceTurn() {
    if (this.isOver) return;
    // Next player who still has frames to bowl.
    for (let i = 1; i <= this.players.length; i++) {
      const next = (this.current + i) % this.players.length;
      if (!isGameComplete(this.players[next].game)) {
        this.current = next;
        return;
      }
    }
  }

  /** Resets the lane conditions (as if freshly oiled). */
  reoil() {
    this.oil = cloneOilGrid(this.freshOil);
  }

  /** Style and ball objects for the current player. */
  currentEquipment() {
    const s = this.currentPlayer.setup;
    return { style: getStyle(s.styleId), ball: getBall(s.ballId) };
  }
}
