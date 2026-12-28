// Who plays the other side: nobody (two people share the screen), the computer, or Claude.
// The computer thinks in the browser (ai-player.js). When a side is handed to Claude, the app
// saves the board to the server after every change and applies Claude's moves from /api/move.
// Claude plays through the API (claude_player.py) or from a chat (the scripts in tools/).
import { fmt } from './engine.js';
import { RANGES, RANGE_SEGS } from './rules.js';
import { COVER_FROM, COVER_PENALTY, STAR_HEIGHT } from './arena.js';
import { askComputer, stopComputer, wouldDraw } from './ai-player.js';
import { LEVELS, STYLES, styleFor } from './ai-opponent.js';

// via: 'computer', 'api' or 'chat'.
const state = { side: loadSide(), via: loadVia(), level: loadChoice('computerLevel', LEVELS, 'medium'), style: loadChoice('computerStyle', STYLES, 'auto'), weighed: null, lastMoveId: null, takeOver: null, error: '', poll: null, post: null, api: null, statusFor: null };
let getGame = () => null;
let rerender = () => {};

function loadSide() {
  try {
    const v = localStorage.getItem('claudeSide');
    // A first visit starts against the computer.
    return v === null ? 1 : v === '' ? null : Number(v);
  } catch {
    return 1;
  }
}

function loadVia() {
  try {
    const v = localStorage.getItem('claudeVia');
    // Someone who had handed a side to Claude before the computer could play keeps that.
    if (v === null && localStorage.getItem('claudeSide')) return 'api';
    return v === 'chat' || v === 'api' ? v : 'computer';
  } catch { return 'computer'; }
}

function loadChoice(key, from, def) {
  try { const v = localStorage.getItem(key); return from[v] ? v : def; } catch { return def; }
}

function saveSide(v) {
  try { localStorage.setItem('claudeSide', v == null ? '' : String(v)); } catch { /* storage unavailable */ }
}

const decisionKey = (game) => `${game.id}:${game.decision}`;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const claudeSide = () => state.side;
export const byComputer = () => state.side != null && state.via === 'computer';
// Who is playing a handed-over side, for the page and the fight record.
export const playerName = () => (state.via === 'computer' ? 'The computer' : 'Claude');
const styleOf = (f, techs) => (state.style === 'auto' ? styleFor(f, techs) : state.style);
export function computerText(game) {
  const f = game.fighters[state.side];
  return `${LEVELS[state.level].label}, ${STYLES[styleOf(f, game.techList(f))].label.toLowerCase()}`;
}

// Who is making this fighter's choice right now, for the fight's record.
export function playedBy(game, fighter) {
  const handed = state.side === fighter && state.takeOver !== decisionKey(game);
  if (!handed) return 'person';
  return byComputer() ? `computer (${computerText(game)})` : 'Claude';
}

export function initClaude(gameGetter, render) {
  getGame = gameGetter;
  rerender = render;
  const select = document.getElementById('claude-side');
  select.addEventListener('change', () => {
    state.side = select.value === '' ? null : Number(select.value);
    state.weighed = null;
    stopComputer();
    state.error = '';
    state.statusFor = null;
    saveSide(state.side);
    rerender();
  });
  // Changing who plays, or how, starts that decision over.
  const again = () => {
    stopComputer();
    state.error = '';
    state.api = null;
    state.weighed = null;
    state.statusFor = null;
    rerender();
  };
  const setting = (id, key, value, set) => {
    const el = document.getElementById(id);
    el.value = value;
    el.addEventListener('change', () => {
      set(el.value);
      try { localStorage.setItem(key, el.value); } catch { /* storage unavailable */ }
      again();
    });
  };
  document.getElementById('computer-level').innerHTML = Object.entries(LEVELS).map(([k, l]) => `<option value="${k}">${l.label}</option>`).join('');
  document.getElementById('computer-style').innerHTML = `<option value="auto">Their own style</option>`
    + Object.entries(STYLES).map(([k, x]) => `<option value="${k}" title="${x.about}">${x.label}</option>`).join('');
  setting('claude-via', 'claudeVia', state.via, (v) => { state.via = v; });
  setting('computer-level', 'computerLevel', state.level, (v) => { state.level = v; });
  setting('computer-style', 'computerStyle', state.style, (v) => { state.style = v; });
  // The thinking panel starts folded; remember if it was opened.
  const mind = document.getElementById('claude-mind');
  try { mind.open = localStorage.getItem('claudeMindOpen') === '1'; } catch { /* storage unavailable */ }
  mind.addEventListener('toggle', () => {
    try { localStorage.setItem('claudeMindOpen', mind.open ? '1' : '0'); } catch { /* storage unavailable */ }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-takeover]')) {
      state.takeOver = decisionKey(getGame());
      stopComputer();
      rerender();
    }
    if (e.target.closest('[data-claude-retry]')) {
      state.error = '';
      if (state.api) state.api = { ...state.api, error: '', thinking: true };
      syncFetch('api/claude/retry', { method: 'POST' }).catch(() => {});
      rerender();
    }
  });
}

