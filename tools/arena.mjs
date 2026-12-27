// Mass test fights: bots fight each other with seeded dice, on every core, and the tool reports
// who wins, how long fights last and which options get used. See tools/arena.md.
//
//   node tools/arena.mjs                                   every canon fighter against every other
//   node tools/arena.mjs --bot quick --seeds 100           the same, with another bot in both seats
//   node tools/arena.mjs --a greedy --b shooter            one bot against another, over all matchups
//   node tools/arena.mjs --bots quick,brawler,shooter      a league table of bots
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const { Game } = await import('../src/engine.js');
const { FIGHTERS, PATHS, statsFrom } = await import('../src/data.js');
const { viewFor, applyChoice, whyIllegal, mulberry32 } = await import('../src/ai-sim.js');
const { createBot } = await import('../src/ai-bots.js');
await import('../src/ai-opponent.js');
await import('./sparring.mjs');

// ---------- fighters ----------
// Canon fighters by id, the Paths with no canon fighter, and any in a JSON file (--file): a list
// of { id, name, path, steps, traits?, weapon?, techniques? }, where steps are stat steps as in
// data.js, or of complete fighters with stats.
export function roster(file) {
  const out = [...FIGHTERS];
  const canonPaths = new Set(FIGHTERS.map((f) => f.path));
  for (const [id, p] of Object.entries(PATHS)) {
    if (!canonPaths.has(id)) out.push({ id: `${id}-elder`, name: `${p.name.replace(/^Path of (the )?/, '')} elder`, path: id, stage: 'Lowgold', theme: 'pure', stats: statsFrom({ [p.signatureStat]: 2, precision: 1, health: 1 }), traits: [], weapon: null, extra: true });
  }
  if (file) {
    for (const f of JSON.parse(readFileSync(file, 'utf8'))) {
      out.push({ stage: 'Lowgold', theme: 'pure', traits: [], weapon: null, ...f, stats: f.stats || statsFrom(f.steps || {}) });
    }
  }
  return out;
}

// ---------- one fight ----------
// Plays a fight out and returns what happened. `bots` are in seat order.
export function fight(defs, bots, seed, { maxDecisions = 600, sims = null, ms = null, reveal = false, onDecision = null } = {}) {
  const game = new Game(defs, mulberry32(seed));
  const mind = [mulberry32(seed * 31 + 7), mulberry32(seed * 57 + 11)];
  const side = () => ({ decisions: 0, think: 0, slowest: 0, used: {}, madraIn: {}, reactions: {}, gap: 0, spent: 0, casts: 0, waited: 0 });
  const rec = { sides: [side(), side()], illegal: [], lead: 0, swings: 0 };
  let n = 0;
  for (; n < maxDecisions && !game.result; n++) {
    const p = game.prompt;
    const i = p.fighter;
    const s = rec.sides[i];
    const view = viewFor(game, i, mulberry32((seed * 1009 + n * 17) >>> 0), { reveal });
    const t0 = performance.now();
    let c = bots[i].choose(view, { rng: mind[i], sims, ms });
    const took = performance.now() - t0;
    s.think += took;
    s.slowest = Math.max(s.slowest, took);
    s.decisions++;
    const why = whyIllegal(game, c);
    if (why) {
      rec.illegal.push(`${bots[i].name} as ${game.fighters[i].name}: ${JSON.stringify(c)} (${why})`);
      c = p.kind === 'reaction' ? { key: 'take' } : p.kind === 'opportunity' ? { key: 'let' } : { key: 'wait', amount: 1 };
    }
    if (p.kind === 'reaction') s.reactions[c.key] = (s.reactions[c.key] || 0) + 1;
    else {
      const key = p.kind === 'opportunity' ? `free strike: ${c.key}` : c.key;
      s.used[key] = (s.used[key] || 0) + 1;
      if (c.amount && key !== 'wait') s.madraIn[key] = (s.madraIn[key] || 0) + c.amount;
    }
    s.gap += game.gap();
    if (p.kind === 'turn') {
      const f = game.fighters[i];
      const t = game.tech(f, c.key);
      if (c.key === 'wait') s.waited += c.amount;
      else if (t && c.amount && t.kind !== 'command') { s.spent += (c.amount * (t.costMult || 1)) / f.stats.cap; s.casts++; }
    }
    if (onDecision) onDecision(game, c, i);
    applyChoice(game, c);
    const [a, b] = game.fighters.map((f) => Math.min(f.health / f.stats.health, f.spirit / f.stats.spirit));
    const lead = a - b > 0.1 ? 1 : b - a > 0.1 ? -1 : rec.lead;
    if (lead !== rec.lead && rec.lead) rec.swings++;
    rec.lead = lead;
  }
  const r = game.result;
  rec.winner = r && !r.draw ? r.winner : null;
  rec.end = !r ? 'unfinished' : r.draw ? 'both fall' : game.fighters[1 - r.winner].health <= 0 ? 'health' : 'spirit';
  rec.time = game.time;
  rec.decisions = n;
  rec.left = game.fighters.map((f) => ({ health: Math.max(0, f.health) / f.stats.health, spirit: Math.max(0, f.spirit) / f.stats.spirit, madra: f.madra / f.stats.pool }));
  return rec;
}

