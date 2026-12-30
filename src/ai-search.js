// The thinking opponents. Both judge positions with ai-eval.js:
//   greedy    tries each choice once and takes the best-looking result
//   playouts  plays each choice on many times with a quick player and takes the one that turns
//             out best; the strongest we have (tools/arena.md has the comparison)
import { copyGame, applyChoice, outcomes, mulberry32 } from './ai-sim.js';
import { goodMoves } from './ai-moves.js';
import { evaluate } from './ai-eval.js';
import { quickMove } from './ai-quick.js';
import { WEIGHTS, QUICK } from './ai-weights.js';
import { registerBot } from './ai-bots.js';

const now = () => performance.now();
const best = (list) => list.reduce((a, b) => (b.value > a.value ? b : a));

// Standing still is often the safest-looking choice for both sides, and two careful players
// would wait each other out for ever. So holding back (a Wait with nothing of your own on the
// way, or a step away) costs a little on top of what it leads to, and more the longer it has
// been since anything landed.
const RESTLESS = { perTick: 0.006, growth: 0.004, max: 0.08 };

export function holdingBack(g, mover, c) {
  let ticks = 0;
  let extra = 0;
  if (c.key === 'wait') ticks = mover.windups.length ? 0 : c.amount;
  else if (c.key === 'move') {
    const them = g.opponent(mover).seg;
    const dir = c.target === 'left' ? -1 : c.target === 'right' ? 1 : 0;
    if (dir && Math.abs(mover.seg + dir - them) > Math.abs(mover.seg - them)) ticks = 1;
    // Walking out of a shared segment offers a free strike, so it needs a reason.
    if (mover.seg === them) extra = 0.015;
  }
  if (!ticks) return 0;
  // Time is on the side of someone with a project building.
  const race = g.opponent(mover).windups.some((w) => w.project) ? 0.02 * ticks : 0;
  return extra + race + ticks * Math.min(RESTLESS.max, RESTLESS.perTick + RESTLESS.growth * Math.max(0, g.time - (g.lastHit || 0) - 3));
}

// Every choice at a decision with what it leads to and how that looks to `side`.
export function expand(game, side, rng, width, weights, most) {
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

// ---------- playouts ----------
// Plays each choice on for `horizon` ticks, many times over, with a quick player in both seats
// (ai-quick.js), and keeps the choice whose futures turn out best. Every choice meets the same
// luck, so they are compared fairly, and the weaker half is dropped after each round so the
// later rounds go to the close calls. For ai-opponent.js:
//   lean      (choice) => an amount added to how good it looks
//   patience  how cheap holding back is; above 1 dearer, below 1 cheaper
//   recall    how often the other side is taken to repeat what it did in its last few turns
//   after     (game) => called after every choice in a line, for a fight with its own ending
//   nerve     above 0 likes futures that differ a lot, below 0 ones that don't
//   own       habits it expects itself to follow in those lines, where they differ from `quick`
export function playouts({ width = 2, horizon = 14, budget = 200, weights = WEIGHTS, quick = QUICK, lean = null, patience = 1, nerve = 0, recall = 0.6, after = null, own = null } = {}) {
  return {
    choose(view, { rng, sims, ms }) {
      const p = view.prompt;
      const side = p.fighter;
      const total = sims || budget;
      const deadline = ms ? now() + ms : Infinity;
      const all = goodMoves(view, width).map((c) => ({
        c, n: 0, sum: 0, squares: 0,
        extra: (lean ? lean(c) : 0) - (p.kind === 'turn' ? patience * holdingBack(view, view.fighters[side], c) : 0),
      }));
      const score = (x) => {
        if (!x.n) return 0.5 + x.extra;
        const m = x.sum / x.n;
        return m + x.extra + (nerve ? nerve * 0.2 * Math.sqrt(Math.max(0, x.squares / x.n - m * m)) : 0);
      };
      const repeat = recall && view.recent ? { who: 1 - side, keys: view.recent, often: recall } : null;
      let live = all;
      let used = 0;
      const rounds = Math.max(1, Math.ceil(Math.log2(all.length)));
      for (let r = 0; r < rounds && live.length > 1 && now() < deadline; r++) {
        const each = Math.max(2, Math.floor(total / rounds / live.length));
        for (let i = 0; i < each && now() < deadline; i++) {
          const seed = Math.floor(rng() * 2 ** 31);
          for (const x of live) {
            const g = copyGame(view, mulberry32(seed));
            const mind = mulberry32(seed ^ 0x5bd1e995);
            applyChoice(g, x.c);
            if (after) after(g);
            // Always as far as its own next turn and a little past it, so an answer that costs
            // the turn is seen to.
            const until = Math.max(view.time + horizon, Math.min(view.time + 2.5 * horizon, g.fighters[side].nextTurn + horizon / 3));
            for (let k = 0; k < 80 && !g.result && g.time < until; k++) { applyChoice(g, quickMove(g, mind, own && g.prompt.fighter === side ? own : quick, repeat)); if (after) after(g); }
            const v = evaluate(g, side, weights);
            x.sum += v;
            x.squares += v * v;
            x.n++;
            used++;
          }
        }
        live = [...live].sort((a, b) => score(b) - score(a)).slice(0, Math.max(1, Math.ceil(live.length / 2)));
      }
      const why = all.map((x) => ({ ...x.c, value: score(x), n: x.n })).sort((a, b) => b.n - a.n || b.value - a.value);
      return { key: why[0].key, amount: why[0].amount, target: why[0].target, why, nodes: used };
    },
  };
}

registerBot('quick', ({ quick = QUICK } = {}) => ({ choose: (view, { rng }) => quickMove(view, rng, quick) }));
registerBot('playouts', playouts);
registerBot('greedy', greedy);