export function claudeToAct(game) {
  const p = game.prompt;
  return state.side != null && p && p.kind !== 'over' && p.fighter === state.side
    && state.takeOver !== decisionKey(game);
}

export function waitingPanel(game) {
  const f = game.fighters[state.side];
  const p = game.prompt;
  let incoming = '';
  if (p.kind === 'reaction') {
    const a = p.attack;
    const att = game.fighters[a.attacker];
    incoming = `<div class="incoming theme-${att.theme}"><b>${att.name}'s ${a.profile.name}</b> is landing on ${f.name}${a.hits > 1 ? ` (${a.hits} hits)` : ''}.</div>`;
  }
  const what = p.kind === 'reaction' ? 'reaction' : 'move';
  if (state.via === 'computer') {
    return `
    <div class="prompt-title theme-${f.theme}">${f.name} <span class="muted">the computer · ${computerText(game)}</span></div>
    ${incoming}
    <p class="waiting"><span class="dot"></span>${f.name} is choosing a ${what}…</p>
    <button data-takeover class="ghost">Play this one myself</button>`;
  }
  const api = state.via === 'api' ? state.api : null;
  // Through the API, the server says whether it can play and whether anything went wrong.
  const trouble = api && (api.problem || (!api.thinking && api.error));
  const line = state.via === 'chat'
    ? `Waiting for Claude's ${what} from the chat…`
    : trouble ? `Claude can't make its ${what} right now.`
    : `Claude is thinking about its ${what}…`;
  const spent = api && api.spent != null ? `<p class="muted small">API cost this fight: about $${api.spent.toFixed(2)}</p>` : '';
  return `
    <div class="prompt-title theme-${f.theme}">Claude is playing ${f.name} <span class="muted">t=${fmt(game.time)}</span></div>
    ${incoming}
    <p class="waiting">${trouble ? '' : '<span class="dot"></span>'}${line}</p>
    ${state.error ? `<p class="reason">${state.error}</p>` : ''}
    ${trouble ? `<p class="reason">${api.problem || api.error}</p>` : ''}
    ${spent}
    ${trouble && !api.problem ? '<button data-claude-retry>Try again</button> ' : ''}<button data-takeover class="ghost">Play this one myself</button>`;
}

// Call after every render.
export function syncClaude(game) {
  const select = document.getElementById('claude-side');
  const names = game.fighters.map((f) => f.name).join('|');
  if (select.dataset.names !== names) {
    select.innerHTML = `<option value="">nobody</option>`
      + game.fighters.map((f) => `<option value="${f.index}">${f.name}</option>`).join('');
    select.dataset.names = names;
  }
  select.value = state.side == null ? '' : String(state.side);
  document.getElementById('claude-via').hidden = state.side == null;
  for (const id of ['computer-level', 'computer-style']) document.getElementById(id).hidden = !byComputer();
  renderMind(game);

  if (byComputer()) {
    stopPolling();
    computerTurn(game);
    return;
  }

  if (state.side == null) {
    stopPolling();
    return;
  }
  clearTimeout(state.post);
  state.post = setTimeout(() => postState(getGame()), 100);
  if (claudeToAct(game)) startPolling();
  else stopPolling();
  // Fetch the status once per decision too, so Claude's thinking shows up once its move lands.
  if (state.via === 'api' && state.statusFor !== decisionKey(game)) {
    state.statusFor = decisionKey(game);
    pollStatus(game);
  }
}

