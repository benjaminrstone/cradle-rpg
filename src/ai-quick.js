// A rough, very fast player, used to play a fight on inside the opponent's head. It presses:
// strikes in reach, shoots at mixed sizes, steps in, now and then sets something up, and
// answers attacks by weighing what each answer costs. It looks only at kinds of technique,
// never names. How readily it does each thing is in ai-weights.js (QUICK); tools/tune.mjs fits
// that by letting it fight itself.
import { QUICK } from './ai-weights.js';
import { physTime, TIMING } from './rules.js';

const c0 = (key, amount = 0, target = '') => ({ key, amount, target });

export function quickMove(g, rng, Q = QUICK) {
  const p = g.prompt;
  if (p.kind === 'opportunity') return c0(rng() < 0.8 ? 'strike' : 'let');
  if (p.kind === 'reaction') return quickReaction(g, rng, Q);
  const f = g.fighters[p.fighter];
  const o = g.opponent(f);
  const gap = Math.abs(f.seg - o.seg);
  const list = [];
  let total = 0;
  const add = (weight, c) => { total += weight; list.push([total, c]); };
  if (gap <= 1) add(Q.strike, c0('strike'));
  if (gap > 0) add(gap > 2 ? Q.closeFar : gap > 1 ? Q.close : Q.closeNear, c0('move', 0, o.seg < f.seg ? 'left' : 'right'));
  add(Q.wait, c0('wait', 1));
  const rich = f.madra / f.stats.pool;
  const busy = o.windups.some((w) => w.madra >= 6);
  for (const t of g.techList(f)) {
    if (t.kind === 'attack') {
      const max = g.maxMadra(f, t);
      if (max < 3) continue;
      const m = Math.max(3, Math.round(max * Math.min(1, Q.small + (1 - Q.small) * rng() * 1.3)));
      const aim = t.shape === 'line' || t.aim === 'set' ? 'them' : '';
      if (t.zone) { if (!f.windups.length && !f.zones.length && gap <= 2) add(Q.zone, c0(t.id, m, aim)); }
      else if (t.ruler) { if (!f.windups.length && max > 9) add(Q.ruler, c0(t.id, m, aim)); }
      else if (t.area && t.shape !== 'line') { if (gap <= g.areaSpread(t, m)) add(Q.area, c0(t.id, m, aim)); }
      else if (g.reaches(t, f, o)) add(busy ? Q.shotBusy : Q.shot, c0(t.id, m, aim));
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
      add(t.kind === 'forge' ? Q.forge : g.barrier(f) ? Q.wallMore : Q.wall, c0(t.id, Math.round(max * (0.4 + 0.6 * rng()))));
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
  const tick = Q.tick;
  let held = 0;
  for (const w of def.windups) if (!g.isPlainStrike(w)) held += w.madra;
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
