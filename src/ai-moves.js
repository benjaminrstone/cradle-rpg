// The choices worth thinking about at a decision: a short list picked from the legal ones by
// what the amounts do (the least madra that breaks a wind-up, the most that still lands first,
// the block that keeps you standing) instead of every point on every slider. All of it is read
// from the engine's own options and results, so it works for any fighter, Path or build.
import * as R from './rules.js';
import * as A from './arena.js';

const EPS = 1e-9;
const c0 = (key, amount = 0, target = '') => ({ key, amount, target });

// width: how many sizes of each technique to consider (1 = few, 2 = normal, 3 = many).
export function goodMoves(game, width = 2) {
  const p = game.prompt;
  if (p.kind === 'opportunity') return [c0('strike'), c0('let')];
  if (p.kind === 'reaction') return reactionMoves(game, width);
  const all = turnMoves(game, width);
  const f = game.current();
  const some = all.filter((c) => !hopeless(game, f, c));
  return some.length ? some : all;
}

// Not worth thinking about: a shot that will hardly ever hit or barely scratch them, and a
// lingering area while one is already on them or on its way, or that takes too long to form.
const CLOUD_WAIT = 10;
function hopeless(game, f, c) {
  const tech = game.tech(f, c.key);
  if (!tech || tech.kind !== 'attack' || tech.guess) return false;
  const o = game.opponent(f);
  const windup = game.scaledWindup(f, tech, c.amount);
  if (tech.zone) {
    const at = game.pos(o);
    const covers = (w) => { const q = game.windupProfile(w); return q && q.zone && game.inArea(game.areaShape(f, q, w.end), at).inside; };
    return windup > CLOUD_WAIT || f.windups.some(covers) || f.zones.some((z) => game.inArea(z.shape, at).inside && z.until - game.time >= windup);
  }
  const { aim, step } = game.splitTarget(c.target);
  if (tech.area || aim) return false;
  const prof = game.attackProfile(f, c.key, c.amount);
  const res = game.hitResult(f, o, prof);
  if (res.dmg < 3 && !tech.boostPerMadra && !res.interrupts && !game.barrier(o)) return true;
  const chance = (extra) => R.chanceAtLeast(game.defense(f, o, false) - f.stats.precision - prof.toHit + game.shot(f, o, prof, null, game.time + windup + extra).pen);
  if (!step) return chance(0) <= 0.1;
  const st = game.planStep(f, tech, step);
  return !st.error && game.during(f, st.moving, () => chance(st.time)) <= 0.1;
}

function sizes(max, min, width) {
  const parts = width >= 3 ? [0.25, 0.4, 0.55, 0.7, 0.85, 1] : width === 2 ? [0.4, 0.7, 1] : [0.45, 1];
  return parts.map((x) => Math.max(min, Math.round(max * x)));
}

function turnMoves(game, width) {
  const f = game.current();
  const o = game.opponent(f);
  const out = [];
  const add = (key, amount, target) => {
    if (out.some((c) => c.key === key && c.amount === amount && c.target === target)) return;
    if (game.plan(f, key, amount, target).enabled) out.push({ key, amount, target });
  };
  const them = game.pos(o);
  const breakable = o.windups.filter((w) => !game.isPlainStrike(w));
  const firstWindup = breakable.length ? Math.min(...breakable.map((w) => w.end)) : Infinity;
  const stances = game.activeStances(o).length > 0;

  for (const opt of game.turnOptions(f)) {
    const key = opt.key;
    if (key === 'strike') {
      const prof = game.attackProfile(f, 'strike');
      const lands = game.time + R.physTime(R.TIMING.strikeWindup, game.speed(f));
      if (game.reaches(prof, f, o, null, lands)) add('strike', 0, '');
      if (opt.targets) for (const t of opt.targets) if (t.id) add('strike', 0, t.id);
    } else if (key === 'move') {
      add('move', 0, 'left');
      add('move', 0, 'right');
    } else if (key === 'wait') {
      for (const t of waits(game, f, o, width)) add('wait', t, '');
    } else if (opt.group === 'drop' || opt.group === 'project') {
      add(key, 0, '');
    } else {
      const t = game.tech(f, key);
      if (t.kind === 'launch') {
        for (const d of [-2, -1, 1, 2]) if (A.inside(game.arena, f.seg + d)) add(key, 0, A.segText(f.seg + d));
      } else if (t.kind === 'command') {
        if (opt.slider) { add(key, opt.slider.max, ''); if (opt.slider.max > 1) add(key, 1, ''); }
      } else if (!opt.slider) {
        add(key, 0, ''); // stances, rings, seals
      } else {
        const { min, max } = opt.slider;
        const amounts = new Set(sizes(max, min, width));
        if (t.kind === 'pulse') {
          if (!o.moving && !game.reaches(t, f, o)) continue;
          for (const x of game.pulseTargets(o, 1e9, t.ranges)) { const m = Math.ceil(2 * x.cost); if (m >= min && m <= max) amounts.add(m); }
          if (!game.pulseTargets(o, max, t.ranges).length) continue;
        }
        if (t.kind !== 'attack') { for (const m of amounts) add(key, m, ''); continue; }
        attackMoves(game, f, o, opt, t, amounts, { add, them, breakable, firstWindup, stances });
      }
    }
  }
  return out;
}

