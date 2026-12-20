// Core formulas from stats.md and techniques.md.

export const RANGES = ['Close', 'Mid', 'Far'];

export const TIMING = {
  strikeWindup: 2,      // physical, scaled by Speed
  move: 2,              // ticks to move one segment; physical, scaled by Speed
  dodge: 2,             // physical, scaled by Speed; pushes your next action later
  blockDelay: 1,        // pushes your next action later
  waitDefault: 2,
  waitMin: 0.5,
  waitMax: 10,
  actWhileBuilding: 1.5, // techniques that build while you act (Ruler techniques, barriers, Crown stars): next turn this soon after starting
  stanceWindup: 1,      // technique wind-up, scaled by Control
  reraiseDelay: 4,      // scaled by Control
  interruptStagger: 1,  // an interrupted fighter's next action comes this soon
};

// How long a wait is: as chosen, within the limits.
export function waitTime(t) {
  return Math.min(TIMING.waitMax, Math.max(TIMING.waitMin, Number(t) || TIMING.waitDefault));
}

// Crown stars: 2 spiritual damage per madra before reduction, +1 to hit. Dropping stars takes
// 0.5 ticks and they land 0.5 ticks later.
export const STAR = { damagePerMadra: 2, toHit: 1, dropTime: 0.5 };

// Constructs don't dodge; rolled attacks against them need to beat this.
export const CONSTRUCT_DEFENSE = 10;

export const STRIKE_DAMAGE = 10;

// Area attacks can't miss, so they pay for it in damage.
export const AREA_EFFICIENCY = 0.75;

// A zone lingers and pulses for its whole life: all its pulses together deal this many times
// what the same madra would as a one-off area attack. Leaving it early takes less.
export const ZONE_TOTAL = 1.5;
// The most a zone can slow those inside it.
export const ZONE_SLOW_MAX = 0.5;

export function nominalWindup(madra, divisor = 3) {
  return Math.max(1, madra / divisor);
}

// Damage per madra. Based on madra (as if the wind-up were madra / 3), so faster-scaling
// techniques don't lose damage; techniques with a longer wind-up than that get extra.
export function efficiency(madra, nominal) {
  return Math.min(2.2, 1.2 + 0.1 * Math.max(madra / 3, nominal));
}

export function techWindup(nominal, control) {
  return nominal * (1 - 0.03 * control);
}

export function controlFactor(control) {
  return 1 - 0.05 * control;
}

// Speed counts squared, so fast fighters act much more often.
export function physTime(base, speed) {
  return base * (100 / speed) ** 2;
}

export function speedMod(defenderSpeed, attackerSpeed) {
  return Math.round(3 * Math.log2(defenderSpeed / attackerSpeed));
}

export function dodgeBonus(defenderSpeed, attackerSpeed) {
  return Math.max(0, 2 + speedMod(defenderSpeed, attackerSpeed));
}

// Chance that 2d6 >= target. No automatic hits.
export function chanceAtLeast(target) {
  let count = 0;
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b >= target) count++;
  return count / 36;
}

export function roll2d6(rng) {
  const a = 1 + Math.floor(rng() * 6);
  const b = 1 + Math.floor(rng() * 6);
  return [a, b];
}

// A hit interrupts if, after damage reduction, it deals at least 1.6 x Control% of max Health.
export function interruptThreshold(stats) {
  return ((1.6 * stats.control) / 100) * stats.health;
}

// Stances are held more firmly than wind-ups: breaking one takes twice the interrupt threshold.
export const STANCE_BREAK_MULT = 2;

// Dodging an area attack: from its edge you step out of it. Otherwise the dodge cuts its damage
// by this much per point of dodge bonus, up to the cap.
export const AREA_DODGE = { perBonus: 0.15, max: 0.75 };
export function areaDodgeReduction(bonus) {
  return Math.min(AREA_DODGE.max, AREA_DODGE.perBonus * Math.max(0, bonus));
}

// A block soaks this much damage in all, per madra, spread over the attack's hits.
export function blockReduction(madra) {
  return 1.5 * madra;
}

// Black Flame burns its user for the madra they spend: 1 health per 5, 1 spirit per 10.
export function burn(madra) {
  return { health: madra / 5, spirit: madra / 10 };
}

// ---------- range ----------
// Distances are in segments of the strip. Close is the same segment, Mid is up to 2 segments
// away, Far is up to 5.
export const RANGE_SEGS = [0, 2, 5];
// Past its best distance an attack takes -1 to hit for every segment.
export const FALLOFF = 1;

// The range word for a distance.
export function bandOf(d) {
  return d <= RANGE_SEGS[0] ? 0 : d <= RANGE_SEGS[1] ? 1 : 2;
}

// What a technique (or attack profile) can reach, in segments: { min, max, best }.
// Written as bands (ranges, bestRange): reaching Far means no limit; best at Far means 5.
// A lunge (strikes and other Close-only physical blows) reaches one segment further and
// carries the attacker into the target's segment when it lands.
export function rangeSpec(t) {
  // A saved fight stores an unlimited reach as null (JSON has no Infinity).
  if (t.reachSpec) return { ...t.reachSpec, max: t.reachSpec.max ?? Infinity };
  const ranges = t.ranges || [0];
  const top = Math.max(...ranges);
  const low = Math.min(...ranges);
  const lunge = top === 0 && (t.dtype === 'physical' || t.physical) && !t.area ? 1 : 0;
  return {
    min: low > 0 ? RANGE_SEGS[low - 1] + 1 : 0,
    max: (top >= 2 ? Infinity : RANGE_SEGS[top]) + lunge,
    best: Math.max(RANGE_SEGS[t.bestRange ?? low], lunge),
    lunge: !!lunge,
  };
}

export const inReach = (spec, d) => d <= spec.max && d >= spec.min;

// -1 to hit for every segment past the best distance.
export function rangePenalty(d, spec) {
  return Math.max(0, Math.ceil((d - spec.best) / FALLOFF));
}

const segs = (n) => `${n} segment${n === 1 ? '' : 's'}`;

// How a distance reads: "the same segment", "2 segments".
export const distText = (d) => (d === 0 ? 'the same segment' : segs(d));

// How a reach reads: "the same segment", "up to 2 segments", "any range".
export function reachText(spec) {
  if (spec.max === Infinity) return spec.min > 0 ? `${segs(spec.min)} or more` : 'any range';
  if (spec.lunge) return 'the same segment or the next (stepping in)';
  if (spec.max === 0) return 'the same segment';
  return `${spec.min > 0 ? `${spec.min}–${spec.max} segments` : `up to ${segs(spec.max)}`}`;
}
