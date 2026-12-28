// How fights go under the current rules: plays the named fighters against each other with the
// search player in tools/bot.mjs and reports what each stretch of a fight was like.
//
//   node tools/measure.mjs                         every pairing, a few seeds each
//   node tools/measure.mjs --src ../other-copy     measure another copy of the game
//   node tools/measure.mjs --fighters lindon,yerin --seeds 8 --budget 300
//   node tools/measure.mjs --json out.json         also save the raw numbers
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

async function playFight(src, job, budget) {
  const load = (f) => import(pathToFileURL(join(src, 'src', f)).href);
  const { Game } = await load('engine.js');
  const { FIGHTERS } = await load('data.js');
  const { mulberry32, think, apply } = await import('./bot.mjs');
  const defs = job.ids.map((id) => FIGHTERS.find((f) => f.id === id));
  const rnd = mulberry32(job.seed * 6007 + 11);
  const g = new Game(defs, mulberry32(job.seed));
  const rows = [];
  const lastTurn = [0, 0];
  let stuck = 0; // the longest a fighter went without a turn of their own
  let lead = null; let swings = 0;
  const DRY = 8; // less than this and a technique can't break a wind-up
  const dryAt = [null, null];
  let lifeAtDry = null; // the health each fighter had left once both pools were empty
  const end = 150; // a fight still going by now counts as unfinished
  while (!g.result && g.time < end && rows.length < 400) {
    const p = g.prompt;
    const f = g.fighters[p.fighter];
    g.fighters.forEach((x, i) => { if (x.madra < DRY && dryAt[i] == null) dryAt[i] = g.time; });
    if (!lifeAtDry && dryAt.every((x) => x != null)) lifeAtDry = g.fighters.map((x) => x.health / x.stats.health);
    if (p.kind === 'turn') { stuck = Math.max(stuck, g.time - lastTurn[f.index]); lastTurn[f.index] = g.time; }
    const { move, values } = think(g, rnd, { budget });
    const best = values[0][1];
    const phase = g.fighters.every((x) => x.madra < DRY) ? 'dry' : g.fighters.some((x) => x.madra < DRY) ? 'half' : g.time < 6 ? 'open' : 'mid';
    const win = p.fighter === 0 ? best : 1 - best;
    const now = win > 0.6 ? 0 : win < 0.4 ? 1 : lead;
    if (lead != null && now !== lead) swings++;
    lead = now;
    rows.push({ t: g.time, who: f.index, kind: p.kind, key: move[0], amount: move[1] || 0, phase,
      close: values.filter(([, v]) => v > best - 0.04).length, stakes: best - values[values.length - 1][1], decided: best > 0.93 || best < 0.07 });
    apply(g, move);
  }
  const w = g.result && !g.result.draw ? g.result.winner : null;
  return { ...job, rows, winner: w, draw: !g.result || !!g.result.draw, unfinished: !g.result, time: g.time, stuck, swings, dryAt, lifeAtDry,
    how: w == null ? '' : g.fighters[1 - w].health <= 0 ? 'health' : 'spirit',
    left: g.fighters.map((x) => ({ health: x.health / x.stats.health, spirit: x.spirit / x.stats.spirit, madra: x.madra / x.stats.pool })) };
}

if (!isMainThread) {
  parentPort.on('message', async (job) => parentPort.postMessage(await playFight(workerData.src, job, workerData.budget)));
} else {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const src = resolve(opt('--src', join(here, '..')));
  const seeds = Number(opt('--seeds', 4));
  const budget = Number(opt('--budget', 240));
  const ids = opt('--fighters', 'lindon,yerin,eithan,ziel,kral').split(',');
  const jobs = [];
  for (const a of ids) for (const b of ids) if (a !== b) for (let s = 1; s <= seeds; s++) jobs.push({ ids: [a, b], seed: s });
  const queue = [...jobs];
  const done = [];
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), jobs.length) }, () => new Promise((ok, bad) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { src, budget } });
    const next = () => { const j = queue.shift(); if (j) w.postMessage(j); else { w.terminate(); ok(); } };
    w.on('message', (r) => { done.push(r); next(); });
    w.on('error', bad);
    next();
  })));
  report(done, ids);
  if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(done));
}

