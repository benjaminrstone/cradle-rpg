// Sparring partners: opponents that lost out to the one the game uses, kept to measure it by.
//   brawler   walks in and strikes
//   shooter   keeps firing its biggest shot
//   masher    strikes every single turn, and steps in when it can't reach
//   rusher    puts up a stance that makes it faster or stronger, closes in and strikes every turn
//   stepper   shoots from range and steps out of areas just before they land
//   search    looks a few decisions deep for both sides, averaging over the dice (expectimax)
//   tree      thousands of short lines, more of them on the choices that do well (Monte Carlo tree search)
//   playout   the mechanics tools' search player (tools/bot.mjs)
import { copyGame, applyChoice } from '../src/ai-sim.js';
import { goodMoves } from '../src/ai-moves.js';
import { evaluate } from '../src/ai-eval.js';
import { quickMove } from '../src/ai-quick.js';
import { WEIGHTS } from '../src/ai-weights.js';
import { registerBot } from '../src/ai-bots.js';
import { expand } from '../src/ai-search.js';
import { think as thinkPlayout } from './bot.mjs';

const now = () => performance.now();
const pick = (list, rng) => list[Math.floor(rng() * list.length)];

// ---------- one plan, whatever happens ----------
// A reaction anyone would work out from the numbers on the panel: what each choice is expected
// to cost, with madra and time priced in health.
function plainReaction(view, { madraPrice = 0.45, timePrice = 2.5 } = {}) {
  const def = view.fighters[view.prompt.fighter];
  const cost = (c) => {
    const r = view.reactionOutcome(c.key, c.amount);
    let x = r.madraCost * madraPrice + r.delay * timePrice;
    if (c.key === 'redirect') return x - 10;
    if (r.pulse) return x + r.pulse.targets.reduce((s, t) => s + t.cost, 0) * madraPrice * 1.5;
    if (view.prompt.attack.profile.effect === 'disrupt') return x + r.chance * (def.windups.reduce((s, w) => s + w.madra, 0) + view.activeStances(def).length * 6) * madraPrice * 1.5;
    if (r.track === 'construct') return x + r.chance * r.total * 0.4;
    const left = def[r.track];
    x += r.chance * r.total * (r.track === 'spirit' ? 1.6 : 1);
    if (r.total >= left) x += r.chance * 200;
    if (r.interrupts) x += r.chance * def.windups.reduce((s, w) => s + w.madra, 0) * 0.6;
    if (r.breaksStances) x += r.chance * 6;
    return x;
  };
  return goodMoves(view, 2).map((c) => [cost(c), c]).sort((a, b) => a[0] - b[0])[0][1];
}

// Stance up, close in, strike every turn. A person found this beats a computer that expects a
// rush to ease off.
registerBot('rusher', () => ({
  choose(view) {
    const p = view.prompt;
    if (p.kind === 'opportunity') return { key: 'strike', amount: 0, target: '' };
    if (p.kind === 'reaction') return plainReaction(view, { timePrice: 6 });
    const f = view.current();
    const at = view.pos(view.opponent(f));
    const moves = goodMoves(view, 1);
    const up = moves.find((c) => { const t = view.tech(f, c.key); return t && t.kind === 'stance' && (t.physBonus || t.speedMult || t.buildUp); });
    if (up && f.madra > 25) return up;
    const way = at < f.seg ? 'left' : 'right';
    return (Math.abs(f.seg - at) <= 1 && moves.find((c) => c.key === 'strike' && !c.target)) || moves.find((c) => c.key === 'move' && c.target === way) || { key: 'wait', amount: 1, target: '' };
  },
}));

