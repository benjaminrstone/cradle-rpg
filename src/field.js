// The lane from the side: a row of spots with the fighters standing on them, stars overhead,
// cover where it stands, and areas as bands over the spots they cover. Tokens persist between
// updates (matched by key), so fighters slide from spot to spot.
import { fmt } from './engine.js';
import { steps } from './format.js';
import { RANGES } from './rules.js';
import * as A from './arena.js';

const view = { game: null, picking: null, onPick: null, hover: null, aiming: null, reach: null, onTarget: null, flight: null, onHover: null };
// What the mouse is on, for the page to preview (a spot "4", or a target id).
let hoverValue = null;
let lastHover = 'none';

// ---------- what just happened ----------
// Hits, misses and breaks float up from the fighter they landed on; a technique shown for the
// first time gets a banner.
export function showFx(game, list) {
  const arena = document.querySelector('#field .arena');
  if (!arena || !list.length) return;
  const n = [0, 0];
  for (const fx of list) {
    const f = game.fighters[fx.on];
    if (fx.kind === 'reveal') {
      const el = div(`reveal theme-${f.theme}`, `<span>${f.name} shows</span><b>${fx.text}</b>`);
      arena.querySelector('.reveals').appendChild(el);
      setTimeout(() => el.remove(), 2600);
      continue;
    }
    const token = arena.querySelector(`.ftoken[data-key="${fx.on}"]`);
    if (!token) continue;
    const el = div(`fx fx-${fx.kind}`, fx.text);
    const delay = n[fx.on]++ * 280;
    el.style.animationDelay = `${delay}ms`;
    token.appendChild(el);
    setTimeout(() => el.remove(), delay + 1700);
    if (fx.kind === 'hit' || fx.kind === 'spirit') {
      token.classList.remove('struck');
      requestAnimationFrame(() => token.classList.add('struck'));
      setTimeout(() => token.classList.remove('struck'), 600);
    }
  }
}

// Keep one child element per key inside `parent`: create missing ones, update all, remove stale ones.
function sync(parent, selector, items, keyOf, create, update) {
  const existing = new Map([...parent.querySelectorAll(`:scope > ${selector}`)].map((el) => [el.dataset.key, el]));
  for (const item of items) {
    const key = String(keyOf(item));
    let el = existing.get(key);
    if (!el) {
      el = create(item);
      el.dataset.key = key;
      el.classList.add('fresh');
      parent.appendChild(el);
      setTimeout(() => el.classList.remove('fresh'), 30);
    }
    existing.delete(key);
    update(el, item);
  }
  for (const el of existing.values()) el.remove();
}

function div(cls, html = '') {
  const el = document.createElement('div');
  el.className = cls;
  el.innerHTML = html;
  return el;
}

const progress = (game, w) => Math.min(1, Math.max(0, (game.time - w.start) / Math.max(0.01, w.end - w.start)));

// Where a spot's middle is across the lane, and a stretch of spots, as CSS.
const centre = (game, cell) => `${((cell - 0.5) / game.arena.cells) * 100}%`;
function stretch(game, lo, hi) {
  return { left: `${((lo - 1) / game.arena.cells) * 100}%`, width: `${((hi - lo + 1) / game.arena.cells) * 100}%` };
}

// A band over the spots a shape covers; a beam is a thin band at chest height.
function band(game, shape, cls, who, title = '') {
  const [lo, hi] = game.areaSpan(shape);
  const el = div(`larea ${shape.shape === 'line' ? 'beam ' : ''}${cls} theme-${game.fighters[who].theme}`);
  Object.assign(el.style, stretch(game, lo, hi));
  if (title) el.title = title;
  return el;
}

function build(root, game) {
  const n = game.arena.cells;
  root.innerHTML = `<div class="field-head"><span class="label">${game.arena.name}</span><span class="rng"></span><span class="field-info"></span></div>
    <div class="arena-wrap"><div class="arena">
      <div class="lcells">${Array.from({ length: n }, (_, i) => `<div class="lcell" data-cell="${i + 1}"><div class="lfeature"></div><span class="lnum">${i + 1}</span></div>`).join('')}</div>
      <div class="lareas"></div><div class="lmarks"></div><div class="lhover"></div><div class="ltokens"></div>
      <div class="arena-tip" hidden></div><div class="reveals"></div></div></div>`;
  const arena = root.querySelector('.arena');
  arena.dataset.layout = `${game.arena.name}:lane:${n}`;
  const at = (e) => {
    const tid = e.target.closest('[data-tid]');
    const r = arena.querySelector('.lcells').getBoundingClientRect();
    const cell = Math.min(n, Math.max(1, Math.floor(((e.clientX - r.left) / r.width) * n) + 1));
    return { cell, tid: tid ? tid.dataset.tid : null };
  };
  arena.addEventListener('mousemove', (e) => { view.hover = at(e); drawHover(arena); });
  arena.addEventListener('mouseleave', () => { view.hover = null; drawHover(arena); });
  arena.addEventListener('click', (e) => {
    if (view.picking == null) return;
    const h = at(e);
    const t = view.reach && h.tid != null ? view.reach.targets.find((x) => x.id === h.tid) : null;
    if (t) {
      if (t.ok && view.onTarget) view.onTarget(view.reach.key, t.id);
      return;
    }
    if (view.onPick) view.onPick(String(h.cell));
  });
}

