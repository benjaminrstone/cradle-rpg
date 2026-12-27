// The computer opponents, all with the same interface, so any of them (or a trained model
// later) can take the same seat:
//
//   const bot = createBot('search', { ...options });
//   const choice = bot.choose(viewFor(game, side), { rng, ms });
//   applyChoice(game, choice);
//
// State in: a view (ai-sim.js), which holds only what that side may see. Out: one legal choice,
// { key, amount, target }. A bot may add `why`, a list of what it considered, for the app and
// the tools to show. Bots keep no memory between decisions.
import { legalChoices, applyChoice, copyGame } from './ai-sim.js';
import { goodMoves } from './ai-moves.js';

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

// ---------- simple baselines ----------
// Any option, then any amount: about how someone clicking around would play.
function random() {
  return {
    choose(view, { rng }) {
      const all = legalChoices(view);
      const keys = [...new Set(all.map((c) => c.key))].filter((k) => !(k === 'wait' || k.startsWith('drop:')) || rng() < 0.15);
      const key = pick(keys.length ? keys : ['wait'], rng);
      return pick(all.filter((c) => c.key === key), rng);
    },
  };
}

// A reaction anyone would work out from the numbers on the panel: what each choice is expected
// to cost, with madra and time priced in health.
export function plainReaction(view, { madraPrice = 0.45, timePrice = 2.5 } = {}) {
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

const MAKERS = {
  random: () => random(),
  brawler: () => scripted({ near: true }),
  shooter: () => scripted({ near: false }),
};

export function registerBot(name, make) { MAKERS[name] = make; }
export const botNames = () => Object.keys(MAKERS);

// spec: a name, or "name:option=value,option=value" (as the tools take it), or a name and options.
export function createBot(spec, options = {}) {
  const [name, rest = ''] = String(spec).split(':');
  if (!MAKERS[name]) throw new Error(`No bot called "${name}". There are: ${botNames().join(', ')}`);
  const opts = { ...options };
  for (const part of rest.split(',').filter(Boolean)) {
    const [k, v = 'true'] = part.split('=');
    opts[k] = v === 'true' ? true : v === 'false' ? false : v !== '' && !Number.isNaN(Number(v)) ? Number(v) : v;
  }
  return { name: spec, options: opts, ...MAKERS[name](opts) };
}

export { applyChoice, copyGame };