function computerTurn(game) {
  if (!claudeToAct(game)) return;
  const side = state.side;
  // It takes a draw when it isn't ahead.
  if (game.drawOffers[1 - side] && !game.drawOffers[side] && wouldDraw(game, side)) {
    game.setDrawOffer(side, true);
    setTimeout(rerender, 0);
    return;
  }
  askComputer(game, side, { level: state.level, style: state.style }, (choice, before) => {
    state.weighed = { ...before, choice, gameId: game.id };
    rerender();
  });
}

// What the computer weighed for its last choice: the likeliest few, and how good each looked.
function renderWeighed(game, panel) {
  const w = state.weighed && state.weighed.gameId === game.id ? state.weighed : null;
  panel.hidden = !w || !w.choice.why;
  if (panel.hidden) return;
  const f = game.fighters[state.side];
  document.getElementById('claude-mind-title').textContent = 'What the computer weighed';
  document.getElementById('claude-mind-count').textContent = `t=${fmt(w.time)}`;
  const name = (c) => {
    const t = game.tech(f, c.key.startsWith('drop:') ? c.key.slice(5) : c.key);
    const words = { strike: w.kind === 'opportunity' ? 'Strike as they go' : 'Strike', let: 'Let them go', move: `Move ${c.target}`, wait: 'Wait', take: 'Take it', dodge: 'Dodge', block: 'Block', dodgeBlock: 'Dodge and block', dodgeBack: 'Give ground', dodgeBackBlock: 'Give ground and block', redirect: 'Redirect' };
    const at = t && c.target && !Number.isNaN(Number(c.target)) ? `, segment ${c.target}` : '';
    return `${c.key.startsWith('drop:') ? 'Drop ' : ''}${words[c.key] || (t ? (t.card && t.label) || t.name : c.key)}${c.amount ? ` ${fmt(c.amount)}` : ''}${at}`;
  };
  const same = (c) => c.key === w.choice.key && c.amount === w.choice.amount && c.target === w.choice.target;
  const rows = w.choice.why.slice(0, 5).map((c) => `<div class="weighed${same(c) ? ' on' : ''}"><span>${esc(name(c))}</span><span>${Math.round(Math.min(0.99, Math.max(0.01, c.value)) * 100)}%</span></div>`).join('');
  document.getElementById('claude-mind-list').innerHTML = `${rows}<p class="muted small">How likely ${esc(f.name)} thought each one was to win, with a lean toward what its style likes. It chose the marked one.</p>`;
  document.getElementById('claude-mind-list').dataset.html = '';
}

// Claude's recent decisions through the API, newest first.
function renderMind(game) {
  const panel = document.getElementById('claude-mind');
  if (byComputer()) { renderWeighed(game, panel); return; }
  document.getElementById('claude-mind-title').textContent = "Claude's thinking";
  const api = state.via === 'api' && state.side != null ? state.api : null;
  panel.hidden = !api;
  if (!api) return;
  const thoughts = api.thoughts || [];
  const f = game.fighters[state.side];
  const busy = api.thinking && claudeToAct(game);
  document.getElementById('claude-mind-count').textContent = busy ? 'thinking…' : thoughts.length ? `${thoughts.length} recent` : '';
  const what = { turn: 'turn', reaction: 'reaction', opportunity: 'opportunity' };
  const rows = thoughts.slice().reverse().map((t) => `
    <div class="thought">
      <div class="th-head">t=${t.time == null ? '?' : fmt(t.time)} · ${what[t.kind] || 'decision'} → <b>${esc(t.move)}</b></div>
      <div class="th-body">${t.thinking ? esc(t.thinking).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>') :'<span class="muted">No thinking shown for this one.</span>'}</div>
      ${t.plan ? `<div class="th-note">Note to itself: ${esc(t.plan)}</div>` : ''}
    </div>`).join('');
  const html = rows || `<p class="empty">Nothing yet. ${esc(f.name)}'s thinking shows here after each move Claude makes.</p>`;
  const list = document.getElementById('claude-mind-list');
  if (list.dataset.html !== html) {
    list.innerHTML = html;
    list.dataset.html = html;
  }
}

