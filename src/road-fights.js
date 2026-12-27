// The road's fights: who meets whom, and what they are in the middle of when they do.
// Numbers here are the prototype's own. The gain from advancing is a placeholder until the
// progression rules say what a stage is worth (stats.md: Body and Spirit ×1.5 per stage).
import { FIGHTERS, PATHS } from './data.js';

const STAGE = { health: 1.5, toughness: 1.5, speed: 1.5, pool: 1.5, cap: 1.5, spirit: 1.5 };

export const ADVANCE = {
  label: 'Advancing to Highgold', stage: 'Highgold', done: 'advances to Highgold',
  ticks: 5, steps: 3, madra: 8, grow: STAGE,
};

const by = (id) => FIGHTERS.find((f) => f.id === id);

// Kral came to stop the advancement. Once it's done he doesn't stay to be beaten to the last
// point: the first time Lindon hurts him as a Highgold and leaves him at half health or less, or
// nearly out of madra, he runs. He won't trade shots from afar for long either: RUNS_LATE ticks
// after, being in that state is enough. So advancing buys a turn or two that matter, not a formality.
export const RUNS_AT = 0.5;
export const RUNS_DRY = 20;
export const RUNS_LATE = 5;
export function roadEnds(g) {
  const [me, foe] = g.fighters;
  if (g.result || !me.grew) return false;
  // His health when Lindon advanced; whatever takes him below it was a Highgold's work.
  if (!foe.sawAdvance) foe.sawAdvance = { health: foe.health, time: g.time };
  const hurt = foe.health < foe.sawAdvance.health || g.time >= foe.sawAdvance.time + RUNS_LATE;
  if (!hurt || !(foe.health <= RUNS_AT * foe.stats.health || foe.madra < RUNS_DRY)) return false;
  g.result = { winner: me.index, ran: true };
  g.addLog(`${foe.name} has felt what a ${me.stage} can do, and runs. ${me.name} wins.`, 'system');
  g.prompt = { kind: 'over' };
  g.decision++;
  return true;
}

// Where Kral catches him: a short stretch of road, so there is no far end to run to.
export const ROAD = { name: 'Mountain road', kind: 'strip', segments: 7, metres: 4, starts: [3, 4], cover: [1, 5] };

// Lindon has madra tied up in the advancement; Kral has come a long way in a hurry.
export const LINDON = { madra: 90, health: 85 };
export const KRAL = { madra: 110, health: 105 };

// setup: overrides, for trying other numbers.
export function roadFight(kind = 'advance', { madra = LINDON.madra, health = LINDON.health, advance = {}, kral = KRAL } = {}) {
  const lindon = { ...by('lindon') };
  // 'plain' is the same meeting with nothing building, to compare.
  lindon.opening = { madra, health, ...(kind === 'advance' ? { project: { ...ADVANCE, ...advance } } : {}) };
  // Only one of Kral's clouds lasts at a time here. In the main game their slows multiply, and
  // three of them can turn one Move into 25 ticks. The slow is half as strong too, so being
  // caught costs you a step of the advancement but not the fight, and there are no 1-madra clouds.
  const techniques = PATHS.sandviper.techniques.map((t) => (t.zone
    ? { ...t, minMadra: 8, zone: { ...t.zone, slowPerMadra: 0.01, single: true }, desc: 'Fills a segment within 2 of his, and the one each side (two each side from 12 madra), with gas for 8 ticks, cover or not. It pulses when it forms, every 4 ticks, and as it fades. No dodge or block. Speed −1% per madra inside. One cloud at a time.' } : t));
  return [lindon, { ...by('kral'), techniques, opening: { ...kral } }];
}
