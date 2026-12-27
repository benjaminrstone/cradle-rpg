// The computer opponent thinks here, off the page's own thread, so the board never freezes.
import { unpackView } from './ai-sim.js';
import { createBot } from './ai-bots.js';
import './ai-opponent.js';

self.onmessage = ({ data }) => {
  try {
    const bot = createBot('opponent', data.options);
    const choice = bot.choose(unpackView(data.view), { rng: Math.random, ms: data.ms });
    self.postMessage({ id: data.id, choice });
  } catch (e) {
    self.postMessage({ id: data.id, error: String((e && e.message) || e) });
  }
};