// One plan, played without looking at the opponent much. `near`: walk in and strike.
// Otherwise: keep to range and shoot the biggest shot.
function scripted({ near }) {
  return {
    choose(view, { rng }) {
      const p = view.prompt;
      if (p.kind === 'opportunity') return { key: 'strike', amount: 0, target: '' };
      if (p.kind === 'reaction') return plainReaction(view);
      const f = view.current();
      const o = view.opponent(f);
      const moves = goodMoves(view, 2);
      const kindOf = (c) => (view.tech(f, c.key) || {}).kind;
      const gap = view.gap();
      const stance = moves.find((c) => kindOf(c) === 'stance' && !c.key.startsWith('drop:'));
      if (stance && f.madra > f.stats.pool * 0.5 && rng() < 0.3) return stance;
      const shots = moves.filter((c) => kindOf(c) === 'attack' && !c.target).sort((a, b) => b.amount - a.amount);
      const strike = moves.find((c) => c.key === 'strike' && !c.target);
      if (near) {
        if (strike) return shots.length && rng() < 0.25 ? shots[0] : strike;
        const way = String(Math.sign(o.seg - f.seg));
        const step = moves.find((c) => c.key === 'move' && c.target === (way === '-1' ? 'left' : 'right'));
        if (step && gap > 1) return step;
      } else {
        const drop = moves.find((c) => kindOf(c) === 'command');
        if (drop && view.stars(f).length >= 2) return drop;
        if (shots.length) return shots[0];
        const other = moves.filter((c) => ['forge', 'construct', 'ring', 'disrupt'].includes(kindOf(c)));
        if (other.length && rng() < 0.4) return pick(other, rng);
        if (strike) return strike;
      }
      const step = moves.find((c) => c.key === 'move' && c.target === (o.seg < f.seg ? 'left' : 'right'));
      return step || pick(moves, rng);
    },
  };
}

// ---------- expectimax ----------
// Lines run to the same moment on the clock, not the same number of decisions, so a Wait
// can't look good by using up the look-ahead. Each decision also counts for `ply` ticks, to
// keep flurries of reactions in bounds. `beam` is how many choices are followed at each later
// decision; the look-ahead deepens a step at a time until the work or the time runs out.
function search({ width = 2, beam = 4, horizon = 14, ply = 0.5, step = 1, weights = WEIGHTS, think } = {}) {
  return {
    choose(view, { rng, sims, ms }) {
      if (think) { sims = think; ms = null; }
      const side = view.prompt.fighter;
      const deadline = ms ? now() + ms : Infinity;
      const limit = sims || (ms ? Infinity : 1500);
      let nodes = 0;
      const stop = {};
      const look = (g, until, plies, seen) => {
        if (g.result || g.time + plies * ply >= until) return seen;
        const list = expand(g, side, rng, 1, weights, 2);
        nodes += list.length;
        if (nodes > limit || now() > deadline) throw stop;
        const sign = g.prompt.fighter === side ? 1 : -1;
        list.sort((a, b) => sign * (b.value - a.value));
        let top = -Infinity;
        for (const x of list.slice(0, beam)) {
          let v = x.extra;
          for (const o of x.outs) v += o.p * look(o.game, until, plies + 1, o.value);
          if (sign * v > top) top = sign * v;
        }
        return sign * top;
      };
      let list = expand(view, side, rng, width, weights, 4);
      nodes += list.length;
      list.sort((a, b) => b.value - a.value);
      let reached = 0;
      if (list.length > 1) {
        try {
          for (let d = step; d <= horizon; d += step) {
            const next = [];
            for (const x of list) {
              let v = x.extra;
              for (const o of x.outs) v += o.p * look(o.game, view.time + d, 1, o.value);
              next.push({ ...x, value: v });
            }
            list = next.sort((a, b) => b.value - a.value);
            // Later steps only follow choices still in the running.
            if (d >= 2 * step) list = list.filter((x, i) => i < beam + 2 || list[0].value - x.value < 0.02);
            reached = d;
          }
        } catch (e) { if (e !== stop) throw e; }
      }
      return { ...list[0].c, why: list.map((x) => ({ ...x.c, value: x.value })), depth: reached, nodes };
    },
  };
}