function attackMoves(game, f, o, opt, t, amounts, { add, them, breakable, firstWindup, stances }) {
  const { min, max } = opt.slider;
  const lands = (m) => game.time + game.scaledWindup(f, t, m);
  // Sizes where something changes, for an attack that lands once.
  if (!t.zone && (breakable.length || stances || o.health < 30 || o.spirit < 20)) {
    let breaks = 0;
    let topples = 0;
    let kills = 0;
    let before = 0;
    for (let m = min; m <= max; m++) {
      const prof = game.attackProfile(f, opt.key, m);
      const res = game.hitResults(f, o, prof, game.hitsAgainst(f, o, prof));
      if (!breaks && breakable.length && res.some((r) => r.interrupts)) breaks = m;
      if (!topples && stances && res.some((r) => r.breaksStances)) topples = m;
      if (!kills && res.reduce((s, r) => s + r.dmg, 0) >= o[res[0].track] - EPS) kills = m;
      if (lands(m) < firstWindup - EPS) before = m;
    }
    for (const m of [breaks, topples, kills]) if (m) amounts.add(m);
    if (before && breakable.length) amounts.add(before);
  }
  // An area that lingers lands several times, each for a share: the least that still breaks something.
  if (t.zone && breakable.length) {
    for (let m = min; m <= max; m++) if (game.hitResult(f, o, eachPulse(game, f, opt.key, t, m)).interrupts) { amounts.add(m); break; }
  }
  for (const m of amounts) {
    if (!t.guess && !doesSomething(game, f, o, opt.key, t, m)) continue;
    if (t.area && t.shape === 'line') {
      const way = Math.sign(them - f.seg) || (f.seg > game.arena.segments / 2 ? -1 : 1);
      add(opt.key, m, way < 0 ? 'left' : 'right');
    } else if (t.area && t.aim === 'set') {
      for (const s of [them, them - 1, them + 1]) if (A.inside(game.arena, s)) add(opt.key, m, A.segText(s));
      if (t.home) add(opt.key, m, '');
    } else if (t.area) {
      const prof = game.attackProfile(f, opt.key, m);
      // One that builds while you act can wait for someone to move; a quick one can't.
      if (t.ruler || game.areaLands(f, prof, lands(m)).ok) add(opt.key, m, '');
    } else if (t.guess || o.moving || game.reaches(t, f, o, null, lands(m))) add(opt.key, m, '');
  }
  // The same with a step either way, at its smallest and largest sizes: backing off as it
  // builds, or closing to where it reaches.
  if (opt.step) {
    const ms = [...amounts].filter((m) => t.guess || doesSomething(game, f, o, opt.key, t, m)).sort((a, b) => a - b);
    const pick = ms.length ? [...new Set([ms[0], ms[ms.length - 1]])] : [];
    for (const way of ['left', 'right']) {
      const st = game.planStep(f, t, way);
      if (st.error) continue;
      for (const m of pick) {
        const land = lands(m) + st.time;
        const ok = game.during(f, st.moving, () => (t.area ? game.areaLands(f, game.attackProfile(f, opt.key, m), land).ok : t.guess || o.moving || game.reaches(t, f, o, null, land)));
        if (ok) add(opt.key, m, `>${way}`);
      }
    }
  }
  if (opt.targets) {
    for (const x of opt.targets) {
      if (!x.id) continue;
      const c = o.constructs.find((k) => k.id === x.id);
      let m = min;
      while (m < max && game.constructDamage(game.attackProfile(f, opt.key, m)) < c.hp) m++;
      add(opt.key, m, x.id);
    }
  }
}

