// What is one upgrade worth? Both sides are the same fighter, each with a random set of upgrades, and a
// regression over many fights prices every upgrade at once (src/upgrades.js holds the sizes).
//
//   node tools/price_upgrades.mjs lindon 2000            2,000 fights, then the prices
//   node tools/price_upgrades.mjs lindon 2000 5000       the same from another seed, to add to the first
//   OUT=fights.jsonl  keep the fights, and price everything in the file      BUDGET=40  how hard they think
import { fork } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Game } from '../src/engine.js';
import { FIGHTERS } from '../src/data.js';
import { UPGRADES, upgradesOf, mostOf, improve, techniquesOf } from '../src/upgrades.js';
import { viewFor, applyChoice, mulberry32 } from '../src/ai-sim.js';
import { createBot } from '../src/ai-bots.js';
import '../src/ai-opponent.js';

const [who = 'lindon', count = '1000', from = '0'] = process.argv.slice(2);
const def = FIGHTERS.find((f) => f.id === who);
const names = techniquesOf(def).filter((t) => UPGRADES[t.id]).flatMap((t) => upgradesOf(t.id).map((s) => ({ id: t.id, key: s.key, most: mostOf(s), use: s.kind === 'use' })));
const BOT = process.env.BOT || `opponent:budget=${process.env.BUDGET || 40}`;
const W = Math.max(1, cpus().length);

function fight(defs, seed) {
  const g = new Game(defs, mulberry32(seed));
  const bots = [createBot(BOT), createBot(BOT)];
  const mind = [mulberry32(seed * 31 + 7), mulberry32(seed * 57 + 11)];
  const used = [{}, {}];
  for (let n = 0; n < 500 && !g.result; n++) {
    const i = g.prompt.fighter;
    const c = bots[i].choose(viewFor(g, i, mulberry32((seed * 1009 + n * 17) >>> 0), { reveal: true }), { rng: mind[i] });
    if (g.prompt.kind === 'turn') used[i][c.key] = (used[i][c.key] || 0) + 1;
    applyChoice(g, c);
  }
  return { w: !g.result || g.result.draw ? 0.5 : g.result.winner === 0 ? 1 : 0, t: g.time, used };
}

if (process.env.WORKER) {
  const out = [];
  for (let k = Number(process.env.WORKER); k < Number(count); k += W) {
    const seed = Number(from) + k;
    const r = mulberry32(seed * 7919 + 3);
    const pick = () => names.map((s) => { const x = r(); return x < 0.7 ? 0 : x < 0.9 || s.most < 2 ? 1 : 2; });
    const a = pick();
    const b = pick();
    const build = (p) => { const taken = {}; p.forEach((n, i) => { if (n) taken[names[i].id] = { ...taken[names[i].id], [names[i].key]: n }; }); return improve(def, taken); };
    out.push(JSON.stringify({ x: a.map((n, i) => n - b[i]), ...fight([build(a), build(b)], seed + 5e6) }));
  }
  process.send(out, () => process.exit(0));
} else {
  const lines = [];
  await Promise.all(Array.from({ length: W }, (_, w) => new Promise((done) => {
    const child = fork(process.argv[1], process.argv.slice(2), { env: { ...process.env, WORKER: String(w) } });
    child.on('message', (m) => lines.push(...m));
    child.on('exit', done);
  })));
  if (process.env.OUT) appendFileSync(process.env.OUT, `${lines.join('\n')}\n`);
  report((process.env.OUT ? readFileSync(process.env.OUT, 'utf8').trim().split('\n') : lines).map((l) => JSON.parse(l)));
}

// Least squares: a win for the first side against the difference in upgrades, side to side.
function report(rows) {
  const k = names.length + 1;
  const A = Array.from({ length: k }, () => Array(2 * k).fill(0));
  const y = Array(k).fill(0);
  for (const r of rows) {
    const x = [1, ...r.x];
    for (let i = 0; i < k; i++) { y[i] += x[i] * r.w; for (let j = 0; j < k; j++) A[i][j] += x[i] * x[j]; }
  }
  for (let i = 0; i < k; i++) { A[i][i] += 1e-6; A[i][k + i] = 1; }
  for (let i = 0; i < k; i++) {
    let p = i;
    for (let j = i; j < k; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p]] = [A[p], A[i]];
    const d = A[i][i];
    for (let c = 0; c < 2 * k; c++) A[i][c] /= d;
    for (let j = 0; j < k; j++) if (j !== i) { const f = A[j][i]; if (f) for (let c = 0; c < 2 * k; c++) A[j][c] -= f * A[i][c]; }
  }
  const inv = A.map((row) => row.slice(k));
  const beta = inv.map((row) => row.reduce((s, v, j) => s + v * y[j], 0));
  let rss = 0;
  for (const r of rows) rss += (r.w - beta[0] - r.x.reduce((s, v, i) => s + v * beta[i + 1], 0)) ** 2;
  const s2 = rss / (rows.length - k);
  const per = {};
  for (const r of rows) for (const u of r.used) for (const [key, n] of Object.entries(u)) per[key] = (per[key] || 0) + n / rows.length / 2;
  console.log(`${who}: ${rows.length} fights, ${(rows.reduce((s, r) => s + r.t, 0) / rows.length).toFixed(0)} ticks each. Extra wins in 100 from one upgrade (give or take):`);
  names.forEach((s, i) => console.log(`  ${`${s.id}.${s.key}`.padEnd(28)} ${(100 * beta[i + 1]).toFixed(1).padStart(5)}  ±${(196 * Math.sqrt(s2 * inv[i + 1][i + 1])).toFixed(1)}`));
  console.log(`  used per side a fight: ${Object.entries(per).sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key} ${n.toFixed(2)}`).join(', ')}`);
}
