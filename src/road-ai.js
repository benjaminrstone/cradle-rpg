// The road's stand-in opponent: plays a side by itself in the browser, with no server and no
// Claude. It tries each sensible choice in many short simulated futures and keeps the one that
// comes out best, seeing only what that side has been shown (viewFor in ai-sim.js).
//
// Adapted from the measuring player in tools/bot.mjs. What this adds is that it understands a
// project (engine.js, openWith): finishing one is worth a lot, so its owner guards it and the
// opponent goes after it. Swap it for the opponent task's thinking bot once that knows projects.
import * as A from './arena.js';
import * as R from './rules.js';
import { copyGame, viewFor, applyChoice, mulberry32 } from './ai-sim.js';
import { goodMoves } from './ai-moves.js';
import { roadEnds } from './road-fights.js';

const TICK = 3.5;   // what a tick is worth, in health
const MADRA = 0.7;  // and a point of madra
const c = (key, amount = 0, target = '') => ({ key, amount, target });
const project = (f) => f.windups.find((w) => w.project);

// What finishing a project is worth: the share it adds to its owner's standing. An almost
// finished one is worth nearly as much.
const PROJECT = 0.9;
function projectWorth(g, f, weight) {
  if (f.grew) return 1 + PROJECT * weight;
  const w = project(f);
  const p = w ? w.project : f.paused;
  if (!p) return 1;
  const done = (p.step - 1 + (w ? (g.time - w.start) / (w.end - w.start) : 0)) / p.steps;
  return 1 + PROJECT * weight * (w ? 0.35 + 0.55 * done : 0.05 + 0.35 * done);
}

// ---------- the rule of thumb both sides follow in a simulated future ----------
function quickReaction(g, rnd, weight) {
  const def = g.fighters[g.prompt.fighter];
  const ro = g.reactionOptions();
  if (ro.construct) return c('take');
  const held = def.windups.reduce((s, w) => s + (g.isPlainStrike(w) ? 0 : w.project ? 25 * weight : w.madra), 0);
  const raised = g.activeStances(def).reduce((s, d) => s + d.raiseCost, 0);
  const scarce = 1 + Math.max(0, 0.5 - def.madra / def.stats.pool);
  const score = (choice, b) => {
    const o = g.reactionOutcome(choice, b);
    if (o.pulse) return o.pulse.targets.reduce((s, x) => s + x.cost, 0) + o.madraCost * MADRA + o.delay * TICK;
    const track = o.track === 'spirit' ? def.spirit : def.health;
    const scale = o.track === 'spirit' ? def.stats.health / def.stats.spirit : 1;
    const lose = (o.interrupts ? held * 1.2 + 1 : 0) + (o.breaksStances ? raised + 2 : 0);
    return o.chance * (o.total * scale + lose + (o.total >= track ? 200 : 0)) + o.madraCost * MADRA * scarce + o.delay * TICK;
  };
  const tries = [c('take')];
  if (ro.dodge.available) tries.push(c('dodge'));
  if (ro.redirect.available) tries.push(c('redirect'));
  const max = ro.block.maxBase;
  if (max >= 1) {
    const full = Math.min(max, ro.block.zeroAt ?? max);
    const sizes = new Set([full, Math.ceil(full / 2)]);
    if (held && ro.block && !g.prompt.attack.profile.effect) for (let b = 1; b < full; b++) if (!g.reactionOutcome('block', b).interrupts) { sizes.add(b); break; }
    for (const b of sizes) { tries.push(c('block', b)); if (ro.dodge.available) tries.push(c('dodgeBlock', b)); }
  }
  let best = null;
  for (const t of tries) {
    const s = score(t.key, t.amount) + rnd() * 5;
    if (!best || s < best.s) best = { s, t };
  }
  return best.t;
}

