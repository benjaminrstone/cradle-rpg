// How good a position is for a side, as a chance to win from 0 to 1. A handful of plain
// measures, each worked out from the engine's own numbers, weighted by ai-weights.js. The
// weights come from fights (tools/tune.mjs fits them again after a rules change); the measures
// name no fighter or technique, so new ones are judged without new code.
import * as R from './rules.js';
import { WEIGHTS } from './ai-weights.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export const MEASURES = ['health', 'healthLow', 'spirit', 'spiritLow', 'madra', 'madraLow', 'soon', 'threat', 'stars', 'barrier', 'offence', 'race', 'upkeep', 'gassed', 'invested', 'cornered', 'growing'];

// What a fighter can expect to deal per tick from where both stand: the better of striking and
// its best technique at a middling size. Hit chance, reduction, stances, Speed, range and cover
// all come in through the engine.
function offence(g, f, o) {
  const gap = g.gap();
  const spd = g.speed(f);
  let best = 0;
  let track = 'health';
  const strike = g.attackProfile(f, 'strike');
  const time = R.physTime(R.TIMING.strikeWindup, spd);
  {
    const res = g.hitResult(f, o, strike);
    const near = Math.max(0, gap - 1);
    best = (g.hitChance(f, o, strike) * res.dmg * strike.hits) / (time + near * R.physTime(R.TIMING.move, spd) * 1.5);
  }
  for (const t of g.techList(f)) {
    if (t.kind !== 'attack' || t.zone) continue;
    const m = Math.min(g.maxMadra(f, t), Math.max(t.minMadra || 1, Math.round(f.stats.cap * 0.6)));
    if (m < 2) continue;
    const prof = g.attackProfile(f, t.id, m);
    const spec = g.specOf(prof);
    const away = gap > spec.max ? gap - spec.max : 0;
    const res = g.hitResult(f, o, prof);
    // A pool that is running out can't keep this up.
    const shots = f.madra / (m * (t.costMult || 1));
    const rate = (g.hitChance(f, o, prof) * res.dmg * (prof.bladeHits ? g.hitsAgainst(f, o, prof) : prof.hits)) / (g.scaledWindup(f, t, m) + away * 2) * Math.min(1, 0.4 + shots * 0.15);
    const value = res.track === 'spirit' ? rate * (o.stats.health / o.stats.spirit) : rate;
    if (value > best) { best = value; track = res.track; }
  }
  return { rate: best, track };
}

// What a fighter's wind-ups under way should do, as a share of what the opponent has left.
function threat(g, f, o) {
  let sum = 0;
  // An attack that has arrived and waits for the answer is still a threat.
  const p = g.prompt;
  if (p && p.kind === 'reaction' && p.attack.attacker === f.index && !p.attack.construct && p.attack.profile.damage > 0) {
    let d = 0;
    const each = g.hitResults(f, o, p.attack.profile, p.attack.hits);
    for (const r of each) d += r.dmg;
    sum += Math.min(1, (g.hitChance(f, o, p.attack.profile) * d) / Math.max(1, o[each[0].track]));
  }
  for (const e of g.events) {
    if (e.actor !== f.index) continue;
    const a = e.action;
    let prof = a.profile;
    if (a.kind === 'zonePulse') {
      const z = f.zones.find((x) => x.id === a.zone);
      if (!z || !g.inArea(z.shape, o.seg).inside) continue;
      prof = z.pulse;
    }
    if (!prof || prof.target || !(prof.damage > 0)) continue;
    let chance = 1;
    if (prof.shape && a.kind !== 'zonePulse') { if (!g.areaLands(f, prof, e.time).ok) chance = 0.25; }
    else if (a.kind !== 'zonePulse') chance = g.reaches(prof, f, o, null, e.time) ? g.hitChance(f, o, prof) : 0.1;
    const w = f.windups.find((x) => x.eventId === e.id);
    const res = g.hitResult(f, o, w && w.boost ? { ...prof, damage: prof.damage + w.boost } : prof);
    const hits = prof.hitDamages ? prof.hitDamages.length : prof.bladeHits ? g.hitsAgainst(f, o, prof) : prof.hits;
    const late = 1 / (1 + 0.06 * Math.max(0, e.time - g.time));
    sum += Math.min(1, (chance * res.dmg * hits) / Math.max(1, o[res.track])) * late;
  }
  return Math.min(1.5, sum);
}

