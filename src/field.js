// Field: the strip of segments, with its cover, both fighters, their stances, wind-ups, barriers
// and Crown stars, zones and area attacks as bands across the segments they cover, and moves
// under way. Tokens persist between updates (matched by key), so fighters slide to their new
// segment and wind-ups fade in as they build instead of the strip redrawing.
// On your turn, hovering a segment shows what picking it would do (a Move there, a Launch, an
// area's centre or a beam's direction), and a click picks it.
import { fmt } from './engine.js';
import { RANGES, CYCLE, bandOf, distText, inReach } from './rules.js';
import * as A from './arena.js';

const view = { game: null, picking: null, mode: null, onPick: null, onHover: null, hoverSeg: null, decision: null };
// What the mouse is on, for the page to preview (a segment number as text): null when nothing.
let hoverValue = null;
let lastHover = 'none';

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

// Where a segment's middle is across the strip, and the row each fighter's token sits in (so
// two fighters sharing a segment don't overlap).
const xOf = (game, seg) => `${((seg + 0.5) / game.arena.segments) * 100}%`;
const ROW = ['40%', '72%'];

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

// Ticks from now.
const left = (game, t) => fmt(Math.max(0, t - game.time));

// A band across the segments a shape covers.
function band(game, shape, cls, label = '') {
  const n = game.arena.segments;
  const el = div(`band ${cls}`, label ? `<span class="band-label">${label}</span>` : '');
  el.style.left = `${(shape.lo / n) * 100}%`;
  el.style.width = `${((shape.hi - shape.lo + 1) / n) * 100}%`;
  return el;
}

// A hollow marker where a fighter is headed.
function mark(game, f, seg, cls, title = '') {
  const el = div(`mark theme-${f.theme} ${cls}`);
  el.style.left = xOf(game, seg);
  el.style.top = ROW[f.index];
  if (title) el.title = title;
  return el;
}

// Build the strip once per layout: the segments and the layers drawn over them.
function build(root, game) {
  const n = game.arena.segments;
  const cells = Array.from({ length: n }, (_, i) => {
    const cover = A.isCover(game.arena, i);
    return `<div class="cell${cover ? ' cover' : ''}" data-seg="${i}"><span class="cell-n">${i + 1}</span><span class="auras"><b class="t0"></b><b class="t1"></b><b class="plain" title="Plain aura left to cycle here"></b></span><span class="trace t0"></span><span class="trace t1"></span><span class="aura"><i></i></span>${cover
      ? `<span class="pillar" title="Cover: whoever stands here takes −${A.COVER_PENALTY} to be hit from ${A.COVER_FROM} or more segments away, and bursts and beams from that far don't reach them">cover</span>` : ''}</div>`;
  }).join('');
  root.innerHTML = `<div class="field-head"><span class="label">${game.arena.name}</span><span class="rng"></span><span class="field-info"></span></div>
    <div class="arena-wrap"><div class="arena strip" style="--aspect:${n / 2.4}">
      <div class="cells">${cells}</div><div class="bands"></div><div class="hover"></div><div class="marks"></div>
      <div class="arena-tip" hidden></div><div class="reveals"></div></div></div>`;
  const arena = root.querySelector('.arena');
  arena.dataset.layout = `strip4:${n}:${game.arena.cover.join(',')}`;

  const segAt = (e) => {
    const r = arena.getBoundingClientRect();
    return Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)));
  };
  arena.addEventListener('mousemove', (e) => {
    const seg = segAt(e);
    if (seg === view.hoverSeg) return;
    view.hoverSeg = seg;
    drawHover(arena);
  });
  arena.addEventListener('mouseleave', () => {
    view.hoverSeg = null;
    drawHover(arena);
  });
  arena.addEventListener('click', (e) => {
    if (view.picking == null || !view.onPick) return;
    view.onPick(A.segText(segAt(e)));
  });
}

// Draw the hover, then tell the page what's under the mouse when that changes, so it can
// preview the choice there on the bars and the timeline.
function drawHover(arena) {
  hoverValue = null;
  drawHoverAt(arena);
  const key = hoverValue == null ? 'none' : `v:${hoverValue}`;
  if (key !== lastHover) {
    lastHover = key;
    if (view.onHover) view.onHover(hoverValue);
  }
}