// ---------- running many ----------
export async function runAll(jobs, settings, workers) {
  const n = Math.min(workers, jobs.length) || 1;
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  const started = Date.now();
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: settings });
    const give = () => { if (next < jobs.length) { w.postMessage({ at: next, job: jobs[next] }); next++; } else { w.postMessage(null); } };
    w.on('message', (m) => {
      if (m.ready) { give(); return; }
      results[m.at] = m.rec;
      done++;
      if (process.stderr.isTTY && done % 20 === 0) process.stderr.write(`\r${done}/${jobs.length} fights, ${Math.round((Date.now() - started) / 1000)}s `);
      give();
    });
    w.on('error', reject);
    w.on('exit', resolve);
  })));
  if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  return results;
}

if (!isMainThread && workerData && workerData.arena) {
  const all = roster(workerData.file);
  const bots = new Map();
  const bot = (spec) => { if (!bots.has(spec)) bots.set(spec, createBot(spec)); return bots.get(spec); };
  parentPort.on('message', (m) => {
    if (!m) { parentPort.close(); return; }
    const { fighters, bots: specs, seed } = m.job;
    const rec = fight(fighters.map((id) => all.find((f) => f.id === id)), specs.map(bot), seed, workerData);
    parentPort.postMessage({ at: m.at, rec });
  });
  parentPort.postMessage({ ready: true });
}

// Every pairing of fighters, each seed fought from both seats, and by both bots on both fighters
// when the bots differ, so neither the seat nor the fighter favours anyone.
export function schedule(ids, a, b, seeds, { from = 1, mirror = false } = {}) {
  const jobs = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = mirror ? i : i + 1; j < ids.length; j++) {
      for (let s = from; s < from + seeds; s++) {
        const [x, y] = [ids[i], ids[j]];
        jobs.push({ fighters: [x, y], bots: [a, b], seed: s });
        if (x !== y || a !== b) jobs.push({ fighters: [y, x], bots: [b, a], seed: s });
        if (a !== b && x !== y) jobs.push({ fighters: [x, y], bots: [b, a], seed: s }, { fighters: [y, x], bots: [a, b], seed: s });
      }
    }
  }
  return jobs;
}

// ---------- summing up ----------
const points = (rec, seat) => (rec.winner == null ? 0.5 : rec.winner === seat ? 1 : 0);
export const spread = (p, n) => 1.96 * Math.sqrt(Math.max(p * (1 - p), 0.01) / Math.max(1, n));
const pc = (x) => `${Math.round(x * 100)}%`;
const mean = (l) => l.reduce((s, x) => s + x, 0) / Math.max(1, l.length);
const quant = (l, q) => { const s = [...l].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const table = (rows) => {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? '').length)));
  return rows.map((r) => r.map((c, i) => (i ? String(c ?? '').padStart(w[i]) : String(c ?? '').padEnd(w[i]))).join('  ')).join('\n');
};