// Tell the page what's under the mouse when that changes, so it can preview the choice there.
function drawHover(arena) {
  hoverValue = null;
  drawHoverAt(arena);
  const key = hoverValue == null ? 'none' : `v:${hoverValue}`;
  if (key !== lastHover) {
    lastHover = key;
    if (view.onHover) view.onHover(hoverValue);
  }
}

function drawHoverAt(arena) {
  const layer = arena.querySelector('.lhover');
  const tip = arena.querySelector('.arena-tip');
  layer.replaceChildren();
  tip.hidden = true;
  arena.classList.toggle('picking', view.picking != null);
  const game = view.game;
  const h = view.hover;
  if (view.picking == null || !h || !game) return;
  const f = game.fighters[view.picking];
  const o = game.opponent(f);
  const say = (text, bad = false) => {
    tip.style.left = centre(game, h.cell);
    tip.classList.toggle('bad', bad);
    tip.textContent = text;
    tip.hidden = false;
  };
  const mark = (cell, bad = false) => {
    const el = div(`ldest hover theme-${f.theme}${bad ? ' bad' : ''}`);
    el.style.left = centre(game, cell);
    layer.appendChild(el);
  };
  const t = view.reach && h.tid != null ? view.reach.targets.find((x) => x.id === h.tid) : null;
  if (t) {
    say(t.ok ? `${t.label}${t.chance != null ? ` · ${Math.round(t.chance * 100)}% to hit` : ''} · click to target` : `${t.label}: ${t.why}`, !t.ok);
    if (t.ok) hoverValue = t.id;
    return;
  }
  const spot = String(h.cell);
  if (view.aiming) {
    // Aiming an area: the spots it would cover from here, and whether the opponent is in them now.
    const prof = game.attackProfile(f, view.aiming.key, view.aiming.amount);
    if (prof.shape === 'line') {
      const line = game.planLine(f, prof, spot);
      if (line.error) { say(line.error, true); return; }
      const shape = { shape: 'line', from: line.origin, to: line.end, width: prof.width };
      layer.appendChild(band(game, shape, 'aim', f.index));
      say(`a beam to spot ${line.end.x} · ${o.name} ${game.inArea(shape, game.pos(o)).inside ? 'in its path' : 'out of its path'} now`);
      hoverValue = spot;
      return;
    }
    const plan = game.planArea(f, prof, spot);
    const shape = { shape: 'circle', centre: { x: h.cell }, radius: prof.radius, fills: prof.fills };
    layer.appendChild(band(game, shape, `aim${plan.error ? ' bad' : ''}`, f.index));
    if (plan.error) { say(plan.error, true); return; }
    const k = game.inArea(shape, game.pos(o));
    say(`${game.spanText(shape)} · ${o.name} ${k.inside ? 'inside' : k.blockedBy ? `sheltered by the ${k.blockedBy.name}` : 'outside'} now`);
    hoverValue = spot;
    return;
  }
  if (view.flight) {
    const plan = game.planMove(f, spot, view.flight);
    mark(h.cell, !!plan.error);
    if (plan.error) { say(plan.error, true); return; }
    say(`land here in ${fmt(view.flight.travel)} · ${game.rangeText(Math.abs(plan.dest - game.pos(o, game.time + view.flight.travel).x))}`);
    hoverValue = spot;
    return;
  }
  // Otherwise the next spot either way is a step there, with whatever you do this turn.
  if (game.prompt.kind !== 'turn') return;
  const way = game.footFor(f, h.cell);
  if (!way) { if (h.cell !== f.cell) say('one step at a time: the next spot either way'); return; }
  mark(h.cell, false);
  say(`step ${way === 'toward' ? (f.cell === o.cell ? `past ${o.name}` : `toward ${o.name}`) : 'back'} with your action · click to choose`);
  hoverValue = spot;
}

