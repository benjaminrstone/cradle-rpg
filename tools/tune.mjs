// Fits the computer opponent's numbers (src/ai-weights.js) to the rules as they are now. Run it
// after a rules change:
//
//   node tools/tune.mjs                 a few minutes; writes src/ai-weights.js
//   node tools/tune.mjs --dry           fit and compare, but write nothing
//   node tools/tune.mjs --file my-fighters.json --quick-secs 60 --fights 900
//
// Two things are fitted. First the quick player's habits: slightly different copies of it fight
// each other, and it drifts toward the ones that win. Then the judgement of a position: bots of
// several kinds play fights with some random choices mixed in, every position is recorded with
// who went on to win, and the weights are set so the measures in ai-eval.js predict the winner
// (logistic regression). Both are pulled toward the plain starting values below, so a quirk of
// one version of the rules can't carry them far. At the end the thinking opponent with the new
// numbers fights itself with the old ones, and the new ones are kept only if they do no worse.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { MEASURES, measures } = await import('../src/ai-eval.js');
const { WEIGHTS, QUICK } = await import('../src/ai-weights.js');
const { mulberry32, legalChoices } = await import('../src/ai-sim.js');
const { goodMoves } = await import('../src/ai-moves.js');
const { createBot } = await import('../src/ai-bots.js');
await import('../src/ai-search.js');
const { roster, fight, spread } = await import('./arena.mjs');

// Where the fitting starts and what it is pulled toward: sensible by hand, not fitted.
const PLAIN_WEIGHTS = [3, -1, 2, -1.5, 1.5, -0.2, -0.4, 1.4, 0.9, 0.9, 0.4, 0.5, -0.1, -0.1, 0.6, -0.1, 0.4];
const PLAIN_QUICK = { stepShot: 0.5, strike: 4, closeFar: 3, close: 1.5, closeNear: 0.3, wait: 0.1, small: 0.35, zone: 1.2, ruler: 1, area: 3, shot: 3, shotBusy: 4, drop: 0.5, stance: 0.8, stars: 1.5, launch: 1.5, pulse: 1, disrupt: 1, ring: 0.8, forge: 1, wall: 1, wallMore: 0.3, madra: 0.6, scarce: 1, leave: 8, lock: 0.4, tick: 3, stanceLoss: 5, jitter: 4 };

// Plays like `bot`, but takes a random sensible choice now and then.
const loose = (bot, slip) => ({ name: bot.name, choose: (view, o) => (o.rng() < slip ? ((l) => l[Math.floor(o.rng() * l.length)])(o.rng() < 0.3 ? legalChoices(view) : goodMoves(view)) : bot.choose(view, o)) });

if (!isMainThread && workerData && workerData.tune) {
  const all = roster(workerData.file);
  parentPort.on('message', (m) => {
    if (!m) { parentPort.close(); return; }
    const out = m.kind === 'gather' ? gather(m) : duel(m);
    parentPort.postMessage(out);
  });
  const gather = ({ from, count, weights, quick }) => {
    const rows = [];
    for (let s = from; s < from + count; s++) {
      const rnd = mulberry32(s * 77 + 5);
      const a = all[Math.floor(rnd() * all.length)];
      const others = all.filter((f) => f !== a);
      const b = others[Math.floor(rnd() * others.length)];
      const seatBot = () => { const r = rnd(); return loose(createBot(r < 0.3 ? 'quick' : r < 0.6 ? 'greedy' : 'playouts:budget=30', { weights, quick }), rnd() * 0.12); };
      const seen = [];
      const rec = fight([a, b], [seatBot(), seatBot()], s, {
        maxDecisions: 400,
        onDecision: (g) => { if (g.prompt.kind === 'turn' && rnd() < 0.35) seen.push(measures(g, 0)); },
      });
      const y = rec.winner == null ? 0.5 : rec.winner === 0 ? 1 : 0;
      // Every fight counts the same, however long it ran.
      for (const x of seen) rows.push([x, y, 1 / Math.sqrt(seen.length)]);
    }
    return rows;
  };
  const duel = ({ from, count, a, b, look }) => {
    const bots = [createBot(look, a), createBot(look, b)];
    let pts = 0, n = 0, open = 0;
    for (let s = from; s < from + count; s++) {
      const rnd = mulberry32(s * 91 + 3);
      const x = all[Math.floor(rnd() * all.length)];
      const others = all.filter((f) => f !== x);
      const y = others[Math.floor(rnd() * others.length)];
      for (const flip of [0, 1]) {
        const rec = fight([x, y], flip ? [bots[1], bots[0]] : bots, s, { maxDecisions: 400 });
        pts += rec.winner == null ? 0.5 : (rec.winner === 0) === !flip ? 1 : 0;
        if (rec.end === 'unfinished') open++;
        n++;
      }
    }
    return { pts, n, open };
  };
}

// Hands jobs to worker threads; run(jobs) answers with their results, in any order.
function team(n, data) {
  const idle = [];
  const queue = [];
  const waiting = new Map();
  let id = 0;
  const pump = () => { while (idle.length && queue.length) { const w = idle.pop(); const q = queue.shift(); waiting.set(w, q); w.postMessage(q.job); } };
  const all = Array.from({ length: n }, () => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: data });
    w.on('message', (m) => { waiting.get(w).done(m); idle.push(w); pump(); });
    w.on('error', (e) => { throw e; });
    idle.push(w);
    return w;
  });
  return {
    run: (jobs) => Promise.all(jobs.map((job) => new Promise((done) => { queue.push({ job, done, id: id++ }); pump(); }))),
    end: () => all.forEach((w) => w.postMessage(null)),
  };
}

