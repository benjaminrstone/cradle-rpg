// A search player for measuring the rules: it tries each option in many short simulated futures
// and keeps the one that comes out best. Both sides of a simulated future follow playout(), a
// quick rule of thumb. Good enough to see how a rule change plays out; not meant as an opponent.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A copy that can be played forward without touching the original: no log, no history.
export function copy(g, rng) {
  const c = Object.create(Object.getPrototypeOf(g));
  Object.assign(c, g);
  c.rng = rng;
  c.log = [];
  c.history = { push() {} };
  c.addLog = () => {};
  c.eventItem = () => ({});
  c.drawOffers = [false, false];
  c.events = g.events.map((e) => ({ ...e, action: { ...e.action } }));
  c.prompt = g.prompt ? { ...g.prompt } : null;
  if (g.aura) c.aura = [...g.aura];
  c.fighters = g.fighters.map((f) => ({
    ...f,
    stances: Object.fromEntries(Object.entries(f.stances).map(([k, v]) => [k, { ...v }])),
    lockedUntil: { ...f.lockedUntil },
    windups: f.windups.map((w) => ({ ...w })),
    moving: f.moving ? { ...f.moving } : null,
    constructs: f.constructs.map((k) => ({ ...k })),
    zones: [...f.zones],
  }));
  return c;
}

// ---------- the rule of thumb ----------
const TICK = 3.5;   // what a tick is worth, in health
const MADRA = 0.7;  // and a point of madra

// Reactions: weigh the damage each one lets through against the time and madra it costs.
export function quickReaction(g, rnd) {
  const def = g.fighters[g.prompt.fighter];
  const ro = g.reactionOptions();
  if (ro.construct) return ['take', 0];
  const held = def.windups.reduce((s, w) => s + (g.isPlainStrike(w) ? 0 : w.madra), 0);
  const raised = g.activeStances(def).reduce((s, d) => s + d.raiseCost, 0);
  const scarce = 1 + Math.max(0, 0.5 - def.madra / def.stats.pool);
  const score = (choice, b) => {
    const o = g.reactionOutcome(choice, b);
    if (o.pulse) return o.pulse.targets.reduce((s, x) => s + x.cost, 0) + o.madraCost * MADRA + o.delay * TICK;
    const track = o.track === 'spirit' ? def.spirit : def.health;
    const weight = o.track === 'spirit' ? def.stats.health / def.stats.spirit : 1;
    const fatal = o.total >= track ? 200 : 0;
    const lose = (o.interrupts ? held * 1.2 + 1 : 0) + (o.breaksStances ? raised + 2 : 0);
    return o.chance * (o.total * weight + lose + fatal) + o.madraCost * MADRA * scarce + o.delay * TICK * (o.slips ? o.chance : 1);
  };
  const tries = [['take', 0]];
  if (ro.dodge.available) tries.push(['dodge', 0]);
  if (ro.redirect.available) tries.push(['redirect', 0]);
  const max = ro.block.maxBase;
  if (max >= 1) {
    const full = Math.min(max, ro.block.zeroAt ?? max);
    tries.push(['block', full]);
    if (full > 3) tries.push(['block', Math.ceil(full / 2)]);
    if (ro.dodge.available) tries.push(['dodgeBlock', full]);
  }
  let best = null;
  for (const [c, b] of tries) {
    const s = score(c, b) + rnd() * 5;
    if (!best || s < best.s) best = { s, c, b };
  }
  return [best.c, best.b];
}

