// Improved techniques (src/upgrades.js): the rules on taking upgrades, that every upgrade does something,
// and that fights with any mix of them play to the end, survive a save, and replay.
//   node tests/upgrades.mjs [fights]
import assert from 'node:assert/strict';
import { Game } from '../src/engine.js';
import { FIGHTERS } from '../src/data.js';
import { STAGES, UPGRADES, KINDS, upgradesOf, mostOf, upgradeText, improve, legalUpgrades, randomUpgrades, whyNotUpgrade, countIn, countUpgrades, techniquesOf, canImprove } from '../src/upgrades.js';
import { viewFor, applyChoice, legalChoices, mulberry32, packView, unpackView } from '../src/ai-sim.js';
import { createBot } from '../src/ai-bots.js';
import '../src/ai-opponent.js';
import { table, written } from '../tools/upgrade_table.mjs';

const lindon = FIGHTERS.find((f) => f.id === 'lindon');
const yerin = FIGHTERS.find((f) => f.id === 'yerin');
const both = [lindon, yerin];
let checks = 0;
const ok = (v, what) => { checks++; assert.ok(v, what); };

// ---------- taking upgrades ----------
for (const [stage, { slots, uses }] of Object.entries(STAGES)) {
  for (const def of both) {
    for (let seed = 1; seed <= 60; seed++) {
      const taken = randomUpgrades(def, 99, stage, mulberry32(seed));
      assert.deepEqual(legalUpgrades(def, taken, stage), taken, 'a random set is a legal one');
      for (const t of techniquesOf(def)) {
        const one = taken[t.id] || {};
        const all = upgradesOf(t.id);
        const n = (test) => all.filter(test).reduce((s, x) => s + (one[x.key] || 0), 0);
        ok(countIn(one) <= slots, 'no more upgrades than the stage holds');
        ok(n((s) => s.kind === 'use') <= uses, 'no more new uses than the stage holds');
        ok(n((s) => KINDS[s.kind].sharpens) <= slots / 2, 'at least half change its use');
        ok(all.every((s) => (one[s.key] || 0) <= mostOf(s)), 'no more of one upgrade than there is');
      }
    }
  }
}
ok(whyNotUpgrade('dragonsBreath', 'orb', {}, 'lowgold'), 'no new uses at Lowgold');
ok(countUpgrades(randomUpgrades(lindon, 5, 'highgold', mulberry32(4))) === 5, 'as many upgrades as asked for');
ok(!canImprove(FIGHTERS.find((f) => f.id === 'ziel')), 'Ziel has no upgrades yet');

// ---------- every upgrade changes its technique, and leaves the others alone ----------
for (const def of both) {
  const plain = JSON.stringify(techniquesOf(def));
  for (const t of techniquesOf(def)) {
    for (const s of upgradesOf(t.id)) {
      const f = improve(def, { [t.id]: { [s.key]: 1 } });
      const others = (list) => JSON.stringify(list.filter((x) => (x.card || x.id) !== t.id));
      ok(JSON.stringify(f.techniques) !== plain, `${t.id}.${s.key} does something`);
      ok(others(f.techniques) === others(techniquesOf(def)), `${t.id}.${s.key} leaves the rest alone`);
      ok(upgradeText(t, s.key).length > 5, `${t.id}.${s.key} says what it does`);
      ok(new Set(f.techniques.map((x) => x.id)).size === f.techniques.length, 'no two techniques share an id');
    }
  }
  ok(JSON.stringify(techniquesOf(def)) === plain, 'improving leaves the fighter it came from alone');
  ok(improve(def, {}) === def, 'no upgrades, no change');
  const twice = improve(improve(def, randomUpgrades(def, 6, 'truegold', mulberry32(3))), {});
  ok(JSON.stringify(techniquesOf(twice)) === plain, 'the plain techniques stay known');
}

ok(table() === written(), 'techniques.md lists the upgrades as they are (node tools/upgrade_table.mjs --write)');

// ---------- what they do on the board ----------
{
  const g = new Game([improve(lindon, { burningCloak: { reach: 1, lasting: 1 }, dragonsBreath: { steady: 1, lasting: 1 } }), yerin], mulberry32(1));
  const [L, Y] = g.fighters;
  ok(g.specOf(g.attackProfile(L, 'strike')).max === 1, 'a strike reaches the next segment');
  L.stances.burningCloak = { raisedAt: 0 };
  ok(g.specOf(g.attackProfile(L, 'strike')).max === 2, 'and one further with the improved Cloak up');
  g.breakStances(L);
  ok(L.stances.burningCloak && L.stances.burningCloak.endsAt === g.time + UPGRADES.burningCloak.lasting.size, 'the Cloak holds on after it breaks');
  L.windups.push({ eventId: 99, steady: 2, start: 0, end: 5, madra: 5, label: 'steady' });
  const t = g.threshold(L);
  ok(g.brokenBy(L, t * 1.5).length === 0 && g.brokenBy(L, t * 2).length === 1, 'a steadier wind-up takes a bigger hit');
  const before = Y.health;
  g.resolveAttack(L, Y, { ...g.attackProfile(L, 'dragonsBreath', 15), area: true, landed: { lo: 0, hi: 8, origin: 0, shape: 'spread', spread: 9 } }, 1, false, 0);
  const burn = g.events.find((e) => e.action.kind === 'afterburn');
  ok(burn && burn.action.dmg === Math.round((before - Y.health) * UPGRADES.dragonsBreath.lasting.size), 'a hit burns on for its share');
}