function quickTurn(g, rnd) {
  const f = g.current();
  const o = g.opponent(f);
  const d = A.dist(f.seg, g.pos(o));
  const list = [];
  const add = (w, key, amount = 0, target = '') => { if (w > 0) list.push([w, c(key, amount, target)]); };
  const rich = f.madra / f.stats.pool;
  const threatened = o.windups.some((w) => w.madra >= 8);
  add(d <= 1 ? 3 : 0.4, 'strike');
  const hunting = !!project(o);
  if (d >= 1) add(d >= 2 ? (hunting && d > 2 ? 3 : 1.2) : 0.2, 'move', 0, 'toward');
  add(0.25, 'move', 0, d === 0 ? (rnd() < 0.5 ? 'left' : 'right') : 'away');
  // Standing in a cloud that is about to form: get out.
  const caught = o.windups.some((w) => { const p = g.windupProfile(w); return p && p.shape && g.inArea(g.areaShape(o, p, w.end), f.seg).inside; });
  if (caught || g.zoneAt(o, f.seg).length) { add(1.5, 'move', 0, 'left'); add(1.5, 'move', 0, 'right'); }
  add(0.05, 'wait', 1);
  if (f.paused && f.madra >= (f.paused.madra || 0)) add(4, 'resume');
  for (const t of g.techList(f)) {
    const max = g.maxMadra(f, t);
    const size = () => (rnd() < 0.5 ? max : Math.max(1, Math.min(max, 6 + Math.floor(rnd() * 6))));
    if (t.kind === 'attack') {
      if (max < 4) continue;
      const m = size();
      if (!t.area) add(threatened ? 4 : 3, t.id, m);
      else if (t.shape === 'line') add(d <= 3 ? 3 : 0.5, t.id, m, 'them');
      else if (t.aim === 'set') add(d <= 2 && !g.zoneAt(f, o.seg).length && !f.windups.length ? 1.5 : 0, t.id, m, 'them');
      else add(d <= g.areaSpread(t, m) && !f.windups.some((w) => !w.project) ? 2 : 0, t.id, m);
    } else if (t.kind === 'stance') {
      if (f.stances[t.id]) { if (rich < 0.15) add(0.5, `drop:${t.id}`); continue; }
      if ((f.lockedUntil[t.id] || 0) <= g.time && f.madra >= t.raiseCost + 10) add(1, t.id);
    } else if (t.kind === 'forge' || t.kind === 'construct') { if (max >= 4) add(1.2, t.id, size()); }
    else if (t.kind === 'command') { const n = g.stars(f).length; if (n) add(n * 1.2, t.id, n); }
    else if (t.kind === 'launch') { if (f.madra >= t.fixedCost && d >= 2) add(1, t.id, 0, 'toward'); }
    else if (t.kind === 'ring' || t.kind === 'disrupt') { if (f.madra >= t.fixedCost) add(1, t.id); }
    else if (t.kind === 'pulse') { if (max >= 6 && d === 0) add(g.pulseTargets(o, max, t.ranges).length ? 1.5 : 0, t.id, max); }
  }
  let r = rnd() * list.reduce((s, x) => s + x[0], 0);
  for (const [w, choice] of list) { r -= w; if (r <= 0) return choice; }
  return c('strike');
}

function step(g, rnd, weights) {
  const k = g.prompt.kind;
  if (k === 'turn') {
    const f = g.current();
    const before = g.decision;
    applyChoice(g, quickTurn(g, rnd));
    // An action that wasn't possible, or a free one, leaves the turn open: do something simple.
    if (!g.result && g.decision === before && g.prompt && g.prompt.fighter === f.index) g.act('strike');
  } else if (k === 'reaction') applyChoice(g, quickReaction(g, rnd, weights[g.prompt.fighter]));
  else if (k === 'opportunity') g.opportunity(rnd() < 0.7 ? 'strike' : 'let');
}

// STOCK: what madra in hand is worth beside health. BEHIND: what each tick until your next turn
// costs. Blocking everything looks free without it, until you notice you never act.
const STOCK = 0.6;
const BEHIND = 0.03;
const AFAR = 0.05; // and each segment past the first, to someone who has a project to break

// How a position looks for a fighter, 0 to 1.
function outlook(g, side, weight) {
  if (g.result) return g.result.draw ? 0.45 : g.result.winner === side ? 1 : 0;
  const worth = (f) => {
    const life = Math.min(f.health / 100, f.spirit / 50);
    const stock = f.madra + f.constructs.reduce((s, x) => s + (x.kind === 'barrier' ? x.hp / 2 : x.madra || 0), 0)
      + f.windups.reduce((s, w) => s + (w.project ? 0 : w.madra), 0);
    return Math.max(0.01, 0.8 * life + 0.2 * (f.health / 100) + (STOCK * stock) / 100 - BEHIND * Math.min(4, Math.max(0, f.nextTurn - g.time))) * projectWorth(g, f, weight);
  };
  // Someone after a project has to stay near enough to threaten it.
  const near = (f, o) => (project(o) || o.paused ? 1 - AFAR * Math.max(0, A.dist(f.seg, g.pos(o)) - 1) : 1);
  const [me, foe] = [g.fighters[side], g.fighters[1 - side]];
  const a = (worth(me) * near(me, foe)) ** 2;
  const b = (worth(foe) * near(foe, me)) ** 2;
  return 0.04 + (0.92 * a) / (a + b); // never as good as having won
}

