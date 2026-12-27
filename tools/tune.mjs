// Fits the computer opponent's judgement of a position (src/ai-weights.js) to the rules as they
// are now. Run it after a rules change:
//
//   node tools/tune.mjs                 about a minute; writes src/ai-weights.js
//   node tools/tune.mjs --dry           fit and compare, but write nothing
//   node tools/tune.mjs --rounds 3 --fights 1500 --file my-fighters.json
//
// Each round: bots of several kinds play thousands of seeded fights, with some random choices
// mixed in so odd positions come up; every position is recorded with who went on to win; and
// the weights are fitted so that the measures in ai-eval.js predict the winner (logistic
// regression). The next round plays with the new weights. At the end the new weights fight the
// old ones, and they are kept only if they do no worse.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { MEASURES, measures } = await import('../src/ai-eval.js');
const { WEIGHTS } = await import('../src/ai-weights.js');
const { mulberry32, legalChoices } = await import('../src/ai-sim.js');
const { goodMoves } = await import('../src/ai-moves.js');
const { createBot } = await import('../src/ai-bots.js');
await import('../src/ai-search.js');
const { roster, fight, spread } = await import('./arena.mjs');

// Plays like `bot`, but takes a random sensible choice now and then.
const loose = (bot, slip) => ({ name: bot.name, choose: (view, o) => (o.rng() < slip ? ((l) => l[Math.floor(o.rng() * l.length)])(o.rng() < 0.3 ? legalChoices(view) : goodMoves(view)) : bot.choose(view, o)) });

if (!isMainThread && workerData && workerData.tune) {
  const all = roster(workerData.file);
  parentPort.on('message', (m) => {
    if (!m) { parentPort.close(); return; }
    const out = m.kind === 'gather' ? gather(m) : duel(m);
    parentPort.postMessage(out);
  });
  const gather = ({ from, count, weights }) => {
    const rows = [];
    for (let s = from; s < from + count; s++) {
      const rnd = mulberry32(s * 77 + 5);
      const a = all[Math.floor(rnd() * all.length)];
      const others = all.filter((f) => f !== a);
      const b = others[Math.floor(rnd() * others.length)];
      const seatBot = () => { const r = rnd(); return loose(createBot(r < 0.15 ? 'brawler' : r < 0.3 ? 'shooter' : 'greedy', { weights }), 0.05 + rnd() * 0.15); };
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
    const bots = [createBot(look, { weights: a }), createBot(look, { weights: b })];
    let pts = 0, n = 0, open = 0;
    for (let s = from; s < from + count; s++) {
      const rnd = mulberry32(s * 91 + 3);
      const x = all[Math.floor(rnd() * all.length)];
      const others = all.filter((f) => f !== x);
      const y = others[Math.floor(rnd() * others.length)];
      for (const flip of [0, 1]) {
        const rec = fight([x, y], flip ? [bots[1], bots[0]] : bots, s, { sims: 150, maxDecisions: 400 });
        pts += rec.winner == null ? 0.5 : (rec.winner === 0) === !flip ? 1 : 0;
        if (rec.end === 'unfinished') open++;
        n++;
      }
    }
    return { pts, n, open };
  };
}

async function spreadOut(jobs, n, data) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: data });
    const give = () => w.postMessage(next < jobs.length ? jobs[next++] : null);
    w.on('message', (m) => { out.push(m); give(); });
    w.on('error', reject);
    w.on('exit', resolve);
    give();
  })));
  return out;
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
  const rounds = Number(opt('rounds', 3));
  const fights = Number(opt('fights', 1500));
  const cores = Number(opt('jobs', Math.max(1, availableParallelism() - 1)));
  const data = { tune: true, file: opt('file', null) };
  const chunk = 25;
  const chunks = (n, extra, from) => Array.from({ length: Math.ceil(n / chunk) }, (_, i) => ({ from: from + i * chunk, count: chunk, ...extra }));
  let w = [...WEIGHTS];
  for (let r = 1; r <= rounds; r++) {
    const rows = (await spreadOut(chunks(fights, { kind: 'gather', weights: w }, r * 1e6), cores, data)).flat();
    const before = loss(rows, w);
    w = fit(rows, w.map(() => 0), 4);
    console.log(`Round ${r}: ${rows.length} positions from ${fights} fights. How far off its guesses are: ${before.toFixed(3)} before, ${loss(rows, w).toFixed(3)} after (${Math.log(2).toFixed(3)} would be no idea).`);
  }
  w = w.map((v) => Math.round(v * 1000) / 1000);
  console.log(MEASURES.map((m, i) => `  ${m.padEnd(10)} ${String(WEIGHTS[i]).padStart(8)} → ${w[i]}`).join('\n'));
  let ok = true;
  for (const look of ['greedy', 'search']) {
    const res = await spreadOut(chunks(look === 'greedy' ? 400 : Number(opt('check', 150)), { kind: 'duel', a: w, b: WEIGHTS, look }, 5e6), cores, data);
    const t = res.reduce((s, x) => ({ pts: s.pts + x.pts, n: s.n + x.n, open: s.open + x.open }));
    const p = t.pts / t.n;
    console.log(`New weights against old, ${look === 'greedy' ? 'without' : 'with'} look-ahead: ${Math.round(p * 100)}% ± ${Math.round(spread(p, t.n) * 100)}% over ${t.n} fights (${t.open} unfinished).`);
    if (p + spread(p, t.n) < 0.5) ok = false;
  }
  if (args.includes('--dry')) console.log('Nothing written (--dry).');
  else if (!ok) console.log('The new weights lose to the old ones, so the old ones stay.');
  else {
    writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'ai-weights.js'),
      `// Written by tools/tune.mjs. One weight per measure in ai-eval.js, in the same order:\n// ${MEASURES.join(', ')}.\nexport const WEIGHTS = ${JSON.stringify(w)};\n`);
    console.log('Saved to src/ai-weights.js.');
  }
}
