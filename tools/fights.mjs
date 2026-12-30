// Reads and replays fights played on the hosted game, the main one and every version.
//
//   node tools/fights.mjs list                 the newest fights (--all, --version breathe, --since 2026-12-27, --people)
//   node tools/fights.mjs show ID              the whole fight: each choice, who made it, what it did
//   node tools/fights.mjs show ID --board      also the board and the options before each choice
//   node tools/fights.mjs numbers ID           madra, waits, gaps and which actions each side used
//   node tools/fights.mjs save ID              print the record itself (JSON)
//
// The fights come from the repo's "fights" branch, which the "Fights" workflow copies from the
// site; --file PATH reads one record from a file instead. A fight is replayed on the code of the
// commit it was played on, taken from git, and only if that commit is on one of our own branches:
// a record can come from anyone. --code REF replays it on other code (it may then go differently).
//
// From a script:  import { fetchFights, readFight, replay } from './fights.mjs'
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRANCH = 'origin/fights';
const git = (...args) => execFileSync('git', ['-C', REPO, ...args], { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const r1 = (n) => Math.round(n * 10) / 10;

// ---------- getting them ----------
export function fetchFights() {
  git('fetch', '-q', 'origin', '+refs/heads/*:refs/remotes/origin/*');
}
export function listFights() {
  return JSON.parse(git('show', `${BRANCH}:index.json`)).fights;
}
export function readFight(id) {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error(`Not a fight's id: ${id}`);
  return JSON.parse(git('show', `${BRANCH}:fights/${id}.json`));
}

// ---------- the code it was played on ----------
const loaded = new Map();
async function engineAt(code) {
  if (loaded.has(code)) return loaded.get(code);
  let commit;
  try {
    commit = git('rev-parse', '--verify', '--quiet', '--end-of-options', `${code}^{commit}`).toString().trim();
  } catch { throw new Error(`The code this was played on (${code || 'not recorded'}) isn't in this repo. Try --code origin/main.`); }
  if (!git('branch', '-r', '--contains', commit).toString().trim()) throw new Error(`Commit ${commit} isn't on one of our branches, so it isn't run.`);
  const dir = mkdtempSync(join(tmpdir(), 'cradle-code-'));
  const src = join(dir, 'src');
  mkdirSync(src);
  for (const f of git('ls-tree', '--name-only', commit, 'src/').toString().split('\n').filter((x) => /^src\/[A-Za-z0-9_-]+\.js$/.test(x))) {
    writeFileSync(join(dir, f), git('show', `${commit}:${f}`));
  }
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const engine = await import(pathToFileURL(join(src, 'engine.js')).href);
  loaded.set(code, engine);
  return engine;
}

// ---------- replaying ----------
const METHODS = new Set(['act', 'react', 'opportunity', 'setDrawOffer']);

// Steps through a fight. Each step is { game, choice, log, took, by, fighter, method, args, part }:
// `before(step)` is called with the board as the player saw it, and then the step is yielded with
// the choice made and `log` holding the new lines. `game` is live, so read what you need from it
// before going on. At the end, returns { matches, why }. (engine: an engine module to use as is.)
export async function* replay(record, { code = null, engine = null, before = () => {} } = {}) {
  let game = null;
  let short = false;
  let left = 0;
  for (const [n, part] of record.parts.entries()) {
    const { Game } = engine || await engineAt(code || part.code);
    const rolls = [...part.rolls];
    const state = { log: [], history: [], ...JSON.parse(JSON.stringify(part.from)) };
    game = Game.restore(state, [], () => { if (!rolls.length) short = true; return rolls.length ? rolls.shift() : 0.5; });
    if (state.arena) game.arena = state.arena;
    for (const [took, fighter, who, method, ...args] of part.choices) {
      if (!METHODS.has(method)) throw new Error(`Unknown choice: ${method}`);
      const step = { game, took, fighter, by: record.who[who], method, args, part: n, time: game.time, kind: game.prompt && game.prompt.kind };
      before(step);
      const at = game.log.length;
      game[method](...args);
      step.log = game.log.slice(at);
      yield step;
    }
    left += rolls.length;
  }
  const why = [];
  if (short) why.push('it ran out of recorded rolls');
  if (left) why.push(`${left} recorded rolls were left over`);
  if (Math.abs(game.time - record.time) > 0.11) why.push(`it ended at t=${r1(game.time)}, not t=${record.time}`);
  game.fighters.forEach((f, i) => {
    for (const k of ['health', 'spirit', 'madra']) if (Math.abs(f[k] - record.fighters[i][k]) > 0.11) why.push(`${f.name}'s ${k} is ${r1(f[k])}, not ${record.fighters[i][k]}`);
  });
  return { matches: !why.length, why: why.join('; ') };
}

// ---------- printing ----------
const resultText = (r) => {
  if (r.kind === 'old log') return '';
  const x = r.result;
  if (!x) return 'unfinished';
  if (x.text) return x.text;
  return x.draw ? 'draw' : `${r.fighters[x.winner]?.name} wins`;
};
const versionText = (r) => r.version || 'main';

export function choiceText(game, fighter, method, args) {
  const [key, amount, target] = args;
  if (method === 'setDrawOffer') return args[1] ? 'offers a draw' : 'withdraws the draw offer';
  const f = game.fighters[fighter];
  const bare = String(key).replace(/^drop:/, '');
  const t = method === 'act' ? game.tech(f, bare) : null;
  const name = t ? `${key.startsWith('drop:') ? 'drop ' : ''}${t.name}${t.label && t.label !== t.name ? ` (${t.label})` : ''}` : key;
  return [name, amount ? `${r1(amount)}${method === 'act' && key !== 'wait' ? ' madra' : method === 'react' ? ' madra' : ' ticks'}` : '', ...String(target || '').split('>').map((x, i) => (!x ? '' : i ? `stepping ${x}` : `at ${x}`))].filter(Boolean).join(', ');
}

export function boardText(game) {
  const lines = game.fighters.map((f) => {
    const up = game.activeStances(f).map((s) => s.name);
    const wind = f.windups.map((w) => `${w.label} at t=${r1(w.end)}`);
    const made = f.constructs.map((c) => `${c.name} ${r1(c.hp)} HP`);
    return `    ${f.name}: health ${r1(f.health)}/${f.stats.health}, spirit ${r1(f.spirit)}/${f.stats.spirit}, madra ${r1(f.madra)}/${f.stats.pool}, segment ${f.seg + 1}, next turn t=${r1(f.nextTurn)}`
      + (up.length ? `, up: ${up.join(', ')}` : '') + (wind.length ? `, winding up: ${wind.join('; ')}` : '') + (made.length ? `, has: ${made.join('; ')}` : '');
  });
  const p = game.prompt;
  if (p.kind === 'turn') lines.push(`    could: ${game.turnOptions(game.current()).map((o) => `${o.key}${o.slider ? ` ${r1(o.slider.min)}-${r1(o.slider.max)}` : ''}`).join(', ')}`);
  if (p.kind === 'reaction') {
    const o = game.reactionOptions();
    lines.push(`    against ${p.attack.profile.name}: ${o.dodge.available ? `dodge costs ${r1(o.dodge.delay)} ticks, ` : ''}block up to ${r1(o.block.maxBase)} madra${o.redirect.available ? ', redirect' : ''}`);
  }
  return lines.join('\n');
}

function heading(r) {
  const who = r.who && r.who.length ? `, played by ${r.who.join(' and ')}` : r.settings ? ` (settings when sent: ${r.settings})` : '';
  return `${r.id} · ${versionText(r)} · saved ${r.saved || '?'} · ${r.key ? "from a browser with the sync key" : 'from a browser without the key, so anyone could have sent it'}\n`
    + `${r.fighters ? r.fighters.map((f) => `${f.name} (${f.path}) health ${f.health}, spirit ${f.spirit}, madra ${f.madra}`).join('\n') : r.title}\n`
    + `${resultText(r)}${r.time != null ? ` at t=${r.time}` : ''}${who}\n`;
}

async function show(r, { board, code }) {
  console.log(heading(r));
  if (r.text || r.log) { console.log(r.text || r.log.join('\n')); console.log('\nOnly the log was kept for this one, so it can\'t be replayed.'); return; }
  let text = '';
  const steps = replay(r, {
    code,
    before: (s) => { text = `t=${r1(s.time)}  ${s.game.fighters[s.fighter].name} [${s.by}, ${s.took}s]: ${choiceText(s.game, s.fighter, s.method, s.args)}${board ? `\n${boardText(s.game)}` : ''}`; },
  });
  let part = 0;
  for (;;) {
    const { value, done } = await steps.next();
    if (done) { console.log(value.matches ? '\nThe replay matches how it ended.' : `\nThe replay doesn't match: ${value.why}.`); return; }
    if (value.part !== part) { part = value.part; console.log('--- the page was reloaded with newer code ---'); }
    console.log(text);
    for (const l of value.log) console.log(`      t=${r1(l.time)} ${l.text}`);
  }
}

// What each side did with its madra and time, to answer "was there ever a gap?".
async function numbers(r, { code }) {
  console.log(heading(r));
  const sides = [0, 1].map(() => ({ used: {}, reacted: {}, waited: 0, turns: 0, low: Infinity, dry: 0, secs: 0, choices: 0 }));
  const steps = replay(r, {
    code,
    before: (s) => {
      const x = sides[s.fighter];
      const f = s.game.fighters[s.fighter];
      x.choices++; x.secs += s.took;
      x.low = Math.min(x.low, f.madra);
      if (f.madra < 8) x.dry++;
      const to = s.method === 'act' ? x.used : x.reacted;
      if (s.method === 'act') x.turns++;
      if (s.method !== 'setDrawOffer') to[s.args[0]] = (to[s.args[0]] || 0) + 1;
      if (s.args[0] === 'wait') x.waited += s.args[1] || 0;
    },
  });
  let end;
  for (;;) { const s = await steps.next(); if (s.done) { end = s.value; break; } }
  const list = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || 'none';
  sides.forEach((x, i) => {
    console.log(`${r.fighters[i].name}: ${x.turns} turns (${list(x.used)}); answers to attacks: ${list(x.reacted)}`);
    console.log(`  waited ${r1(x.waited)} ticks in all; lowest madra when choosing ${x.choices ? r1(x.low) : '?'}; ${x.dry} of ${x.choices} choices with under 8 madra; ${x.choices ? r1(x.secs / x.choices) : 0}s a choice`);
  });
  console.log(end.matches ? 'The replay matches how it ended.' : `The replay doesn't match, so treat these with care: ${end.why}.`);
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
  const [what, id] = args;
  const file = opt('--file');
  if (!file) { try { fetchFights(); } catch (e) { console.error(`Couldn't fetch the newest fights, so these may be old: ${String(e.stderr || e.message).trim()}`); } }
  if (what === 'list') {
    const since = opt('--since') || '';
    const version = opt('--version');
    const all = listFights().filter((r) => r.saved >= since && (!version || versionText(r) === version)
      && (!args.includes('--people') || !/^agent/.test([...(r.who || []), r.settings || ''].filter((w) => !/^(computer|Claude)/.test(w)).join())));
    for (const r of args.includes('--all') ? all : all.slice(0, 25)) {
      console.log([r.id, r.saved, versionText(r).padEnd(10), r.key ? 'key' : 'open', r.fighters ? r.fighters.map((f) => f.name).join(' v ') : r.title, resultText(r),
        r.time != null ? `t=${r.time}` : '', r.choices ? `${r.choices} choices` : 'log only', (r.who || []).join(' / ') || r.settings].filter(Boolean).join('  '));
    }
    if (!all.length) console.log('No fights match.');
    return;
  }
  if (!['show', 'numbers', 'save'].includes(what) || !(file || id)) {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport ')[0].replace(/^\/\/ ?/gm, ''));
    process.exitCode = 1;
    return;
  }
  const r = file && existsSync(file) ? { id: 'from a file', ...JSON.parse(readFileSync(file, 'utf8')) } : readFight(id);
  if (what === 'save') console.log(JSON.stringify(r));
  else if (what === 'numbers' && !(r.parts && r.parts.length)) console.log(`${heading(r)}\nOnly the log was kept for this one. Use show.`);
  else await (what === 'show' ? show : numbers)(r, { board: args.includes('--board'), code: opt('--code') });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