function report(done, ids) {
  const pct = (x) => `${Math.round(100 * x)}%`;
  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
  const lives = done.filter((d) => d.lifeAtDry).flatMap((d) => d.lifeAtDry);
  const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
  console.log(`${done.length} fights. Median length ${f1(med(done.map((d) => d.time)))} ticks, ${med(done.map((d) => d.rows.length))} decisions. ${done.filter((d) => d.unfinished).length} unfinished, ${done.filter((d) => d.draw && !d.unfinished).length} draws, ${done.filter((d) => d.how === 'spirit').length} won on spirit.`);
  const both = done.map((d) => (d.dryAt.every((x) => x != null) ? Math.max(...d.dryAt) : null));
  console.log(`Both pools ran dry in ${pct(mean(both.map((x) => (x != null ? 1 : 0))))} of fights, at a median of t=${f1(med(both.filter((x) => x != null)))}; one pool in ${pct(mean(done.map((d) => (d.dryAt.some((x) => x != null) ? 1 : 0))))}. Health left by then: median ${pct(med(lives))}. The fight ran on for a median of ${f1(med(done.filter((d) => d.lifeAtDry).map((d) => d.time - Math.max(...d.dryAt))))} ticks.`);
  console.log(`Longest wait for a turn: median ${f1(med(done.map((d) => d.stuck)))}, worst ${f1(Math.max(...done.map((d) => d.stuck)))} ticks. Lead changes per fight: ${f1(mean(done.map((d) => d.swings)))}. First listed wins ${pct(mean(done.filter((d) => d.winner != null).map((d) => (d.winner === 0 ? 1 : 0))))}.`);
  const all = done.flatMap((d) => d.rows.map((r) => ({ ...r, id: d.ids[r.who] })));
  console.log('\nPhase   share  turns: strikes  top 3 choices                                    close options  stakes  already decided');
  for (const ph of ['open', 'mid', 'half', 'dry']) {
    const rs = all.filter((r) => r.phase === ph);
    if (!rs.length) continue;
    const turns = rs.filter((r) => r.kind === 'turn');
    const n = {};
    for (const r of turns) n[r.key] = (n[r.key] || 0) + 1;
    const top = Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, c]) => `${k} ${pct(c / turns.length)}`).join(', ');
    console.log(`${ph.padEnd(7)} ${pct(rs.length / all.length).padStart(4)}   ${pct((n.strike || 0) / (turns.length || 1)).padStart(4)}            ${top.padEnd(48)} ${f1(mean(rs.map((r) => r.close)))}            ${mean(rs.map((r) => r.stakes)).toFixed(2)}    ${pct(mean(rs.map((r) => (r.decided ? 1 : 0))))}`);
  }
  console.log('\nTurns, by fighter:');
  for (const id of ids) {
    const turns = all.filter((r) => r.id === id && r.kind === 'turn');
    const n = {};
    for (const r of turns) n[r.key] = (n[r.key] || 0) + 1;
    const mine = done.filter((d) => d.ids.includes(id) && d.winner != null);
    console.log(`  ${id.padEnd(7)} wins ${pct(mean(mine.map((d) => (d.ids[d.winner] === id ? 1 : 0)))).padStart(4)}  ${Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${pct(c / turns.length)}`).join(', ')}`);
  }
  const re = all.filter((r) => r.kind === 'reaction');
  const rn = {};
  for (const r of re) rn[r.key] = (rn[r.key] || 0) + 1;
  console.log(`Reactions: ${Object.entries(rn).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${pct(c / re.length)}`).join(', ')}`);
}