export function quickTurn(g, rnd) {
  const f = g.current();
  const o = g.opponent(f);
  const d = Math.abs(f.seg - g.pos(o));
  const list = [];
  const add = (w, key, amount = 0, target = '') => { if (w > 0) list.push([w, key, amount, target]); };
  const rich = f.madra / f.stats.pool;
  const threatened = o.windups.some((w) => w.madra >= 8);
  add(d <= 1 ? 3 : 0.4, 'strike');
  if (d >= 1) add(d >= 2 ? 1.2 : 0.2, 'move', 0, 'toward');
  add(0.25, 'move', 0, d === 0 ? (rnd() < 0.5 ? 'left' : 'right') : 'away');
  // Waiting is worth something only where it brings madra back.
  add(g.cycleRate && g.cycleRate(f) > 0 ? (rich < 0.15 ? 2.5 : rich < 0.5 ? 1 : 0.1) * (threatened ? 0.3 : 1) : 0.05, 'wait', g.cycleRate ? 3 : 1);
  for (const t of g.techList(f)) {
    const most = g.maxMadra(f, t);
    const max = rnd() < 0.25 ? most : Math.min(most, Math.floor(f.madra / (t.costMult || 1)));
    const size = () => (rnd() < 0.5 ? max : Math.max(1, Math.min(max, 6 + Math.floor(rnd() * 6))));
    if (t.kind === 'attack') {
      if (max < 4) continue;
      const m = size();
      if (!t.area) add(threatened ? 4 : 3, t.id, m);
      else if (t.shape === 'line') add(d <= 3 ? 3 : 0.5, t.id, m, 'them');
      else if (t.aim === 'set') add(d <= 2 && !g.zoneAt(f, o.seg).length ? 1.5 : 0, t.id, m, 'them');
      else add(d <= g.areaSpread(t, m) && !f.windups.length ? 2 : 0, t.id, m);
    } else if (t.kind === 'stance') {
      if (f.stances[t.id]) { if (rich < 0.15) add(0.5, `drop:${t.id}`); continue; }
      if ((f.lockedUntil[t.id] || 0) <= g.time && f.madra >= t.raiseCost + 10) add(1, t.id);
    } else if (t.kind === 'forge') { if (max >= 4) add(1.2, t.id, size()); }
    else if (t.kind === 'construct') { const b = g.barrier(f); if (max >= 4) add(b && b.hp > 15 ? 0.2 : 1.2, t.id, size()); }
    else if (t.kind === 'command') { const n = g.stars(f).length; if (n) add(n * 1.2 + (threatened ? 2 : 0), t.id, n); }
    else if (t.kind === 'launch') { if (f.madra >= t.fixedCost && d >= 2) add(1, t.id, 0, 'toward'); }
    else if (t.kind === 'ring') { if (f.madra >= t.fixedCost) add(1, t.id); }
    else if (t.kind === 'disrupt') { if (f.madra >= t.fixedCost) add(threatened || g.activeStances(o).length ? 1.5 : 0, t.id); }
    else if (t.kind === 'pulse') { if (max >= 6 && d === 0) add(g.pulseTargets(o, max, t.ranges).length ? 1.5 : 0, t.id, max); }
  }
  let r = rnd() * list.reduce((s, x) => s + x[0], 0);
  for (const x of list) { r -= x[0]; if (r <= 0) return x.slice(1); }
  return ['strike', 0, ''];
}

export function step(g, rnd) {
  const k = g.prompt.kind;
  if (k === 'turn') {
    const f = g.current();
    const before = g.decision;
    g.act(...quickTurn(g, rnd));
    // An action that wasn't possible, or a free one, leaves the turn open: do something simple.
    if (!g.result && g.decision === before && g.prompt && g.prompt.fighter === f.index) g.act('strike');
  } else if (k === 'reaction') g.react(...quickReaction(g, rnd));
  else if (k === 'opportunity') g.opportunity(rnd() < 0.7 ? 'strike' : 'let');
}

// ---------- how a position looks for a fighter, 0 to 1 ----------
export function outlook(g, side) {
  if (g.result) return g.result.draw ? 0.5 : g.result.winner === side ? 1 : 0;
  const worth = (f) => {
    const life = Math.min(f.health / f.stats.health, f.spirit / f.stats.spirit);
    const stock = f.madra + f.constructs.reduce((s, c) => s + (c.kind === 'barrier' ? c.hp / 2 : c.madra || 0), 0)
      + f.windups.reduce((s, w) => s + w.madra, 0);
    return Math.max(0.01, 0.8 * life + 0.2 * (f.health / f.stats.health) + (0.4 * stock) / 100);
  };
  const a = worth(g.fighters[side]) ** 2;
  const b = worth(g.fighters[1 - side]) ** 2;
  return a / (a + b);
}

