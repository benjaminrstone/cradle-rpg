// Checks saved fights from end to end: the page's recorder (src/record.js, on a stand-in page),
// the server's checks and list (serve.py, fights.py), and the replay (tools/fights.mjs).
//
//   node tests/fights.mjs        (a few seconds; needs python3)
// It uses its own server and a temporary folder, and never touches the hosted site.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'test-key';
const CODE = 'a'.repeat(40);
const tmp = mkdtempSync(join(tmpdir(), 'cradle-fights-'));
const data = join(tmp, 'data');
mkdirSync(data);
writeFileSync(join(data, 'sync.key'), KEY);
// A version, to check that fights keep to their own folder.
const version = join(tmp, 'versions', 'one');
mkdirSync(version, { recursive: true });
for (const f of ['index.html', 'styles.css', 'src']) cpSync(join(repo, f), join(version, f), { recursive: true });
writeFileSync(join(version, 'version.json'), JSON.stringify({ title: 'One', summary: 'x', commit: CODE }));

const port = await new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => ok(p)); }); });
const env = { ...process.env, CRADLE_DATA: data, CRADLE_VERSIONS: join(tmp, 'versions'), PYTHONDONTWRITEBYTECODE: '1' };
delete env.CRADLE_SYNC_KEY;
const server = spawn('python3', [join(repo, 'serve.py'), String(port)], { env, stdio: ['ignore', 'ignore', 'inherit'] });
const site = `http://127.0.0.1:${port}/`;
const realFetch = globalThis.fetch;

const engine = await import('../src/engine.js');
const { Game } = engine;
const { FIGHTERS, statsFrom } = await import('../src/data.js');
const { compilePath, defaultKnobs, TEMPLATES } = await import('../src/paths.js');
const { legalChoices, applyChoice, mulberry32, viewFor, packView } = await import('../src/ai-sim.js');

// ---------- a stand-in page ----------
const saves = new Map();
let page = site;
let code = CODE;
const listeners = {};
let key = '';
const pending = [];
globalThis.localStorage = {
  getItem: (k) => (k === 'syncKey' && key ? key : saves.get(k) ?? null), setItem: (k, v) => saves.set(k, String(v)), removeItem: (k) => saves.delete(k),
  key: (i) => [...saves.keys()][i] ?? null, get length() { return saves.size; },
};
globalThis.document = {
  visibilityState: 'visible', addEventListener: (k, f) => { listeners[k] = f; },
  documentElement: { dataset: {} },
  querySelector: (q) => { assert.equal(q, 'script[data-code]'); return { dataset: { code } }; },
};
globalThis.fetch = (url, opts) => { const p = realFetch(new URL(url, page), opts); pending.push(p); return p; };
const settle = async () => { while (pending.length) await pending.shift(); await new Promise((ok) => setTimeout(ok, 5)); };

const { track, sendFight, rescueFights } = await import('../src/record.js');
const { replay } = await import('../tools/fights.mjs');

const list = async () => (await (await realFetch(`${site}api/fights`)).json()).fights;
const one = async (id) => (await realFetch(`${site}api/fights/${id}`)).json();
const send = (body, { at = '', withKey = false } = {}) => realFetch(`${site}${at}api/fight`, {
  method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: withKey ? { 'X-Sync-Key': KEY } : {},
}).then((r) => r.status);

let n = 0;
const begin = (defs) => { const g = new Game(defs); g.id = `game${n++}`; return g; };
const by = (i) => (i === 0 ? 'person' : 'computer (Medium, presser)');
function play(game, rnd, most = Infinity) {
  for (let d = 0; d < most && !game.result; d++) {
    const all = legalChoices(game);
    const keys = [...new Set(all.map((c) => c.key))].filter((k) => k !== 'wait' || rnd() < 0.1);
    const k = keys[Math.floor(rnd() * keys.length)] || 'wait';
    const of = all.filter((c) => c.key === k);
    if (rnd() < 0.03) { game.setDrawOffer(0, !game.drawOffers[0]); sendFight(game); }
    viewFor(game, 0); // the computer looks at the board, which mustn't show up in the record
    applyChoice(game, of[Math.floor(rnd() * of.length)]);
    sendFight(game);
  }
}
async function check(record) {
  const steps = replay(record, { engine });
  const log = [];
  for (;;) {
    const { value, done } = await steps.next();
    if (done) { assert.ok(value.matches, value.why); return log; }
    log.push(...value.log.map((l) => l.text));
  }
}
const reload = (game, defs = game.fighters) => { const g = Game.restore(JSON.parse(JSON.stringify(game.serialize())), defs); track(g, by); return g; };

