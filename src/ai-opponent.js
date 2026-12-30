// The opponent the game uses: the thinking player from ai-search.js with a level and a style.
//
//   createBot('opponent', { level: 'medium', style: 'auto' })
//
// Levels don't roll dice to decide whether to play badly. A weaker one makes the mistakes a
// newer player makes: it overlooks something winding up, thinks only a few ticks ahead,
// forgets that madra runs out, reacts by habit, and settles for a choice that looks about as
// good as the best one. Styles lean every level toward a way of fighting: what the fighter
// likes to do, how long it will hold back, what distance it wants. A lean only decides between
// choices that are close, so a style costs little strength and never looks silly.
//
// Styles name kinds of action, not techniques, so they fit any fighter, Path or build.
import { registerBot } from './ai-bots.js';
import { playouts } from './ai-search.js';
import { WEIGHTS, QUICK } from './ai-weights.js';
import { MEASURES } from './ai-eval.js';

//   budget    lines played out per decision       horizon   how many ticks ahead they run
//   overlook  chance of not noticing a wind-up    thrift    how much it minds spending madra
//   settle    how far below the best a choice can look and still be taken now and then
//   sure      choices it gave less thought than this share of the best one's aren't settled for;
//             at 0 a lucky-looking one it hardly thought about will do
//   opening   how much more it varies before anything has happened
//   habit     how strongly style decides (weaker players follow their habits)
//   recall    how much it expects you to do again what you have just been doing
export const LEVELS = {
  easy: { label: 'Easy', budget: 50, horizon: 4, overlook: 0.6, thrift: 0.2, settle: 0.09, sure: 0, opening: 0.025, habit: 2.5, width: 1, recall: 0 },
  medium: { label: 'Medium', budget: 80, horizon: 7, overlook: 0.25, thrift: 0.6, settle: 0.035, sure: 0, opening: 0.025, habit: 1.6, width: 2, recall: 0.4 },
  hard: { label: 'Hard', budget: 500, horizon: 12, overlook: 0, thrift: 1, settle: 0.006, sure: 0.5, opening: 0.015, habit: 0.7, width: 2, recall: 0.6 },
};

// Leans are in chances to win: 0.02 means "as good as a choice that looks 2% better".
//   strike shot area ruler stance build seal leap   kinds of action (build: walls, stars, rings)
//   big       spending a lot in one go
//   take dodge block redirect   answers to an attack
//   punish    hitting while something is winding up on the other side
//   patience  how cheap holding back is (1 is usual; 0.3 waits happily, 3 can't stand it)
//   near      the distance it wants, in segments, and how much it minds each segment off it
//   nerve     above 0 likes a gamble, below 0 likes a sure thing
export const STYLES = {
  balanced: { label: 'Balanced', about: 'No particular habits.' },
  presser: { label: 'Presser', about: 'Always coming forward. Strikes, doesn’t wait, would rather hit back than defend.',
    strike: 0.03, stance: 0.01, shot: 0.005, take: 0.02, block: -0.015, near: [0, 0.012], patience: 3, nerve: 0.1 },
  builder: { label: 'Builder', about: 'Plays for one big technique and takes a few hits to land it.',
    ruler: 0.025, big: 0.015, stance: 0.01, take: 0.015, strike: -0.01, patience: 1.2, nerve: 0.15 },
  counter: { label: 'Counterpuncher', about: 'Keeps a little distance, lets you start, and hits while you are winding up.',
    punish: 0.035, dodge: 0.008, redirect: 0.03, stance: 0.01, strike: -0.005, near: [2, 0.006], patience: 0.6 },
  wall: { label: 'Wall', about: 'Hard to move. Builds a shield, blocks, and walks you down.',
    build: 0.02, stance: 0.02, block: 0.02, dodge: -0.02, strike: 0.01, near: [0, 0.006], patience: 0.8, nerve: -0.15 },
  zoner: { label: 'Zoner', about: 'Fights from range, fills the ground you want, and won’t let you build.',
    ruler: 0.02, shot: 0.02, area: 0.01, punish: 0.03, strike: -0.005, near: [2, 0.008], patience: 1 },
  gambler: { label: 'Gambler', about: 'Goes for the big hit whenever there is a chance of it.',
    big: 0.035, shot: 0.01, ruler: 0.01, take: 0.025, block: -0.02, patience: 2, nerve: 0.4 },
  turtle: { label: 'Turtle', about: 'Gives ground, blocks everything and waits for you to run dry.',
    block: 0.025, build: 0.025, stance: 0.015, big: -0.01, near: [3, 0.007], patience: 0.35, nerve: -0.15 },
};