function startPolling() {
  if (!state.poll) state.poll = setInterval(pollMove, 1000);
}

function stopPolling() {
  clearInterval(state.poll);
  state.poll = null;
}

// The hosted site protects the sync with a key. The app asks for it the first time the server
// refuses, remembers it in this browser, and sends it with every sync call.
function syncHeaders(extra = {}) {
  let key = '';
  try { key = localStorage.getItem('syncKey') || ''; } catch { /* storage unavailable */ }
  return key ? { ...extra, 'X-Sync-Key': key } : extra;
}

let keyAsked = false;
export async function syncFetch(url, opts = {}, { ask = true } = {}) {
  const send = () => fetch(url, { ...opts, headers: syncHeaders(opts.headers) });
  const r = await send();
  if (r.status !== 401 || !ask || keyAsked) return r;
  keyAsked = true;
  const key = window.prompt('This server protects the Claude sync with a key. Enter it to let Claude play:');
  if (!key) return r;
  try { localStorage.setItem('syncKey', key.trim()); } catch { /* storage unavailable */ }
  keyAsked = false;
  return send();
}

async function postState(game) {
  try {
    await syncFetch('api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot(game)),
    });
  } catch { /* server not reachable; try again on the next change */ }
}

async function pollStatus(game) {
  try {
    const r = await syncFetch(`api/claude?game=${encodeURIComponent(game.id)}`);
    if (r.status !== 200) return;
    const api = await r.json();
    if (JSON.stringify(api) !== JSON.stringify(state.api)) {
      state.api = api;
      rerender();
    }
  } catch { /* server not reachable; try again next second */ }
}

async function pollMove() {
  const game = getGame();
  if (!claudeToAct(game)) { stopPolling(); return; }
  if (state.via === 'api') pollStatus(game);
  let move;
  try {
    const r = await syncFetch('api/move');
    if (r.status !== 200) return;
    move = await r.json();
  } catch {
    return;
  }
  if (move.gameId !== game.id || move.decision !== game.decision || move.id === state.lastMoveId) return;
  state.lastMoveId = move.id;
  const before = decisionKey(game);
  let onlyDraw = true;
  let why = '';
  for (const a of move.actions || []) {
    if (a.key === 'offerDraw' || a.key === 'withdrawDraw') {
      game.setDrawOffer(state.side, a.key === 'offerDraw');
      continue;
    }
    onlyDraw = false;
    // Stop at the first action that can't be taken, and say why.
    why = whyNot(game, a);
    if (why) break;
    try {
      if (game.prompt.kind === 'reaction') game.react(a.key, a.amount || 0);
      else if (game.prompt.kind === 'opportunity') game.opportunity(a.key);
      else if (game.prompt.kind === 'turn') game.act(a.key, a.amount || 0, a.target || '');
    } catch (e) {
      why = `${a.key}: ${e.message}`;
      break;
    }
  }
  const stuck = !onlyDraw && !game.result && decisionKey(game) === before;
  state.error = stuck
    ? `Claude's move (${(move.actions || []).map((a) => a.key + (a.amount ? ' ' + a.amount : '') + (a.target ? ' @' + a.target : '')).join(', ')}) wasn't valid${why ? `: ${why}` : ''}. Waiting for another.`
    : '';
  rerender();
}

const REACTIONS = ['take', 'dodge', 'block', 'dodgeBlock', 'dodgeBack', 'dodgeBackBlock', 'redirect'];

