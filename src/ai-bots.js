// The computer opponents, all with the same interface, so any of them (or a trained model
// later) can take the same seat:
//
//   const bot = createBot('opponent', { level: 'hard' });
//   const choice = bot.choose(viewFor(game, side), { rng, ms });
//   applyChoice(game, choice);
//
// State in: a view (ai-sim.js), which holds only what that side may see. Out: one legal choice,
// { key, amount, target }. A bot may add `why`, a list of what it considered, for the app and
// the tools to show. Bots keep no memory between decisions.
import { legalChoices } from './ai-sim.js';

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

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

const MAKERS = {
  random: () => random(),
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
