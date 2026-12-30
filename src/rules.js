export const RANGES = ['Close', 'Mid', 'Far'];

export const TIMING = {
  strikeWindup: 2,      // physical, scaled by Speed
  move: 1.5,            // ticks to move one segment; physical, scaled by Speed
  step: 1,              // a step taken with a Striker technique: physical, scaled by Speed; added to its wind-up
  dodge: 2,             // physical, scaled by Speed; pushes your next action later
  blockDelay: 1,        // pushes your next action later
  waitDefault: 3,
  waitMin: 0.5,
  waitMax: 10,
  actWhileBuilding: 1.5, // Ruler techniques, barriers, Crown stars: next turn this soon after starting
  stanceWindup: 1,
  reraiseDelay: 4,
  interruptStagger: 1,
};

export function waitTime(t) {
  return Math.min(TIMING.waitMax, Math.max(TIMING.waitMin, Number(t) || TIMING.waitDefault));
}

export const STAR = { damagePerMadra: 2, toHit: 1, dropTime: 0.5 };

export const CONSTRUCT_DEFENSE = 10;

export const STRIKE_DAMAGE = 10;

// Area attacks can't miss, so they pay for it in damage.
export const AREA_EFFICIENCY = 0.75;

// All of a zone's pulses together, against a one-off area attack of the same madra.
export const ZONE_TOTAL = 1.5;
export const ZONE_SLOW_MAX = 0.5;

// Ruler techniques draw on aura as they build: they take this many times the channel cap.
export const RULER_CAP = 2;

// Madra comes back at this share of the pool per tick.
export const REGEN = 0.003;

// With less than this share of the pool left, a fighter is spent: too little madra is holding
// their body together. Attacks on them get this much to hit, hits do this much more (before
// reduction), and their Moves take this much longer.
export const SPENT = { below: 0.1, toHit: 2, damage: 1.5, move: 1.5 };

// Cycling (waiting) draws madra out of the segment you stand in: this share of the pool per tick
// after a first tick to settle, until the segment's aura is gone. Each segment starts with this much, and it doesn't come back.
// A fighter who is cycling is open: attacks on them do as well as on a spent fighter.
export const CYCLE = { settle: 1, rate: 0.07, aura: 20 };

// Dodges and blocks can push a fighter's next turn back this many ticks in all before they get one.
export const DEFEND_MAX = 4;

// A dodge that makes a physical attack miss altogether costs only this share of its time.
export const SLIP = 0.5;

// The dial: wind-up grows faster than madra, and damage per madra grows with it too. So a
// small technique is quick and a big one is efficient. At TYPICAL_CAP madra the wind-up is
// madra / divisor.
export const TYPICAL_CAP = 15;
export const WINDUP_MIN = 1;

export function windup(madra, divisor = 3) {
  return (madra / divisor) * Math.sqrt(madra / TYPICAL_CAP);
}

export function efficiency(madra, divisor = 3) {
  return Math.min(2.2, 1.2 + (0.1 * madra) / Math.min(3, divisor));
}

export function techWindup(nominal, control) {
  return nominal * (1 - 0.03 * control);
}

export function controlFactor(control) {
  return 1 - 0.05 * control;
}

export function physTime(base, speed) {
  return base * (100 / speed) ** 2;
}

// What a dodge adds to Defense. Speed doesn't come into it, or into any roll: it makes the dodge
// (and every other physical action) take less time.
export const DODGE_BONUS = 2;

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

// After reduction, as a share of max Health.
export function interruptThreshold(stats) {
  return ((1.6 * stats.control) / 100) * stats.health;
}

export const STANCE_BREAK_MULT = 2;

// Improved techniques (upgrades.js): a hit that burns on does its extra damage this long after it lands.
export const BURN_DELAY = 3;

// Dodging an area attack: from its edge you step out of it. Otherwise the dodge cuts its damage
// by this much per point of dodge bonus, up to the cap.
export const AREA_DODGE = { perBonus: 0.15, max: 0.75 };
export function areaDodgeReduction(bonus) {
  return Math.min(AREA_DODGE.max, AREA_DODGE.perBonus * Math.max(0, bonus));
}

// A block trades madra for damage one for one, in all, across the attack's hits.
export const BLOCK_SOAK = 1;
export function blockReduction(madra) {
  return BLOCK_SOAK * madra;
}

// Black Flame burns its user for the madra they spend.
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
  // A saved fight stores Infinity as null.
  if (t.reachSpec) return { ...t.reachSpec, max: t.reachSpec.max ?? Infinity };
  const ranges = t.ranges || [0];
  const top = Math.max(...ranges);
  const low = Math.min(...ranges);
  const lunge = top === 0 && (t.dtype === 'physical' || t.strike) && !t.area ? 1 : 0;
  // far: segments a strike reaches past the next one, without stepping in (an improved stance).
  return {
    min: low > 0 ? RANGE_SEGS[low - 1] + 1 : 0,
    max: (top >= 2 ? Infinity : RANGE_SEGS[top]) + lunge + (lunge ? t.far || 0 : 0),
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
  if (spec.lunge) return spec.max > 1 ? `up to ${segs(spec.max)} (stepping in from the next one)` : 'the same segment or the next (stepping in)';
  if (spec.max === 0) return 'the same segment';
  return `${spec.min > 0 ? `${spec.min}–${spec.max} segments` : `up to ${segs(spec.max)}`}`;
}
