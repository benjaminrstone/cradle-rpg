// Plays the road's first fight many times with the stand-in bot in both seats, to see whether
// protecting the advancement is worth it and whether it is a real contest.
//   node tools/road-sim.mjs --n 60 --madra 60 --ticks 15 --mine 1 --his 1 --kind advance
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Game } from '../src/engine.js';
import { think } from '../src/road-ai.js';
import { roadFight, roadEnds, KRAL, LINDON, ROAD } from '../src/road-fights.js';
import { applyChoice, mulberry32 } from '../src/ai-sim.js';

// Lazy ways to play it, to check none of them solves it. 1: walk to the wall behind you, then
// wait and block just enough. 2: the same, but run past him to the far wall. 3: raise Burning
// Cloak, then only close in and strike.
function wallSitter(g, how = 1) {
  if (how === 3) return masher(g);
  const p = g.prompt, f = g.fighters[0];
  if (p.kind === 'opportunity') return { key: 'strike' };
  if (p.kind === 'reaction') {
    const ro = g.reactionOptions();
    if (!g.reactionOutcome('take', 0).interrupts) return { key: 'take' };
    for (let m = 1; m <= ro.block.maxBase; m++) if (!g.reactionOutcome('block', m).interrupts) return { key: 'block', amount: m };
    return { key: 'dodge' };
  }
  if (f.grew) return think(g, 0, Math.random, { budget: 60 }).choice;
  if (f.paused && f.madra >= f.paused.madra) return { key: 'resume' };
  if (how === 6) { // 6: step out of any cloud on its way, by the shorter way out, and otherwise wait
    const k = g.fighters[1];
    const bad = (seg) => k.zones.some((z) => g.inArea(z.shape, seg).inside)
      || k.windups.some((w) => { const q = g.windupProfile(w); return q && q.zone && g.inArea(g.areaShape(k, q, w.end), seg).inside; });
    if (!bad(f.seg)) return { key: 'wait', amount: 1 };
    const out = [...Array(g.arena.segments).keys()].filter((x) => !bad(x)).sort((x, y) => Math.abs(x - f.seg) - Math.abs(y - f.seg))[0];
    return out == null ? { key: 'wait', amount: 1 } : { key: 'move', target: out < f.seg ? 'left' : 'right' };
  }
  if (how === 4) return { key: 'wait', amount: 1 }; // 4: stand still
  if (how === 5 && g.time < 1) return { key: 'move', target: 'left' }; // 5: one step left, then the far wall
  if (how === 2 || how === 5) return f.seg < g.arena.segments - 1 ? { key: 'move', target: 'right' } : { key: 'wait', amount: 1 };
  return f.seg > 0 ? { key: 'move', target: 'left' } : { key: 'wait', amount: 1 };
}
function masher(g) {
  const p = g.prompt, f = g.fighters[0], o = g.fighters[1];
  if (p.kind === 'opportunity') return { key: 'strike' };
  if (p.kind === 'reaction') return wallSitter(g, 1);
  if (!f.stances.burningCloak && f.madra >= 25 && !f.windups.some((w) => w.id === 'burningCloak') && g.plan(f, 'burningCloak', 0, '').enabled) return { key: 'burningCloak' };
  if (f.paused && f.madra >= f.paused.madra) return { key: 'resume' };
  return Math.abs(f.seg - o.seg) > 1 ? { key: 'move', target: 'toward' } : { key: 'strike' };
}