// One pulse of an area that lingers.
function eachPulse(game, f, key, t, m) {
  const prof = game.attackProfile(f, key, m);
  return { ...prof, zone: undefined, damage: prof.damage * R.ZONE_TOTAL / (Math.floor(t.zone.duration / t.zone.every + EPS) + 1) };
}

// Too little madra to get through their reduction, or to slow them much, is madra thrown away.
function doesSomething(game, f, o, key, t, m) {
  const prof = game.attackProfile(f, key, m);
  if (t.zone && t.zone.slowPerMadra * m >= 0.12) return true;
  const each = t.zone ? eachPulse(game, f, key, t, m) : prof;
  if (game.hitResult(f, o, each).dmg > 0 || game.barrier(o)) return true;
  return !!t.boostPerMadra && m >= 6;
}

// Moments worth waiting for: just after something lands or someone acts.
function waits(game, f, o, width) {
  const out = new Set([1]);
  // Long enough to be worth cycling for.
  if (game.cycleGain(f, 3) > 1) { out.add(3); if (width > 1 && game.cycleGain(f, 5) > game.cycleGain(f, 3) + 1) out.add(5); }
  const after = (t) => { const w = Math.ceil((t - game.time) * 10 + 0.01) / 10; if (w >= R.TIMING.waitMin && w <= R.TIMING.waitMax) out.add(w); };
  after(o.nextTurn);
  for (const w of o.windups) after(w.end);
  if (width > 1) for (const w of f.windups) after(w.end);
  if (width > 1) out.add(R.TIMING.waitMin);
  return [...out];
}

function reactionMoves(game, width) {
  const p = game.prompt;
  const def = game.fighters[p.fighter];
  const ro = game.reactionOptions();
  const pulse = p.attack.profile.effect === 'pulse';
  const disrupt = p.attack.profile.effect === 'disrupt';
  const out = [c0('take')];
  // Each dodge or block puts off its next turn, so a fighter that answers every plain strike
  // never acts again. It answers one, then takes them until it has acted, unless one could kill.
  const hit = p.attack.profile;
  if (!hit.madra && hit.dtype === 'physical' && def.nextTurn - game.time >= 1) {
    const r = game.reactionOutcome('take', 0);
    if (r.track === 'construct' || r.total < def[r.track]) return out;
  }
  const escapes = !!(ro.dodge.step && ro.dodge.step.escapes);
  if (ro.dodge.available) out.push(c0('dodge'));
  if (ro.redirect.available) out.push(c0('redirect'));
  const max = Math.floor(ro.block.maxBase);
  if (disrupt || max < 1) return out;
  const own = def.windups.some((w) => !game.isPlainStrike(w));
  const blocksFor = (choice) => {
    const set = new Set();
    let keep = 0, hold = 0, live = 0, zero = 0;
    const base = game.reactionOutcome(choice, 0);
    const total0 = pulse ? base.pulse.targets.length : base.total;
    if (!total0) return set;
    for (let m = 1; m <= max && !zero; m++) {
      const r = game.reactionOutcome(choice, m);
      if (pulse) {
        if (r.pulse.targets.length < total0 && !keep) keep = m;
        if (!r.pulse.targets.length) zero = m;
        continue;
      }
      if (!zero && r.total === 0) zero = m;
      if (r.track === 'construct') continue;
      if (own && base.interrupts && !keep && !r.interrupts) keep = m;
      if (base.breaksStances && !hold && !r.breaksStances) hold = m;
      if (base.total >= def[r.track] - EPS && !live && r.total < def[r.track] - EPS) live = m;
    }
    for (const m of [keep, hold, live, zero || max]) if (m) set.add(m);
    if (width > 1) set.add(Math.max(1, Math.round((zero || max) / 2)));
    return set;
  };
  for (const m of blocksFor('block')) out.push(c0('block', m));
  if (ro.dodge.available && !escapes && !pulse) for (const m of blocksFor('dodgeBlock')) out.push(c0('dodgeBlock', m));
  return out;
}