function starThreat(g, f, o) {
  const stars = g.stars(f);
  if (!stars.length) return 0;
  let sum = 0;
  for (const c of stars) { const p = g.starProfile(f, c.madra); sum += g.hitChance(f, o, p) * g.hitResult(f, o, p).dmg; }
  return Math.min(1.2, sum / Math.max(1, o.spirit));
}

// What `growing` counts for until ai-weights.js has a number for it.
const GROWING = 0.4;

// A stance that builds up is worth more than it does yet, for as long as the fight lasts.
function growing(g, f) {
  for (const d of g.activeStances(f)) if (d.buildUp) return 1;
  return 0;
}

// The measures for one fighter. A position's measures are this fighter's less the opponent's.
function measure(g, f, o, mine, theirs) {
  const h = clamp(f.health / f.stats.health, 0, 1);
  const s = clamp(f.spirit / f.stats.spirit, 0, 1);
  const m = f.madra / f.stats.pool;
  const barrier = g.barrier(f);
  let upkeep = 0;
  for (const d of g.activeStances(f)) upkeep += g.upkeepRate(f, d);
  let invested = 0;
  for (const w of f.windups) if (!w.project) invested += w.madra;
  const left = mine.track === 'spirit' ? (o.spirit / o.stats.spirit) * o.stats.health : o.health;
  return [
    h, Math.max(0, 0.35 - h),
    s, Math.max(0, 0.35 - s),
    m, Math.max(0, 0.25 - m) * 4,
    // Every tick until its next turn counts, however many: a fighter that keeps dodging can lose
    // its turn for good.
    clamp(f.nextTurn - g.time, 0, 40) / 6,
    threat(g, f, o),
    starThreat(g, f, o),
    barrier ? Math.min(1, barrier.hp / 40) : 0,
    Math.min(12, mine.rate) / 12,
    -Math.log(clamp((left + 5) / (mine.rate + 0.5), 0.5, 200)) / 3,
    upkeep / 5,
    m * f.stats.pool < upkeep * 4 && upkeep > 0 ? 1 : 0,
    invested / 30,
    f.seg === 0 || f.seg === g.arena.segments - 1 ? 1 : 0,
    growing(g, f),
  ];
}

export function measures(g, side) {
  const f = g.fighters[side];
  const o = g.fighters[1 - side];
  const a = offence(g, f, o);
  const b = offence(g, o, f);
  const x = measure(g, f, o, a, b);
  const y = measure(g, o, f, b, a);
  for (let i = 0; i < x.length; i++) x[i] -= y[i];
  return x;
}

// A project is a long wind-up that isn't a technique, such as advancing a stage (only some
// versions of the engine have them). How far along a fighter's is, from 0 to 1: finished counts
// in full, one that was broken for less than one still building.
export function projectOf(g, f) {
  if (f.grew) return 1;
  const w = f.windups.find((x) => x.project);
  const p = w ? w.project : f.paused;
  if (!p) return 0;
  const done = (p.step - 1 + (w ? (g.time - w.start) / (w.end - w.start) : 0)) / p.steps;
  return w ? 0.35 + 0.55 * done : 0.05 + 0.35 * done;
}

// What finishing one is worth beside the measures above, and what each segment of distance
// past the first costs whoever wants to stop it.
const PROJECT = 2.6;
const AFAR = 0.25;

export function evaluate(g, side, weights = WEIGHTS) {
  if (g.result) return g.result.draw ? 0.5 : g.result.winner === side ? 1 : 0;
  const x = measures(g, side);
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += (weights[i] ?? GROWING) * x[i];
  const f = g.fighters[side];
  const o = g.fighters[1 - side];
  const [mine, theirs] = [projectOf(g, f), projectOf(g, o)];
  if (mine || theirs) {
    sum += PROJECT * (mine - theirs);
    const far = AFAR * Math.max(0, g.gap() - 1);
    if (theirs && !o.grew) sum -= far;
    if (mine && !f.grew) sum += far;
  }
  // Never quite certain, so a real win always beats a good-looking position.
  return clamp(1 / (1 + Math.exp(-sum)), 0.005, 0.995);
}