export function summary(jobs, recs, ids, names) {
  const wins = {};    // fighter -> opponent -> [points, fights]
  const byBot = {};
  const use = {};     // fighter -> option -> { n, madra, fights, points }
  const react = {};
  const turns = {};
  const ends = {};
  jobs.forEach((job, k) => {
    const rec = recs[k];
    ends[rec.end] = (ends[rec.end] || 0) + 1;
    for (const seat of [0, 1]) {
      const me = job.fighters[seat];
      const them = job.fighters[1 - seat];
      const pt = points(rec, seat);
      const cell = ((wins[me] ??= {})[them] ??= [0, 0]);
      cell[0] += pt; cell[1]++;
      const b = (byBot[job.bots[seat]] ??= { pts: 0, n: 0, think: 0, decisions: 0, slowest: 0, gap: 0, spent: 0, casts: 0, waited: 0, turns: 0, strikes: 0, answers: 0, take: 0, dodge: 0, block: 0, time: 0 });
      const s = rec.sides[seat];
      b.pts += pt; b.n++; b.think += s.think; b.decisions += s.decisions; b.slowest = Math.max(b.slowest, s.slowest);
      for (const k of ['gap', 'spent', 'casts', 'waited']) b[k] += s[k];
      b.time += rec.time;
      b.strikes += s.used.strike || 0;
      for (const n of Object.values(s.used)) b.turns += n;
      for (const [key, n] of Object.entries(s.reactions)) { b.answers += n; b[key === 'take' ? 'take' : key.startsWith('dodge') ? 'dodge' : 'block'] += n; }
      for (const [key, n] of Object.entries(s.used)) {
        const u = ((use[me] ??= {})[key] ??= { n: 0, madra: 0, fights: 0, points: 0 });
        u.n += n; u.madra += s.madraIn[key] || 0; u.fights++; u.points += pt;
        turns[me] = (turns[me] || 0) + n;
      }
      for (const [key, n] of Object.entries(s.reactions)) (react[me] ??= {})[key] = (react[me][key] || 0) + n;
    }
  });
  const t = recs.map((r) => r.time);
  return {
    fights: recs.length, wins, byBot, use, react, turns, ends, names,
    length: { ticks: { mean: mean(t), short: quant(t, 0.1), mid: quant(t, 0.5), long: quant(t, 0.9) }, decisions: mean(recs.map((r) => r.decisions)) },
    swings: mean(recs.map((r) => r.swings)), firstSeat: mean(recs.map((r) => points(r, 0))),
    illegal: recs.flatMap((r) => r.illegal), ids,
  };
}