// What picking the hovered segment would do: a Move or a Launch there, an area centred there,
// or a beam that way.
function drawHoverAt(arena) {
  const layer = arena.querySelector('.hover');
  const tip = arena.querySelector('.arena-tip');
  layer.replaceChildren();
  tip.hidden = true;
  arena.classList.toggle('picking', view.picking != null);
  const game = view.game;
  if (view.picking == null || view.hoverSeg == null || !game) return;
  const f = game.fighters[view.picking];
  const seg = view.hoverSeg;
  const text = A.segText(seg);
  const mode = view.mode || { kind: 'move', key: 'move', amount: 0 };
  tip.style.left = xOf(game, seg);
  tip.classList.toggle('flip', seg > game.arena.segments * 0.6);
  tip.hidden = false;
  const bad = (why) => {
    tip.classList.add('bad');
    tip.textContent = why;
    const cell = div('cell-hover bad');
    cell.style.left = `${(seg / game.arena.segments) * 100}%`;
    cell.style.width = `${100 / game.arena.segments}%`;
    layer.appendChild(cell);
  };
  tip.classList.remove('bad');
  if (mode.kind === 'area' || mode.kind === 'line') {
    const t = game.tech(f, mode.key);
    const prof = game.attackProfile(f, mode.key, game.madraFor(f, t, mode.amount));
    const err = game.aimArea(f, prof, text);
    if (err) { bad(err); return; }
    const l = game.areaLands(f, prof, game.time);
    layer.appendChild(band(game, l.shape, `aim theme-${f.theme}`));
    tip.textContent = `${game.shapeText(l.shape)} · ${l.ok ? `${game.opponent(f).name} is inside it now` : `${l.why} now`} · click to aim`;
    hoverValue = text;
    return;
  }
  const pv = game.preview(f, mode.key, mode.amount, text);
  if (!pv.enabled) { bad(pv.reason); return; }
  const o = game.opponent(f);
  const d = A.dist(seg, game.pos(o));
  tip.textContent = `${mode.kind === 'launch' ? 'Launch' : 'Move'} here · then ${distText(d)}${d ? ' away' : ''} · click to choose`;
  layer.appendChild(mark(game, f, seg, 'hovering'));
  hoverValue = text;
}