// ---------- tree search ----------
function tree({ width = 2, explore = 0.15, weights = WEIGHTS, plies = 10, roll = 0, blend = 1, temper = 25, think } = {}) {
  const makeNode = (g) => ({ g, kids: null, n: 0 });
  return {
    choose(view, { rng, sims, ms }) {
      if (think) { sims = think; ms = null; }
      const side = view.prompt.fighter;
      const deadline = ms ? now() + ms : Infinity;
      const limit = sims || (ms ? Infinity : 1500);
      const root = makeNode(view);
      let nodes = 0;
      // Play a line on for `roll` ticks with the quick player and judge where it ends up.
      const playOn = (from) => {
        const g = copyGame(from, rng);
        const until = g.time + roll;
        for (let i = 0; i < 40 && !g.result && g.time < until; i++) applyChoice(g, quickMove(g, rng));
        nodes += 5;
        return evaluate(g, side, weights);
      };
      const open = (node, w) => {
        const sign = node.g.prompt.fighter === side ? 1 : -1;
        const list = expand(node.g, side, rng, w, weights, 2);
        nodes += list.length;
        const top = Math.max(...list.map((x) => sign * x.value));
        let total = 0;
        node.sign = sign;
        node.kids = list.map((x) => {
          const prior = Math.exp((sign * x.value - top) * temper);
          total += prior;
          return { c: x.c, outs: x.outs.map((o) => ({ p: o.p, value: o.value, node: makeNode(o.game) })), prior, n: 0, sum: 0, first: x.value, extra: x.extra };
        });
        for (const k of node.kids) k.prior /= total;
        return sign * top;
      };
      const visit = (node, left) => {
        node.n++;
        nodes++;
        if (node.g.result) return evaluate(node.g, side, weights);
        if (!node.kids) { const v = open(node, left === plies ? width : 1); return roll ? v + blend * (playOn(node.g) - v) : v; }
        if (left <= 0) return evaluate(node.g, side, weights);
        let pick = null;
        let top = -Infinity;
        const root2 = Math.sqrt(node.n);
        for (const k of node.kids) {
          const q = k.n ? k.sum / k.n : k.first;
          const u = node.sign * q + explore * k.prior * (root2 / (1 + k.n));
          if (u > top) { top = u; pick = k; }
        }
        let r = rng();
        let o = pick.outs[pick.outs.length - 1];
        for (const x of pick.outs) { r -= x.p; if (r <= 0) { o = x; break; } }
        const v = visit(o.node, left - 1) + pick.extra;
        pick.n++;
        pick.sum += v;
        return v;
      };
      visit(root, plies);
      if (root.kids.length > 1) while (nodes < limit && now() < deadline) visit(root, plies);
      const kids = root.kids.map((k) => ({ ...k.c, value: k.n ? k.sum / k.n : k.first, n: k.n }));
      const pick = kids.reduce((a, b) => (b.n > a.n || (b.n === a.n && b.value > a.value) ? b : a));
      return { key: pick.key, amount: pick.amount, target: pick.target, why: kids.sort((a, b) => b.n - a.n), nodes };
    },
  };
}

// The two tricks that beat the first version of the opponent in playtests. They should lose now.
const toward = (f, o) => (o.seg < f.seg ? 'left' : 'right');
function masher() {
  return {
    choose(view) {
      const p = view.prompt;
      if (p.kind === 'opportunity') return { key: 'strike', amount: 0, target: '' };
      if (p.kind === 'reaction') return plainReaction(view);
      const f = view.current();
      const o = view.opponent(f);
      const fast = view.techList(f).find((t) => t.kind === 'stance' && (t.speedMult || t.buildUp) && !f.stances[t.id]);
      if (fast && view.gap() <= 1 && f.madra > 25 && view.plan(f, fast.id).enabled) return { key: fast.id, amount: 0, target: '' };
      return view.gap() <= 1 ? { key: 'strike', amount: 0, target: '' } : { key: 'move', amount: 0, target: toward(f, o) };
    },
  };
}
function stepper() {
  const base = scripted({ near: false });
  return {
    choose(view, o) {
      if (view.prompt.kind !== 'turn') return base.choose(view, o);
      const f = view.current();
      const them = view.opponent(f);
      const soon = view.events.find((e) => e.actor === them.index && e.action.profile && e.action.profile.shape && e.time - view.time < 3 && view.inArea(view.areaShape(them, e.action.profile, e.time), f.seg).inside);
      if (soon) for (const way of [toward(f, them) === 'left' ? 'right' : 'left', toward(f, them)]) if (view.plan(f, 'move', 0, way).enabled) return { key: 'move', amount: 0, target: way };
      return base.choose(view, o);
    },
  };
}
registerBot('masher', masher);
registerBot('stepper', stepper);
registerBot('brawler', () => scripted({ near: true }));
registerBot('shooter', () => scripted({ near: false }));
registerBot('search', search);
registerBot('tree', tree);
registerBot('playout', ({ budget = 160 } = {}) => ({
  choose: (view, { rng }) => { const [key, amount = 0, target = ''] = thinkPlayout(view, rng, { budget }).move; return { key, amount, target }; },
}));