// ---------- the search ----------
function choices(g) {
  const p = g.prompt;
  const f = g.fighters[p.fighter];
  const out = [];
  if (p.kind === 'opportunity') return [['strike'], ['let']];
  if (p.kind === 'reaction') {
    const ro = g.reactionOptions();
    out.push(['take', 0]);
    const plain = !ro.construct && ro.dodge.available;
    if (plain) out.push(['dodge', 0]);
    if (ro.redirect.available) out.push(['redirect', 0]);
    const max = ro.block.maxBase;
    if (max >= 1) {
      const full = Math.min(max, ro.block.zeroAt ?? max);
      const sizes = new Set([full]);
      // Just enough to stay under the interrupt threshold, if anything would break.
      if (plain && p.attack.profile.effect !== 'pulse') for (let b = 1; b < full; b++) if (!g.reactionOutcome('block', b).interrupts) { sizes.add(b); break; }
      for (const b of sizes) if (b > 0) { out.push(['block', b]); if (plain) out.push(['dodgeBlock', b]); }
    }
    return out;
  }
  for (const o of g.turnOptions(f)) {
    const amounts = !o.slider ? [0] : o.key === 'wait' ? [1, 3, 5] : o.key === 'dropStars' ? [...new Set([1, o.slider.max])]
      : [...new Set([Math.min(o.slider.max, 6), Math.min(o.slider.max, 9), o.slider.max])];
    const targets = o.key === 'move' || (o.point && !o.point.area) ? ['toward', 'away', 'left', 'right']
      : o.point ? ['them'] : o.targets ? o.targets.map((t) => t.id) : [''];
    for (const a of amounts) for (const t of targets) if (g.preview(f, o.key, a, t).enabled) out.push([o.key, a, t]);
  }
  return out;
}

export function apply(g, c) {
  const k = g.prompt.kind;
  if (k === 'turn') g.act(...c);
  else if (k === 'reaction') g.react(...c);
  else g.opportunity(c[0]);
}

export const kindOf = (c) => (c[0] === 'move' ? 'move' : c[0]);

// Returns { move, values }: values is how good each kind of option looked, best first.
export function think(g, rnd, { budget = 160, horizon = 14 } = {}) {
  const side = g.prompt.fighter;
  let live = choices(g).map((c) => ({ c, n: 0, sum: 0 }));
  if (live.length === 1) return { move: live[0].c, values: [[kindOf(live[0].c), 0.5]] };
  const all = live;
  const rounds = Math.max(1, Math.ceil(Math.log2(live.length)));
  for (let r = 0; r < rounds; r++) {
    const each = Math.max(3, Math.floor(budget / rounds / live.length));
    // Every option meets the same luck, so they're compared fairly.
    const seeds = Array.from({ length: each }, () => Math.floor(rnd() * 2 ** 31));
    for (const x of live) {
      for (const s of seeds) {
        const c = copy(g, mulberry32(s));
        const rr = mulberry32(s ^ 0x5bd1e995);
        const end = g.time + horizon;
        const was = c.decision;
        apply(c, x.c);
        if (c.decision === was && !c.result) { step(c, rr); }
        for (let i = 0; i < 80 && !c.result && c.time < end; i++) step(c, rr);
        x.sum += outlook(c, side);
        x.n++;
      }
    }
    live.sort((a, b) => b.sum / b.n - a.sum / a.n);
    if (live.length > 2) live = live.slice(0, Math.ceil(live.length / 2));
  }
  const best = new Map();
  for (const x of all) { const k = kindOf(x.c); const v = x.sum / x.n; if (!best.has(k) || best.get(k) < v) best.set(k, v); }
  return { move: live[0].c, values: [...best].sort((a, b) => b[1] - a[1]) };
}
