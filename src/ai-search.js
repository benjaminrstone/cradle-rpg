// The thinking opponents. All three judge positions with ai-eval.js and differ in how they
// look ahead:
//   greedy  tries each choice once and takes the best-looking result
//   search  looks a few decisions deep for both sides, averaging over the dice (expectimax),
//           following only the more promising choices at each step
//   tree    plays thousands of short lines, spending more of them on the choices that do well
//           (Monte Carlo tree search)
import { copyGame, applyChoice, outcomes } from './ai-sim.js';
import { goodMoves } from './ai-moves.js';
import { evaluate } from './ai-eval.js';
import { quickMove } from './ai-quick.js';
import { WEIGHTS } from './ai-weights.js';
import { registerBot } from './ai-bots.js';

const now = () => performance.now();
const best = (list) => list.reduce((a, b) => (b.value > a.value ? b : a));

// Standing still is often the safest-looking choice for both sides, and two careful players
// would wait each other out for ever. So holding back (a Wait with nothing of your own on the
// way, or a step away) costs a little on top of what it leads to, and more the longer it has
// been since anything landed.
const RESTLESS = { perTick: 0.006, growth: 0.004, max: 0.08 };

function holdingBack(g, mover, c) {
  let ticks = 0;
  if (c.key === 'wait') ticks = mover.windups.length ? 0 : c.amount;
  else if (c.key === 'move') {
    const them = g.opponent(mover).seg;
    const dir = c.target === 'left' ? -1 : c.target === 'right' ? 1 : 0;
    if (dir && Math.abs(mover.seg + dir - them) > Math.abs(mover.seg - them)) ticks = 1;
  }
  if (!ticks) return 0;
  return ticks * Math.min(RESTLESS.max, RESTLESS.perTick + RESTLESS.growth * Math.max(0, g.time - (g.lastHit || 0) - 3));
}

// Every choice at a decision with what it leads to and how that looks to `side`.
function expand(game, side, rng, width, weights, most) {
  const mover = game.fighters[game.prompt.fighter];
  const turn = game.prompt.kind === 'turn';
  return goodMoves(game, width).map((c) => {
    const outs = outcomes(game, c, rng, most);
    let value = 0;
    for (const o of outs) { o.value = evaluate(o.game, side, weights); value += o.p * o.value; }
    const extra = turn ? (mover.index === side ? -1 : 1) * holdingBack(game, mover, c) : 0;
    return { c, outs, value: value + extra, extra };
  });
}

function greedy({ width = 2, weights = WEIGHTS } = {}) {
  return {
    choose(view, { rng }) {
      const side = view.prompt.fighter;
      const list = expand(view, side, rng, width, weights, 4);
      return { ...best(list).c, why: list.map((x) => ({ ...x.c, value: x.value })) };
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
function tree({ width = 2, explore = 0.35, weights = WEIGHTS, plies = 10, roll = 0, blend = 1, temper = 14, think } = {}) {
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

registerBot('greedy', greedy);
registerBot('search', search);
registerBot('tree', tree);

export { copyGame, applyChoice };