// opts.picking: index of the fighter choosing (a person's turn), or null.
// opts.mode:    what a click on a segment picks: { kind: 'move' | 'launch' | 'area' | 'line', key, amount }.
// opts.plan:    a move to show as a ghost ({ who, from, to }), e.g. the hovered Move row's.
// opts.area:    an area to show as a ghost ({ who, shape, zone }).
// opts.reach:   an open attack's reach to mark on the strip ({ from, spec }).
// opts.onPick:  called with the segment number (as text) when the strip is clicked while picking.
export function renderField(game, opts = {}) {
  const root = document.getElementById('field');
  if (!root) return;
  view.game = game;
  view.mode = opts.mode || null;
  view.picking = opts.picking ?? null;
  view.onPick = opts.onPick || null;
  view.onHover = opts.onHover || null;
  // A new decision: report the segment under the mouse afresh.
  if (view.decision !== game.decision) { view.decision = game.decision; lastHover = 'none'; }
  const layout = `strip4:${game.arena.segments}:${game.arena.cover.join(',')}`;
  if (root.querySelector('.arena')?.dataset.layout !== layout) build(root, game);
  const arena = root.querySelector('.arena');
  const [a, b] = game.fighters;
  const gap = game.gap();

  // The range, shown once: the band the fighters are in, with the distance.
  root.querySelector('.rng').innerHTML = RANGES.map((r, i) => `<span class="${i === bandOf(gap) ? 'on' : ''}">${r}${i === bandOf(gap) ? ` · ${gap ? `${distText(gap)} apart` : 'sharing a segment'}` : ''}</span>`).join('');
  root.querySelector('.field-info').textContent = [a, b].filter((f) => game.covered(game.opponent(f), f)).map((f) => `${f.name} is in cover`).join(' · ');

  // An open attack marks its reach on the strip: in reach, and at its best distance.
  arena.querySelectorAll('.cell').forEach((cell) => {
    const left = game.aura[Number(cell.dataset.seg)];
    cell.querySelector('.aura i').style.width = `${(100 * left) / CYCLE.aura}%`;
    cell.querySelector('.auras .plain').textContent = Math.round(left);
    // What each fighter's techniques have left here, in their own color.
    game.traces.forEach((t, k) => {
      const f = game.fighters[k], n = t[Number(cell.dataset.seg)], bar = cell.querySelector(`.trace.t${k}`), num = cell.querySelector(`.auras .t${k}`);
      bar.className = `trace t${k} theme-${f.theme}`;
      num.className = `t${k} theme-${f.theme}`;
      bar.hidden = num.hidden = Math.round(n) < 1;
      num.title = `${game.auraOf(f)} aura left by ${f.name}'s techniques`;
      num.textContent = Math.round(n);
      bar.style.setProperty('--full', `${(100 * n) / CYCLE.most}%`);
    });
    const d = opts.reach ? A.dist(Number(cell.dataset.seg), opts.reach.from) : null;
    cell.classList.toggle('in-reach', d != null && inReach(opts.reach.spec, d));
    cell.classList.toggle('best', d != null && inReach(opts.reach.spec, d) && d <= opts.reach.spec.best);
    cell.classList.toggle('dim', d != null && !inReach(opts.reach.spec, d));
  });

  // Zones lingering on the strip, area attacks winding up (where they'll be when they land, as
  // things stand), and the hovered row's.
  const bands = [];
  for (const f of game.fighters) {
    for (const z of f.zones || []) {
      bands.push(band(game, z.shape, `zone theme-${f.theme}`, `${z.name} · ${left(game, z.until)} left${z.slow ? ` · Speed −${Math.round(z.slow * 100)}%` : ''}`));
    }
  }
  for (const e of game.events) {
    const prof = e.action.kind === 'attack' && e.action.profile;
    if (!prof || !prof.shape) continue;
    const f = game.fighters[e.actor];
    bands.push(band(game, game.areaShape(f, prof, e.time), `pending theme-${f.theme}${prof.zone ? ' zone' : ''}`, `${prof.name} · ${prof.zone ? 'forms' : 'lands'} in ${left(game, e.time)}`));
  }
  // An area landing right now, while its target chooses a reaction.
  const landing = game.prompt && game.prompt.kind === 'reaction' && game.prompt.attack.profile.landed;
  if (landing) bands.push(band(game, landing, `pending theme-${game.fighters[game.prompt.attack.attacker].theme}`, `${game.prompt.attack.profile.name} · landing`));
  if (opts.area && opts.area.shape) bands.push(band(game, opts.area.shape, `ghost theme-${game.fighters[opts.area.who].theme}`));
  // Overlapping areas keep their names apart.
  bands.map((b) => b.querySelector('.band-label')).filter(Boolean).forEach((l, i) => { l.style.bottom = `${2 + i * 12}px`; });
  arena.querySelector('.bands').replaceChildren(...bands);

  // Moves under way, and a previewed move (a hovered or chosen Move or Launch).
  const marks = game.fighters.filter((f) => f.moving).map((f) => mark(game, f, f.moving.to, 'going', `${f.name}: ${f.moving.flight ? 'lands' : 'arrives'} in ${left(game, f.moving.end)}`));
  if (opts.plan) marks.push(mark(game, game.fighters[opts.plan.who], opts.plan.to, 'planned'));
  arena.querySelector('.marks').replaceChildren(...marks);

  const acting = game.prompt && game.prompt.fighter != null ? game.fighters[game.prompt.fighter] : null;
  sync(arena, '.ftoken', game.fighters, (f) => f.index, (f) => div(`ftoken theme-${f.theme}`, `
      <div class="fstars"></div><div class="fbody"><div class="fbarrier"></div><div class="fdot">${f.name[0]}</div></div>
      <div class="fwindups"></div><div class="fname">${f.name}</div><div class="fstances"></div>`),
  (el, f) => {
    // A restart can swap fighters into the same slot: refresh name and theme every time.
    el.className = `ftoken theme-${f.theme}`;
    el.querySelector('.fdot').textContent = f.name[0];
    el.querySelector('.fname').textContent = f.name;
    el.style.left = xOf(game, f.seg);
    el.style.top = ROW[f.index];
    // Labels go on the side away from the opponent, so the two don't overlap.
    const other = game.opponent(f).seg;
    el.classList.toggle('right', f.seg > other || (f.seg === other && f.index === 1));
    el.classList.toggle('moving', !!f.moving);
    el.classList.toggle('acting', acting === f && game.prompt.kind !== 'over');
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
      ...f.constructs.filter((c) => c.kind === 'star').map((c) => ({ key: c.id, p: 1, title: `${c.name}: ${fmt(c.hp)} HP, overhead (${A.STAR_HEIGHT} segments further away)` })),
      ...f.windups.filter((w) => /^Crown star/.test(w.label)).map((w) => ({ key: `w${w.eventId}`, p: progress(game, w), title: `${w.label} forming: t=${fmt(w.end)}` })),
    ];
    sync(el.querySelector('.fstars'), '.fstar', stars, (s) => s.key, () => div('fstar', '★'), (st, s) => {
      st.style.opacity = String(s.p >= 1 ? 1 : 0.35 + 0.45 * s.p);
      st.classList.toggle('forming', s.p < 1);
      st.title = s.title;
    });
  });

  drawHover(arena);
}
