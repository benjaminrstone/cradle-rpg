// Records each fight well enough to replay it: the board at the start, every choice either side
// makes, and every roll of the dice. The server keeps the records (fights.py) and
// tools/fights.mjs reads and replays them.
//
//   track(game, playedBy)   call when a fight starts or is restored, before anyone chooses
//   sendFight(game)         call after every change; it decides when there is something to send
//   rescueFights()          once, on load: sends fights kept from before there were records
//
// A record is { format, id, who, parts, ... }. A part is a stretch played on one version of the
// code: { code (the commit), from (the board), rolls, choices }. A choice is
// [seconds taken, fighter, index into who, method, ...what was passed to it].
// Names that people typed in the builder are left out, because the records are public.
import { syncFetch } from './claude.js';

const KEY = 'fightRecord';
const EVERY = 20;       // choices between sends while a fight goes on
const KEEPALIVE = 60000; // browsers refuse to finish a bigger request after the page closes
const DIE = 1e6;        // rolls are kept to six decimals, and the game uses the rounded number
const METHODS = ['act', 'react', 'opportunity', 'setDrawOffer'];

let rec = null;
let live = null;

// A browser marked as an agent's (version-chip.js) says so instead of "person".
const PERSON = document.documentElement?.dataset.agent ? 'agent' : 'person';
const codeStamp = () => document.querySelector('script[data-code]')?.dataset.code || '';
const stamp = (game) => `${game.decision}:${game.log.length}`;
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const count = (r) => r.parts.reduce((n, p) => n + p.choices.length, 0);

// The board without its history, and without the words that only describe things.
const WORDS = new Set(['desc', 'cardDesc', 'summary', 'flavor']);
function board(game) {
  const { log, history, saved, id, ...rest } = game.serialize();
  return JSON.parse(JSON.stringify(rest, (k, v) => (WORDS.has(k) ? undefined : v)));
}

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
function store() {
  try { localStorage.setItem(KEY, JSON.stringify(rec)); } catch { /* storage unavailable */ }
}

// A restored fight carries on its last part if nothing changed while the page was closed.
const FIXED = ['stats', 'techniques', 'pathDef', 'weapon', 'traits'];
function carriesOn(part, code, game) {
  if (!part || !code || part.code !== code || part.at !== stamp(game)) return false;
  const now = board(game).fighters;
  return part.from.fighters.every((f, i) => FIXED.every((k) => JSON.stringify(f[k]) === JSON.stringify(now[i][k])));
}

// playedBy(fighter index): who is making this fighter's choice right now, in a few words.
export function track(game, playedBy) {
  if (game === live) return;
  live = game;
  if (rec && rec.game !== game.id) post(rec);
  if (!rec || rec.game !== game.id) {
    rec = load();
    if (!rec || rec.game !== game.id) {
      if (rec) post(rec);
      rec = { game: game.id, id: randomId(), who: [], parts: [], sent: 0 };
    }
  }
  const code = codeStamp();
  if (!carriesOn(rec.parts.at(-1), code, game)) rec.parts.push({ code, from: board(game), rolls: [], choices: [], at: stamp(game) });
  const mine = rec;
  const part = mine.parts.at(-1);

  let choosing = false;
  let since = Date.now();
  game.rng = () => {
    const r = Math.floor(Math.random() * DIE) / DIE;
    if (choosing) part.rolls.push(r);
    return r;
  };
  // Hidden from loops over the game's fields, so the computer's copies of the board don't get them.
  for (const m of METHODS) {
    const real = game[m];
    Object.defineProperty(game, m, {
      configurable: true,
      enumerable: false,
      value(...args) {
        if (choosing) return real.apply(this, args);
        const before = stamp(game);
        const fighter = m === 'setDrawOffer' ? args[0] : game.prompt && game.prompt.fighter;
        const by = playedBy(fighter);
        choosing = true;
        try { return real.apply(this, args); } finally {
          choosing = false;
          if (stamp(game) !== before) {
            if (!mine.who.includes(by)) mine.who.push(by);
            part.choices.push([Math.min(3600, Math.round((Date.now() - since) / 100) / 10), fighter, mine.who.indexOf(by), m, ...args]);
            part.at = stamp(game);
            since = Date.now();
            finish(mine, game);
            if (mine === rec) store();
          }
        }
      },
    });
  }
  finish(mine, game);
  store();
}