// Why an action can't be taken right now, or '' if it can.
function whyNot(game, a) {
  if (game.prompt.kind === 'reaction') {
    if (!REACTIONS.includes(a.key)) return `"${a.key}" isn't a reaction`;
    return a.key.startsWith('dodgeBack') && !game.reactionOptions().dodge.back ? 'no room to give ground, or not against this attack' : '';
  }
  if (game.prompt.kind === 'opportunity') return a.key === 'strike' || a.key === 'let' ? '' : 'the choices are strike or let';
  if (game.prompt.kind !== 'turn') return '';
  const cur = game.current();
  if (!game.turnOptions(cur).some((o) => o.key === a.key)) return `there's no option "${a.key}"`;
  const pv = game.preview(cur, a.key, a.amount || 0, a.target || '');
  return pv.enabled ? '' : `${a.key}: ${pv.reason || 'not available'}`;
}

const r1 = (n) => Math.round(n * 10) / 10;
// Chances and other fractions keep three places, so 72% doesn't read as 70%.
const r3 = (n) => Math.round(n * 1000) / 1000;
// Segments are numbered from 1 for players.
const seg = (s) => s + 1;
const span = (sh) => ({ from: seg(sh.lo), to: seg(sh.hi) });

// side and error default to the app's own; tools/duel_table.mjs passes them to show each side its own board.
export function snapshot(game, side = state.side, error = state.error) {
  const p = game.prompt;
  const cur = game.current();
  const fighters = game.fighters.map((f) => ({
    name: f.name,
    path: game.path(f).name,
    health: r1(f.health), maxHealth: f.stats.health,
    spirit: r1(f.spirit), maxSpirit: f.stats.spirit,
    madra: r1(f.madra), maxMadra: f.stats.pool,
    cycling: !!f.cycling, spent: game.isSpent(f), spentBelow: r1(game.spentBelow(f)),
    pushed: r1(f.pushed || 0), dodges: f.dodges || 0,
    speed: r1(game.speed(f)),
    nextTurn: r1(f.nextTurn),
    threshold: r1(game.threshold(f)),
    stanceThreshold: r1(game.stanceThreshold(f)),
    weapon: f.weapon ? f.weapon.name : null,
    constructs: f.constructs.map((c) => ({ id: c.id, name: c.name, hp: r1(c.hp), stars: c.stars ?? null })),
    stats: f.stats,
    stances: game.activeStances(f).map((d) => ({ name: d.name, buildUp: game.buildUp(f, d), nextBuildUp: d.buildUp ? r1(game.nextBuildUp(f, d)) : null, upkeep: r1(game.upkeepRate(f, d)) })),
    windups: f.windups.map((w) => {
      const prof = game.windupProfile(w);
      const sh = prof && prof.shape ? game.areaShape(f, prof, w.end) : null;
      const area = sh && { ...span(sh), shape: sh.shape, aim: prof.aim, fills: !!sh.fills, zone: !!prof.zone };
      return { label: w.label, madra: w.madra, lands: r1(w.end), boost: r1(w.boost || 0), area };
    }),
    segment: seg(f.seg),
    inCover: game.covered(game.opponent(f), f),
    zones: (f.zones || []).map((z) => ({ name: z.name, until: r1(z.until), slow: r3(z.slow || 0), ...span(z.shape) })),
    moving: f.moving && { to: seg(f.moving.to), arrives: r1(f.moving.end), flight: f.moving.flight },
  }));

  let options = null;
  let reaction = null;
  if (p && p.kind === 'turn') {
    options = game.turnOptions(cur).map((o) => {
      const amount = o.slider ? o.slider.initial : 0;
      const pv = game.preview(cur, o.key, amount);
      // Moves and Launch need a destination: show each direction. Areas set at a point need a
      // centre, and beams a direction: show aiming at the opponent.
      const tries = !o.point ? [] : o.point.line ? ['them', 'left', 'right'] : o.point.area ? ['them'] : ['toward', 'away', 'left', 'right'];
      const ways = o.point ? Object.fromEntries(tries.map((w) => {
        const wp = game.preview(cur, o.key, amount, w);
        return [w, { enabled: wp.enabled, reason: wp.reason, warning: wp.warning || null, preview: wp.lines.filter(Boolean) }];
      })) : null;
      return {
        key: o.key,
        label: o.label,
        slider: o.slider ? { label: o.slider.label, min: o.slider.min, max: o.slider.max, step: o.slider.step, previewAt: amount } : null,
        targets: o.targets ? o.targets.filter((t) => t.id).map((t) => ({ id: t.id, label: t.label })) : null,
        enabled: pv.enabled,
        reason: pv.reason,
        warning: pv.warning || null,
        preview: pv.lines.filter(Boolean),
        point: o.point ? { reach: o.point.reach ?? null, area: !!o.point.area, line: !!o.point.line, ways } : null,
      };
    });
  }
  if (p && p.kind === 'reaction') {
    const a = p.attack;
    const ro = game.reactionOptions();
    reaction = {
      attacker: game.fighters[a.attacker].name,
      attack: { name: a.profile.name, damage: a.profile.hitDamages ? a.profile.hitDamages.map(r1).join(' + ') : r1(a.profile.damage), dtype: a.profile.dtype, hits: a.hits, area: a.profile.area, sharpness: a.profile.sharpness, toHit: a.profile.toHit },
      take: { chance: r3(ro.take.chance), damageEach: ro.take.damageText },
      dodge: {
        available: ro.dodge.available, chance: r3(ro.dodge.chance), bonus: ro.dodge.bonus, delay: r1(ro.dodge.delay), slips: game.slippery(a.profile),
        back: ro.dodge.back && { to: seg(ro.dodge.back.to), chance: r3(ro.dodge.back.chance), bonus: ro.dodge.back.bonus, follows: ro.dodge.back.follows },
        step: ro.dodge.step && { escapes: ro.dodge.step.escapes, to: ro.dodge.step.to == null ? null : seg(ro.dodge.step.to), reduction: r3(ro.dodge.reduction) },
      },
      block: { maxMadra: ro.block.maxBase, soakPerMadra: ro.block.soakPerMadra, zeroAt: ro.block.zeroAt, delay: r1(ro.block.delay) },
      redirect: ro.redirect,
      effect: a.profile.effect || null,
      construct: ro.construct ? { id: ro.construct.id, name: ro.construct.name, hp: r1(ro.construct.hp) } : null,
      pulse: a.profile.effect === 'pulse'
        ? { madra: a.profile.madra, breaks: game.reactionOutcome('take').pulse.targets.map((x) => ({ name: x.name, cost: r1(x.cost) })) }
        : null,
    };
  }

  let opportunity = null;
  if (p && p.kind === 'opportunity') {
    const op = game.opportunityOptions();
    opportunity = { mover: op.mover, strike: { chance: r3(op.strike.chance), damage: op.strike.damageText, delay: r1(op.strike.delay), interrupts: op.strike.interrupts } };
  }

  return {
    gameId: game.id,
    codeVersion: typeof document === 'undefined' ? null : document.documentElement.dataset.codeVersion || null,
    decision: game.decision,
    claudeSide: side == null ? null : game.fighters[side].name,
    claudeVia: state.via,
    lastMoveId: state.lastMoveId,
    claudeToAct: claudeToAct(game),
    drawOffers: game.fighters.filter((f) => game.drawOffers[f.index]).map((f) => f.name),
    error,
    time: r1(game.time),
    range: RANGES[game.band()],
    gap: game.gap(),
    aura: game.aura.map((x) => Math.round(x)),
    arena: {
      name: game.arena.name, segments: game.arena.segments, cover: game.arena.cover.map(seg),
      bands: { midUpTo: RANGE_SEGS[1], farUpTo: RANGE_SEGS[2] },
      coverFrom: COVER_FROM, coverPenalty: COVER_PENALTY, starHeight: STAR_HEIGHT,
    },
    prompt: p && { kind: p.kind, fighter: p.fighter != null ? game.fighters[p.fighter].name : null },
    result: game.result && (game.result.draw ? 'draw' : `${game.fighters[game.result.winner].name} wins`),
    fighters,
    options,
    reaction,
    opportunity,
    queue: game.upcoming().slice(0, 8).map((i) => ({ time: r1(i.time), label: i.label })),
    log: game.log.slice(-14).map((l) => `t=${fmt(l.time)} ${l.text}`),
  };
}