const NAMED = { lindon: 'builder', yerin: 'presser', eithan: 'counter', ziel: 'wall', kral: 'zoner' };

// Plans for matchups where a fighter's own style regularly loses and something else doesn't.
// They sit on top of the style. `often` is how readily it sees itself doing a thing later on,
// times the usual, which matters most: a plan it doesn't expect to follow up never looks good.
//   attacks shots walls rings anchors   techniques of that kind (shots: attacks that aren't
//   Ruler techniques)     toward away   moving that way
const rush = { near: [0, 0.03], strike: 0.05, patience: 3 };
export const PLANS = {
  // Up close and striking, techniques half as often, so there is madra left to block with.
  close: { style: rush, often: { strike: 5, close: 5, closeFar: 3, attacks: 0.5 },
    lean: { attacks: -0.015, toward: 0.03, away: -0.05 } },
  // The same for someone whose shield and stance do nothing against this opponent.
  swarm: { style: rush, often: { strike: 5, close: 5, closeFar: 3, walls: 0, anchors: 0, rings: 4 },
    lean: { walls: -0.08, anchors: -0.08, rings: 0.05, toward: 0.03, away: -0.05 } },
  // Its own style, with the madra kept for its Ruler techniques.
  rulers: { style: {}, often: { shots: 0 }, lean: { shots: -0.08, toward: 0, away: 0 } },
};
const AGAINST = {
  lindon: { eithan: 'close', ziel: 'close' }, kral: { eithan: 'close', ziel: 'rulers' }, yerin: { ziel: 'close' }, ziel: { eithan: 'swarm' },
};
export const planFor = (f, o) => PLANS[(AGAINST[f.id] || {})[o.id]] || null;

const planKind = (t) => (!t ? null : t.dr ? 'anchors' : { attack: 'attacks', forge: 'attacks', command: 'attacks', construct: 'walls', ring: 'rings' }[t.kind] || null);

const byKind = (t, table) => (t && t.kind === 'attack' && !t.ruler ? table.shots : undefined) ?? table[planKind(t)];

function planHabits(plan, techniques) {
  const own = { ...QUICK, tech: {} };
  for (const k of Object.keys(QUICK)) if (plan.often[k] !== undefined) own[k] = QUICK[k] * plan.often[k];
  for (const t of techniques) { const x = byKind(t, plan.often); if (x !== undefined) own.tech[t.id] = x; }
  return own;
}

function planLeaning(game, me, c, lean) {
  if (game.prompt.kind !== 'turn') return 0;
  const v = byKind(game.tech(me, c.key), lean) || 0;
  const way = c.key === 'move' ? c.target : (/>(left|right)$/.exec(c.target || '') || [])[1];
  if (!way) return v;
  const o = game.opponent(me);
  const off = Math.abs(me.seg + (way === 'left' ? -1 : 1) - o.seg) - Math.abs(me.seg - o.seg);
  if (off > 0) return v + lean.away;
  return c.key === 'move' && off < 0 ? v + lean.toward : v;
}

// A fighter's own style: a named fighter's, or the one its techniques suggest.
export function styleFor(f, techniques) {
  if (f.style && STYLES[f.style]) return f.style;
  if (NAMED[f.id]) return NAMED[f.id];
  const has = (test) => techniques.some(test);
  if (has((t) => t.redirect || t.kind === 'pulse')) return 'counter';
  if (has((t) => t.zone) || has((t) => t.area && (t.aim === 'set' || t.shape === 'line'))) return 'zoner';
  if (has((t) => t.kind === 'construct' || t.dr)) return 'wall';
  if (has((t) => t.ruler)) return 'builder';
  if (has((t) => t.strike || t.bladeHits || t.speedMult || t.buildUp)) return 'presser';
  return 'balanced';
}

function kindOf(game, f, c) {
  if (c.key === 'strike') return 'strike';
  const t = game.tech(f, c.key);
  if (!t) return null;
  if (t.kind === 'attack') return t.ruler ? 'ruler' : t.strike ? 'strike' : t.area ? 'area' : 'shot';
  return { stance: 'stance', construct: 'build', forge: 'build', ring: 'build', command: 'shot', disrupt: 'seal', pulse: 'seal', launch: 'leap' }[t.kind] || null;
}

const LATE = 0.006;

