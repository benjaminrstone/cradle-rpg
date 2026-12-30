// The screen before a fight: the stage, and which upgrades each fighter has taken (upgrades.js).
import { STAGES, KINDS, upgradesOf, mostOf, upgradeText, whyNotUpgrade, legalUpgrades, countUpgrades, countIn, randomUpgrades, improve, canImprove, techniquesOf, UPGRADES } from './upgrades.js';

const KEY = 'stepSetup';
const $ = (id) => document.getElementById(id);

// Upgrades to start from, so the first fight is one tap away.
const READY = {
  lindon: {
    lowgold: { dragonsBreath: { reach: 1, power: 1 }, burningCloak: { reach: 1 }, voidDragonsDance: { reach: 1 } },
    highgold: { dragonsBreath: { orb: 1, steady: 1, power: 1 }, burningCloak: { reach: 1 }, voidDragonsDance: { wildfire: 1, reach: 1 } },
  },
  yerin: {
    lowgold: { ripplingSword: { lasting: 1, sure: 1 }, endlessSword: { wide: 1 }, flowingSword: { reach: 1 } },
    highgold: { ripplingSword: { sweep: 1, lasting: 1 }, endlessSword: { whisper: 1, wide: 1 }, flowingSword: { release: 1, steady: 1 } },
  },
};

const state = { stage: 'highgold', taken: {}, theirs: 'match', open: {} };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (saved && STAGES[saved.stage]) Object.assign(state, { stage: saved.stage, taken: saved.taken || {}, theirs: saved.theirs === 'pick' ? 'pick' : 'match' });
} catch { /* storage unavailable */ }
function save() {
  const { stage, taken, theirs } = state;
  try { localStorage.setItem(KEY, JSON.stringify({ stage, taken, theirs })); } catch { /* storage unavailable */ }
}

let now = null; // { defs, computer, go }

const mine = (def) => legalUpgrades(def, (state.taken[def.id] || {})[state.stage] || (READY[def.id] || {})[state.stage] || (READY[def.id] || {}).highgold || {}, state.stage);
function keep(def, taken) { state.taken[def.id] = { ...state.taken[def.id], [state.stage]: taken }; save(); }
const hides = (side) => side === now.computer && state.theirs === 'match';

// defs: the two fighters as they are; computer: the side that's played for you, or null.
// go(defs) starts the fight with the improved fighters; back() returns to the one going on, if any.
export function openSetup(defs, computer, go, back = null) {
  const was = setupOpen();
  now = { defs, computer, go, back };
  $('setup').hidden = false;
  document.body.classList.add('setting-up');
  render();
  if (!was) window.scrollTo(0, 0);
}
export const setupOpen = () => !$('setup').hidden;
export function closeSetup() { $('setup').hidden = true; document.body.classList.remove('setting-up'); window.scrollTo(0, 0); }

// The new use that this one would take the place of, if it can't be added beside it.
function swaps(id, key, taken) {
  const one = taken[id] || {};
  const uses = upgradesOf(id).filter((s) => s.kind === 'use');
  const other = uses.find((s) => s.key !== key && one[s.key]);
  if (!other || one[key] || STAGES[state.stage].uses !== 1 || !uses.some((s) => s.key === key)) return null;
  const { [other.key]: gone, ...rest } = one;
  return whyNotUpgrade(id, key, { ...taken, [id]: rest }, state.stage) ? null : other.key;
}