// How things stand, for the list of fights.
const one = (n) => Math.round(n * 10) / 10;
function finish(r, game) {
  r.time = one(game.time);
  r.result = game.result ? { ...game.result } : null;
  r.fighters = game.fighters.map((f, i) => ({
    name: nameOf(f, i), path: f.pathDef ? 'Custom Path' : f.path,
    health: one(f.health), spirit: one(f.spirit), madra: one(f.madra),
  }));
}

// ---------- names ----------
const nameOf = (f, i) => (f.isBuild ? `Built fighter ${i + 1}` : f.name);

// Swaps a built fighter's name, and its Path's, wherever they appear.
function withoutNames(text, fighters) {
  const swap = (from, to) => {
    if (!from || from.length < 2) return;
    text = text.replaceAll(JSON.stringify(from).slice(1, -1), to);
  };
  fighters.forEach((f, i) => {
    if (!f.isBuild) return;
    swap(f.name, nameOf(f, i));
    if (f.pathDef) { swap(f.pathDef.name, 'Custom Path'); swap(f.pathDef.madraName, 'madra'); }
  });
  return text;
}

// ---------- sending ----------
function post(r) {
  const n = count(r) + (r.result ? 1 : 0);
  if (r.sent >= n || !r.who.some((w) => w === 'person')) return;
  const { game, sent, tried, over, ...body } = r; // the page's own notes, and the game's id, stay here
  const was = r.sent;
  r.sent = n;
  r.tried = count(r);
  send('api/fight', { format: 2, ...body, who: r.who.map((w) => (w === 'person' ? PERSON : w)) }, r.parts[0].from.fighters)
    .then((ok) => { if (!ok && r.sent === n) r.sent = was; if (r === rec) store(); });
}

async function send(url, record, fighters) {
  const body = withoutNames(JSON.stringify(record), fighters);
  try {
    const r = await syncFetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: body.length < KEEPALIVE,
    }, { ask: false });
    return r.ok;
  } catch { return false; }
}

export function sendFight(game) {
  if (!rec || rec.game !== game.id) return;
  if (game.result) {
    // Something outside the four choices can end a fight (the road's opponent runs).
    if (!rec.result) { finish(rec, game); store(); }
    if (rec.over) return;
    rec.over = true; // tried once here; leaving the page or coming back tries again
    post(rec);
  } else if (count(rec) - (rec.tried || 0) >= EVERY) post(rec);
}

// Leaving the page, or the phone locking, sends what there is.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && rec) post(rec); });

// ---------- fights from before ----------
// The browser keeps the last fight of each version. One played before there were records holds
// its log but not its choices, so the log is what gets sent. From the main game's page this
// reaches every version's fight; from a version's page, its own.
export function rescueFights() {
  try {
    const done = new Set(JSON.parse(localStorage.getItem('rescuedFights') || '[]'));
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      const at = /^(v\/([a-z0-9-]+)\/)?currentFight$/.exec(key || '');
      if (!at) continue;
      const g = JSON.parse(localStorage.getItem(key) || 'null');
      const kept = JSON.parse(localStorage.getItem(`${at[1] || ''}${KEY}`) || 'null');
      if (!g || !g.id || !Array.isArray(g.log) || !(g.decision > 3) || done.has(g.id) || (kept && kept.game === g.id)) continue;
      const r = { format: 2, id: `before-${at[2] || 'here'}-${g.id}`, who: [], parts: [], log: g.log.map((l) => `t=${one(l.time)} ${l.text}`) };
      finish(r, g);
      // The log doesn't say who played, so these are the settings the page still remembers.
      const setting = (k, usual) => localStorage.getItem(`${at[1] || ''}${k}`) ?? usual;
      r.settings = `${PERSON} played, ${at[2] ? `version ${at[2]}, ` : ''}side ${setting('claudeSide', '1') || 'nobody'} by ${setting('claudeVia', 'computer')}, ${setting('computerLevel', 'medium')}, ${setting('computerStyle', 'auto')}`;
      // A version that's gone can't take its fight any more, so the main game does.
      send(`${at[1] || ''}api/fight`, r, g.fighters).then((ok) => ok || (!!at[1] && send('api/fight', r, g.fighters))).then((ok) => {
        if (!ok) return;
        done.add(g.id);
        try { localStorage.setItem('rescuedFights', JSON.stringify([...done].slice(-50))); } catch { /* storage unavailable */ }
      });
    }
  } catch { /* storage unavailable, or a save that can't be read */ }
}
