// Play the road's first fight from a terminal, against the same Kral as the page.
//   node tools/road-play.mjs new FILE [--kind plain] [--seed 7]
//   node tools/road-play.mjs show FILE
//   node tools/road-play.mjs do FILE KEY [AMOUNT] [TARGET]     e.g. do f.json dragonsBreath 10 · do f.json move 0 left
//   node tools/road-play.mjs try FILE KEY [AMOUNT] [TARGET]    what the page would preview, without doing it
import { readFileSync, writeFileSync } from 'node:fs';
import { Game, fmt, pct } from '../src/engine.js';
import { roadFight, roadEnds, ROAD } from '../src/road-fights.js';
import { applyChoice, whyIllegal, mulberry32 } from '../src/ai-sim.js';
import { think } from '../src/road-ai.js';

const [cmd, file, key, amount = '0', target = ''] = process.argv.slice(2);
const flag = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
let meta;
let g;
const rng = () => { meta.rolls++; return meta.rnd(); };
function setRng() { meta.rnd = mulberry32(meta.seed); for (let i = 0; i < meta.rolls; i++) meta.rnd(); }
if (cmd === 'new') {
  meta = { kind: flag('kind', 'advance'), seed: Number(flag('seed', 1)), rolls: 0, shown: 0 };
  setRng();
  g = new Game(roadFight(meta.kind), rng, ROAD);
} else {
  const s = JSON.parse(readFileSync(file, 'utf8'));
  meta = s.meta;
  setRng();
  g = Game.restore(s.game, roadFight(meta.kind), rng, ROAD);
}
const mine = { key, amount: Number(amount), target };
if (cmd === 'do') {
  const why = g.prompt.fighter === 0 ? whyIllegal(g, mine) : 'not your choice';
  if (why) { console.log(`Can't: ${why}`); process.exit(1); }
  applyChoice(g, mine);
}
if (cmd === 'try') {
  if (whyIllegal(g, mine)) { console.log(`Can't: ${whyIllegal(g, mine)}`); process.exit(1); }
  if (g.prompt.kind === 'reaction') { const r = g.reactionOutcome(key, Number(amount)); console.log(`${pct(r.chance)} to be hit for ${r.perHitText || r.total}; costs ${fmt(r.madraCost)} madra and ${fmt(r.delay)} ticks${r.interrupts ? '; a hit breaks what you have building' : ''}`); }
  else { const p = g.preview(g.current(), key, Number(amount), target); console.log([...p.lines, p.reason, p.warning].filter(Boolean).join('\n')); }
  process.exit(0);
}
while (!roadEnds(g) && !g.result && g.prompt.fighter === 1) applyChoice(g, think(g, 1, rng).choice);
const { rnd, ...keep } = meta;
for (const l of g.log.slice(meta.shown)) console.log(`  t=${fmt(l.time)} ${l.text}`);
writeFileSync(file, JSON.stringify({ meta: { ...keep, shown: g.log.length }, game: g.serialize() }));
for (const f of g.fighters) {
  console.log(`${f.name} (${f.stage}): health ${fmt(f.health)}/${f.stats.health}, spirit ${fmt(f.spirit)}/${f.stats.spirit}, madra ${fmt(f.madra)}/${f.stats.pool}, segment ${f.seg + 1} of ${g.arena.segments}${g.arena.cover.includes(f.seg) ? ' (cover)' : ''}, next turn in ${fmt(f.nextTurn - g.time)}${f.moving ? `, moving to ${f.moving.to + 1} (arrives in ${fmt(f.moving.end - g.time)})` : ''}`);
  for (const w of f.windups) { const p = g.windupProfile(w); const shape = p && p.shape ? ` on ${g.shapeText(g.areaShape(f, p, w.end))}` : ''; console.log(`   winding up: ${w.label}${w.madra ? ` (${w.madra} madra)` : ''}${shape}, in ${fmt(w.end - g.time)} · ${g.describeWindup(w)}`); }
  for (const z of f.zones) console.log(`   on the field: ${z.name} on ${g.shapeText(z.shape)} for ${fmt(z.until - g.time)} more; pulses in ${g.events.filter((e) => e.action.kind === 'zonePulse' && e.action.zone === z.id).map((e) => fmt(e.time - g.time)).join(' and ')} for ${g.hitResult(f, g.opponent(f), z.pulse).dmg}${g.hitResult(f, g.opponent(f), z.pulse).interrupts ? ', which breaks wind-ups' : ''}`);
  if (Object.keys(f.stances).length) console.log(`   up: ${g.activeStances(f).map((s) => s.name).join(', ')}`);
  if (f.paused) console.log(`   broken off: ${g.projectLabel(f.paused)}`);
}
console.log(`t=${fmt(g.time)}. A hit of ${fmt(g.threshold(g.fighters[0]))} or more breaks your wind-ups; ${fmt(g.threshold(g.fighters[1]))} breaks Kral's.`);
if (g.result) console.log(`OVER: ${g.result.draw ? 'draw' : `${g.fighters[g.result.winner].name} wins`} at t=${fmt(g.time)}`);
else if (g.prompt.kind === 'reaction') {
  const a = g.prompt.attack; const ro = g.reactionOptions();
  console.log(`REACT to ${a.profile.name}${a.profile.madra ? ` (${a.profile.madra} madra)` : ''}. Choices: take | dodge | block N (up to ${ro.block.maxBase}) | dodgeBlock N${ro.redirect.available ? ' | redirect' : ''}`);
  for (const c of ['take', 'dodge']) { const r = g.reactionOutcome(c, 0); console.log(`   ${c}: ${pct(r.chance)} to be hit for ${r.perHitText || r.total}, costs ${fmt(r.delay)} ticks${r.interrupts ? ', a hit breaks what you have building' : ''}`); }
  if (g.reactionOutcome('take', 0).interrupts) for (let m = 1; m <= ro.block.maxBase; m++) if (!g.reactionOutcome('block', m).interrupts) { console.log(`   block ${m} is the least that keeps your wind-ups (1 tick; paid even if it misses)`); break; }
} else if (g.prompt.kind === 'opportunity') console.log('Kral is leaving your segment. Choices: strike | let');
else {
  console.log('YOUR TURN. Choices:');
  for (const o of g.turnOptions(g.current())) { const m = o.slider ? o.slider.initial : 0; const p = g.preview(g.current(), o.key, m, o.key === 'move' ? 'toward' : ''); console.log(`   ${o.key}${o.slider ? ` N (${o.slider.min}–${o.slider.max})` : ''}${o.key === 'move' ? ' 0 left|right' : ''} · ${o.label}${o.slider && o.key !== 'wait' ? `, at ${m}` : ''}: ${p.enabled ? p.lines.slice(0, 2).join(' · ') : p.reason}`); }
}
