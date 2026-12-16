/**
 * Physics tuning report. For each bowler style and oil pattern, finds the
 * line that hits the pocket and prints what that line looks like, then
 * throws it at a full rack. Compare against the reference ranges in
 * docs/PHYSICS.md. Run with `npm run tune`.
 */
import {
  BOWLER_STYLES,
  createOilGrid,
  findPocketLine,
  getOilPattern,
  initPhysics,
  LaneSim,
  OIL_PATTERNS,
  type ThrowParams,
} from '../src/index';

const R = await initPhysics();
const laydownFor: Record<string, number> = { straight: 17, stroker: 12, tweener: 14, cranker: 18, 'two-handed': 21 };
const rotationFor: Record<string, number> = { straight: 15, stroker: 40, tweener: 45, cranker: 55, 'two-handed': 60 };
const patterns = process.argv[2] ? [getOilPattern(process.argv[2])] : OIL_PATTERNS;

for (const pattern of patterns) {
  console.log(`\n== ${pattern.name}`);
  for (const style of BOWLER_STYLES) {
    const sim = new LaneSim(R, createOilGrid(pattern));
    const base: ThrowParams = {
      hand: 'right',
      ballId: style.id === 'straight' ? 'house-plastic' : 'hybrid-benchmark',
      laydownBoard: laydownFor[style.id],
      targetBoard: 10,
      speedMph: (style.speedRange[0] + style.speedRange[1]) / 2,
      revRpm: style.revRate,
      axisRotationDeg: rotationFor[style.id],
      axisTiltDeg: style.axisTilt,
      launchErrorDeg: 0,
    };
    const line = findPocketLine(sim, base);
    if (!line) {
      console.log(`${style.name.padEnd(18)} no pocket line from board ${base.laydownBoard}`);
      continue;
    }
    const a = line.analysis;
    let strikes = 0;
    const N = 6;
    for (let i = 0; i < N; i++) {
      sim.setPins(LaneSim.fullRack());
      // Small spread of misses, like a real bowler.
      const r = sim.simulateShot({ ...base, targetBoard: line.targetBoard + (i - (N - 1) / 2) * 0.25 });
      if (r.standing.length === 0) strikes++;
    }
    console.log(
      `${style.name.padEnd(18)} lay ${base.laydownBoard} → arrows ${line.targetBoard.toFixed(1)} ` +
        `bp ${a.breakpointBoard.toFixed(1)} @ ${a.breakpointFt.toFixed(0)}ft  roll ${a.rollFt?.toFixed(0) ?? '-'}ft  ` +
        `entry ${a.entryAngleDeg.toFixed(1)}°  ${a.launchSpeedMph.toFixed(1)}→${a.impactSpeedMph.toFixed(1)} mph  strikes ${strikes}/${N}`,
    );
  }
}