function print(s, { uses = true, habits = false } = {}) {
  const nm = (id) => s.names[id] || id;
  const bots = Object.entries(s.byBot);
  if (bots.length > 1) {
    console.log('Bots (wins, over all fighters)');
    console.log(table([['', 'win rate', '±', 'fights', 'ms/decision', 'slowest ms'], ...bots.sort((a, b) => b[1].pts / b[1].n - a[1].pts / a[1].n)
      .map(([k, b]) => [k, pc(b.pts / b.n), pc(spread(b.pts / b.n, b.n)), b.n, (b.think / b.decisions).toFixed(1), b.slowest.toFixed(0)])]));
  } else {
    const [k, b] = bots[0];
    console.log(`Both sides played by ${k}, ${(b.think / b.decisions).toFixed(1)} ms per decision (slowest ${b.slowest.toFixed(0)}).`);
  }
  if (habits) {
    console.log('\nHow each one fights');
    console.log(table([['', 'distance', 'strikes', 'waiting', 'size', 'take', 'dodge', 'block', 'ticks'], ...bots.map(([k, b]) =>
      [k, (b.gap / b.decisions).toFixed(1), pc(b.strikes / b.turns), pc(b.waited / b.time), pc(b.spent / Math.max(1, b.casts)), pc(b.take / b.answers), pc(b.dodge / b.answers), pc(b.block / b.answers), (b.time / b.n).toFixed(0)])]));
    console.log('(distance in segments; strikes as a share of turns; waiting as a share of the clock; size of techniques against the channel cap)');
  }
  console.log('\nWin rate of the row against the column');
  const rows = [['', ...s.ids.map((i) => nm(i).slice(0, 8)), 'all', '±']];
  for (const a of s.ids) {
    let p = 0, n = 0;
    const cells = s.ids.map((b) => {
      const c = s.wins[a] && s.wins[a][b];
      if (!c || a === b) return '·';
      p += c[0]; n += c[1];
      return pc(c[0] / c[1]);
    });
    rows.push([nm(a), ...cells, n ? pc(p / n) : '·', n ? pc(spread(p / n, n)) : '']);
  }
  console.log(table(rows));
  const per = Object.values(s.wins).flatMap((r) => Object.values(r)).map((c) => c[1]);
  if (per.length) console.log(`(${Math.min(...per)} fights per pairing, so one cell is good to about ±${pc(spread(0.5, Math.min(...per)))})`);
  const L = s.length.ticks;
  console.log(`\nLength: ${L.mid.toFixed(0)} ticks in the middle fight, ${L.short.toFixed(0)} to ${L.long.toFixed(0)} for most, ${s.length.decisions.toFixed(0)} decisions between both sides.`);
  console.log(`Ended by: ${Object.entries(s.ends).map(([k, n]) => `${k} ${pc(n / s.fights)}`).join(', ')}. The lead changed hands ${s.swings.toFixed(1)} times a fight. The first-listed fighter won ${pc(s.firstSeat)}.`);
  if (uses) {
    for (const id of s.ids) {
      if (!s.use[id]) continue;
      console.log(`\n${nm(id)}: what its turns went on`);
      const list = Object.entries(s.use[id]).sort((a, b) => b[1].n - a[1].n);
      console.log(table([['', 'of turns', 'avg size', 'fights used in'], ...list.map(([k, u]) =>
        [k, pc(u.n / s.turns[id]), u.madra ? (u.madra / u.n).toFixed(1) : '', pc(u.fights / Object.values(s.wins[id]).reduce((x, c) => x + c[1], 0))])]));
      const r = Object.entries(s.react[id] || {}).sort((a, b) => b[1] - a[1]);
      const total = r.reduce((x, [, n]) => x + n, 0);
      if (total) console.log(`reactions: ${r.map(([k, n]) => `${k} ${pc(n / total)}`).join(', ')}`);
    }
  }
  if (s.illegal.length) {
    console.log(`\n${s.illegal.length} choices the engine wouldn't take, e.g.`);
    for (const x of s.illegal.slice(0, 5)) console.log(`  ${x}`);
  }
}

// ---------- command line ----------
if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name, def = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
  const has = (name) => args.includes(`--${name}`);
  const all = roster(opt('file'));
  const ids = opt('fighters') ? opt('fighters').split(',') : all.filter((f) => !f.extra).map((f) => f.id);
  const missing = ids.filter((id) => !all.some((f) => f.id === id));
  if (missing.length) { console.log(`No fighter called ${missing.join(', ')}. There are: ${all.map((f) => f.id).join(', ')}`); process.exit(1); }
  const same = opt('bot', 'opponent:budget=160');
  const league = opt('bots') && opt('bots').split(';').flatMap((x) => (x.includes('=') ? [x] : x.split(',')));
  const pairs = league ? (opt('against') ? league.map((a) => [a, opt('against')]) : league.flatMap((a, i) => league.slice(i + 1).map((b) => [a, b]))) : [[opt('a', same), opt('b', opt('a', same))]];
  for (const spec of new Set(pairs.flat())) createBot(spec); // a typo stops here
  const seeds = Number(opt('seeds', league ? 5 : 8));
  const settings = {
    arena: true, file: opt('file'), sims: opt('sims') && Number(opt('sims')), ms: opt('ms') && Number(opt('ms')), reveal: has('reveal'),
    maxDecisions: Number(opt('max-decisions', 600)),
  };
  const jobs = pairs.flatMap(([a, b]) => schedule(ids, a, b, seeds, { from: Number(opt('from-seed', 1)), mirror: has('mirror') || ids.length === 1 }));
  const recs = await runAll(jobs, settings, Number(opt('jobs', Math.max(1, availableParallelism() - 1))));
  const names = Object.fromEntries(all.map((f) => [f.id, f.name]));
  const s = summary(jobs, recs, ids, names);
  print(s, { uses: !has('no-uses') && !league, habits: has('habits') });
  if (opt('json')) { writeFileSync(opt('json'), JSON.stringify({ settings, summary: s, fights: jobs.map((j, i) => ({ ...j, ...recs[i] })) })); console.log(`\nEverything saved to ${opt('json')}.`); }
}