function upgradeRow(side, t, s, taken) {
  const n = (taken[t.id] || {})[s.key] || 0;
  const why = swaps(t.id, s.key, taken) ? '' : whyNotUpgrade(t.id, s.key, taken, state.stage);
  const most = mostOf(s);
  const dots = Array.from({ length: most }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
  return `<button class="s-up${n ? ' on' : ''}${s.kind === 'use' ? ' use' : ''}" data-upgrade="${side}:${t.id}:${s.key}" ${!n && why ? 'disabled' : ''} aria-pressed="${n > 0}" title="${!n && why ? why : ''}">
    <span class="s-dots">${dots}</span><span class="s-name">${s.kind === 'use' ? s.label : KINDS[s.kind].label}</span><span class="s-text">${upgradeText(t, s.key, Math.max(1, n))}</span></button>`;
}

function techBlock(side, def, t, taken) {
  const one = taken[t.id] || {};
  const { slots } = STAGES[state.stage];
  const upgrades = upgradesOf(t.id);
  const group = (label, test) => {
    const list = upgrades.filter(test);
    // Say why the rest of a group is closed, once, instead of leaving grey rows unexplained.
    const why = list.filter((s) => !one[s.key]).map((s) => whyNotUpgrade(t.id, s.key, taken, state.stage));
    const closed = why.length && why.every(Boolean) && (countIn(one) < slots || test({ kind: 'use' })) ? why[0] : '';
    return `<div class="s-group"><span class="label">${label}</span>${closed ? ` <span class="muted small">${closed}</span>` : ''}${list.map((s) => upgradeRow(side, t, s, taken)).join('')}</div>`;
  };
  const has = upgrades.filter((s) => one[s.key]).map((s) => `${s.kind === 'use' ? s.label : KINDS[s.kind].label}${one[s.key] > 1 ? ' ×2' : ''}`).join(', ');
  const k = `${side}:${t.id}`;
  return `<details class="s-tech" data-s-tech="${k}" ${state.open[k] ? 'open' : ''}>
    <summary><b>${t.name}</b><span class="s-count">${countIn(one)} of ${slots}</span><span class="s-has muted">${has || 'No upgrades yet'}</span></summary>
    ${group('New uses', (s) => s.kind === 'use')}
    ${group('Changes how you use it', (s) => s.kind !== 'use' && !KINDS[s.kind].sharpens)}
    ${group('Sharpens it', (s) => KINDS[s.kind].sharpens)}
  </details>`;
}

function sidePanel(side) {
  const def = now.defs[side];
  const who = now.computer == null ? '' : side === now.computer ? 'the computer' : 'you';
  const head = (extra = '') => `<div class="s-head"><span class="name">${def.name}</span>${who ? `<span class="muted">${who}</span>` : ''}<span class="topbar-gap"></span>${extra}</div>`;
  if (!canImprove(def)) return `<section class="panel s-side theme-${def.theme}">${head()}<p class="muted">Only Lindon’s and Yerin’s techniques have upgrades so far, so ${def.name} fights without any.</p></section>`;
  const theirs = side === now.computer ? `<div class="s-theirs"><button class="ghost${state.theirs === 'match' ? ' on' : ''}" data-theirs="match">Surprise me</button><button class="ghost${state.theirs === 'pick' ? ' on' : ''}" data-theirs="pick">I’ll pick theirs</button></div>` : '';
  if (hides(side)) {
    const n = countUpgrades(mine(now.defs[1 - side]));
    return `<section class="panel s-side theme-${def.theme}">${head()}${theirs}<p class="muted">${def.name} takes ${n ? `${n} upgrade${n === 1 ? '' : 's'}, as many as you` : 'no upgrades, like you'}. You find out which when they use them.</p></section>`;
  }
  const taken = mine(def);
  return `<section class="panel s-side theme-${def.theme}">${head(`<button class="ghost" data-s-random="${side}">Random</button><button class="ghost" data-s-clear="${side}">Clear</button>`)}${theirs}
    ${techniquesOf(def).filter((t) => UPGRADES[t.id]).map((t) => techBlock(side, def, t, taken)).join('')}</section>`;
}

function render() {
  const el = $('setup');
  const { slots, uses } = STAGES[state.stage];
  // Your own side first.
  const order = now.computer === 0 ? [1, 0] : [0, 1];
  const you = now.computer == null ? null : now.defs[1 - now.computer];
  const n = you ? countUpgrades(mine(you)) : now.defs.reduce((s, d) => s + countUpgrades(mine(d)), 0);
  el.innerHTML = `<div class="s-panel">
    <h2>What have they learned?</h2>
    <p class="muted">Each upgrade improves one technique a little. Tap one to take it, and tap again for more of it or to give it back.</p>
    <div class="s-stage">${Object.entries(STAGES).map(([k, s]) => `<button class="ghost${k === state.stage ? ' on' : ''}" data-stage="${k}">${s.label}</button>`).join('')}</div>
    <p class="muted small">${STAGES[state.stage].label}: up to ${slots} upgrades a technique, ${uses ? `${uses === 1 ? 'one' : 'two'} of them a new use` : 'and no new uses yet'}. Only the upgrades differ between stages here.</p>
    <div class="s-sides">${order.map(sidePanel).join('')}</div>
    <div class="s-foot"><span>${n ? `<b>${n}</b> upgrade${n === 1 ? '' : 's'}${you ? ` for ${you.name}` : ''}` : 'No upgrades'}</span><span class="topbar-gap"></span>${now.back ? '<button class="ghost" data-s-back>Back to the fight</button>' : ''}<button class="primary" data-s-go>Fight</button></div>
  </div>`;
}

document.addEventListener('toggle', (e) => {
  const d = e.target.closest && e.target.closest('[data-s-tech]');
  if (d) state.open[d.dataset.sTech] = d.open;
}, true);

document.addEventListener('click', (e) => {
  if (!now || !setupOpen()) return;
  const hit = (sel) => e.target.closest(`#setup ${sel}`);
  const stage = hit('[data-stage]');
  const theirs = hit('[data-theirs]');
  const upgrade = hit('[data-upgrade]');
  const random = hit('[data-s-random]');
  const clear = hit('[data-s-clear]');
  if (stage) { state.stage = stage.dataset.stage; save(); }
  else if (theirs) { state.theirs = theirs.dataset.theirs; save(); }
  else if (upgrade) {
    const [side, id, key] = upgrade.dataset.upgrade.split(':');
    const def = now.defs[side];
    const taken = mine(def);
    const one = { ...taken[id] };
    // At Highgold there's room for one new use, so picking another swaps it.
    const other = swaps(id, key, taken);
    if (other) delete one[other];
    // Another of the same, if it's allowed; otherwise give it back.
    if (!other && whyNotUpgrade(id, key, taken, state.stage)) delete one[key]; else one[key] = (one[key] || 0) + 1;
    keep(def, { ...taken, [id]: one });
  } else if (random) {
    const def = now.defs[random.dataset.sRandom];
    keep(def, randomUpgrades(def, countUpgrades(mine(def)) || 2 * STAGES[state.stage].slots, state.stage));
  } else if (clear) keep(now.defs[clear.dataset.sClear], {});
  else if (hit('[data-s-back]')) { const { back } = now; closeSetup(); back(); return; }
  else if (hit('[data-s-go]')) {
    const defs = now.defs.map((def, side) => {
      if (!canImprove(def)) return def;
      return improve(def, hides(side) ? randomUpgrades(def, countUpgrades(mine(now.defs[1 - side])), state.stage) : mine(def), state.stage);
    });
    closeSetup();
    now.go(defs);
    return;
  } else return;
  render();
});
