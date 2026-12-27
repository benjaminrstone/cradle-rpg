// The computer as a player in the app: asks for a choice when it's the computer's decision and
// makes it on the board. The thinking happens in ai-worker.js, in the browser, with no server.
import { viewFor, packView, unpackView, applyChoice, whyIllegal } from './ai-sim.js';
import { evaluate } from './ai-eval.js';

// The longest it may think, and the least time between its moves, so each one can be seen.
const MOST = 700;
const BEAT = 420;

let worker = null;
let nextId = 1;
let asked = null; // { id, game, at, done }

function start() {
  if (worker) return worker;
  worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => { if (asked && data.id === asked.id) asked.done(data); };
  worker.onerror = () => { if (asked) asked.done({ id: asked.id, error: 'worker' }); worker = null; };
  return worker;
}

// Without a worker (an old browser), think on the page itself.
async function thinkHere(view, options) {
  const { createBot } = await import('./ai-bots.js');
  await import('./ai-opponent.js');
  return createBot('opponent', options).choose(unpackView(view), { rng: Math.random, ms: MOST / 2 });
}

// Where the fight stands, so an answer to an older question is never played.
const stamp = (game) => `${game.id}:${game.decision}:${game.log.length}`;

export const computerBusy = () => !!asked;
export function stopComputer() { asked = null; }

// Ask for `side`'s choice, once per decision. `made(choice)` runs after it is on the board.
export function askComputer(game, side, options, made) {
  if (asked && asked.stamp === stamp(game)) return;
  const id = nextId++;
  const began = performance.now();
  const view = packView(viewFor(game, side));
  const ask = { id, stamp: stamp(game) };
  asked = ask;
  ask.done = async (answer) => {
    let choice = answer.choice;
    if (answer.error) { try { choice = await thinkHere(view, options); } catch { choice = null; } }
    const wait = BEAT - (performance.now() - began);
    setTimeout(() => {
      if (asked !== ask) return; // overtaken: a new fight, or the person took over
      asked = null;
      if (stamp(game) !== ask.stamp || !game.prompt || game.prompt.fighter !== side) return;
      if (!choice || whyIllegal(game, choice)) choice = game.prompt.kind === 'reaction' ? { key: 'take' } : game.prompt.kind === 'opportunity' ? { key: 'let' } : { key: 'wait', amount: 1 };
      const before = { time: game.time, kind: game.prompt.kind };
      applyChoice(game, choice);
      made(choice, before);
    }, Math.max(0, wait));
  };
  try { start().postMessage({ id, view, options, ms: MOST }); } catch (e) { worker = null; ask.done({ id, error: String(e) }); }
}

// Would the computer take a draw? Only when it isn't ahead.
export const wouldDraw = (game, side) => evaluate(viewFor(game, side), side) < 0.5;