// Leaves out what isn't worth thinking about, such as shots that can't do anything: hardly any chance to hit where they'd be when it
// lands, or no damage left after reduction.
// Clouds too: no second one where the first still catches them, and none that takes
// more than CLOUD_WAIT ticks lands on nobody.
const CLOUD_WAIT = 10;
function worthTrying(g, x) {
  if (g.prompt.kind === 'reaction') {
    // Every dodge and block puts off your next turn, so answering each plain strike means never
    // acting again. Answer one, then act.
    const d = g.fighters[g.prompt.fighter];
    const prof = g.prompt.attack.profile;
    return x.key === 'take' || prof.madra || prof.dtype !== 'physical' || d.nextTurn - g.time < 1;
  }
  if (g.prompt.kind !== 'turn') return true;
  const f = g.current();
  // With a project building across from you, time is on its owner's side: close in, then attack.
  // No long waits, and no wandering except out of an area about to land.
  if ((x.key === 'wait' || x.key === 'move') && project(g.opponent(f)) && f.madra >= 10) {
    const o = g.opponent(f);
    const near = A.dist(f.seg, g.pos(o)) <= 1;
    const danger = g.zoneAt(o, f.seg).length || o.windups.some((w) => { const p = g.windupProfile(w); return p && p.shape && g.inArea(g.areaShape(o, p, w.end), f.seg).inside; });
    if (near && !danger) return false;
    if (x.key === 'wait' && x.amount > 1) return false;
    if (!danger && x.key === 'move' && Math.sign(g.pos(o) - f.seg) !== (x.target === 'left' ? -1 : 1)) return false;
  }
  const t = g.tech(f, x.key);
  if (t && t.zone) {
    const at = g.pos(g.opponent(f));
    const covers = (w) => { const p = g.windupProfile(w); return p && p.zone && g.inArea(g.areaShape(f, p, w.end), at).inside; };
    if (g.scaledWindup(f, t, x.amount) > CLOUD_WAIT || f.windups.some(covers)) return false;
    // Nor one that lands once the project is finished.
    const w = project(g.opponent(f));
    if (w && g.time + g.scaledWindup(f, t, x.amount) >= w.end + (w.project.steps - w.project.step) * w.project.ticks) return false;
    const up = g.zoneAt(f, at);
    return !up.length || up.every((z) => z.until - g.time < g.scaledWindup(f, t, x.amount));
  }
  if (!t || t.kind !== 'attack' || t.area || x.target) return true;
  const o = g.opponent(f);
  const prof = g.attackProfile(f, x.key, x.amount);
  const need = g.defense(f, o, false) - f.stats.precision - prof.toHit + g.shot(f, o, prof, null, g.time + g.scaledWindup(f, t, x.amount)).pen;
  return R.chanceAtLeast(need) > 0.1 && g.hitResult(f, o, prof).dmg >= 3;
}

// The quickest cloud that still breaks a project, wherever it can be set: goodMoves only knows
// what a technique breaks when it lands once.
function leastClouds(g) {
  if (g.prompt.kind !== 'turn') return [];
  const f = g.current();
  const o = g.opponent(f);
  const t = g.techList(f).find((x) => x.zone);
  if (!t || !project(o)) return [];
  for (let m = t.minMadra || 1; m <= g.maxMadra(f, t); m++) {
    const p = g.attackProfile(f, t.id, m);
    const pulses = Math.floor(t.zone.duration / t.zone.every) + 1;
    if (!g.hitResult(f, o, { ...p, zone: undefined, damage: (p.damage * R.ZONE_TOTAL) / pulses }).interrupts) continue;
    return [-2, -1, 0, 1, 2].map((d) => c(t.id, m, A.segText(g.pos(o) + d))).filter((x) => g.plan(f, x.key, x.amount, x.target).enabled);
  }
  return [];
}

// A view with every project taken out: how someone would play who hadn't noticed it.
function forget(g) {
  g.events = g.events.filter((e) => e.action.kind !== 'project');
  for (const f of g.fighters) { f.windups = f.windups.filter((w) => !w.project); f.paused = null; }
}

// budget: simulated futures per decision. horizon: how many ticks each looks ahead.
// weight: how much this side cares about a project, its own or the opponent's (1 = a lot,
// 0 = only for what it does to the fight). blind: plays as if it weren't there.
export function think(game, side, rnd = Math.random, { budget = 240, horizon = 12, weight = 1, blind = false } = {}) {
  const view = viewFor(game, side, rnd);
  if (blind) forget(view);
  let live = [...goodMoves(view, 2), ...leastClouds(view)].filter((x, i, all) => worthTrying(view, x) || all.length === 1).map((x) => ({ x, n: 0, sum: 0 }));
  if (!live.length) live = [{ x: c('wait', 1), n: 0, sum: 0 }];
  if (live.length === 1) return { choice: live[0].x, values: live };
  const weights = [1, 1];
  weights[side] = weight;
  const rounds = Math.max(1, Math.ceil(Math.log2(live.length)));
  const all = live;
  for (let r = 0; r < rounds; r++) {
    const each = Math.max(3, Math.floor(budget / rounds / live.length));
    // Every option meets the same luck, so they're compared fairly.
    const seeds = Array.from({ length: each }, () => Math.floor(rnd() * 2 ** 31));
    for (const m of live) {
      for (const s of seeds) {
        const g = copyGame(view, mulberry32(s));
        const rr = mulberry32(s ^ 0x5bd1e995);
        const end = g.time + horizon;
        applyChoice(g, m.x);
        for (let i = 0; i < 80 && !roadEnds(g) && !g.result && g.time < end; i++) step(g, rr, weights);
        m.sum += outlook(g, side, weight);
        m.n++;
      }
    }
    live.sort((a, b) => b.sum / b.n - a.sum / a.n);
    if (live.length > 2) live = live.slice(0, Math.ceil(live.length / 2));
  }
  return { choice: live[0].x, values: all.map((m) => ({ choice: m.x, value: m.sum / m.n })).sort((a, b) => b.value - a.value) };
}
