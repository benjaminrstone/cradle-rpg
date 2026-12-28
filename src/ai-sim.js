// A fast copy of a fight for the computer opponent to think with. It runs the real rules from
// engine.js, so a rule change needs no change here: this file only skips the text (log lines,
// history, descriptions) and copies state quickly. Nothing here changes the engine.
//
//   viewFor(game, side)      the fight as that side may see it (see below), ready to think with
//   copyGame(sim)            an independent copy, about as cheap as a decision
//   legalChoices(game)       every kind of legal choice at this decision, as { key, amount, target }
//   applyChoice(game, c)     makes a choice, whatever kind of decision it is
//
// What a side may see is what the app shows a person: both fighters' stats, bars, stances,
// wind-ups, constructs and place in the queue, and the opponent's techniques once they have been
// used (every use on the same card counts as shown). While something is still hidden, the copy
// gives the opponent a plain ranged shot in its place, the way a person would guess that they
// can hit back. The dice are never shared: a copy rolls its own.
import { Game } from './engine.js';
import * as R from './rules.js';

const EPS = 1e-9;
const NO_HISTORY = { push() {} };
const NONE = [];
const NO_GATE = { warning: null, note: null };

export class SimGame extends Game {
  addLog() {}
  attackLines() { return ''; }
  attackNotes() { return NONE; }
  hitText() { return ''; }
  rangeText() { return ''; }
  areaLine() { return ''; }
  shapeText() { return ''; }
  rangeGate() { return NO_GATE; }
  areaGate() { return NO_GATE; }
  aimedAt() { return ''; }
  eventItem(e) { return { key: e.id }; }

  // Set `script` to decide the rolls instead of rolling them: a list of true (hits) and false,
  // taken in order; any past its end hit. `odds` then holds each roll's chance to hit.
  rollHit(att, defense, prof, shot) {
    const p = R.chanceAtLeast(defense - att.stats.precision - prof.toHit + shot.pen);
    if (!this.script) return { hit: this.rng() < p, text: '' };
    const i = this.odds.length;
    this.odds.push(p);
    return { hit: i < this.script.length ? this.script[i] : p > 0, text: '' };
  }
}

// What a choice can lead to: a list of { p, game }, one for each way the dice can fall. With
// more than `most` ways, that many are rolled instead.
export function outcomes(game, c, rng, most = 4) {
  const run = (script) => {
    const g = copyGame(game, rng);
    g.script = script;
    g.odds = [];
    applyChoice(g, c);
    return g;
  };
  const first = run([]);
  const n = first.odds.length;
  const done = (g, p) => { g.script = null; return { p, game: g }; };
  if (!n || first.odds.every((p) => p >= 1 || p <= 0)) return [done(first, 1)];
  if (2 ** n > most) {
    const out = [];
    for (let i = 0; i < most; i++) { const g = copyGame(game, rng); applyChoice(g, c); out.push({ p: 1 / most, game: g }); }
    return out;
  }
  const out = [];
  const walk = (g, script, p, from) => {
    // g played `script`, then hits. Branch on a miss at each later roll.
    let q = p;
    for (let i = from; i < g.odds.length; i++) {
      const hit = g.odds[i];
      if (hit < 1) {
        const miss = [...script, ...Array(i - script.length).fill(true), false];
        const pm = q * (1 - hit);
        if (hit <= 0) return void walk(run(miss), miss, q, i + 1);
        if (pm > 0) walk(run(miss), miss, pm, i + 1);
      }
      q *= hit;
    }
    out.push(done(g, q));
  };
  walk(first, [], 1, 0);
  return out;
}

// Fields that never change once made, so copies share them. Everything else is copied, so new
// state added to the engine is copied too. tests/ai.mjs checks that copies stay independent.
const SHARED = new Set(['stats', 'techniques', 'pathDef', 'weapon', 'traits', 'arena', 'profile', 'pulse', 'shape', 'steps', 'path', 'landed', 'recent']);
const DROPPED = new Set(['log', 'history', 'rng', 'script', 'odds']);

function copy(v) {
  if (Array.isArray(v)) {
    const n = v.length;
    if (!n) return [];
    const out = v.slice();
    for (let i = 0; i < n; i++) { const x = out[i]; if (x !== null && typeof x === 'object') out[i] = copy(x); }
    return out;
  }
  const out = { ...v };
  for (const k in out) {
    const x = out[k];
    if (x !== null && typeof x === 'object' && !SHARED.has(k)) out[k] = copy(x);
  }
  return out;
}

export function copyGame(game, rng = game.rng) {
  const g = Object.create(SimGame.prototype);
  for (const k in game) {
    if (DROPPED.has(k)) continue;
    const x = game[k];
    g[k] = x !== null && typeof x === 'object' && !SHARED.has(k) ? copy(x) : x;
  }
  g.rng = rng;
  g.log = NONE;
  g.history = NO_HISTORY;
  return g;
}

// What a fighter did with its last few turns, as anyone watching would remember: option keys,
// newest last. Read from the fight's history, which names each turn's action.
function recentKeys(game, who, most = 6) {
  const f = game.fighters[who];
  const names = new Map([['strikes', 'strike'], ['moves', 'move'], ['waits', 'wait']]);
  for (const t of game.techList(f)) names.set(t.label || t.name, t.id);
  const out = [];
  for (let i = (game.history.length || 0) - 1; i >= 0 && out.length < most; i--) {
    const h = game.history[i];
    if (h.kind !== 'turn' || h.who !== who) continue;
    const key = names.get(h.label.slice(f.name.length + 2));
    if (key) out.unshift(key);
  }
  return out;
}

