// A rough, very fast player, used to play a fight on inside the opponent's head. It presses:
// strikes in reach, shoots at mixed sizes, steps in, now and then sets something up, and
// answers attacks by weighing what each answer costs. It looks only at kinds of technique,
// never names. How readily it does each thing is in ai-weights.js (QUICK); tools/tune.mjs fits
// that by letting it fight itself.
import { QUICK } from './ai-weights.js';
import { physTime, TIMING } from './rules.js';

const c0 = (key, amount = 0, target = '') => ({ key, amount, target });

// Taking a broken project up again, and what having one broken costs, in madra.
const RESUME = 5;
// How much more someone strikes and closes in while they hold a stance that makes them faster
// or hit harder. Set by hand: without it the computer thinks a rush will ease off.
const HOT = 10;
const PROJECT_HELD = 40;
// How readily it backs off a segment while shooting, until tools/tune.mjs has fitted it.
const STEP_SHOT = 0.5;

export function quickMove(g, rng, Q = QUICK, repeat = null) {
  const p = g.prompt;
  if (p.kind === 'opportunity') return c0(rng() < 0.8 ? 'strike' : 'let');
  if (p.kind === 'reaction') return quickReaction(g, rng, Q);
  const f = g.fighters[p.fighter];
  const o = g.opponent(f);
  const gap = Math.abs(f.seg - o.seg);
  // A player tends to go on doing what they have been doing (`repeat`: whose habits, how often).
  if (repeat && repeat.who === f.index && repeat.keys.length > 2 && rng() < repeat.often) {
    const key = repeat.keys[Math.floor(rng() * repeat.keys.length)];
    if (key === 'strike') return gap <= 1 ? c0('strike') : c0('move', 0, o.seg < f.seg ? 'left' : 'right');
    const t = g.tech(f, key);
    if (t && t.kind === 'attack' && !t.zone && !t.ruler && !t.needs && g.maxMadra(f, t) >= 3 && (t.area && t.aim !== 'set' && t.shape !== 'line' ? gap <= g.areaSpread(t, 8) : g.reaches(t, f, o))) {
      return c0(key, Math.max(3, Math.round(g.maxMadra(f, t) * (0.4 + 0.6 * rng()))), t.shape === 'line' || t.aim === 'set' ? 'them' : '');
    }
  }
  // Someone whose project is building has time on their side: close in and break it.
  const hunting = o.windups.some((w) => w.project);
  const free = f.windups.every((w) => w.project);
  const list = [];
  let total = 0;
  const add = (weight, c) => { total += weight; list.push([total, c]); };
  // Someone paying for a stance that makes them faster or hit harder wants to be on top of you.
  const hot = g.activeStances(f).some((d) => d.physBonus || d.speedMult > 1 || d.buildUp) ? (Q.hot ?? HOT) : 1;
  if (gap <= 1 + g.strikeFar(f)) add(Q.strike * hot, c0('strike'));
  if (gap > 0) add(gap > 2 || (hunting && gap > 1) ? Q.closeFar : gap > 1 ? (hot > 1 ? Q.closeFar * hot : Q.close) : Q.closeNear, c0('move', 0, o.seg < f.seg ? 'left' : 'right'));
  add(Q.wait, c0('wait', 1));
  if (g.cycleGain(f, 3) > 4) add(f.madra < 0.2 * f.stats.pool ? Q.strike : f.madra < 0.5 * f.stats.pool ? Q.strike / 3 : Q.wait, c0('wait', 3));
  if (f.paused && f.madra >= (f.paused.madra || 0)) add(RESUME, c0('resume'));
  // Standing where something is about to land: walk out, if there is time.
  for (const w of o.windups) {
    if (w.end - g.time > 5) continue;
    const e = g.events.find((x) => x.id === w.eventId);
    const prof = e && e.action.profile;
    if (!prof || !prof.shape) continue;
    const shape = g.areaShape(o, prof, e.time);
    if (!g.inArea(shape, f.seg).inside) continue;
    const left = f.seg - shape.lo + 1;
    const right = shape.hi - f.seg + 1;
    const step = physTime(TIMING.move, g.speed(f));
    const go = (n, way, open) => { if (open && n * step < w.end - g.time) add(Q.leave, c0('move', 0, way)); };
    if (left <= right) go(left, 'left', shape.lo > 0);
    if (right <= left) go(right, 'right', shape.hi < g.arena.segments - 1);
  }
  const rich = f.madra / f.stats.pool;
  const busy = hunting || o.windups.some((w) => w.madra >= 6);
  for (const t of g.techList(f)) {
    if (t.kind === 'attack') {
      const max = g.maxMadra(f, t);
      const least = Math.max(3, t.minMadra || 1);
      if (max < least) continue;
      const m = Math.max(least, Math.round(max * Math.min(1, Q.small + (1 - Q.small) * rng() * 1.3)));
      const aim = t.shape === 'line' || (t.aim === 'set' && (!t.home || g.reaches(t, f, o))) ? 'them' : '';
      if (t.needs && !f.stances[t.needs]) continue;
      if (t.aim === 'set' && !t.home && !g.reaches(t, f, o)) continue;
      if (t.zone) { if (free && !f.zones.length && gap <= 2) add(Q.zone, c0(t.id, m, aim)); }
      else if (t.ruler) { if (free && max > 9) add(Q.ruler, c0(t.id, m, aim)); }
      else if (t.area && t.shape !== 'line') { if ((aim ? 0 : gap) <= g.areaSpread(t, m)) add(Q.area, c0(t.id, m, aim)); }
      else {
        // A shot, and the same shot backing off a segment as it builds, or closing to where it reaches.
        const back = f.seg > o.seg ? 'right' : 'left';
        const fwd = f.seg > o.seg ? 'left' : 'right';
        const steps = g.carriesStep(t) && gap > 0;
        if (g.reaches(t, f, o)) {
          add(busy ? Q.shotBusy : Q.shot, c0(t.id, m, aim));
          if (steps && !g.planStep(f, t, back).error) add(Q.stepShot ?? STEP_SHOT, c0(t.id, m, `>${back}`));
        } else if (steps && g.specOf(t).max >= gap - 1) add(busy ? Q.shotBusy : Q.shot, c0(t.id, m, `>${fwd}`));
      }
    } else if (t.kind === 'stance') {
      if (f.stances[t.id]) { if (rich < 0.12) add(Q.drop, c0(`drop:${t.id}`)); }
      else if (rich > 0.25 && !(f.lockedUntil[t.id] > g.time)) add(Q.stance, c0(t.id));
    } else if (t.kind === 'command') {
      const n = g.stars(f).length;
      if (n) add(Q.stars * n * (busy ? 2 : 1), c0(t.id, n));
    } else if (t.kind === 'launch') {
      if (gap > 1 && rich > 0.1) add(Q.launch, c0(t.id, 0, 'toward'));
    } else if (t.kind === 'pulse') {
      if (gap === 0 && g.maxMadra(f, t) > 8 && (o.windups.length || g.activeStances(o).length)) add(Q.pulse, c0(t.id, g.maxMadra(f, t)));
    } else if (t.kind === 'disrupt') {
      if (f.madra > t.fixedCost && (busy || g.activeStances(o).length)) add(Q.disrupt, c0(t.id));
    } else if (t.fixedCost) {
      if (f.madra > t.fixedCost * 2) add(Q.ring, c0(t.id));
    } else if (rich > 0.15) {
      const max = g.maxMadra(f, t);
      add(t.beside ? (g.stars(f).length || f.windups.length ? 0 : Q.shot / 2) : t.kind === 'forge' ? Q.forge : g.barrier(f) ? Q.wallMore : Q.wall, c0(t.id, Math.round(max * (0.4 + 0.6 * rng()))));
    }
  }
  const r = rng() * total;
  for (const [w, c] of list) if (r <= w) return c;
  return c0('wait', 1);
}