// The quick player's habits, by fighting slightly different copies of itself: each pair of
// copies leans opposite ways, and the habits move toward the side that won (evolution strategy).
async function fitQuick(crew, start, secs) {
  const keys = Object.keys(PLAIN_QUICK);
  const rnd = mulberry32(11);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const plain = keys.map((k) => Math.log(PLAIN_QUICK[k]));
  const make = (x) => Object.fromEntries(keys.map((k, i) => [k, k === 'small' ? Math.min(0.9, Math.exp(x[i])) : Math.exp(x[i])]));
  let x = keys.map((k) => Math.log(start[k] ?? PLAIN_QUICK[k]));
  let seed = 1e5;
  const t0 = Date.now();
  while (Date.now() - t0 < secs * 1000) {
    const leans = Array.from({ length: 24 }, () => x.map(gauss));
    const res = await crew.run(leans.map((e) => ({ kind: 'duel', look: 'quick', from: (seed += 100), count: 30, a: { quick: make(x.map((v, i) => v + 0.35 * e[i])) }, b: { quick: make(x.map((v, i) => v - 0.35 * e[i])) } })));
    x = x.map((v, i) => v + 3.4 * leans.reduce((s, e, n) => s + (res[n].pts / res[n].n - 0.5) * e[i], 0) / leans.length - 0.02 * (v - plain[i]));
  }
  return Object.fromEntries(Object.entries(make(x)).map(([k, v]) => [k, Number(v.toPrecision(3))]));
}

// Logistic regression by Newton's method, pulled gently toward `prior` where the fights say little.
export function fit(rows, prior, pull) {
  const k = prior.length;
  let w = [...prior];
  for (let round = 0; round < 12; round++) {
    const g = prior.map((p, i) => pull * (w[i] - p));
    const H = prior.map((_, i) => prior.map((__, j) => (i === j ? pull : 0)));
    for (const [x, y, weight] of rows) {
      let z = 0;
      for (let i = 0; i < k; i++) z += w[i] * x[i];
      const p = 1 / (1 + Math.exp(-z));
      const d = (p - y) * weight;
      const c = Math.max(1e-4, p * (1 - p)) * weight;
      for (let i = 0; i < k; i++) { g[i] += d * x[i]; const cx = c * x[i]; for (let j = 0; j <= i; j++) H[i][j] += cx * x[j]; }
    }
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) H[i][j] = H[j][i];
    const step = solve(H, g);
    w = w.map((v, i) => v - step[i]);
    if (Math.max(...step.map(Math.abs)) < 1e-4) break;
  }
  return w;
}

function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < n; r++) if (r !== i && M[r][i]) { const q = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= q * M[i][c]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}

const loss = (rows, w) => {
  let s = 0, n = 0;
  for (const [x, y, c] of rows) { let z = 0; for (let i = 0; i < w.length; i++) z += w[i] * x[i]; const p = Math.min(0.999, Math.max(0.001, 1 / (1 + Math.exp(-z)))); s -= c * (y * Math.log(p) + (1 - y) * Math.log(1 - p)); n += c; }
  return s / n;
};

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
  const fights = Number(opt('fights', 900));
  const crew = team(Number(opt('jobs', Math.max(1, availableParallelism() - 1))), { tune: true, file: opt('file', null) });
  const chunk = 10;
  const chunks = (n, extra, from) => Array.from({ length: Math.ceil(n / chunk) }, (_, i) => ({ from: from + i * chunk, count: chunk, ...extra }));
  const compare = async (look, a, b, n, seed = 5e6) => {
    const t = (await crew.run(chunks(n, { kind: 'duel', a, b, look }, seed))).reduce((s, x) => ({ pts: s.pts + x.pts, n: s.n + x.n }));
    const p = t.pts / t.n;
    return { p, pm: spread(p, t.n), text: `${Math.round(p * 100)}% ± ${Math.round(spread(p, t.n) * 100)}% over ${t.n} fights` };
  };

  const quick = await fitQuick(crew, QUICK, Number(opt('quick-secs', 60)));
  console.log(`The quick player against its old self: ${(await compare('quick', { quick }, { quick: QUICK }, 600)).text}.`);

  let w = [...WEIGHTS];
  for (let r = 1; r <= Number(opt('rounds', 2)); r++) {
    const rows = (await crew.run(chunks(fights, { kind: 'gather', weights: w, quick }, r * 1e6))).flat();
    const before = loss(rows, w);
    w = fit(rows, PLAIN_WEIGHTS, 30);
    console.log(`Judgement, round ${r}: ${rows.length} positions from ${fights} fights. How far off its guesses are: ${before.toFixed(3)} before, ${loss(rows, w).toFixed(3)} after (${Math.log(2).toFixed(3)} would be no idea).`);
  }
  w = w.map((v) => Math.round(v * 1000) / 1000);
  console.log(MEASURES.map((m, i) => `  ${m.padEnd(10)} ${String(WEIGHTS[i]).padStart(8)} → ${w[i]}`).join('\n'));

  const res = await compare(`playouts:budget=${opt('budget', 60)}`, { weights: w, quick }, { weights: WEIGHTS, quick: QUICK }, Number(opt('check', 120)));
  console.log(`The thinking opponent, new numbers against old: ${res.text}.`);
  crew.end();
  if (args.includes('--dry')) console.log('Nothing written (--dry).');
  else if (res.p + res.pm < 0.5) console.log('The new numbers lose to the old ones, so the old ones stay.');
  else {
    writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ai-weights.js'), `// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// ${MEASURES.join(', ')}.
export const WEIGHTS = ${JSON.stringify(w)};
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = ${JSON.stringify(quick)};
`);
    console.log('Saved to src/ai-weights.js.');
  }
}
