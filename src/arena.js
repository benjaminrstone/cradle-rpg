// The lane: a row of spots, about 4 m apart, numbered from 1. A fighter stands on a spot; two
// on the same spot are at Close range. Distances are counted in steps (spots). Terrain is what
// a spot holds.

export const ARENA = {
  name: 'Courtyard',
  cells: 9,
  starts: [4, 6],
  // Cover: attacks into or out of that spot from more than a step away are blocked, until it breaks.
  features: [
    { kind: 'cover', name: 'pillar', cell: 2, hp: 40 },
    { kind: 'cover', name: 'pillar', cell: 8, hp: 40 },
  ],
};

// Technique sizes are written in metres; a step is this many.
export const CELL = 4;
// Close: the same spot. Mid: up to 2 steps. Far: beyond.
export const BANDS = [0, 2];
// The largest an area can grow, and the longest a line (a beam) can reach, in steps.
export const AREA_MAX = 3;
export const LINE_MAX = 6;
// Crown stars hang this high over their owner, in steps.
export const STAR_HEIGHT = 3.5;
// The farthest a Launch flings you.
export const LAUNCH_REACH = 2;
// An order to back off: keep this many steps away (more than any lane is long).
export const FAR_GAP = 99;

export const cellsOf = (metres) => Math.floor(metres / CELL + 1e-6);

// Steps between two places ({ x: spot, z: height }). Anything overhead is at least its height away.
export function dist(a, b) {
  const dz = (a.z || 0) - (b.z || 0);
  return dz ? Math.round(Math.hypot(a.x - b.x, dz) - 1e-6) : Math.abs(a.x - b.x);
}

export function bandOf(d) {
  return d <= BANDS[0] ? 0 : d <= BANDS[1] ? 1 : 2;
}

export const inLane = (arena, c) => Number.isInteger(c) && c >= 1 && c <= arena.cells;
export const clamp = (arena, c) => Math.min(arena.cells, Math.max(1, c));

// The cover that blocks the line between two places, or null: cover shelters whoever stands on
// its spot from anything more than a step away, and blocks their own attacks the same way.
// Anything high overhead sees over it.
export function cover(features, a, b) {
  if ((a.z || 0) > 0 || (b.z || 0) > 0 || Math.abs(a.x - b.x) <= 1) return null;
  return features.find((c) => c.kind === 'cover' && (c.cell === a.x || c.cell === b.x)) || null;
}

// A spot written as a number ("4").
export function parseCell(s) {
  if (typeof s === 'number') return Number.isInteger(s) ? s : null;
  if (typeof s !== 'string' || !/^\d+$/.test(s.trim())) return null;
  return Number(s.trim());
}
