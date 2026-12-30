// The battlefield: a strip of segments in a row, with a wall at each end (battlefield.md).
// A fighter stands in one segment; distance is the number of segments between two fighters.
// Fighters can share a segment and pass through each other.

export const ARENA = {
  name: 'Courtyard',
  kind: 'strip',
  segments: 9,
  metres: 4,       // how long a segment is, for flavour only
  starts: [3, 5],  // segments 4 and 6, counting from 1
  cover: [1, 7],   // segments 2 and 8 hold a pillar: two steps from the starts, so it takes more than one shot to back into it
};

// The most segments an area can spread to each side of its centre, and the longest beam.
export const SPREAD_MAX = 2;
export const LINE_MAX = 6;
// Crown stars hang overhead: they count as this many segments further away.
export const STAR_HEIGHT = 3;
// Launch: the most segments a ring can fling you.
export const LAUNCH_REACH = 2;
// Cover protects whoever stands in it from attacks that start this many segments away or more.
export const COVER_FROM = 2;
export const COVER_PENALTY = 2;

export const dist = (a, b) => Math.abs(a - b);
export const inside = (arena, s) => Number.isInteger(s) && s >= 0 && s < arena.segments;
export const isCover = (arena, s) => arena.cover.includes(s);

// Segments are numbered from 1 for people.
export const segName = (s) => `segment ${s + 1}`;

// A segment written as a number from 1 ("4"), or null.
export function parseSeg(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v !== 'string' || !/^\d+$/.test(v.trim())) return null;
  return Number(v.trim()) - 1;
}

export const segText = (s) => String(s + 1);

// Which way along the strip a word points for a fighter at `me` facing an opponent at `them`:
// -1 (left) or +1 (right), or 0 if it doesn't say (toward or away while sharing a segment).
export function dirOf(way, me, them) {
  if (way === 'left') return -1;
  if (way === 'right') return 1;
  const d = Math.sign(them - me);
  if (way === 'toward') return d;
  if (way === 'away') return -d;
  return 0;
}
