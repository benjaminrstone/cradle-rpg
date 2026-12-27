// Checks for the computer opponent, separate from the rules' own regression check:
//   1. the fast copy plays by exactly the engine's rules, and copies don't affect each other;
//   2. a view holds nothing the side hasn't been shown;
//   3. every bot only ever picks choices the engine takes, with every kind of technique.
//
//   node tests/ai.mjs
import assert from 'node:assert/strict';
const { Game } = await import('../src/engine.js');
const { PATHS, statsFrom } = await import('../src/data.js');
const { TEMPLATES, compilePath, defaultKnobs } = await import('../src/paths.js');
const { SimGame, copyGame, viewFor, legalChoices, applyChoice, whyIllegal, mulberry32 } = await import('../src/ai-sim.js');
const { goodMoves } = await import('../src/ai-moves.js');
const { createBot } = await import('../src/ai-bots.js');
await import('../src/ai-opponent.js');
const { roster, fight } = await import('../tools/arena.mjs');

// A fighter whose Path has one of every technique template, and a second with aimed areas.
const entry = (template, knobs = {}, i = 0) => ({ uid: `${template}${i}`, template, name: `Test ${template}`, cost: 0, flavor: '', knobs: { ...defaultKnobs(template), ...knobs } });
const pathWith = (id, techniques) => compilePath({ id, name: id, summary: '', element: '', madraName: 'Test', color: '#7fd1c7', signatureStat: 'control', efficiencyMult: 1, sharpness: 1, selfBurn: id === 'aimed', techniques });
const custom = (id, pathDef, extra = {}) => ({ id, name: id, path: pathDef.id, pathDef, stage: 'Lowgold', theme: 'pure', stats: statsFrom({ control: 1, pool: 1 }), traits: [], weapon: null, techniques: pathDef.techniques, ...extra });
const EVERY = custom('every', pathWith('every', Object.keys(TEMPLATES).map((t) => entry(t))), { traits: ['swordArms'], weapon: { name: 'sword', blade: true, damage: 2 } });
const AIMED = custom('aimed', pathWith('aimed', [
  entry('area', { aim: 'set', maxRange: 2 }), entry('zone', { aim: 'set', slowPerMadra: 2 }), entry('line', { beam: 3 }), entry('ruler', { aim: 'set', spread: 0 }),
  entry('stance', { redirect: true, buildUp: true, dr: 3 }), entry('striker', { dtype: 'spiritual' }), entry('disrupt', { fixedCost: 5 })]));
const ALL = [...roster(), EVERY, AIMED];
const pairs = ALL.flatMap((a) => ALL.filter((b) => b !== a).map((b) => [a, b]));

const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const bare = (g) => { const { log, history, rng, nextId, script, odds, ...rest } = g; return JSON.parse(JSON.stringify(rest)); };

let decisions = 0;
pairs.forEach((defs, k) => {
  const rnd = mulberry32(k + 1);
  const real = new Game(defs, mulberry32(k + 100));
  let sim = copyGame(real, mulberry32(k + 100));
  // Same dice in both: the sim's own roll reads them the engine's way here.
  const engineRoll = Game.prototype.rollHit;
  for (let d = 0; d < 70 && !real.result; d++) {
    const i = real.prompt.fighter;
    const legal = legalChoices(real);
    assert.deepEqual(legalChoices(sim), legal, 'the copy offers the same choices');
    for (const c of goodMoves(sim)) assert.equal(whyIllegal(real, c), '', `a suggested move is legal: ${JSON.stringify(c)}`);

    const view = viewFor(real, i);
    const o = real.fighters[1 - i];
    const shown = new Set(o.seen.map((id) => { const t = real.tech(o, id); return t.card || t.id; }));
    for (const t of view.techList(view.fighters[1 - i])) assert.ok(t.guess || shown.has(t.card || t.id), `${t.name} hasn't been shown`);

    const before = JSON.stringify(bare(sim));
    const branch = copyGame(sim, rnd);
    for (let n = 0; n < 6 && !branch.result; n++) applyChoice(branch, pick(legalChoices(branch), rnd));
    assert.equal(JSON.stringify(bare(sim)), before, 'playing on in a copy leaves the original alone');

    const keys = [...new Set(legal.map((c) => c.key))];
    const key = pick(keys, rnd);
    const c = pick(legal.filter((x) => x.key === key), rnd);
    sim = copyGame(sim);
    sim.rollHit = engineRoll;
    applyChoice(real, c);
    applyChoice(sim, c);
    delete sim.rollHit;
    assert.deepEqual(bare(sim), bare(real), `same rules after ${JSON.stringify(c)}`);
    decisions++;
  }
});
assert.ok(new SimGame(ALL.slice(0, 2), mulberry32(1)).prompt, 'a copy can start a fight too');
console.log(`The fast copy matches the engine over ${pairs.length} fights (${decisions} decisions).`);

for (const name of ['random', 'quick', 'greedy', 'playouts', 'opponent:level=easy', 'opponent:level=hardest']) {
  const t0 = performance.now();
  const quick = name === 'random' || name === 'quick';
  const some = pairs.filter((_, k) => quick || k % 4 === 0);
  some.forEach((defs, k) => {
    const bot = createBot(name);
    const rec = fight(defs, [bot, bot], k + 1, { sims: quick ? null : 40, maxDecisions: quick ? 250 : 120 });
    assert.deepEqual(rec.illegal, [], `${name} picks legal choices`);
  });
  console.log(`${name}: ${some.length} fights, every choice legal (${((performance.now() - t0) / 1000).toFixed(1)}s).`);
}