export function play(o, seed) {
  const adv = { ticks: o.ticks, ...(o.fee ? { madra: o.fee } : {}), ...(o.tied != null ? { madra: o.tied } : {}), ...(o.grow ? { grow: Object.fromEntries(['health', 'toughness', 'speed', 'pool', 'cap', 'spirit'].map((k) => [k, o.grow])) } : {}) };
  const g = new Game(roadFight(o.kind, { madra: o.madra, health: o.health, advance: adv, kral: { madra: o.kmadra, health: o.khealth, seg: o.kseg } }), mulberry32(seed), o.place ? { ...ROAD, ...JSON.parse(o.place) } : ROAD);
  const rnd = mulberry32(seed * 7 + 3);
  const L = g.fighters[0];
  const used = [{}, {}]; let breaks = 0, resumes = 0, broke = null, n = 0, moved = 0, at = null;
  while (!g.result && g.time < 200 && n < 500) {
    const side = g.prompt.fighter;
    const had = L.windups.some((w) => w.project);
    const choice = side === 0 && o.wall ? wallSitter(g, o.wall) : think(g, side, rnd, { budget: side === 0 ? o.mybudget : o.budget, weight: side === 0 ? o.mine : o.his, blind: !!(side === 0 ? o.blind : o.kblind) }).choice;
    const k = g.prompt.kind === 'reaction' ? `r:${choice.key}` : choice.key;
    if (had) used[side][k] = (used[side][k] || 0) + 1;
    const last = g.log.length;
    applyChoice(g, choice); roadEnds(g);
    if (had && L.paused) breaks++;
    if (choice.key === 'resume') resumes++;
    if (had && !L.windups.some((w) => w.project) && !L.grew) broke = { t: g.time, madra: L.madra, hp: L.health, khp: g.fighters[1].health, kmadra: g.fighters[1].madra, step: (L.paused || {}).step, by: (g.log.slice(last).find((l) => / hits | washes over /.test(l.text) && l.who === 1) || {}).text };
    if (L.grew && at == null) at = g.time;
    n++; if (side === 0) moved++;
  }
  return { breaks, resumes, win: g.result ? (g.result.draw ? 0.5 : g.result.winner === 0 ? 1 : 0) : 0.5, t: g.time, n, moved, grew: !!L.grew, at, broke, used, hp: L.health, khp: g.fighters[1].health, log: o.log ? g.log.map((l) => `t=${l.time.toFixed(1)} ${l.text}`) : null };
}
if (!isMainThread) { for (const s of workerData.seeds) parentPort.postMessage(play(workerData.o, s)); }
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const num = (k, d) => { const i = a.indexOf(`--${k}`); return i >= 0 ? Number(a[i + 1]) : d; };
  const i = a.indexOf('--kind');
  const j = a.indexOf('--place');
  const o = { place: j >= 0 ? a[j + 1] : '', kind: i >= 0 ? a[i + 1] : 'advance', madra: num('madra', LINDON.madra), health: num('health', LINDON.health), kmadra: num('kmadra', KRAL.madra), khealth: num('khealth', KRAL.health), kseg: num('kseg', KRAL.seg), wall: num('wall', 0), fee: num('fee', 0), blind: num('blind', 0), kblind: num('kblind', 0), ticks: num('ticks', 5), tied: num('tied', null), grow: num('grow', 0), mine: num('mine', 1), his: num('his', 1), budget: num('budget', 200), mybudget: num('mybudget', 200), log: a.includes('--log') };
  const N = num('n', 60), W = Math.min(num('jobs', availableParallelism()), N), from = num('from', 1);
  const res = [];
  await Promise.all(Array.from({ length: W }, (_, w) => new Promise((ok, bad) => {
    const seeds = Array.from({ length: N }, (_, s) => s + from).filter((s) => s % W === w);
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { o, seeds } });
    wk.on('message', (r) => res.push(r)); wk.on('error', bad); wk.on('exit', ok);
  })));
  const mean = (x) => x.reduce((s, y) => s + y, 0) / (x.length || 1), pc = (x) => `${Math.round(100 * x)}%`;
  const g = res.filter((r) => r.grew), b = res.filter((r) => r.broke);
  const top = (s) => { const t = {}; let n = 0; for (const r of res) for (const [k, v] of Object.entries(r.used[s])) { t[k] = (t[k] || 0) + v; n += v; } return Object.entries(t).sort((x, y) => y[1] - x[1]).slice(0, 9).map(([k, v]) => `${k} ${pc(v / n)}`).join(', '); };
  console.log(`== ${a.join(' ')}\n  Lindon wins ${pc(mean(res.map((r) => r.win)))} · advances ${pc(g.length / res.length)} (then wins ${pc(mean(g.map((r) => r.win)))}) · broken ${pc(b.length / res.length)} (then wins ${pc(mean(b.map((r) => r.win)))}, at t=${mean(b.map((r) => r.broke.t)).toFixed(1)}) · ${mean(res.map((r) => r.t)).toFixed(0)} ticks, Lindon decides ${mean(res.map((r) => r.moved)).toFixed(0)}`);
  console.log(`  breaks: ${[0, 1, 2, 3, 4, 5].map((k) => { const x = res.filter((r) => (k < 5 ? r.breaks === k : r.breaks >= 5)); return `${k}: ${x.length} (win ${pc(mean(x.map((r) => r.win)))})`; }).join(', ')} · advanced at t=${mean(g.map((r) => r.at)).toFixed(0)}, ${mean(g.map((r) => r.t - r.at)).toFixed(0)} ticks left after`);
  const m = (k) => mean(b.map((r) => r.broke[k])).toFixed(0);
  console.log(`  at a break: step ${mean(b.map((r) => r.broke.step)).toFixed(1)}, Lindon ${m('hp')} health ${m('madra')} madra, Kral ${m('khp')} health ${m('kmadra')} madra · resumed after ${pc(mean(b.map((r) => (r.resumes ? 1 : 0))))} · by cloud ${pc(mean(b.map((r) => (/washes/.test(r.broke.by) ? 1 : 0))))}`);
  console.log(`  while it builds, Lindon: ${top(0)}\n                    Kral: ${top(1)}`);
  if (o.log) for (const l of res[0].log) console.log(l);
}
