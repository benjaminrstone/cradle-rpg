// A rough, very fast player, used to play a line on a few ticks inside the opponent's head.
// It presses: strikes in reach, shoots at mixed sizes, steps in, now and then sets something up,
// and answers attacks with the obvious thing. It looks only at kinds of technique, never names.
const c0 = (key, amount = 0, target = '') => ({ key, amount, target });

export function quickMove(g, rng) {
  const p = g.prompt;
  if (p.kind === 'opportunity') return c0(rng() < 0.8 ? 'strike' : 'let');
  if (p.kind === 'reaction') return quickReaction(g, rng);
  const f = g.fighters[p.fighter];
  const o = g.opponent(f);
  const gap = Math.abs(f.seg - o.seg);
  const list = [];
  let total = 0;
  const add = (weight, c) => { total += weight; list.push([total, c]); };
  if (gap <= 1) add(4, c0('strike'));
  else add(gap > 2 ? 3 : 1.5, c0('move', 0, o.seg < f.seg ? 'left' : 'right'));
  for (const t of g.techList(f)) {
    if (t.kind === 'attack') {
      const max = g.maxMadra(f, t);
      if (max < 3) continue;
      const m = Math.max(3, Math.round(max * (0.35 + 0.65 * rng())));
      if (t.ruler) { if (!f.windups.length && max > 9) add(1, c0(t.id, m, t.aim === 'set' || t.shape === 'line' ? 'them' : '')); continue; }
      if (t.area && t.shape !== 'line') { if (gap <= g.areaSpread(t, m)) add(3, c0(t.id, m, t.aim === 'set' ? 'them' : '')); continue; }
      if (g.reaches(t, f, o)) add(3, c0(t.id, m, t.shape === 'line' ? 'them' : ''));
    } else if (t.kind === 'stance') {
      if (!f.stances[t.id] && f.madra > 30 && !(f.lockedUntil[t.id] > g.time)) add(0.6, c0(t.id));
    } else if (t.kind === 'command') {
      if (g.stars(f).length) add(2.5, c0(t.id, g.stars(f).length));
    } else if (t.kind === 'launch') {
      if (gap > 1 && f.madra > 10) add(1.5, c0(t.id, 0, 'toward'));
    } else if (t.kind === 'pulse') {
      if (gap === 0 && g.maxMadra(f, t) > 8 && (o.windups.length || g.activeStances(o).length)) add(1, c0(t.id, g.maxMadra(f, t)));
    } else if (t.fixedCost ? f.madra > t.fixedCost * 2 : f.madra > 15) {
      if (t.kind === 'disrupt' && !o.windups.length && !g.activeStances(o).length) continue;
      add(0.7, c0(t.id, t.fixedCost ? 0 : Math.round(g.maxMadra(f, t) * (0.4 + 0.6 * rng()))));
    }
  }
  if (!list.length) return c0('wait', 1);
  const r = rng() * total;
  return list.find(([w]) => r <= w)[1];
}

function quickReaction(g, rng) {
  const a = g.prompt.attack;
  const def = g.fighters[g.prompt.fighter];
  const att = g.fighters[a.attacker];
  const max = g.maxMadra(def);
  if (a.profile.effect || a.construct) return c0('take');
  const each = g.hitResults(att, def, a.profile, a.hits);
  let total = 0;
  let hurts = false;
  for (const r of each) { total += r.dmg; if (r.breaksStances || (r.interrupts && def.windups.length)) hurts = true; }
  if (total < 5 && !hurts) return c0('take');
  if (a.profile.area) {
    if (g.dodgeStep(def, a.profile).escapes) return c0(rng() < 0.8 ? 'dodge' : 'take');
  } else if (rng() < 0.35) return c0('dodge');
  const left = def[each[0].track];
  if (total >= left && max >= 1) return c0('dodgeBlock', Math.min(max, total));
  if (hurts && max >= 3 && rng() < 0.7) return c0('block', Math.min(max, total));
  return rng() < 0.3 && max >= 3 ? c0('block', Math.min(max, total)) : c0('take');
}