// opts.picking: index of the fighter choosing (a person's decision), or null.
// opts.plan: a move to show as a ghost ({ who, from, to }).
// opts.onPick: called with a spot ("4") when the lane is clicked while picking.
export function renderField(game, opts = {}) {
  const root = document.getElementById('field');
  if (!root) return;
  view.game = game;
  view.aiming = opts.aiming || null;
  view.reach = opts.reach || null;
  view.flight = opts.flight || null;
  view.picking = opts.picking ?? null;
  view.onPick = opts.onPick || null;
  view.onTarget = opts.onTarget || null;
  view.onHover = opts.onHover || null;
  // A new decision: report the spot under the mouse afresh.
  if (view.decision !== game.decision) { view.decision = game.decision; lastHover = 'none'; }
  if (root.querySelector('.arena')?.dataset.layout !== `${game.arena.name}:lane:${game.arena.cells}`) build(root, game);
  const arena = root.querySelector('.arena');
  const [a, b] = game.fighters;
  const sight = game.sight(game.pos(a), game.pos(b));

  root.querySelector('.field-info').textContent = sight.blockedBy ? `the ${sight.blockedBy.name} blocks the line between them` : '';
  root.querySelector('.rng').innerHTML = RANGES.map((r, i) => `<span class="${i === sight.band ? 'on' : ''}">${r}${i === sight.band && sight.dist ? ` · ${steps(sight.dist)}` : ''}</span>`).join('');

  // Spots: what stands on them, and (with a targeted attack open) how well it reaches them.
  const acting = game.prompt && game.prompt.fighter != null ? game.fighters[game.prompt.fighter] : a;
  for (const el of arena.querySelectorAll('.lcell')) {
    const cell = Number(el.dataset.cell);
    const here = game.features.find((x) => x.cell === cell);
    const feat = el.querySelector('.lfeature');
    feat.className = `lfeature${here ? ` ${here.kind} ${here.name}` : ''}`;
    feat.title = here ? `${here.name}: cover (${fmt(here.hp)} left). Attacks into or out of this spot from more than a step away hit it instead.` : '';
    feat.textContent = here ? here.name : '';
    const d = Math.abs(cell - acting.cell);
    const spec = view.reach && view.reach.spec;
    el.classList.toggle('in-best', !!spec && d >= spec.min && d <= Math.min(spec.best, spec.max));
    el.classList.toggle('in-reach', !!spec && d >= spec.min && d <= spec.max && d > spec.best);
    el.classList.toggle('end', cell === 1 || cell === game.arena.cells);
  }

  // Zones lingering on the lane, area attacks winding up (where they'll be when they land),
  // and the hovered card's.
  const areas = game.fighters.flatMap((f) => (f.zones || []).map((z) =>
    band(game, z.shape, 'zone', f.index, `${f.name}'s ${z.name}: until t=${fmt(z.until)}${z.slow ? `, Speed −${Math.round(z.slow * 100)}% inside` : ''}`)));
  for (const e of game.events) {
    const prof = e.action.kind === 'attack' && e.action.profile;
    if (!prof || !(prof.radius != null || prof.shape)) continue;
    const f = game.fighters[e.actor];
    areas.push(band(game, game.areaShape(f, prof, e.time), `pending${prof.zone ? ' zone' : ''}`, f.index, `${f.name}'s ${prof.name}: ${prof.zone ? 'forms' : 'lands'} t=${fmt(e.time)}`));
  }
  if (opts.area && opts.area.shape) areas.push(band(game, opts.area.shape, `ghost${opts.area.zone ? ' zone' : ''}`, opts.area.who));
  arena.querySelector('.lareas').replaceChildren(...areas);

  // Where everyone is headed: the step under way, the spot their order ends on, and the move being chosen.
  const marks = [];
  const route = (who, from, to, cls, title = '') => {
    const f = game.fighters[who];
    const line = div(`lroute ${cls} theme-${f.theme}`);
    Object.assign(line.style, { left: centre(game, Math.min(from, to)), width: `${(Math.abs(to - from) / game.arena.cells) * 100}%` });
    const end = div(`ldest ${cls} theme-${f.theme}`);
    end.style.left = centre(game, to);
    if (title) end.title = title;
    marks.push(line, end);
  };
  for (const f of game.fighters) {
    if (f.step) route(f.index, f.step.from, f.step.to, f.step.fly ? 'fly' : '', `${f.name}: ${f.step.fly ? 'flying' : 'stepping'} to spot ${f.step.to}, there t=${fmt(f.step.end)}`);
    if (f.step) {
      const chev = div(`lstep theme-${f.theme}`, f.step.to > f.step.from ? '›››' : '‹‹‹');
      chev.style.left = centre(game, (f.step.from + Math.sign(f.step.to - f.step.from) * 0.5));
      chev.title = `${f.name} ${f.step.fly ? 'lands on' : 'steps to'} spot ${f.step.to} at t=${fmt(f.step.end)}`;
      marks.push(chev);
    }
  }
  if (opts.plan) route(opts.plan.who, opts.plan.from, opts.plan.to, 'plan');
  arena.querySelector('.lmarks').replaceChildren(...marks);

  const targets = view.reach ? view.reach.targets : [];
  const shared = a.cell === b.cell;
  sync(arena.querySelector('.ltokens'), '.ftoken', game.fighters, (f) => f.index, (f) => div(`ftoken theme-${f.theme}`, `
      <div class="fstars"></div><div class="fbody"><div class="fbarrier"></div><div class="fdot">${f.name[0]}</div></div>
      <div class="fwindups"></div><div class="fname">${f.name}</div><div class="fstances"></div>`),
  (el, f) => {
    const o = game.opponent(f);
    // A restart can swap fighters into the same slot: refresh name and theme every time.
    el.className = `ftoken theme-${f.theme}`;
    el.querySelector('.fdot').textContent = f.name[0];
    el.querySelector('.fname').textContent = f.name;
    el.style.left = centre(game, f.cell);
    // Two on one spot stand side by side, each on the side they came from.
    const right = f.cell !== o.cell ? f.cell > o.cell : f.facing < 0;
    el.style.setProperty('--dx', shared ? `${right ? 22 : -22}px` : '0px');
    el.classList.toggle('right', right);
    el.classList.toggle('moving', !!f.step);
    el.classList.toggle('acting', acting === f && !!game.prompt && game.prompt.kind !== 'over');
    const dot = el.querySelector('.fdot');
    const me = targets.find((x) => x.id === '' && view.picking === o.index);
    if (me) dot.dataset.tid = ''; else delete dot.dataset.tid;
    dot.classList.toggle('target', !!me);
    dot.classList.toggle('out', !!me && !me.ok);
    dot.classList.toggle('chosen', !!me && me.chosen);
    const stances = game.activeStances(f);
    el.querySelector('.fbody').classList.toggle('has-stance', stances.length > 0);
    const rings = game.rings(f).length;
    el.querySelector('.fstances').textContent = [
      ...stances.map((s) => { const n = game.buildUp(f, s); return n ? `${s.name} ·${n}` : s.name; }),
      ...(rings ? [`${rings} ring${rings > 1 ? 's' : ''}`] : []),
    ].join(' · ');

    // Barrier: a shield ring around the fighter, more solid with more HP.
    const barrier = game.barrier(f);
    const bar = el.querySelector('.fbarrier');
    bar.style.opacity = barrier ? String(0.35 + 0.65 * Math.min(1, barrier.hp / Math.max(1, barrier.maxHp))) : '0';
    bar.title = barrier ? `${barrier.name}: ${fmt(barrier.hp)} HP` : '';

    // Wind-ups other than forging stars: orbs beside the fighter, fading in as they build.
    const windups = f.windups.filter((w) => !/^Crown star/.test(w.label));
    sync(el.querySelector('.fwindups'), '.forb', windups, (w) => w.eventId ?? w.label, () => div('forb', '<span></span>'), (orb, w) => {
      const p = progress(game, w);
      orb.style.opacity = String(0.45 + 0.55 * p);
      orb.style.setProperty('--p', p);
      orb.querySelector('span').textContent = w.label;
      const detail = game.describeWindup(w);
      orb.title = `${w.label}: lands t=${fmt(w.end)}${detail ? `\n${detail}` : ''}`;
    });

    // Crown stars hang high over their owner.
    const stars = [
      ...f.constructs.filter((c) => c.kind === 'star').map((c) => ({ key: c.id, id: c.id, p: 1, title: `${c.name}: ${fmt(c.hp)} HP, high overhead` })),
      ...f.windups.filter((w) => /^Crown star/.test(w.label)).map((w) => ({ key: `w${w.eventId}`, p: progress(game, w), title: `${w.label} forming: t=${fmt(w.end)}` })),
    ];
    sync(el.querySelector('.fstars'), '.fstar', stars, (s) => s.key, () => div('fstar', '★'), (st, s) => {
      st.style.opacity = String(s.p >= 1 ? 1 : 0.35 + 0.45 * s.p);
      st.classList.toggle('forming', s.p < 1);
      st.title = s.title;
      const t = s.id && view.picking === o.index ? targets.find((x) => x.id === s.id) : null;
      if (t) st.dataset.tid = s.id; else delete st.dataset.tid;
      st.classList.toggle('target', !!t);
      st.classList.toggle('chosen', !!t && t.chosen);
    });
  });

  drawHover(arena);
}
