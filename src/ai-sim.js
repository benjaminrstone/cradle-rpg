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

  // Set `script` to decide rolls instead of rolling them: a list of true/false, one per roll,
  // taken in order. `rolls` counts the rolls a choice needed, `odds` holds each one's chance.
  rollHit(att, defense, prof, shot) {
    const need = defense - att.stats.precision - prof.toHit + shot.pen;
    const p = R.chanceAtLeast(need);
    if (this.odds) this.odds.push(p);
    const hit = this.script && this.script.length ? this.script.shift() : this.rng() < p;
    return { hit, text: '' };
  }
}

// Fields that never change once made, so copies share them. Everything else is copied, so new
// state added to the engine is copied too. tests/ai.mjs checks that copies stay independent.
const SHARED = new Set(['stats', 'techniques', 'pathDef', 'weapon', 'traits', 'arena', 'profile', 'pulse', 'shape', 'steps', 'path', 'landed']);
const DROPPED = new Set(['log', 'history', 'rng', 'script', 'odds']);

function copy(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = copy(v[i]);
    return out;
  }
  const out = {};
  for (const k in v) out[k] = SHARED.has(k) ? v[k] : copy(v[k]);
  return out;
}

export function copyGame(game, rng = game.rng) {
  const g = Object.create(SimGame.prototype);
  for (const k of Object.keys(game)) if (!DROPPED.has(k)) g[k] = SHARED.has(k) ? game[k] : copy(game[k]);
  g.rng = rng;
  g.log = NONE;
  g.history = NO_HISTORY;
  return g;
}

// What an unseen technique is taken to be: a plain Striker shot (techniques.md, Templates).
const GUESS = { id: 'guess', name: 'Unknown technique', kind: 'attack', type: 'Striker', divisor: 4, toHit: 0, ranges: [0, 1, 2], bestRange: 1, guess: true };

export function viewFor(game, side, rng = Math.random, { reveal = false } = {}) {
  const g = copyGame(game, rng);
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
const REACTIONS = ['take', 'dodge', 'block', 'dodgeBlock', 'redirect'];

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