// What an unseen technique is taken to be: a plain Striker shot (techniques.md, Templates).
const GUESS = { id: 'guess', name: 'Unknown technique', kind: 'attack', type: 'Striker', divisor: 4, toHit: 0, ranges: [0, 1, 2], bestRange: 1, guess: true };

export function viewFor(game, side, rng = Math.random, { reveal = false } = {}) {
  const g = copyGame(game, rng);
  // When something last hit home, so a player can tell that a fight has stalled.
  g.lastHit = 0;
  for (let i = game.log.length - 1; i >= 0; i--) if (game.log[i].cls === 'hit') { g.lastHit = game.log[i].time; break; }
  g.recent = recentKeys(game, 1 - side);
  if (reveal) return g;
  const o = g.fighters[1 - side];
  const all = g.techList(o);
  const cards = new Set(o.seen.map((id) => { const t = all.find((x) => x.id === id); return t && (t.card || t.id); }));
  const known = all.filter((t) => cards.has(t.card || t.id));
  o.techniques = known.length < all.length ? [...known, GUESS] : known;
  if (o.pathDef) o.pathDef = { ...o.pathDef, techniques: o.techniques };
  return g;
}

// ---------- choices ----------
const REACTIONS = ['take', 'dodge', 'block', 'dodgeBlock', 'dodgeBack', 'dodgeBackBlock', 'redirect'];

export function applyChoice(game, c) {
  const kind = game.prompt && game.prompt.kind;
  if (kind === 'reaction') game.react(c.key, c.amount || 0);
  else if (kind === 'opportunity') game.opportunity(c.key);
  else if (kind === 'turn') game.act(c.key, c.amount || 0, c.target || '');
}

// Is a choice one the engine would take right now? '' if so, else why not.
export function whyIllegal(game, c) {
  const p = game.prompt;
  if (!p || p.kind === 'over') return 'the fight is over';
  if (p.kind === 'opportunity') return c.key === 'strike' || c.key === 'let' ? '' : 'the choices are strike or let';
  if (p.kind === 'reaction') {
    if (!REACTIONS.includes(c.key)) return `"${c.key}" isn't a reaction`;
    const ro = game.reactionOptions();
    if (c.key === 'redirect' && !ro.redirect.available) return 'no redirect';
    if (c.key.startsWith('dodge') && !ro.dodge.available) return 'no dodge';
    if (c.key.startsWith('dodgeBack') && !ro.dodge.back) return 'no room to give ground';
    return '';
  }
  const f = game.current();
  if (!game.turnOptions(f).some((o) => o.key === c.key)) return `there's no option "${c.key}"`;
  const plan = game.plan(f, c.key, c.amount || 0, c.target || '');
  return plan.enabled ? '' : plan.reason;
}

const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

// Every legal choice. Madra amounts come in whole points; a Wait in steps of `waitStep` ticks.
// This is the full set, for a trained player or a random one; ai-moves.js narrows it to the
// ones worth thinking about.
export function legalChoices(game, { waitStep = 0.5 } = {}) {
  const p = game.prompt;
  if (!p || p.kind === 'over') return [];
  if (p.kind === 'opportunity') return [{ key: 'strike', amount: 0, target: '' }, { key: 'let', amount: 0, target: '' }];
  if (p.kind === 'reaction') {
    const ro = game.reactionOptions();
    const out = [{ key: 'take', amount: 0, target: '' }];
    const blocks = range(1, Math.floor(ro.block.maxBase));
    if (ro.dodge.available) out.push({ key: 'dodge', amount: 0, target: '' });
    for (const m of blocks) out.push({ key: 'block', amount: m, target: '' });
    if (ro.dodge.available && !(ro.dodge.step && ro.dodge.step.escapes)) for (const m of blocks) out.push({ key: 'dodgeBlock', amount: m, target: '' });
    if (ro.dodge.back) {
      out.push({ key: 'dodgeBack', amount: 0, target: '' });
      for (const m of blocks) out.push({ key: 'dodgeBackBlock', amount: m, target: '' });
    }
    if (ro.redirect.available) out.push({ key: 'redirect', amount: 0, target: '' });
    return out;
  }
  const f = game.current();
  const out = [];
  for (const o of game.turnOptions(f)) {
    const amounts = !o.slider ? [0]
      : o.key === 'wait' ? range(1, Math.round(o.slider.max / waitStep)).map((i) => i * waitStep).filter((t) => t >= o.slider.min - EPS)
      : range(o.slider.min, o.slider.max);
    const targets = o.point ? (o.point.line ? ['left', 'right'] : range(1, game.arena.segments).map(String)) : o.targets ? o.targets.map((t) => t.id) : [''];
    // Whether a place or a target works doesn't depend on the amount, except for areas' reach.
    for (const target of targets) {
      for (const amount of amounts) if (game.plan(f, o.key, amount, target).enabled) out.push({ key: o.key, amount, target });
    }
  }
  return out;
}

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

// A view as plain data, to hand to a worker, and back.
export function packView(view) {
  const { rng, log, history, script, odds, ...data } = view;
  return data;
}
export function unpackView(data, rng = Math.random) {
  const g = Object.assign(Object.create(SimGame.prototype), data);
  g.rng = rng;
  g.log = NONE;
  g.history = NO_HISTORY;
  return g;
}