try {
  for (let i = 0; ; i++) { try { await realFetch(site); break; } catch (e) { if (i > 50) throw e; await new Promise((ok) => setTimeout(ok, 100)); } }

  // ---------- recording and replaying ----------
  const rnd = mulberry32(7);
  const entry = (template, i) => ({ uid: `t${i}`, template, name: `Test ${template}`, cost: 0, flavor: 'My own words', knobs: defaultKnobs(template) });
  const pathDef = compilePath({ id: 'mine', name: 'Path of Benjamin', summary: 'Private words', element: '', madraName: 'Benjamin madra', color: '#7fd1c7', signatureStat: 'control', efficiencyMult: 1, sharpness: 1, selfBurn: false, techniques: Object.keys(TEMPLATES).map(entry) });
  const built = { id: 'b-1', name: 'Uncle "Bob" Smith', path: 'mine', pathDef, stage: 'Lowgold', theme: 'pure', stats: statsFrom({ control: 1 }), traits: [], weapon: null, techniques: pathDef.techniques, isBuild: true };
  const roster = [...FIGHTERS, built];
  let fights = 0;
  let biggest = 0;
  for (const a of roster) for (const b of roster) {
    if (a === b) continue;
    const defs = [a, b];
    let g = begin(defs);
    track(g, by);
    assert.deepEqual(Object.keys(packView(viewFor(g, 0))).filter((k) => ['act', 'react', 'rng'].includes(k)), [], "the recorder doesn't leak into the computer's view");
    play(g, rnd, 12);
    g = reload(g, defs);                       // the same code: the record carries on
    play(g, rnd, 12);
    if (fights % 3 === 0) { code = 'b'.repeat(40); g = reload(g, defs); code = CODE; } // new code: a new part
    play(g, rnd, 400);
    await settle();
    const r = JSON.parse(saves.get('fightRecord'));
    biggest = Math.max(biggest, saves.get('fightRecord').length);
    if (!r.over) { document.visibilityState = 'hidden'; listeners.visibilitychange(); document.visibilityState = 'visible'; await settle(); }
    const [top] = (await list()).filter((x) => x.fighters.every((f, i) => f.health === r.fighters[i].health) && x.time === r.time);
    assert.ok(top, 'the fight reached the server');
    assert.equal(top.choices, r.parts.reduce((s, p) => s + p.choices.length, 0));
    assert.equal(top.key, false);
    const saved = await one(top.id);
    assert.deepEqual(saved.parts.map((p) => p.code), r.parts.filter((p, i) => !i || p.choices.length).map((p) => p.code), 'a reload onto new code starts a new part, and any other reload carries on');
    assert.ok(!JSON.stringify(await list()).includes(r.id) && !JSON.stringify(saved).includes(r.id), 'the secret id stays secret');
    assert.ok(!/Bob|Benjamin|My own words|Private words|b-1"?,"name":"Uncle/.test(JSON.stringify(saved)), 'typed names are left out');
    const log = await check(saved);
    if (a !== built && b !== built) assert.deepEqual(log.slice(-5), g.log.slice(-5).map((l) => l.text), 'the replay says the same things');
    fights++;
  }
  console.log(`${fights} fights recorded, sent and replayed exactly (the longest is ${Math.round(biggest / 1000)} KB).`);

  // ---------- fights from before there were records ----------
  const old = begin([FIGHTERS[0], built]);
  old.id = 'oldone';
  play(old, rnd, 30);
  old.result = { winner: 0 };
  saves.clear();
  saves.set('currentFight', JSON.stringify(old.serialize()));
  saves.set('v/one/currentFight', JSON.stringify({ ...old.serialize(), id: 'oldtwo' }));
  saves.set('v/gone/currentFight', JSON.stringify({ ...old.serialize(), id: 'oldthree' }));
  saves.set('v/one/computerLevel', 'hard');
  rescueFights();
  await settle(); await settle(); await settle();
  const rescued = (await list()).filter((r) => r.kind === 'log');
  assert.deepEqual(rescued.map((r) => r.version).sort(), ['', '', 'one'], 'each goes to its version, or the main game if that is gone');
  const fromOne = await one(rescued.find((r) => r.version === 'one').id);
  assert.match(fromOne.settings, /^person played, version one, .*hard/);
  assert.ok(fromOne.log.length > 5 && !JSON.stringify(fromOne).includes('Bob'));
  assert.ok(existsSync(join(data, 'versions', 'one', 'fights', `${fromOne.id}.json`)));
  rescueFights();
  assert.equal(pending.length, 0, 'they are sent once');

  // ---------- what the server takes ----------
  const good = () => {
    const g = begin([FIGHTERS[0], FIGHTERS[1]]);
    return { format: 2, id: `secret-secret-${n}`, who: ['person'], time: 1, result: null, rolls: undefined, fighters: [{ name: 'A', path: 'b' }, { name: 'C', path: 'd' }],
      parts: [{ code: CODE, from: g.serialize(), rolls: [0.5], choices: [[1.5, 0, 0, 'act', 'strike', 0, '']] }] };
  };
  const tweak = (f) => { const r = good(); f(r); return r; };
  assert.equal(await send(good()), 204);
  const refused = {
    'not JSON': '{', 'a list': [], 'another format': tweak((r) => { r.format = 1; }), 'a short id': tweak((r) => { r.id = 'x'; }),
    'an extra field': tweak((r) => { r.more = 1; }), 'a link': tweak((r) => { r.who = ['see https://x.y']; }), 'a line break': tweak((r) => { r.who = ['a\nb']; }),
    'an escape code': tweak((r) => { r.fighters[0].name = '\u001b[2J'; }), 'long text': tweak((r) => { r.parts[0].from.x = 'x'.repeat(501); }),
    'a method that is not a choice': tweak((r) => { r.parts[0].choices[0][3] = 'constructor'; }), 'code that is not a commit': tweak((r) => { r.parts[0].code = 'main'; }),
    'a roll of 1': tweak((r) => { r.parts[0].rolls = [1]; }), 'an unknown player': tweak((r) => { r.parts[0].choices[0][2] = 3; }), 'nothing in it': tweak((r) => { r.parts = []; }),
    'deep nesting': '['.repeat(20000) + ']'.repeat(20000), 'too much': JSON.stringify(good()).padEnd(100_001),
    'a prototype': JSON.stringify(good()).replace('"from":{', '"from":{"__proto__":{},'), 'not a number': JSON.stringify(good()).replace('"time":1', '"time":NaN'),
  };
  for (const [what, body] of Object.entries(refused)) assert.equal(await send(body), 400, what);

  // A later, longer record of a fight replaces the earlier one; a shorter one or one after the end doesn't.
  const grow = good();
  const mine = async () => (await list()).find((r) => r.fighters?.[0].name === 'Grow'); // an old log has no fighters
  grow.fighters[0].name = 'Grow';
  await send(grow);
  grow.parts[0].choices.push(grow.parts[0].choices[0]);
  await send(grow);
  assert.equal((await mine()).choices, 2);
  await send({ ...grow, parts: [{ ...grow.parts[0], choices: grow.parts[0].choices.slice(0, 1) }] });
  assert.equal((await mine()).choices, 2);
  await send({ ...grow, result: { winner: 0 } }, { withKey: true });
  await send({ ...grow, result: { winner: 1 } });
  assert.deepEqual([(await mine()).result, (await mine()).key], [{ winner: 0 }, true]);

  // The Claude sync still needs the key, and a version's page can't list fights.
  for (const at of ['api/state', 'api/move', 'v/one/api/state', 'v/one/api/move']) {
    assert.equal((await realFetch(site + at)).status, 401);
    assert.equal((await realFetch(site + at, { method: 'POST', body: '{}' })).status, 401);
  }
  for (const at of ['v/one/api/fights', 'api/fights/..', 'api/fights/../sync.key', 'api/fights/aaaaaaaaaaaa', 'fights.py', 'release.json']) assert.equal((await realFetch(site + at)).status, 404, at);
  assert.match(await (await realFetch(`${site}v/one/`)).text(), new RegExp(`data-code="${CODE}"`));

  // A page that hasn't been updated still sends its log, with the key. Logs from before today stay put.
  const page1 = { gameId: 'zz', result: 'Lindon wins', time: 9.5, fighters: [{ name: 'Lindon', path: 'x' }, { name: 'Yerin', path: 'y' }], log: ['t=1 A hits.'] };
  assert.equal(await send(page1), 400);
  assert.equal(await send(page1, { withKey: true }), 204);
  assert.ok((await list()).some((r) => r.result && r.result.text === 'Lindon wins'));
  writeFileSync(join(data, 'fights', '2026-12-26-a-vs-b-x.md'), 'private');
  writeFileSync(join(data, 'fights', '2026-12-27-a-vs-b-x.md'), '# Lindon wins');
  const logs = (await list()).filter((r) => r.kind === 'old log');
  assert.deepEqual(logs.map((r) => r.title), ['2026-12-27-a-vs-b-x']);
  assert.equal((await one(logs[0].id)).text, '# Lindon wins');

  // Strangers can only add so many in an hour, and someone with the key isn't held up by that.
  const statuses = [];
  for (let i = 0; i < 14; i++) statuses.push(...await Promise.all(Array.from({ length: 5 }, () => send(good()))));
  assert.ok(statuses.includes(429) && statuses.every((s) => s === 204 || s === 429));
  assert.equal(await send(good(), { withKey: true }), 204);
  assert.ok((await list()).every((r) => r.version !== undefined && r.saved));
  const files = readdirSync(join(data, 'fights')).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 60 && files.every((f) => !readFileSync(join(data, 'fights', f), 'utf8').includes('secret-secret')));

  // Only the newest are kept.
  for (let i = 0; i < 210; i++) writeFileSync(join(data, 'fights', `${String(i).padStart(12, '0')}.json`), JSON.stringify({ saved: '2020-01-01', key: false, parts: [] }));
  await send(good(), { withKey: true });
  assert.ok((await list()).filter((r) => !r.key && !r.version).length <= 200);
  assert.ok((await mine()), 'the older ones go first');
  console.log('The server refuses what it should, keeps the sync locked, and lists what it may.');
} finally {
  server.kill();
  rmSync(tmp, { recursive: true, force: true });
}
