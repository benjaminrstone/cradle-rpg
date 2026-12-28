// A fight kept in a folder, for two players who each run commands: two Claude chats, or a
// chat and a person at a terminal. No app and no API. Each side sees the same board text the
// app's Claude player gets.
//
//   node tools/duel_table.mjs new DIR lindon yerin [--seed 3]   start a fight in DIR
//   node tools/duel_table.mjs wait DIR 0                        wait for side 0's decision, then show the board
//   node tools/duel_table.mjs move DIR 0 strike                 side 0 moves (same words as tools/duel_move.py:
//   node tools/duel_table.mjs move DIR 1 block 4                 key [amount] [@target], several joined by " , ")
//   node tools/duel_table.mjs move DIR 0 move @toward --note "closing in"
//   node tools/duel_table.mjs log DIR                           the whole fight log
//   node tools/duel_table.mjs new DIR lindon yerin --ai 1:hard:presser
//                                                               the computer plays side 1 (level, then style; both optional)
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { Game } = await import('../src/engine.js');
const { FIGHTERS } = await import('../src/data.js');
const { snapshot } = await import('../src/claude.js');
const { viewFor, applyChoice, whyIllegal } = await import('../src/ai-sim.js');
const { createBot } = await import('../src/ai-bots.js');
await import('../src/ai-opponent.js');