// ---------- a step with an upgraded technique ----------
{
  const g = new Game([improve(yerin, { endlessSword: { reach: 1 } }), lindon], mulberry32(2));
  const Y = g.fighters[0];
  const amount = 10;
  ok(g.plan(Y, 'endlessSword', amount, '>left').enabled, 'Endless Sword with Reach still carries a step around you');
  ok(!g.plan(Y, 'endlessSword', amount, '5>left').enabled, 'but not once it is set on a segment');
  ok(g.plan(Y, 'endlessSword', amount, '5').enabled, 'and it can still be set on one');
  g.act('endlessSword', amount, '5');
  ok(Y.windups[0] && !Y.moving && g.areaShape(Y, g.windupProfile(Y.windups[0])).origin === 4, 'set on segment 5, it lands there');
}
for (const def of both) for (const t of techniquesOf(def)) for (const s of upgradesOf(t.id)) {
  const carries = (d) => { const g = new Game([d, lindon]); return g.carriesStep(g.tech(g.fighters[0], t.id)); };
  ok(carries(def) === carries(improve(def, { [t.id]: { [s.key]: 1 } })), `${t.id}.${s.key} doesn't cost the technique its step`);
}

// ---------- whole fights ----------
const fights = Number(process.argv[2] || 60);
const used = new Set();
for (let seed = 1; seed <= fights; seed++) {
  const rng = mulberry32(seed);
  const stage = Object.keys(STAGES)[seed % 3];
  const defs = both.map((d) => improve(d, randomUpgrades(d, 2 + Math.floor(rng() * 16), stage, rng), stage));
  if (seed % 4 === 0) defs.reverse();
  let g = new Game(defs, rng);
  const bot = createBot(seed % 2 ? 'random' : 'quick');
  for (let n = 0; n < 700 && !g.result; n++) {
    const i = g.prompt.fighter;
    // The computer never picks something it can't do.
    if (n % 9 === 0) for (const c of legalChoices(g, { waitUpgrade: 5 })) if (g.prompt.kind === 'turn') ok(g.plan(g.fighters[i], c.key, c.amount, c.target).enabled, `${c.key} can be done`);
    if (n % 25 === 0) {
      // Save and carry on, as a reload does.
      const saved = JSON.parse(JSON.stringify(g.serialize()));
      g = Game.restore(saved, saved.fighters.map((f) => ({ ...improve(FIGHTERS.find((d) => d.id === f.id), f.improved), stage: f.stage })), rng);
    }
    const was = `${g.decision}:${g.time}:${g.events.length}:${JSON.stringify(g.fighters.map((f) => Object.keys(f.stances)))}`;
    const c = bot.choose(unpackView(packView(viewFor(g, i, rng)), rng), { rng });
    if (g.prompt.kind === 'turn') used.add(c.key);
    applyChoice(g, c);
    ok(`${g.decision}:${g.time}:${g.events.length}:${JSON.stringify(g.fighters.map((f) => Object.keys(f.stances)))}` !== was, `${c.key} moved the fight on`);
    for (const f of g.fighters) ok([f.health, f.spirit, f.madra, f.nextTurn].every(Number.isFinite), 'the numbers stay numbers');
    for (const x of g.upcoming()) ok(!/undefined|NaN/.test(`${x.label}${x.detail || ''}`), `the queue reads right: ${x.label} ${x.detail}`);
  }
  for (const l of g.log) ok(!/undefined|NaN/.test(l.text), `the log reads right: ${l.text}`);
}
const never = both.flatMap((d) => improve(d, Object.fromEntries(techniquesOf(d).map((t) => [t.id, Object.fromEntries(upgradesOf(t.id).filter((s) => s.kind === 'use').map((s) => [s.key, 1]))]))).techniques).filter((t) => !used.has(t.id)).map((t) => t.id);
if (fights >= 60) ok(!never.length, `every use came up at least once (not: ${never.join(', ')})`);
console.log(`Upgrades: ${checks} checks passed over ${fights} fights.`);