// How much a style likes a choice, before looking at where it leads.
function leaning(game, me, c, s) {
  const kind = game.prompt.kind;
  if (kind === 'reaction') {
    // Answering everything means never acting: the further off its next turn is, the more it
    // would rather take the hit and keep that turn.
    const late = Math.max(0, me.nextTurn - game.time - 1);
    const delay = late ? game.reactionOutcome(c.key, c.amount).delay : 0;
    return (c.key === 'dodgeBlock' ? ((s.dodge || 0) + (s.block || 0)) / 2 : s[c.key] || 0) - LATE * Math.min(3, delay) * Math.min(4, late);
  }
  if (kind === 'opportunity') return c.key === 'strike' ? (s.strike || 0) + (s.punish || 0) / 2 : 0;
  const o = game.opponent(me);
  const k = kindOf(game, me, c);
  let v = (k && s[k]) || 0;
  const t = game.tech(me, c.key);
  if (t && c.amount && t.kind !== 'command') v += (s.big || 0) * (2 * (c.amount * (t.costMult || 1)) / (me.stats.cap * (t.ruler ? 2 : 1)) - 1);
  // One slow technique at a time: a second on top is only a habit, not a plan.
  if (k === 'ruler' && me.windups.some((w) => !w.project && w.end - game.time > 1)) v = Math.min(0, v) - 0.02;
  if (s.punish && (k === 'strike' || k === 'shot' || k === 'area' || k === 'seal') && o.windups.some((w) => w.madra >= 5)) v += s.punish;
  if (s.near && c.key === 'move') {
    const to = me.seg + (c.target === 'left' ? -1 : 1);
    const off = (x) => Math.abs(Math.abs(x - o.seg) - s.near[0]);
    v += s.near[1] * (off(me.seg) - off(to)) * 2;
  }
  return v;
}

// The same thing is overlooked, or not, for as long as it winds up.
function noticed(e, chance) {
  let h = Math.imul((e.id + 17) ^ Math.round(e.time * 97), 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296 >= chance;
}

function overlook(view, side, chance) {
  const o = view.fighters[1 - side];
  const missed = new Set(o.windups.filter((w) => !w.project && !noticed({ id: w.eventId, time: w.start }, chance) && w.end - view.time > 0.6).flatMap((w) => w.eventIds || [w.eventId]));
  if (!missed.size) return;
  o.windups = o.windups.filter((w) => !missed.has(w.eventId));
  view.events = view.events.filter((e) => !missed.has(e.id));
}

function opponent({ level = 'hard', style = 'auto', budget = null, after = null, ...more } = {}) {
  const L = { ...(LEVELS[level] || LEVELS.hard), ...more };
  const spending = new Set(['madra', 'madraLow', 'upkeep', 'gassed']);
  const weights = WEIGHTS.map((w, i) => (spending.has(MEASURES[i]) ? w * L.thrift : w));
  return {
    choose(view, { rng, ms, sims }) {
      const side = view.prompt.fighter;
      const me = view.fighters[side];
      const name = style === 'auto' ? styleFor(me, view.techList(me)) : style;
      const plan = style === 'auto' ? planFor(me, view.opponent(me)) : null;
      const s = { ...(STYLES[name] || STYLES.balanced), ...(plan && plan.style) };
      if (L.overlook) overlook(view, side, L.overlook);
      const think = playouts({
        width: L.width, horizon: L.horizon, budget: budget || L.budget, weights, recall: L.recall, after,
        own: plan && planHabits(plan, view.techList(me)),
        patience: s.patience ?? 1, nerve: s.nerve || 0,
        lean: (c) => (view.prompt.kind === 'reaction' ? Math.min(1, L.habit) : L.habit) * leaning(view, me, c, s) + (plan ? planLeaning(view, me, c, plan.lean) : 0),
      });
      const out = think.choose(view, { rng, ms, sims });
      let pick = out;
      // Openings vary: before anything has happened, more choices are about as good.
      const settle = L.settle + (view.time < 1.5 ? L.opening : 0);
      if (settle && out.why.length > 1) {
        const most = Math.max(...out.why.map((x) => x.n));
        const sure = out.why.filter((x) => x.n >= most * L.sure);
        const top = sure[0].value;
        const close = sure.filter((x) => x.value > top - settle);
        pick = close[Math.floor(rng() * close.length)];
      }
      return { key: pick.key, amount: pick.amount, target: pick.target, why: out.why, style: name };
    },
  };
}

registerBot('opponent', opponent);