const [cmd, dir, ...rest] = process.argv.slice(2);
const file = dir && join(dir, 'fight.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mulberry32(s) {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// The dice pick up where they left off: the save keeps how many rolls were made.
function dice(seed, rolled) {
  const next = mulberry32(seed);
  const d = () => { d.rolled++; return next(); };
  d.rolled = 0;
  for (let i = 0; i < rolled; i++) d();
  return d;
}

function load() {
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  const defs = saved.ids.map((id) => FIGHTERS.find((f) => f.id === id));
  const rng = dice(saved.seed, saved.rolled);
  const game = Game.restore(saved.state, defs, rng);
  return { saved, game, rng };
}
function save(saved, game, rng) {
  saved.state = game.serialize();
  saved.rolled = rng.rolled;
  writeFileSync(`${file}.tmp`, JSON.stringify(saved));
  renameSync(`${file}.tmp`, file);
}
function board(game, saved, side) {
  const text = spawnSync('python', ['-c', 'import sys, json\nsys.stdout.reconfigure(encoding="utf-8")\nsys.stdin.reconfigure(encoding="utf-8")\nfrom claude_player import describe\nprint(describe(json.load(sys.stdin)))'],
    { cwd: root, input: JSON.stringify(snapshot(game, side, saved.errors[side] || '')), encoding: 'utf8' });
  if (text.status !== 0) throw new Error(text.stderr);
  const note = saved.notes[side] ? `\nYour note from your last decision: ${saved.notes[side]}\n` : '';
  // Plain characters, so the board reads the same in any terminal.
  return text.stdout.replace(/\u00b7/g, '|').replace(/[\u2212\u2013\u2014]/g, '-').replace(/\u2019/g, "'") + note;
}

// The computer's moves, if it has a side, until it's the other side's decision.
function computerPlays(saved, game) {
  if (!saved.ai) return;
  const bot = createBot('opponent', { level: saved.ai.level, style: saved.ai.style });
  while (!game.result && game.prompt.fighter === saved.ai.side) {
    const c = bot.choose(viewFor(game, saved.ai.side), { rng: Math.random });
    const kind = game.prompt.kind;
    const why = whyIllegal(game, c);
    if (why) throw new Error(`The computer chose ${JSON.stringify(c)}: ${why}`);
    saved.moves.push({ t: game.time, side: saved.ai.side, kind, actions: [{ key: c.key, amount: c.amount, target: c.target }], weighed: (c.why || []).slice(0, 4).map((x) => `${x.key} ${x.amount || ''}${x.target ? `@${x.target}` : ''} ${x.value.toFixed(2)}`) });
    applyChoice(game, c);
  }
}

if (cmd === 'new') {
  const ids = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] || '').startsWith('--')).slice(0, 2);
  const defs = ids.map((id) => FIGHTERS.find((f) => f.id === id));
  if (defs.length !== 2 || defs.some((d) => !d)) {
    console.log(`Name two fighters: ${FIGHTERS.map((f) => f.id).join(', ')}`);
    process.exit(1);
  }
  const at = rest.indexOf('--seed');
  const seed = at >= 0 ? Number(rest[at + 1]) : 1;
  const rng = dice(seed, 0);
  const game = new Game(defs, rng);
  game.id = `table-${ids.join('-')}-${seed}`;
  mkdirSync(dir, { recursive: true });
  const who = rest.includes('--ai') ? rest[rest.indexOf('--ai') + 1].split(':') : null;
  const saved = { ids, seed, notes: ['', ''], errors: ['', ''], moves: [], ai: who && { side: Number(who[0]), level: who[1] || 'hard', style: who[2] || 'auto' } };
  computerPlays(saved, game);
  save(saved, game, rng);
  console.log(`${defs[0].name} (side 0) against ${defs[1].name} (side 1) in ${dir}. ${game.fighters[game.prompt.fighter].name} decides first.`);
} else if (cmd === 'wait') {
  const side = Number(rest[0]);
  const deadline = Date.now() + 540000;
  for (;;) {
    if (existsSync(file)) {
      const { saved, game } = load();
      if (game.result || (game.prompt && game.prompt.fighter === side)) {
        console.log(board(game, saved, side));
        break;
      }
    }
    if (Date.now() > deadline) { console.log('Still waiting for the other side. Run wait again.'); break; }
    await sleep(1500);
  }
} else if (cmd === 'move') {
  const side = Number(rest[0]);
  const words = rest.slice(1);
  const at = words.indexOf('--note');
  const note = at >= 0 ? words.splice(at, 2)[1] : null;
  const { saved, game, rng } = load();
  if (game.result) { console.log('The fight is over.'); process.exit(0); }
  if (game.prompt.fighter !== side) { console.log("It isn't your decision. Run wait."); process.exit(1); }
  const actions = words.join(' ').split(',').map((part) => {
    const w = part.trim().split(/\s+/).filter(Boolean);
    const target = (w.find((x) => x.startsWith('@')) || '').slice(1);
    const plain = w.filter((x) => !x.startsWith('@'));
    return { key: plain[0], amount: Number(plain[1] || 0), target };
  }).filter((a) => a.key);
  const before = game.decision;
  const kind = game.prompt.kind;
  let done = 0;
  const entry = { t: game.time, decision: before, side, kind, segs: game.fighters.map((f) => f.seg + 1),
    health: game.fighters.map((f) => Math.round(f.health)), madra: game.fighters.map((f) => Math.round(f.madra)), actions, note, rejected: '' };
  for (const a of actions) {
    if (a.key === 'offerDraw' || a.key === 'withdrawDraw') { game.setDrawOffer(side, a.key === 'offerDraw'); continue; }
    let why = '';
    try {
      if (kind === 'reaction') {
        if (!['take', 'dodge', 'block', 'dodgeBlock', 'dodgeBack', 'dodgeBackBlock', 'redirect'].includes(a.key)) why = `"${a.key}" isn't a reaction`;
        else game.react(a.key, a.amount);
      } else if (kind === 'opportunity') {
        if (a.key !== 'strike' && a.key !== 'let') why = 'the choices are strike or let';
        else game.opportunity(a.key);
      } else {
        const cur = game.current();
        const pv = game.turnOptions(cur).some((o) => o.key === a.key) ? game.preview(cur, a.key, a.amount, a.target) : null;
        if (!pv) why = `there's no option "${a.key}"`;
        else if (!pv.enabled) why = `${a.key}: ${pv.reason || 'not available'}`;
        else game.act(a.key, a.amount, a.target);
      }
    } catch (e) {
      why = `${a.key}: ${e.message}`;
    }
    if (why) { entry.rejected = why; break; }
    done++;
    if (game.result || game.prompt.fighter !== side || game.prompt.kind !== kind) break;
  }
  // Dropping a stance is free, so it leaves the same decision open.
  const stuck = game.decision === before && !game.result && (!done || !!entry.rejected);
  saved.errors[side] = stuck ? `Your move wasn't valid${entry.rejected ? `: ${entry.rejected}` : ''}.` : '';
  if (note != null && !stuck) saved.notes[side] = note;
  saved.moves.push(entry);
  if (!stuck) computerPlays(saved, game);
  save(saved, game, rng);
  if (stuck) console.log(`Not valid${entry.rejected ? `: ${entry.rejected}` : ''}. Still your decision.`);
  else if (game.decision === before && !game.result) console.log('Done. It is still your turn.');
  else console.log(game.result ? `Done. The fight is over: ${game.result.draw ? 'a draw' : `${game.fighters[game.result.winner].name} wins`}.` : 'Done. Run wait for your next decision.');
} else if (cmd === 'log') {
  const { game } = load();
  for (const l of game.log) console.log(`t=${l.time.toFixed(1)} ${l.text}`);
  if (game.result) console.log(game.result.draw ? 'A draw.' : `${game.fighters[game.result.winner].name} wins.`);
} else {
  console.log('Commands: new DIR a b [--seed n] | wait DIR side | move DIR side key [amount] [@target] [--note "..."] | log DIR');
}