// Each answer's price in health: what it lets through on average, what that breaks, and the
// madra and time it costs. A little luck in it, so lines differ.
function quickReaction(g, rng, Q) {
  const a = g.prompt.attack;
  const def = g.fighters[g.prompt.fighter];
  const att = g.fighters[a.attacker];
  const max = g.maxMadra(def);
  if (a.profile.effect === 'pulse' || a.construct) return c0('take');
  const madra = Q.madra * (1 + Q.scarce * Math.max(0, 0.5 - def.madra / def.stats.pool));
  // The further off its next turn already is, the dearer each tick more: a fighter that only
  // answers never gets to act.
  const tick = Q.tick * (1 + Q.lock * Math.max(0, def.nextTurn - g.time - 1));
  let held = 0;
  for (const w of def.windups) if (!g.isPlainStrike(w)) held += w.project ? PROJECT_HELD : w.madra;
  const stances = g.activeStances(def).length;
  const dodgeTime = physTime(TIMING.dodge, g.speed(def)) * tick;
  const chance = g.hitChance(att, def, a.profile);
  if (a.profile.effect === 'disrupt') return c0((chance - g.hitChance(att, def, a.profile, true)) * (held * madra + stances * Q.stanceLoss) > dodgeTime ? 'dodge' : 'take');
  const each = g.hitResults(att, def, a.profile, a.hits);
  let total = 0;
  let breaks = 0;
  for (const r of each) { total += r.dmg; if (r.interrupts) breaks = Math.max(breaks, held * madra * 1.2 + 0.5); if (r.breaksStances) breaks = Math.max(breaks, held * madra * 1.2 + stances * Q.stanceLoss); }
  if (!total) return c0('take');
  const spirit = each[0].track === 'spirit';
  const left = def[each[0].track];
  const harm = (total * (spirit ? def.stats.health / def.stats.spirit : 1) + breaks) * (1 + total / Math.max(1, left)) + (total >= left ? 150 : 0);
  const jitter = () => (rng() - 0.5) * Q.jitter;
  let best = chance * harm + jitter();
  let pick = c0('take');
  if (a.profile.area) {
    const step = g.dodgeStep(def, a.profile);
    const x = dodgeTime + (step.escapes ? 0 : harm * 0.6) + jitter();
    if (x < best) { best = x; pick = c0('dodge'); }
  } else {
    const x = dodgeTime + g.hitChance(att, def, a.profile, true) * harm + jitter();
    if (x < best) { best = x; pick = c0('dodge'); }
  }
  if (max >= 1) {
    const m = Math.min(max, Math.ceil(total));
    const rest = 1 - m / total;
    const lives = total - m < left;
    const x = m * madra + TIMING.blockDelay * tick + chance * (lives ? (harm - (total >= left ? 150 : 0)) * rest * rest : harm) + jitter();
    if (x < best) { best = x; pick = c0(!lives && !a.profile.area ? 'dodgeBlock' : 'block', m); }
  }
  return pick;
}
