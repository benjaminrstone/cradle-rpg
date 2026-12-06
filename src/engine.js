// The fight engine. Turn choices are worked out in plans.js.
import * as R from './rules.js';
import * as A from './arena.js';
import { PATHS } from './data.js';
import { fmt, pct, steps, apart } from './format.js';
import { PLANS, TURN } from './plans.js';

const EPS = 1e-9;
const { STAR, CONSTRUCT_DEFENSE } = R;
// Bump when saved fights stop making sense under the current rules.
const SAVE = 4;

export class Game {
  constructor(defs, rng = Math.random) {
    this.rng = rng;
    this.time = 0;
    this.arena = A.ARENA;
    this.features = A.ARENA.features.map((x) => ({ ...x })); // terrain still standing
    this.events = [];
    this.log = [];
    this.nextId = 1;
    this.prompt = null;
    this.result = null;
    this.decision = 0; // counts every new decision point, so outside moves can't be applied twice
    this.drawOffers = [false, false]; // the fight ends in a draw when both fighters are offering one
    this.history = [];                // turns taken and events resolved, for the whole-fight queue view
    this.hypo = null;                 // a turn choice being previewed: { who, step }, not saved
    this.fighters = defs.map((d, i) => ({
      ...d,
      stats: { ...d.stats },
      index: i,
      health: d.stats.health,
      spirit: d.stats.spirit,
      madra: d.stats.pool,
      nextTurn: i * 0.01, // first fighter listed acts first on a tie
      stances: {},        // id -> { raisedAt }
      lockedUntil: {},    // id -> time a dropped stance can be raised again
      windups: [],        // own wind-ups in progress; a hit over the threshold breaks them all
      cell: this.arena.starts[i], // the spot the fighter stands on
      facing: Math.sign(this.arena.starts[1 - i] - this.arena.starts[i]), // which way the opponent is (kept while they share a spot)
      step: null,         // a step still to land: { from, to, start, end, ev, fly } (ev: the wind-up it rides on; fly: a Launch)
      constructs: [],     // Forged constructs: { id, kind, name, hp, maxHp, madra? }
      zones: [],          // areas this fighter has left lingering on the field (see zones)
      seen: [],           // technique ids this fighter has used, so the opponent can look them up
    }));
    this.addLog(`The fight begins in the ${this.arena.name}, ${this.rangeText()}.`, 'system');
    this.advance();
  }

  // ---------- save and restore ----------
  // Everything but the dice is plain data, so a fight survives a page reload.
  serialize() {
    const { rng, hypo, ...state } = this;
    return JSON.parse(JSON.stringify({ ...state, save: SAVE }));
  }

  // Fixed details (stats, Path, traits, weapon) come from the current data. A save from other rules throws.
  static restore(state, defs, rng = Math.random) {
    if (state.save !== SAVE) throw new Error('This fight was saved under other rules.');
    const g = Object.create(Game.prototype);
    Object.assign(g, state, { rng, hypo: null, arena: A.ARENA });
    g.fighters = state.fighters.map((f) => {
      const def = defs.find((d) => d.id === f.id);
      const out = def ? { ...f, ...def, stats: { ...def.stats } } : f;
      out.health = Math.min(out.health, out.stats.health);
      out.spirit = Math.min(out.spirit, out.stats.spirit);
      out.madra = Math.min(out.madra, out.stats.pool);
      return out;
    });
    for (const f of g.fighters) {
      for (const id of Object.keys(f.stances)) if (!g.tech(f, id)) delete f.stances[id];
    }
    return g;
  }

  // ---------- lookups ----------
  opponent(f) { return this.fighters[1 - f.index]; }
  // A fighter on a custom Path carries its definition; otherwise look it up.
  path(f) { return f.pathDef || PATHS[f.path]; }
  // A built fighter carries its own (refined) technique list; otherwise the Path's full list.
  techList(f) { return f.techniques || this.path(f).techniques; }
  tech(f, id) { return this.techList(f).find((t) => t.id === id.split(':')[0]); }

  twind(t, nominal, control) { return R.techWindup(nominal, control) * ((t && t.windupMult) || 1); }

  // An empowered strike is a strike with a technique riding on it: the strike's time, plus the technique's.
  scaledWindup(f, t, madra) {
    if (t.strike) return R.physTime(R.TIMING.strikeWindup, this.speed(f)) + this.twind(t, R.windup(madra, t.divisor), f.stats.control);
    return this.twind(t, Math.max(R.WINDUP_MIN, R.windup(madra, t.divisor)), f.stats.control);
  }

  crownTech(f) { return this.techList(f).find((t) => t.kind === 'forge'); }
  current() { return this.prompt ? this.fighters[this.prompt.fighter] : null; }
  hasTrait(f, t) { return f.traits.includes(t); }
  weaponDamage(f) { return f.weapon ? f.weapon.damage || 0 : 0; }

  activeStances(f) {
    return Object.keys(f.stances).map((id) => this.tech(f, id));
  }

  stanceFlag(f, flag) {
    return this.activeStances(f).some((d) => d[flag]);
  }

  buildUp(f, def, t = this.time) {
    const st = f.stances[def.id];
    if (!def.buildUp || !st) return 0;
    return Math.floor((t - st.raisedAt) / def.buildUp.every + EPS);
  }

  nextBuildUp(f, def) {
    const st = f.stances[def.id];
    if (!def.buildUp || !st) return null;
    return st.raisedAt + (this.buildUp(f, def) + 1) * def.buildUp.every;
  }

  // extra: Speed from a ring that isn't formed yet, for previews. at: { t, p } for Speed at a
  // later time and place; otherwise now, where the fighter stands.
  speed(f, extra = 0, at = null) {
    const t = at ? at.t : this.time;
    let s = f.stats.speed + extra + this.rings(f).reduce((sum, c) => sum + c.speedBonus, 0);
    for (const def of this.activeStances(f)) {
      if (def.speedMult) s *= def.speedMult;
      if (def.buildUp) s *= 1 + def.buildUp.speed * this.buildUp(f, def, t);
    }
    for (const z of this.zoneAt(this.opponent(f), at ? at.p : { x: f.cell }, t)) s *= 1 - (z.slow || 0);
    return s;
  }

  physBonus(f) {
    return this.activeStances(f).reduce((sum, d) => sum + (d.physBonus || 0), 0)
      + this.rings(f).reduce((sum, c) => sum + c.meleeBonus, 0);
  }

  stanceDR(f) {
    return this.activeStances(f).reduce((sum, d) => sum + (d.dr || 0), 0);
  }

  stanceSharpness(f) {
    return this.activeStances(f).reduce(
      (sum, d) => sum + (d.buildUp ? d.buildUp.sharpness * this.buildUp(f, d) : 0), 0);
  }

  upkeepRate(f, def) {
    const base = def.upkeep + (def.buildUp ? def.buildUp.upkeep * this.buildUp(f, def) : 0);
    return base * R.controlFactor(f.stats.control);
  }

  threshold(f) { return R.interruptThreshold(f.stats); }
  stanceThreshold(f) {
    const mult = this.activeStances(f).reduce((m, d) => m * (d.stanceBreakMult || 1), 1);
    return this.threshold(f) * R.STANCE_BREAK_MULT * mult;
  }

  barrier(f) { return f.constructs.find((c) => c.kind === 'barrier'); }
  stars(f) { return f.constructs.filter((c) => c.kind === 'star'); }
  rings(f) { return f.constructs.filter((c) => c.kind === 'ring'); }

  // ---------- the lane: spots and steps ----------
  // A fighter stands on a spot (f.cell). Movement is footwork: an action can carry one step,
  // toward the opponent or away, which lands when the action does (f.step: { from, to, start,
  // end, ev }). Until then the fighter is on the old spot. A Launch is a step that flies.
  pos(f, t = this.time) {
    return { x: this.cellAt(f, t) };
  }

  // Where a fighter stands at time t: their step counts once it has landed. A turn choice
  // being previewed (this.hypo) brings its own step.
  cellAt(f, t) {
    const h = this.hypo;
    const st = h && h.who === f.index && h.step ? h.step : f.step;
    return st && st.end <= t + EPS ? st.to : f.cell;
  }

  spotName(c) {
    const here = this.features.find((x) => x.cell === c);
    return here ? `the ${here.name} (spot ${c})` : `spot ${c}`;
  }

  // The spot one step toward the opponent or away from them, or null if the lane ends there.
  // On a shared spot, toward is on past them and away is back the way you came.
  stepDest(f, way) {
    const o = this.opponent(f);
    const dir = f.cell !== o.cell ? Math.sign(o.cell - f.cell) : f.facing;
    const to = f.cell + (way === 'toward' ? dir : -dir);
    return A.inLane(this.arena, to) ? to : null;
  }

  // What a step costs alongside an action, in ticks at Speed 100 (it shrinks with Speed like
  // any physical action), or null if that action can't carry one.
  stepCost(kind, t) {
    if (kind === 'wait') return R.TIMING.step;
    if (kind === 'strike' || kind === 'stance') return R.TIMING.stepPhysical;
    if (kind === 'drop' || kind === 'launch' || kind === 'command' || !t) return null;
    if (t.ruler || /Forger/.test(t.type || '')) return null;
    return t.dtype === 'physical' ? R.TIMING.stepPhysical : R.TIMING.stepTechnique;
  }

  // The footwork chosen with an action: "stay", "toward" or "away".
  // Returns {} (no step), { to, way, past, extra } (extra: the ticks it adds) or { error }.
  footwork(f, walk, kind, t) {
    if (walk == null || ['', 'stay', 'keep', 'stop'].includes(walk)) return {};
    if (walk !== 'toward' && walk !== 'away') return { error: 'Footwork is "stay", "toward" or "away"' };
    const o = this.opponent(f);
    const cost = this.stepCost(kind, t);
    if (cost == null) return { error: kind === 'launch' ? 'A Launch is its own movement: no step with it' : 'Forger and Ruler techniques are worked standing still: no step with them' };
    if (f.step) return { error: 'Still finishing your last step' };
    const to = this.stepDest(f, walk);
    if (to == null) return { error: walk === 'away' ? 'No room behind you: your back is to the wall' : `No room past ${o.name}: the wall is there` };
    // Two fighters closing on each other from a step apart don't swap places.
    if (to === o.cell && o.step && !o.step.fly && o.step.to === f.cell) return { error: `${o.name} is already stepping onto your spot` };
    return { to, way: walk, past: walk === 'toward' && f.cell === o.cell, extra: R.physTime(cost, this.speed(f)) };
  }

  // The footwork a click on a spot means, or null if the spot isn't one step away.
  footFor(f, cell) {
    for (const way of ['toward', 'away']) if (this.stepDest(f, way) === cell) return way;
    return null;
  }

  stepText(f, foot) {
    const o = this.opponent(f);
    return foot.past ? `past ${o.name}` : foot.way === 'toward' ? `toward ${o.name}` : f.cell === o.cell ? `away from ${o.name}` : 'back';
  }

  // Nowhere left to back off to: against the end of the lane.
  cornered(f) { return this.stepDest(f, 'away') == null; }

  // The next step to land before `until` (the first fighter on a tie), or null.
  nextTrigger(until) {
    let best = null;
    for (const f of this.fighters) {
      if (f.step && f.step.end <= until + EPS && (!best || f.step.end < best.time - EPS)) best = { time: f.step.end, who: f.index };
    }
    return best;
  }

  // A step lands: the fighter is on the new spot. Stepping off a shared spot gives the other a
  // strike; a Launch is too fast to catch.
  fireTrigger(trig) {
    const f = this.fighters[trig.who];
    const o = this.opponent(f);
    const st = f.step;
    const was = Math.abs(f.cell - o.cell);
    this.stepTo(f, st.to);
    const gap = Math.abs(f.cell - o.cell);
    const here = this.features.find((x) => x.kind === 'cover' && x.cell === f.cell);
    const where = `${here ? `, behind the ${here.name}` : ''}${gap > was && this.cornered(f) ? ', back against the wall' : ''}`;
    const what = st.fly ? 'lands' : gap === 0 ? `reaches ${o.name}` : gap < was ? 'steps closer' : gap > was ? 'steps back' : 'steps across';
    const label = `${what}${gap ? ` (${apart(gap)})` : ''}`;
    this.history.push({ key: `step:${f.index}:${Math.round(st.end * 1000)}`, time: this.time, label: `${f.name}: ${label}`, who: f.index, kind: 'resolve', type: 'move' });
    this.addLog(`${f.name} ${what}${where}: ${this.rangeText(gap)}.`, st.fly ? '' : 'dim', f.index);
    if (was === 0 && gap > 0 && !st.fly) {
      this.prompt = { kind: 'opportunity', fighter: o.index, mover: f.index };
      this.decision++;
    }
  }

  // Push a fighter's next turn later.
  delayTurn(f, d) { f.nextTurn += d; }

  // "Close range", or "3 steps apart (Far range)".
  rangeText(d = this.gap()) { return d ? `${apart(d)} (${R.RANGES[A.bandOf(d)]} range)` : 'Close range'; }

  gap(t = this.time) { return A.dist(this.pos(this.fighters[0], t), this.pos(this.fighters[1], t)); }
  band(t = this.time) { return A.bandOf(this.gap(t)); }

  // Crown stars hang high over their owner; barriers and rings sit on their owner.
  constructPos(owner, c, t = this.time) {
    const p = this.pos(owner, t);
    return c.kind === 'star' ? { x: p.x, z: A.STAR_HEIGHT } : p;
  }

  ownerOf(c) { return this.fighters.find((f) => f.constructs.includes(c)); }

  sight(from, to) {
    const dist = A.dist(from, to);
    return { dist, band: A.bandOf(dist), blockedBy: A.cover(this.features, from, to) };
  }

  // Cover that stops an attack takes its damage, and breaks when it has taken enough.
  chipCover(c, prof) {
    const dmg = Math.round(prof.damage || 0);
    if (!c || dmg <= 0 || !this.features.includes(c)) return;
    c.hp -= dmg;
    if (c.hp > 0) {
      this.addLog(`The ${c.name} takes ${dmg} (${fmt(c.hp)} left).`, 'dim');
      return;
    }
    this.features = this.features.filter((x) => x !== c);
    this.addLog(`The ${c.name} at spot ${c.cell} is blasted apart: no cover there now.`, 'warn');
  }

  // { min, max, best } in steps, for a technique, an attack profile, or a list of range bands.
  specOf(x) { return R.rangeSpec(Array.isArray(x) ? { ranges: x } : x); }

  // Overhead attacks (Crown stars) always reach.
  reaches(x, from, to) {
    if (x.overhead) return true;
    const s = this.sight(from, to);
    return R.inReach(this.specOf(x), s.dist) && !s.blockedBy;
  }

  // Range check for an attack: what counts is where both fighters are when it lands. An attack
  // that won't reach can still be chosen; it just gets a warning.
  rangeGate(f, x, landAt) {
    const o = this.opponent(f);
    const spec = this.specOf(x);
    const now = this.sight(this.pos(f), this.pos(o));
    const later = this.sight(this.pos(f, landAt), this.pos(o, landAt));
    const ok = R.inReach(spec, later.dist);
    const moved = later.dist !== now.dist;
    let warning = null;
    const h = this.hypo;
    const lunge = !ok && h && h.who === f.index && h.canStep && !h.step && R.inReach(spec, later.dist - 1) && !R.inReach(spec, later.dist + 1);
    if (!ok) warning = `Out of reach${moved ? ' when it lands' : ''} (${apart(later.dist)}; it reaches ${R.reachText(spec)}): wasted unless the range changes${lunge ? `. A step toward ${o.name} with it would bring it into reach` : ''}`;
    else if (later.blockedBy) warning = `The ${later.blockedBy.name} is in the way${landAt > this.time + EPS && now.blockedBy !== later.blockedBy ? ' when it lands' : ''}: it hits the cover instead, unless someone moves`;
    return {
      warning,
      note: moved && ok ? `${o.name} will be ${later.dist ? `${steps(later.dist)} away` : 'at Close range'} when it lands` : null,
    };
  }

  constructGate(f, x, c) {
    const spec = this.specOf(x);
    const s = this.sight(this.pos(f), this.constructPos(this.ownerOf(c), c));
    const warning = !R.inReach(spec, s.dist) ? `Out of reach of ${c.name} (${steps(s.dist)} away; it reaches ${R.reachText(spec)})`
      : s.blockedBy ? `The ${s.blockedBy.name} is in the way of ${c.name}` : null;
    return { warning, note: null };
  }

  // Where a Launch lands: a spot ("4"), or "toward" / "away" from the opponent, up to `reach` steps.
  planMove(f, to, { reach = A.LAUNCH_REACH } = {}) {
    const from = f.cell;
    const o = this.opponent(f);
    let dest;
    if (to === 'toward') dest = from + Math.sign(o.cell - from) * Math.min(reach, Math.abs(o.cell - from));
    else if (to === 'away') dest = A.clamp(this.arena, from + (from !== o.cell ? Math.sign(from - o.cell) : -f.facing) * reach);
    else dest = A.parseCell(to);
    if (dest == null) return { error: 'Choose where to land: click the lane' };
    if (!A.inLane(this.arena, dest)) return { error: 'Outside the arena', dest };
    if (dest === from) return { error: to === 'toward' ? `Already on ${o.name}` : to === 'away' ? 'No room behind you' : 'Already there', dest };
    const length = Math.abs(dest - from);
    if (length > reach) return { error: `Too far: it reaches ${steps(reach)} (that's ${length})`, dest };
    return { from, dest, length };
  }

  // ---------- area attacks ----------
  // An area is a stretch of the lane fixed when it starts: so many steps either side of the
  // attacker (aim self) or of a picked spot (aim set), or a line from the attacker one way.
  // `fills` reaches behind cover; `zone` stays and pulses instead of landing once.
  areaRadius(t, madra) {
    return Math.min(A.AREA_MAX, A.cellsOf((t.radius ?? 4) + (t.radiusPerMadra ?? 0.5) * madra));
  }

  areaFields(t, madra) {
    const zone = t.zone ? { zone: { duration: t.zone.duration, every: t.zone.every, slow: Math.min(R.ZONE_SLOW_MAX, (t.zone.slowPerMadra || 0) * madra) } } : {};
    if (t.shape === 'line') {
      return { shape: 'line', aim: 'line', length: Math.max(1, Math.min(A.LINE_MAX, A.cellsOf((t.length ?? 6) + (t.lengthPerMadra ?? 1) * madra))), width: t.width ?? 1.5, ...zone };
    }
    return { shape: 'circle', aim: t.aim === 'set' ? 'set' : 'self', radius: this.areaRadius(t, madra), fills: !!t.fills, ...zone };
  }

  // Fill in where an area is aimed: the centre of one set at a spot, or the direction of a
  // line (a spot, "them", "toward" or "away"). Returns an error message, or null.
  aimArea(f, prof, target) {
    if (prof.aim === 'line') {
      const plan = this.planLine(f, prof, target);
      if (plan.error) return plan.error;
      Object.assign(prof, { origin: plan.origin, end: plan.end, target: '' });
      return null;
    }
    if (prof.aim !== 'set') return null;
    prof.target = '';
    const plan = this.planArea(f, prof, target);
    if (plan.error) return plan.error;
    prof.centre = plan.centre;
    return null;
  }

  planArea(f, prof, to) {
    const o = this.opponent(f);
    const cell = to === 'them' ? o.cell : A.parseCell(to);
    if (cell == null) return { error: 'Choose where: click the lane' };
    const centre = { x: cell };
    if (!A.inLane(this.arena, cell)) return { error: 'Outside the arena', centre };
    const s = this.sight(this.pos(f), centre);
    if (!R.inReach(this.specOf(prof), s.dist)) return { error: `Too far: it reaches ${R.reachText(this.specOf(prof))} (that's ${s.dist})`, centre };
    if (s.blockedBy) return { error: `The ${s.blockedBy.name} is in the way`, centre };
    return { centre, dist: s.dist };
  }

  planLine(f, prof, to) {
    const o = this.opponent(f);
    const toward = f.cell !== o.cell ? Math.sign(o.cell - f.cell) : f.facing;
    const cell = A.parseCell(to);
    let dir;
    if (to === 'them' || to === 'toward') dir = toward;
    else if (to === 'away') dir = -toward;
    else if (cell == null) return { error: 'Choose a direction: click the lane' };
    else if (cell === f.cell) return { error: 'Pick a direction away from you' };
    else dir = Math.sign(cell - f.cell);
    return { origin: { x: f.cell }, end: { x: A.clamp(this.arena, f.cell + dir * prof.length) } };
  }

  areaCentre(f, prof, t = this.time) {
    if (prof.aim === 'line' && prof.origin) return prof.origin;
    if (prof.aim === 'set' && prof.centre) return prof.centre;
    return this.pos(f, t);
  }

  // { shape: 'circle', centre, radius } or { shape: 'line', from, to, width }.
  areaShape(f, prof, t = this.time) {
    if (prof.shape === 'line') return { shape: 'line', from: prof.origin, to: prof.end, width: prof.width };
    return { shape: 'circle', centre: this.areaCentre(f, prof, t), radius: prof.radius, fills: !!prof.fills };
  }

  // The spots a shape covers, first to last.
  areaSpan(shape) {
    const [a, b] = shape.shape === 'line' ? [shape.from.x, shape.to.x] : [shape.centre.x - shape.radius, shape.centre.x + shape.radius];
    return [A.clamp(this.arena, Math.min(a, b)), A.clamp(this.arena, Math.max(a, b))];
  }

  spanText(shape) {
    const [lo, hi] = this.areaSpan(shape);
    return lo === hi ? `spot ${lo}` : `spots ${lo}–${hi}`;
  }

  areaCatch(centre, radius, p, fills = false) {
    const dist = A.dist(centre, p);
    const blockedBy = fills ? null : A.cover(this.features, centre, p);
    return { inside: dist <= radius && !blockedBy, dist, blockedBy, outside: dist > radius };
  }

  // A line is a beam along the lane: it stops at cover, and passes under anything overhead.
  inArea(shape, p) {
    if (shape.shape === 'line') {
      const lo = Math.min(shape.from.x, shape.to.x);
      const hi = Math.max(shape.from.x, shape.to.x);
      const outside = !!p.z || p.x < lo || p.x > hi;
      const blockedBy = outside ? null : A.cover(this.features, shape.from, p);
      return { inside: !outside && !blockedBy, dist: A.dist(shape.from, p), outside, blockedBy };
    }
    return this.areaCatch(shape.centre, shape.radius, p, shape.fills);
  }

  areaLands(f, prof, t) {
    const o = this.opponent(f);
    const shape = this.areaShape(f, prof, t);
    const k = this.inArea(shape, this.pos(o, t));
    const centre = shape.centre || shape.from;
    if (k.inside) return { ok: true, centre, shape, dist: k.dist };
    const why = k.blockedBy ? `${o.name} is sheltered by the ${k.blockedBy.name}`
      : shape.shape === 'line' ? `${o.name} is out of its path` : `${o.name} is outside it (${steps(k.dist)} from its centre)`;
    return { ok: false, centre, shape, dist: k.dist, why, blockedBy: k.blockedBy };
  }

  areaGate(f, prof, landAt) {
    const o = this.opponent(f);
    const l = this.areaLands(f, prof, landAt);
    const later = landAt > this.time + EPS;
    if (l.ok) return { warning: null, note: later ? `${o.name} will be ${l.shape.shape === 'line' ? 'in its path' : 'inside it'} when it ${prof.zone ? 'forms' : 'lands'}, as things stand` : null };
    return { warning: `${later ? `When it ${prof.zone ? 'forms' : 'lands'}, ` : ''}${l.why}: it only hits what is inside, unless someone moves`, note: null };
  }

  areaLine(f, prof) {
    if (prof.shape === 'line') return `A beam ${steps(Math.abs(prof.end.x - prof.origin.x))} long, from you to spot ${prof.end.x}: everything in its path`;
    const r = prof.radius ? `within ${steps(prof.radius)} of` : 'on the same spot as';
    if (prof.aim === 'set') return `${prof.zone ? 'Settles' : 'Forms'} at ${this.spotName(prof.centre.x)}: everything ${prof.radius ? `within ${steps(prof.radius)} of it` : 'on that spot'}, wherever anyone moves`;
    return `${prof.zone ? 'Settles around you' : `Hits everything ${r} you`} when it ${prof.zone ? `forms: everything ${r} you then, staying there` : `lands${prof.fills ? ', behind cover or not' : ', unless sheltered by cover'}`}`;
  }

  // An area attack also hits the defender's constructs inside it (barriers only soak).
  areaConstructHits(att, def, prof, hits, shape = prof.landed) {
    const from = prof.centre || this.pos(att);
    for (const c of [...def.constructs]) {
      if (c.kind === 'barrier') continue;
      const p = this.constructPos(def, c);
      const ok = shape ? this.inArea(shape, p).inside : prof.radius != null ? this.areaCatch(from, prof.radius, p, prof.fills).inside : this.reaches(prof, from, p);
      if (ok) this.damageConstruct(def, c, this.constructDamage(prof) * hits, prof.name);
    }
  }

  // ---------- zones ----------
  // A zone stays where it formed, pulsing when it forms and every `every` ticks after: no roll and
  // no reaction, and its pulses together deal ZONE_TOTAL times a one-off area attack of the same madra.
  zoneAt(f, p, t = this.time) { return f.zones.filter((z) => (t <= this.time + EPS || z.until > t) && this.inArea(z.shape, p).inside); }

  formZone(f, o, prof, shape) {
    const z = prof.zone;
    const pulses = Math.floor(z.duration / z.every + EPS) + 1;
    const fixed = shape.shape === 'circle' ? { ...shape, centre: { ...shape.centre } } : shape;
    const zone = {
      id: `z${this.nextId++}`, name: prof.name, shape: fixed, madra: prof.madra, slow: z.slow,
      until: this.time + z.duration, pulses,
      pulse: { ...prof, zone: undefined, damage: (prof.damage * R.ZONE_TOTAL) / pulses, landed: fixed },
    };
    f.zones.push(zone);
    this.addLog(`${f.name}'s ${prof.name} settles over ${this.spanText(fixed)} for ${fmt(z.duration)} ticks${zone.slow ? `: Speed −${pct(zone.slow)} inside` : ''}.`, 'hit', f.index);
    for (let n = 1; n < pulses; n++) {
      this.events.push({ id: this.nextId++, time: this.time + n * z.every, type: 'resolve', actor: f.index, action: { kind: 'zonePulse', zone: zone.id, n, last: n === pulses - 1 } });
    }
    this.zonePulse(f, zone, pulses === 1);
  }

  zonePulse(f, zone, last) {
    const o = this.opponent(f);
    if (zone.pulse.damage > 0.05) {
      if (this.inArea(zone.shape, this.pos(o)).inside) {
        const res = this.hitResult(f, o, zone.pulse);
        const soak = res.absorbed ? ` (barrier soaks ${fmt(res.absorbed)})` : '';
        this.addLog(`${f.name}'s ${zone.name} washes over ${o.name} for ${res.dmg}${res.track === 'spirit' ? ' spirit' : ''}${soak}.`, 'hit', f.index, this.hitFx(o, res));
        this.applyHit(o, res);
      }
      this.areaConstructHits(f, o, zone.pulse, 1, zone.shape);
    }
    if (last) this.endZone(f, zone, 'fades');
    this.checkEnd();
  }

  endZone(f, zone, how) {
    f.zones = f.zones.filter((z) => z !== zone);
    this.events = this.events.filter((e) => !(e.action.kind === 'zonePulse' && e.action.zone === zone.id));
    this.addLog(`${f.name}'s ${zone.name} ${how}.`, how === 'fades' ? 'dim' : 'warn', f.index);
  }

  // ---------- log ----------
  // fx: what the board should show for this line: { on: fighter index, kind, text }.
  addLog(text, cls = '', who = null, fx = null) {
    this.log.push({ time: this.time, text, cls, who, ...(fx ? { fx } : {}) });
  }

  // ---------- madra ----------
  spend(f, amount, burn) {
    f.madra = Math.max(0, f.madra - amount);
    if (burn) {
      const b = R.burn(amount);
      f.health -= b.health;
      f.spirit -= b.spirit;
      // Fire and destruction in the area feed a boostable wind-up (Void Dragon's Dance).
      for (const w of f.windups) if (w.boostPerMadra) w.boost += amount * w.boostPerMadra;
    }
  }

  // The most madra-power a technique can be used at. A technique with costMult spends that many
  // madra per point of power, and what it spends is what the channel cap limits.
  maxMadra(f, t = null) {
    const limit = Math.min(f.stats.cap * (t && t.ruler ? R.RULER_CAP : 1), f.madra);
    return Math.max(0, Math.floor(limit / ((t && t.costMult) || 1)));
  }

  // ---------- attacks ----------
  attackProfile(f, key, madra) {
    if (key === 'strike') {
      return {
        name: this.hasTrait(f, 'swordArms') ? 'Strike (sword arms: twice)' : 'Strike',
        damage: R.STRIKE_DAMAGE + this.weaponDamage(f) + this.physBonus(f),
        dtype: 'physical',
        toHit: 0,
        sharpness: this.stanceSharpness(f),
        ranges: [0],
        bestRange: 0,
        area: false,
        hits: this.hasTrait(f, 'swordArms') ? 2 : 1,
        madra: 0,
      };
    }
    const t = this.tech(f, key);
    const p = this.path(f);
    let damage = madra * (R.efficiency(madra, t.divisor) + (t.effBonus || 0)) * p.efficiencyMult * (t.effMult || 1) * (t.area ? R.AREA_EFFICIENCY : 1);
    if (t.strike) damage += R.STRIKE_DAMAGE + this.weaponDamage(f) + this.physBonus(f);
    return {
      name: t.name,
      damage,
      dtype: t.dtype || 'technique',
      toHit: t.toHit || 0,
      sharpness: p.sharpness + this.stanceSharpness(f),
      ranges: t.ranges,
      bestRange: t.bestRange ?? t.ranges[0],
      reachSpec: this.specOf(t),
      area: !!t.area,
      ...(t.area ? this.areaFields(t, madra) : {}),
      hits: 1,
      bladeHits: !!t.bladeHits,
      ...(t.hits > 1 ? { hits: t.hits, damage: damage / t.hits } : {}),
      madra,
    };
  }

  // Stars dropped together land as one attack with one hit per star (biggest first).
  starsProfile(owner, madras) {
    const first = this.starProfile(owner, madras[0]);
    if (madras.length === 1) return first;
    return {
      ...first,
      name: `Crown stars (${madras.join(', ')})`,
      hits: madras.length,
      hitDamages: madras.map((m) => m * STAR.damagePerMadra),
      madra: madras.reduce((s, m) => s + m, 0),
    };
  }

  // The profile of each hit of an attack: the same profile repeated, unless hits differ (dropped stars).
  hitProfiles(prof, hits) {
    return Array.from({ length: hits }, (_, i) =>
      prof.hitDamages ? { ...prof, damage: prof.hitDamages[i] ?? prof.hitDamages[prof.hitDamages.length - 1] } : prof);
  }

  starProfile(owner, madra) {
    return {
      name: `Crown star (${madra})`,
      damage: madra * STAR.damagePerMadra,
      dtype: 'spiritual',
      toHit: STAR.toHit + ((this.crownTech(owner) || {}).toHit || 0),
      sharpness: 0,
      ranges: [0, 1, 2],
      bestRange: 2,
      area: false,
      hits: 1,
      madra,
      fromConstruct: true,
      overhead: true, // they come down from above: any range, over every obstacle
      ownerName: owner.name,
    };
  }

  hitsAgainst(attacker, defender, profile) {
    if (!profile.bladeHits) return profile.hits;
    let hits = 1;
    if (this.hasTrait(attacker, 'swordArms') && this.band() === 0) hits += 1;
    if (defender.weapon && defender.weapon.blade) hits += 1;
    return hits;
  }

  defense(attacker, defender, dodging) {
    const sm = R.speedMod(this.speed(defender), this.speed(attacker));
    let d = 6 + defender.stats.perception + sm;
    if (dodging) d += R.dodgeBonus(this.speed(defender), this.speed(attacker));
    return d;
  }

  rangePenalty(prof, d = this.gap()) {
    return prof.area || prof.overhead ? 0 : R.rangePenalty(d, this.specOf(prof));
  }

  hitChance(attacker, defender, prof, dodging = false, d = this.gap()) {
    if (prof.area) return 1;
    const need = this.defense(attacker, defender, dodging) - attacker.stats.precision - prof.toHit + this.rangePenalty(prof, d);
    return R.chanceAtLeast(need);
  }

  constructDist(attacker, c) { return this.sight(this.pos(attacker), this.constructPos(this.ownerOf(c), c)).dist; }

  constructHitChance(attacker, prof, c) {
    if (prof.area) return 1;
    const pen = this.rangePenalty(prof, this.constructDist(attacker, c));
    return R.chanceAtLeast(CONSTRUCT_DEFENSE - attacker.stats.precision - prof.toHit + pen);
  }

  hitText(attacker, defender, prof, d = this.gap()) {
    if (prof.area) return 'area attack, no roll';
    const pen = this.rangePenalty(prof, d);
    return `${pct(this.hitChance(attacker, defender, prof, false, d))} to hit${pen ? ` (−${pen} at ${steps(d)})` : ''}`;
  }

  // What one hit does to a fighter, without changing anything.
  // blockLeft: what the block has left to soak, shared by the attack's hits.
  hitResult(att, def, prof, { blockLeft = 0, barrierHp = null } = {}) {
    let raw = prof.damage;
    if (prof.dtype !== 'physical' && this.stanceFlag(def, 'halvesTechniques')) raw *= 0.5;
    const spiritual = prof.dtype === 'spiritual';
    const dr = spiritual ? def.stats.spirit / 10 : Math.max(0, def.stats.toughness - prof.sharpness) + this.stanceDR(def);
    let through = Math.max(0, raw - dr);
    const barrier = this.barrier(def);
    const bhp = barrierHp ?? (barrier ? barrier.hp : 0);
    const absorbed = !spiritual && bhp > 0 ? Math.min(bhp, through) : 0;
    through -= absorbed;
    const blocked = Math.min(Math.max(0, blockLeft), through);
    through -= blocked;
    const dmg = Math.max(0, Math.round(through));
    const pressure = spiritual ? dmg * 2 : dmg;
    return {
      dmg,
      absorbed,
      blocked,
      track: spiritual ? 'spirit' : 'health',
      interrupts: dmg > 0 && pressure >= this.threshold(def) - EPS,
      breaksStances: dmg > 0 && pressure >= this.stanceThreshold(def) - EPS && this.activeStances(def).length > 0,
    };
  }

  // Every hit of an attack in turn, as if all land: the barrier and the block soak until they run out.
  hitResults(att, def, prof, hits, block = 0) {
    const barrier = this.barrier(def);
    let barrierHp = barrier ? barrier.hp : 0;
    let blockLeft = block;
    return this.hitProfiles(prof, hits).map((hp) => {
      const res = this.hitResult(att, def, hp, { blockLeft, barrierHp });
      barrierHp -= res.absorbed;
      blockLeft -= res.blocked;
      return res;
    });
  }

  constructDamage(prof, raw = prof.damage) {
    return Math.round(raw * (prof.dtype === 'spiritual' ? 2 : 1));
  }

  // A sidestep out of a circle is a step straight away from its centre (more for the very fast),
  // as far as the lane allows. Out of a beam it's a slip aside, without leaving your spot.
  sidestep(def, prof) {
    const shape = prof.landed || this.areaShape(this.opponent(def), prof);
    if (shape.shape === 'line') {
      const needs = shape.width / 2 + 0.5;
      const reach = R.sidestep(this.speed(def));
      return { to: def.cell, steps: 0, aside: true, escapes: reach >= needs - EPS };
    }
    const c = shape.centre.x;
    const to = A.clamp(this.arena, def.cell + (def.cell !== c ? Math.sign(def.cell - c) : -def.facing) * R.sidestepCells(this.speed(def)));
    return { to, steps: Math.abs(to - def.cell), aside: false, escapes: !this.inArea(shape, { x: to }).inside };
  }

  // ---------- turn options ----------
  turnOptions(f) {
    const o = this.opponent(f);
    const opts = [
      { key: 'strike', label: 'Strike', group: 'basic' },
      {
        key: 'wait', label: 'Wait', group: 'basic',
        slider: { label: 'Ticks', min: R.TIMING.waitMin, max: R.TIMING.waitMax, step: 0.1, initial: R.TIMING.waitDefault },
      },
    ];
    // Single-target attacks can also be aimed at the opponent's constructs in reach (not barriers).
    const withTargets = (opt, reach) => {
      const where = (c) => this.sight(this.pos(f), this.constructPos(o, c));
      const targets = o.constructs.filter((c) => c.kind !== 'barrier' && this.reaches(reach, this.pos(f), this.constructPos(o, c)))
        .map((c) => ({ id: c.id, label: `${o.name}'s ${c.name} (${fmt(c.hp)} HP, ${c.kind === 'star' ? 'overhead, ' : ''}${steps(where(c).dist)} away)` }));
      return targets.length ? { ...opt, targets: [{ id: '', label: o.name }, ...targets] } : opt;
    };
    opts[0] = withTargets(opts[0], [0]);

    for (const t of this.techList(f)) {
      if (t.kind === 'stance' && f.stances[t.id]) {
        opts.push({ key: `drop:${t.id}`, label: `Drop ${t.name}`, group: 'drop' });
        continue;
      }
      const cardInfo = { card: t.card, cardTitle: t.cardTitle || t.name, cardType: t.cardType, cardDesc: t.cardDesc };
      if (t.kind === 'launch') {
        opts.push({ key: t.id, label: t.label || t.name, group: 'path', type: t.type, desc: t.desc, point: { reach: this.launchReach(t) }, ...cardInfo });
        continue;
      }
      let opt = { key: t.id, label: t.label || t.name, group: 'path', type: t.type, desc: t.desc, ...cardInfo };
      if (t.kind === 'command') {
        const n = this.stars(f).length;
        if (n >= 1) opt.slider = { label: 'Stars', min: 1, max: n, step: 1, initial: n };
        opts.push(opt);
        continue;
      }
      const max = this.maxMadra(f, t);
      if ((t.kind === 'attack' || t.kind === 'construct' || t.kind === 'forge' || t.kind === 'pulse') && max >= (t.minMadra || 1)) {
        const min = t.minMadra || 1;
        opt.slider = { label: 'Madra', min, max, step: 1, initial: Math.max(min, Math.min(10, max)) };
      }
      if (t.kind === 'attack' && !t.area) opt = withTargets(opt, t);
      if (t.kind === 'attack' && t.area && t.shape === 'line') opt.point = { area: true, line: true };
      else if (t.kind === 'attack' && t.area && t.aim === 'set') opt.point = { area: true };
      opts.push(opt);
    }
    return opts;
  }

  // ---------- turn plans ----------
  // preview(), project() and act() all read from the same plan (one planner per kind, PLANS below).
  //   enabled, reason, warning, lines  the preview
  //   cost      madra spent up front (Black Flame burns its user for it)
  //   nextTurn  when the fighter acts again
  //   queue     ghost queue items, in order; TURN marks the fighter's next turn
  //   path      a route, for the field
  //   project   (p) => adds the expected effect on the bars to a projection
  //   apply     () => starts it: wind-ups, events, log (act pays the cost and sets nextTurn)
  //   free      a free action (dropping a stance): act applies it and the turn goes on
  //   hypo      the step it would take, for previews of where everyone is when things land
  // walk is the footwork to go with it: "stay", "toward" or "away" (see footwork).
  plan(f, key, amount = 0, target = '', walk = 'stay') {
    const o = this.opponent(f);
    const t = this.tech(f, key);
    const kind = key === 'strike' || key === 'wait' ? key : key.startsWith('drop:') ? 'drop' : t.kind;
    const foot = kind === 'drop' ? {} : this.footwork(f, walk, kind, t);
    const h = {
      who: f.index, canStep: this.stepCost(kind, t) != null,
      step: foot.to != null ? { from: f.cell, to: foot.to, start: this.time, end: Infinity } : null,
    };
    const prev = this.hypo;
    this.hypo = h;
    try {
      const ctx = {
        key, t, amount, target, o, spd: this.speed(f), tc: target ? o.constructs.find((c) => c.id === target) : null,
        // The ticks the step adds, and when it lands (planners say: when the action does).
        extra: foot.to != null ? foot.extra : 0,
        land: (at) => { if (h.step && !h.step.fly) h.step.end = at; },
      };
      const p = { ...PLANS[kind](this, f, ctx), hypo: h, foot, kind };
      if (p.free) return p;
      if (foot.error) return { ...p, enabled: false, reason: foot.error };
      if (h.step && h.step.end === Infinity) h.step.end = p.nextTurn;
      if (p.enabled) p.lines = [...p.lines, ...this.footLines(f, p)];
      return p;
    } finally {
      this.hypo = prev;
    }
  }

  footLines(f, p) {
    const st = p.hypo.step;
    if (!st || st.fly) return [];
    const o = this.opponent(f);
    const gap = Math.abs(st.to - this.cellAt(o, st.end));
    const lines = [`Step ${this.stepText(f, p.foot)} to ${this.spotName(st.to)}: there t=${fmt(st.end)}${p.foot.extra && p.kind !== 'wait' ? ` (the step adds ${fmt(p.foot.extra)})` : ''} · ${this.rangeText(gap)} then`];
    if (f.cell === o.cell && gap > 0) lines.push(`Leaving Close: ${o.name} may strike you as you go`);
    const cover = this.features.find((x) => x.kind === 'cover' && x.cell === st.to);
    if (cover) lines.push(`Behind the ${cover.name} there: sheltered from anything more than a step away`);
    if (!A.inLane(this.arena, st.to + (st.to - st.from)) && p.foot.way === 'away') lines.push('That puts your back to the wall');
    return lines;
  }

  preview(f, key, amount = 0, target = '', walk = 'stay') {
    const { enabled, reason, warning, lines } = this.plan(f, key, amount, target, walk);
    return { enabled, reason, warning, lines };
  }

  madraFor(f, t, amount) {
    return Math.min(Math.max(t.minMadra || 1, Math.round(amount)), this.maxMadra(f, t));
  }

  reraiseDelay(f) { return R.TIMING.reraiseDelay * R.controlFactor(f.stats.control); }

  // d: the distance it lands at, if not now (a strike closing in).
  attackLines(f, prof, hits, tc = null, d = this.gap()) {
    const o = this.opponent(f);
    if (tc) {
      const dmg = this.constructDamage(prof);
      return `${hits > 1 ? hits + ' hits × ' : ''}${dmg} damage to ${tc.name} · ${pct(this.constructHitChance(f, prof, tc))} to hit`;
    }
    const res = this.hitResult(f, o, prof);
    const soak = res.absorbed ? ` (barrier soaks ${fmt(res.absorbed)})` : '';
    const where = res.track === 'spirit' ? ' to spirit' : '';
    return `${hits > 1 ? hits + ' hits × ' : ''}${fmt(prof.damage)} damage (${res.dmg}${where} after reduction${soak}) · ${this.hitText(f, o, prof, d)}`;
  }

  attackNotes(f, t, prof, madra) {
    const lines = [];
    if (prof.sharpness) lines.push(`Sharpness ${prof.sharpness}`);
    if (t.boostPerMadra) lines.push(`+${t.boostPerMadra} damage per Black Flame madra you spend while it winds up`);
    if (this.path(f).selfBurn) { const b = R.burn(madra); lines.push(`Burns you for ${fmt(b.health)} health and ${fmt(b.spirit)} spirit`); }
    return lines;
  }

  // " at Yerin's Star (5)" when a target is one of the opponent's constructs.
  aimedAt(f, target) {
    const o = this.opponent(f);
    const c = target ? o.constructs.find((x) => x.id === target) : null;
    return c ? ` at ${o.name}'s ${c.name}` : '';
  }

  launchReach(t) { return t.reach || A.LAUNCH_REACH; }

  // What a pulse of this strength would cancel on f: whatever cost at most half of it.
  pulseTargets(f, strength, ranges) {
    const from = this.pos(this.opponent(f));
    const limit = strength / 2 + EPS;
    const out = [];
    for (const w of f.windups) {
      if (this.isPlainStrike(w)) continue;
      if (w.madra <= limit) out.push({ kind: 'windup', ref: w, name: `${w.label} (winding up)`, cost: w.madra });
    }
    for (const s of this.activeStances(f)) if (s.raiseCost <= limit) out.push({ kind: 'stance', ref: s, name: s.name, cost: s.raiseCost });
    for (const c of f.constructs) {
      const cost = c.kind === 'barrier' ? c.hp / 2 : c.madra;
      if (this.reaches({ ranges }, from, this.constructPos(f, c)) && cost <= limit) out.push({ kind: 'construct', ref: c, name: c.name, cost });
    }
    // Zones the pulsing fighter stands in.
    for (const z of this.zoneAt(f, from)) if (z.madra <= limit) out.push({ kind: 'zone', ref: z, name: z.name, cost: z.madra });
    return out;
  }

  pulseProfile(f, t, madra) {
    return {
      name: t.name, damage: 0, dtype: 'technique', toHit: 0, sharpness: 0, ranges: t.ranges, bestRange: t.ranges[0],
      area: true, hits: 1, madra, effect: 'pulse',
    };
  }

  applyPulse(att, def, prof, blockDR) {
    const strength = Math.max(0, prof.madra - blockDR);
    const targets = this.pulseTargets(def, strength, prof.ranges);
    this.addLog(`${att.name}'s ${prof.name} washes over ${def.name}, cancelling anything that cost ${fmt(strength / 2)} or less.`, 'hit', att.index);
    if (!targets.length) {
      this.addLog(`Nothing of ${def.name}'s is that cheap.`, 'dim', def.index);
      return;
    }
    const windups = targets.filter((x) => x.kind === 'windup').map((x) => x.ref);
    if (windups.length) this.interrupt(def, windups);
    for (const x of targets.filter((x) => x.kind === 'stance')) this.breakStance(def, x.ref);
    for (const x of targets.filter((x) => x.kind === 'construct')) {
      def.constructs = def.constructs.filter((c) => c !== x.ref);
      this.addLog(`${def.name}'s ${x.name} is dispersed.`, 'warn', def.index, { on: def.index, kind: 'break', text: `${x.name} dispersed` });
    }
    for (const x of targets.filter((x) => x.kind === 'zone')) this.endZone(def, x.ref, 'is dispersed');
  }

  disruptProfile(f, t) {
    return {
      name: t.name, damage: 0, dtype: 'technique', toHit: t.toHit || 0, sharpness: 0,
      ranges: t.ranges, bestRange: t.bestRange ?? t.ranges[0], area: !!t.area, hits: 1,
      madra: t.fixedCost, effect: 'disrupt', destroysConstructs: !!t.destroysConstructs,
    };
  }

  // ---------- projections (hover previews) ----------
  // What a turn choice would change: bar deltas per fighter and ghost queue items.
  project(f, key, amount = 0, target = '', walk = 'stay') {
    const p = this.plan(f, key, amount, target, walk);
    if (!p.enabled || p.free) return null;
    const prev = this.hypo;
    this.hypo = p.hypo;
    try {
      return this.projectPlan(f, p, target);
    } finally {
      this.hypo = prev;
    }
  }

  projectPlan(f, p, target) {
    const o = this.opponent(f);
    const out = { deltas: [{}, {}], notes: ['', ''], queue: [], replacesTurn: f.index };
    const add = (who, k, v) => { out.deltas[who][k] = (out.deltas[who][k] || 0) + v; };
    if (p.cost != null) {
      add(f.index, 'madra', -p.cost);
      if (this.path(f).selfBurn) { const b = R.burn(p.cost); add(f.index, 'health', -b.health); add(f.index, 'spirit', -b.spirit); }
    }
    // Queue item types: turn, attack, move, stance, construct, buildup (each gets its own marker shape).
    for (const q of p.queue) {
      out.queue.push(q === TURN
        ? { time: p.nextTurn, label: `${f.name}'s next turn`, who: f.index, kind: 'turn', type: 'turn', ghost: true }
        : { time: q.time, label: `${f.name}: ${q.label}`, who: f.index, kind: 'resolve', type: q.type, ghost: true });
    }
    if (p.path) out.path = p.path;
    const st = p.hypo.step;
    if (st && !st.fly) {
      out.queue.push({ time: st.end, label: `${f.name}: steps to spot ${st.to}`, who: f.index, kind: 'resolve', type: 'move', ghost: true });
      out.path = { who: f.index, from: st.from, to: st.to };
    }
    // d: the distance it lands at, if not now (a strike closing in).
    const hit = (prof, hits, d = this.gap()) => {
      if (target) { out.notes[o.index] = 'aimed at a construct'; return; }
      const res = this.hitResult(f, o, prof);
      add(o.index, res.track, -res.dmg * hits);
      out.notes[o.index] = prof.area
        ? `${hits > 1 ? `${hits} hits, ` : ''}no roll`
        : `if ${hits > 1 ? `all ${hits} hit` : 'it hits'} (${pct(this.hitChance(f, o, prof, false, d))}${hits > 1 ? ' each' : ''})`;
    };
    if (p.project) p.project({ out, add, hit });
    return out;
  }

  // ---------- reactions ----------
  reactionOptions() {
    const p = this.prompt;
    const a = p.attack;
    const att = this.fighters[a.attacker];
    const def = this.fighters[p.fighter];
    // zeroAt: the block that would soak everything that gets through.
    const block = (chance, total = 0) => ({
      chance, factor: 1, hits: a.hits, maxBase: this.maxMadra(def), delay: R.TIMING.blockDelay,
      soakPerMadra: R.blockReduction(1), zeroAt: Math.min(this.maxMadra(def), Math.ceil(total / R.blockReduction(1) - EPS)),
    });
    const c = a.construct ? def.constructs.find((x) => x.id === a.construct) : null;
    if (c) {
      // Defending a construct: no dodge or redirect, only reinforcing it with madra (a block).
      const chance = this.constructHitChance(att, a.profile, c);
      const dmg = this.constructDamage(a.profile);
      return {
        construct: c,
        take: { chance, damage: dmg, damageText: `${dmg}` },
        dodge: { available: false, chance, chances: [chance], bonus: 0, bonuses: [0], reduction: 0, delay: 0 },
        block: block(chance, dmg * a.hits),
        redirect: { available: false, shown: false, cost: 0 },
      };
    }
    const redirectCost = Math.ceil((a.profile.madra || 0) / 2);
    const canRedirect = this.stanceFlag(def, 'redirect') && !a.profile.area && a.profile.dtype !== 'physical'
      && !a.profile.fromConstruct && (a.profile.madra || 0) > 0;
    const chance = this.hitChance(att, def, a.profile);
    const pulse = a.profile.effect === 'pulse';
    const results = pulse ? [] : this.hitResults(att, def, a.profile, a.hits);
    const each = results.map((r) => r.dmg);
    const bonus = R.dodgeBonus(this.speed(def), this.speed(att));
    const dodgeChance = this.hitChance(att, def, a.profile, true);
    // Against an area, a dodge is a sidestep: it gets you out or it doesn't.
    const step = a.profile.area && !pulse ? this.sidestep(def, a.profile) : null;
    const backTo = a.profile.area || pulse || a.parting || (def.step && def.step.fly) ? null : this.stepDest(def, 'away');
    return {
      take: { chance, damage: each[0] || 0, damageText: a.profile.hitDamages ? each.join(' + ') : `${each[0] || 0}` },
      dodge: {
        available: !pulse,
        chance: dodgeChance,
        chances: Array.from({ length: a.hits }, () => dodgeChance),
        bonuses: Array.from({ length: a.hits }, () => bonus),
        bonus,
        sidestep: step && { steps: step.steps, aside: step.aside, escapes: step.escapes },
        // Giving ground: a dodge that also takes a step back, so the attack is judged from further off.
        back: backTo != null ? { to: backTo, gap: A.dist(this.pos(att), { x: backTo }), chance: this.hitChance(att, def, a.profile, true, A.dist(this.pos(att), { x: backTo })) } : null,
        reduction: step ? (step.escapes ? 1 : 0) : 0,
        delay: R.physTime(R.TIMING.dodge, this.speed(def)),
      },
      block: block(chance, pulse ? a.profile.madra : each.reduce((s, d) => s + d, 0)),
      redirect: { available: canRedirect && def.madra >= redirectCost, shown: canRedirect, cost: redirectCost },
    };
  }

  blockAmount(ro, blockBase) {
    return Math.min(Math.max(0, Math.round(blockBase)), ro.block.maxBase);
  }

  // walk "away" with a dodge gives ground: a step back as you dodge (see reactionOptions().dodge.back).
  reactionOutcome(choice, blockBase = 0, walk = 'stay') {
    const o = this.reactionOutcomeBase(choice, blockBase);
    const back = walk === 'away' && (choice === 'dodge' || choice === 'dodgeBlock') ? this.reactionOptions().dodge.back : null;
    if (!back) return o;
    return { ...o, chance: back.chance, chances: o.chances && o.chances.map(() => back.chance), back: back.to };
  }

  reactionOutcomeBase(choice, blockBase = 0) {
    const a = this.prompt.attack;
    const att = this.fighters[a.attacker];
    const def = this.fighters[this.prompt.fighter];
    const ro = this.reactionOptions();
    if (choice === 'redirect') {
      return { perHit: 0, hits: a.hits, chance: 0, madraCost: ro.redirect.cost, delay: 0, interrupts: false, breaksStances: false, track: 'health' };
    }
    const pulse = a.profile.effect === 'pulse';
    const dodging = choice === 'dodge' || choice === 'dodgeBlock';
    const blocking = choice === 'block' || choice === 'dodgeBlock';
    // A pulse or an attack on a construct can only be blocked on its own, not with a dodge.
    const escapes = dodging && ro.dodge.sidestep && ro.dodge.sidestep.escapes;
    // A sidestep that gets you out of an area means the block isn't needed, so it isn't spent.
    const m = escapes ? 0 : (pulse || ro.construct ? choice === 'block' : blocking) ? this.blockAmount(ro, blockBase) : 0;
    const madraCost = m;
    const blockDelay = m > 0 ? R.TIMING.blockDelay : 0;
    if (pulse) {
      const strength = Math.max(0, a.profile.madra - R.blockReduction(m));
      return {
        perHit: 0, total: 0, perHitText: null, track: 'health', absorbed: 0, hits: 1, chance: 1,
        madraCost, delay: blockDelay, interrupts: false, breaksStances: false,
        pulse: { strength, targets: this.pulseTargets(def, strength, a.profile.ranges) },
      };
    }
    if (ro.construct) {
      const total = Math.max(0, Math.round(ro.take.damage * a.hits - R.blockReduction(m)));
      return {
        perHit: Math.round(total / a.hits), total, perHitText: null, track: 'construct', absorbed: 0, hits: a.hits,
        chance: ro.take.chance, madraCost, delay: blockDelay,
        interrupts: false, breaksStances: false, construct: ro.construct,
      };
    }
    const each = escapes
      ? this.hitProfiles(a.profile, a.hits).map(() => ({ dmg: 0, absorbed: 0, blocked: 0, track: a.profile.dtype === 'spiritual' ? 'spirit' : 'health', interrupts: false, breaksStances: false }))
      : this.hitResults(att, def, a.profile, a.hits, R.blockReduction(m));
    const res = each[0];
    return {
      perHit: res.dmg,
      total: each.reduce((s, r) => s + r.dmg, 0),
      perHitText: a.profile.hitDamages || a.hits > 1 ? each.map((r) => r.dmg).join(' + ') : null,
      track: res.track,
      absorbed: each.reduce((s, r) => s + r.absorbed, 0),
      blocked: each.reduce((s, r) => s + r.blocked, 0),
      escapes: !!escapes,
      hits: a.hits,
      chance: a.profile.area ? (escapes ? 0 : 1) : dodging ? ro.dodge.chance : ro.take.chance,
      chances: a.profile.area ? null : dodging ? ro.dodge.chances : null,
      madraCost,
      delay: (dodging ? ro.dodge.delay : 0) + blockDelay,
      interrupts: each.some((r) => r.interrupts),
      breaksStances: each.some((r) => r.breaksStances),
    };
  }

  projectReaction(choice, blockBase = 0, walk = 'stay') {
    if (!this.prompt || this.prompt.kind !== 'reaction') return null;
    const a = this.prompt.attack;
    const def = this.fighters[this.prompt.fighter];
    const o = this.reactionOutcome(choice, blockBase, walk);
    const out = { deltas: [{}, {}], notes: ['', ''], queue: [], replacesTurn: null, shiftTurn: null };
    if (o.madraCost) out.deltas[def.index].madra = -o.madraCost;
    if (choice !== 'redirect' && a.profile.effect !== 'disrupt' && !o.pulse) out.deltas[def.index][o.track] = -o.total;
    out.notes[def.index] = o.pulse ? (o.pulse.targets.length ? `${o.pulse.targets.map((x) => x.name).join(', ')} break` : 'nothing breaks')
      : o.construct ? `${o.construct.name}: −${o.total} HP if it hits (${pct(o.chance)})`
      : choice === 'redirect' ? 'thrown back'
      : o.escapes ? 'steps out of it'
      : a.profile.area ? `${o.hits > 1 ? `${o.hits} hits, ` : ''}no roll`
      : `if ${o.hits > 1 ? `all ${o.hits} hit` : 'it hits'} (${pct(o.chance)}${o.hits > 1 ? ' each' : ''})`;
    if (o.delay) {
      out.shiftTurn = def.index;
      out.queue.push({ time: def.nextTurn + o.delay, label: `${def.name}'s next turn`, who: def.index, kind: 'turn', type: 'turn', ghost: true });
    }
    if (o.back != null) out.path = { who: def.index, from: def.cell, to: o.back };
    return out;
  }

  // ---------- acting ----------
  act(key, amount = 0, target = '', walk = 'stay') {
    const f = this.current();
    if (!f || this.prompt.kind !== 'turn') return;
    const o = this.opponent(f);
    const tk = this.tech(f, key) || {};
    const pointed = tk.kind === 'launch' || (tk.area && (tk.aim === 'set' || tk.shape === 'line'));
    if (target && !pointed && !o.constructs.some((c) => c.id === target)) target = '';
    const p = this.plan(f, key, amount, target, walk);
    if (!p.enabled) return;
    if (p.free) { p.apply(); return; } // still their turn

    const what = key === 'strike' ? 'strikes' : key === 'wait' ? 'waits' : tk.label || tk.name || key;
    this.history.push({ key: `turn:${f.index}:${Math.round(f.nextTurn * 1000)}`, time: this.time, label: `${f.name}: ${what}`, who: f.index, kind: 'turn', type: 'turn' });
    if (!['strike', 'wait'].includes(key)) {
      const id = key.split(':')[0];
      if (!f.seen.includes(id)) {
        f.seen.push(id);
        const name = tk.card && tk.label ? `${tk.cardTitle || tk.name}: ${tk.label}` : tk.name;
        this.addLog(`${f.name} shows ${name} for the first time.`, 'first', f.index, { on: f.index, kind: 'reveal', text: name });
      }
    }
    if (p.cost != null) this.spend(f, p.cost, this.path(f).selfBurn);
    f.nextTurn = p.nextTurn;
    const n = f.windups.length;
    p.apply();
    // The step rides on the wind-up just started (if any): break one and the other goes too.
    const st = p.hypo.step;
    if (st && !st.fly) {
      f.step = { ...st, ev: f.windups[n] ? f.windups[n].eventId : null };
      this.addLog(`${f.name} steps ${this.stepText(f, p.foot)}${p.kind === 'wait' ? '' : ' with it'} (${this.spotName(st.to)} at t=${fmt(st.end)}).`, 'dim', f.index);
    }
    this.prompt = null;
    this.advance();
  }

  // ---------- opportunity strikes ----------
  // The strike lands at once, and pushes the striker's next turn back by the strike's time.
  opportunityOptions() {
    const p = this.prompt;
    if (!p || p.kind !== 'opportunity') return null;
    const f = this.fighters[p.fighter];
    const mover = this.fighters[p.mover];
    const prof = this.attackProfile(f, 'strike');
    const hits = this.hitsAgainst(f, mover, prof);
    const res = this.hitResults(f, mover, prof, hits);
    return {
      mover: mover.name,
      strike: {
        chance: this.hitChance(f, mover, prof),
        damageText: res.map((r) => r.dmg).join(' + '),
        hits,
        delay: R.physTime(R.TIMING.strikeWindup, this.speed(f)),
        interrupts: res.some((r) => r.interrupts) && mover.windups.some((w) => !this.isPlainStrike(w)),
      },
    };
  }

  opportunity(choice) {
    const p = this.prompt;
    if (!p || p.kind !== 'opportunity' || (choice !== 'strike' && choice !== 'let')) return;
    const f = this.fighters[p.fighter];
    const mover = this.fighters[p.mover];
    this.prompt = null;
    if (choice === 'let') {
      this.addLog(`${f.name} lets ${mover.name} go.`, 'dim', f.index);
      this.advance();
      return;
    }
    const delay = R.physTime(R.TIMING.strikeWindup, this.speed(f));
    this.delayTurn(f, delay);
    this.addLog(`${f.name} strikes at ${mover.name} as they leave (next turn ${fmt(delay)} later).`, '', f.index);
    const profile = { ...this.attackProfile(f, 'strike'), target: '' };
    this.askReaction(mover, { attacker: f.index, profile, hits: this.hitsAgainst(f, mover, profile), parting: true });
  }

  // A Launch: a step that flies, however far it goes.
  startFlight(f, plan, travel, via) {
    f.step = { from: f.cell, to: plan.dest, start: this.time, end: this.time + travel, fly: true };
    this.addLog(`${f.name} uses ${via} to fly ${steps(plan.length)} to ${this.spotName(plan.dest)} (lands t=${fmt(f.step.end)}).`, '', f.index);
  }

  // A barrier builds in pieces of 5 madra spread over the wind-up. Each piece joins the
  // barrier as it forms; an interrupt stops the rest.
  forgePieces(t, madra) {
    const size = 5;
    const pieces = [];
    for (let left = madra; left > 0; left -= size) pieces.push(Math.min(size, left));
    return pieces;
  }

  startForge(f, t, duration, madra) {
    const pieces = this.forgePieces(t, madra);
    const ids = pieces.map((pm, i) => {
      const ev = {
        id: this.nextId++, time: this.time + duration * ((i + 1) / pieces.length), type: 'resolve', actor: f.index,
        action: { kind: 'piece', id: t.id, madra: pm, n: i + 1, of: pieces.length },
      };
      this.events.push(ev);
      return ev.id;
    });
    f.windups.push({ eventId: ids[ids.length - 1], eventIds: ids, start: this.time, end: this.time + duration, madra, boost: 0, boostPerMadra: 0, label: t.name });
  }

  startWindup(f, duration, action, madra, extra = {}) {
    const ev = { id: this.nextId++, time: this.time + duration, type: 'resolve', actor: f.index, action };
    this.events.push(ev);
    const label = extra.label || (action.profile ? action.profile.name : this.tech(f, action.id).name);
    f.windups.push({ eventId: ev.id, start: this.time, end: ev.time, madra, boost: 0, boostPerMadra: 0, ...extra, label });
  }

  react(choice, blockBase = 0, walk = 'stay') {
    if (!this.prompt || this.prompt.kind !== 'reaction') return;
    const a = this.prompt.attack;
    const att = this.fighters[a.attacker];
    const def = this.fighters[this.prompt.fighter];
    const ro = this.reactionOptions();
    const pulse = a.profile.effect === 'pulse';
    const c = ro.construct;
    // A pulse or an attack on a construct can only be taken or blocked.
    if ((pulse || c) && choice !== 'take' && choice !== 'block') return;
    if (choice === 'redirect' && !ro.redirect.available) return;
    const dodging = choice === 'dodge' || choice === 'dodgeBlock';
    const blocking = choice === 'block' || choice === 'dodgeBlock';
    const step = dodging && ro.dodge.sidestep ? this.sidestep(def, a.profile) : null;
    const back = dodging && walk === 'away' ? ro.dodge.back : null;
    const m = blocking && !(step && step.escapes) ? this.blockAmount(ro, blockBase) : 0;
    const cost = m;
    const dr = R.blockReduction(m);
    const payBlock = () => { this.spend(def, cost, false); this.delayTurn(def, R.TIMING.blockDelay); };

    if (choice === 'redirect') {
      this.spend(def, ro.redirect.cost, false);
      const back = { ...a.profile, name: `${a.profile.name} (redirected)`, target: '', redirected: true };
      this.events.push({ id: this.nextId++, time: this.time + 1, type: 'resolve', actor: def.index, action: { kind: 'attack', profile: back } });
      this.addLog(`${def.name} catches ${att.name}'s ${a.profile.name} in the Mantle and throws it back (${ro.redirect.cost} madra, lands t=${fmt(this.time + 1)}).`, 'hit', def.index, { on: def.index, kind: 'miss', text: 'thrown back' });
    } else if (pulse) {
      if (m > 0) {
        payBlock();
        this.addLog(`${def.name} braces against the pulse with ${fmt(cost)} madra (−${fmt(dr)} strength).`, '', def.index);
      } else this.addLog(`${def.name} lets the pulse come.`, 'dim', def.index);
    } else if (c) {
      if (m > 0) {
        payBlock();
        this.addLog(`${def.name} reinforces ${c.name} with ${fmt(cost)} madra (soaks ${fmt(dr)}).`, '', def.index);
      } else this.addLog(`${def.name} leaves ${c.name} to take it.`, 'dim', def.index);
    } else {
      if (dodging) {
        this.delayTurn(def, ro.dodge.delay);
        if (step) {
          this.stepTo(def, step.to);
          const how = step.aside ? 'slips aside' : step.steps ? `sidesteps ${steps(step.steps)}` : 'has nowhere to sidestep to';
          this.addLog(`${def.name} ${how}${step.escapes ? ', out of it' : step.steps || step.aside ? ', but is still inside' : ''}.`, '', def.index);
        } else if (back) {
          this.stepTo(def, back.to);
          this.addLog(`${def.name} dodges back to ${this.spotName(back.to)} (+${ro.dodge.bonus} Defense; ${this.rangeText()}).`, '', def.index);
        } else this.addLog(`${def.name} dodges (+${ro.dodge.bonus} Defense).`, '', def.index);
      }
      if (m > 0) {
        payBlock();
        this.addLog(`${def.name} blocks with ${fmt(cost)} madra (soaks up to ${fmt(dr)}${a.hits > 1 ? ` across ${a.hits} hits` : ''}).`, '', def.index);
      }
      if (!dodging && m === 0) this.addLog(`${def.name} lets it come.`, 'dim', def.index);
    }
    this.prompt = null;
    if (pulse) this.applyPulse(att, def, a.profile, dr);
    else if (c) this.resolveConstructAttack(att, def, a.profile, c, dr);
    else if (step && step.escapes) {
      this.addLog(`${att.name}'s ${a.profile.name} misses ${def.name}.`, 'miss', att.index, { on: def.index, kind: 'miss', text: 'out of it' });
      if (a.profile.area) this.areaConstructHits(att, def, a.profile, a.hits);
    } else if (choice !== 'redirect') this.resolveAttack(att, def, a.profile, a.hits, dodging && !step, dr);
    this.advance();
  }

  stepTo(f, to) {
    const o = this.opponent(f);
    Object.assign(f, { step: null, cell: to });
    if (f.cell !== o.cell) { f.facing = Math.sign(o.cell - f.cell); o.facing = -f.facing; }
  }

  rollHit(att, defense, prof, pen = this.rangePenalty(prof)) {
    const [d1, d2] = R.roll2d6(this.rng);
    const total = d1 + d2 + att.stats.precision + prof.toHit - pen;
    const text = `2d6 ${d1}+${d2} +${att.stats.precision}${prof.toHit ? ` +${prof.toHit}` : ''}${pen ? ` −${pen} range` : ''} = ${total} vs ${defense}`;
    return { hit: total >= defense, text };
  }

  resolveAttack(att, def, prof, hits, dodging, block) {
    const perHit = this.hitProfiles(prof, hits);
    let blockLeft = block;
    for (let i = 0; i < hits; i++) {
      if (this.checkEnd()) return;
      const hp = perHit[i];
      const label = hits > 1 ? `${prof.name} (hit ${i + 1}/${hits})` : prof.name;
      let rollText = 'area attack, no roll';
      if (!prof.area) {
        const roll = this.rollHit(att, this.defense(att, def, dodging), hp);
        rollText = roll.text;
        if (!roll.hit) {
          this.addLog(`${att.name}'s ${label} misses. ${rollText}`, 'miss', att.index, { on: def.index, kind: 'miss', text: dodging ? 'dodged' : 'miss' });
          continue;
        }
      }
      if (prof.effect === 'disrupt') {
        this.addLog(`${att.name}'s ${label} hits ${def.name}. ${rollText}`, 'hit', att.index, { on: def.index, kind: 'break', text: 'sealed' });
        this.disrupt(def, prof);
        continue;
      }
      const res = this.hitResult(att, def, hp, { blockLeft });
      blockLeft -= res.blocked;
      const soaked = [res.absorbed ? `barrier soaks ${fmt(res.absorbed)}` : '', res.blocked ? `block soaks ${fmt(res.blocked)}` : ''].filter(Boolean);
      const soak = soaked.length ? ` (${soaked.join(', ')})` : '';
      this.addLog(`${att.name}'s ${label} hits ${def.name} for ${res.dmg}${res.track === 'spirit' ? ' spirit' : ''}${soak}. ${rollText}`, 'hit', att.index, this.hitFx(def, res));
      this.applyHit(def, res);
    }
    if (prof.area && prof.effect !== 'disrupt') this.areaConstructHits(att, def, prof, hits);
    this.checkEnd();
  }

  hitFx(def, res) {
    return res.dmg > 0 ? { on: def.index, kind: res.track === 'spirit' ? 'spirit' : 'hit', text: `−${res.dmg}` } : { on: def.index, kind: 'soak', text: 'soaked' };
  }

  applyHit(def, res) {
    if (res.absorbed) {
      const b = this.barrier(def);
      b.hp -= res.absorbed;
      if (b.hp < 0.5) {
        def.constructs = def.constructs.filter((c) => c !== b);
        this.addLog(`${def.name}'s ${b.name} shatters.`, 'warn', def.index, { on: def.index, kind: 'break', text: `${b.name} shatters` });
      }
    }
    def[res.track] -= res.dmg;
    if (res.interrupts) this.interrupt(def);
    if (res.breaksStances) this.breakStances(def);
  }

  breakStances(f, reason = 'is broken and drops') {
    for (const s of this.activeStances(f)) this.breakStance(f, s, reason);
  }

  breakStance(f, s, reason = 'is broken and drops') {
    this.dropStance(f, s.id);
    this.addLog(`${f.name}'s ${s.name} ${reason}.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${s.name} breaks` });
  }

  // However a stance comes down (dropped, broken, or out of madra), it can't be raised again
  // until the re-raise delay passes.
  dropStance(f, id) {
    delete f.stances[id];
    f.lockedUntil[id] = this.time + this.reraiseDelay(f);
  }

  // Breaks wind-ups and stances, and constructs if it can.
  disrupt(f, prof, from = this.pos(this.opponent(f))) {
    this.interrupt(f);
    this.breakStances(f);
    if (prof.destroysConstructs) {
      const hit = f.constructs.filter((c) => this.reaches(prof, from, this.constructPos(f, c)));
      for (const c of hit) this.addLog(`${f.name}'s ${c.name} is dispersed.`, 'warn', f.index);
      f.constructs = f.constructs.filter((c) => !hit.includes(c));
    }
  }

  damageConstruct(owner, c, amount, source, note = '') {
    c.hp -= amount;
    this.addLog(`${source} hits ${owner.name}'s ${c.name} for ${fmt(amount)}${c.hp < 0.5 ? ' and destroys it' : ` (${fmt(c.hp)} HP left)`}.${note ? ` ${note}` : ''}`, 'hit', 1 - owner.index,
      { on: owner.index, kind: 'break', text: c.hp < 0.5 ? `${c.name} destroyed` : `${c.name} −${fmt(amount)}` });
    if (c.hp < 0.5) {
      owner.constructs = owner.constructs.filter((x) => x !== c);
    }
  }

  // What a queued event would do to its target if it landed now. Shown when hovering a wind-up.
  describeEvent(e) {
    if (!e) return '';
    const f = this.fighters[e.actor];
    const o = this.opponent(f);
    const a = e.action;
    const breaks = (list) => (list.some((r) => r.breaksStances) ? ` · breaks ${o.name}'s stances` : list.some((r) => r.interrupts) ? ` · breaks ${o.name}'s wind-ups` : '');
    if (a.kind === 'forged') {
      const res = this.hitResult(f, o, this.starProfile(f, a.madra));
      return `When dropped: ${res.dmg} spirit damage to ${o.name} · ${pct(this.hitChance(f, o, this.starProfile(f, a.madra)))} to hit${breaks([res])}`;
    }
    if (a.kind === 'stance') return `Raises ${this.tech(f, a.id).name}`;
    if (a.kind === 'ring') { const t = this.tech(f, a.id); return `+${t.speedBonus} Speed and +${t.meleeBonus} melee damage for ${f.name}`; }
    if (a.kind === 'piece') return `Adds ${fmt(a.madra * 2 * ((this.tech(f, a.id) || {}).sizeMult || 1))} HP to ${f.name}'s barrier`;
    if (a.kind === 'zonePulse') {
      const zone = f.zones.find((z) => z.id === a.zone);
      if (!zone) return '';
      const inside = this.inArea(zone.shape, this.pos(o)).inside;
      return inside ? `${this.hitResult(f, o, zone.pulse).dmg} damage to ${o.name} if they're still inside` : `${o.name} is outside it now`;
    }
    const prof = a.profile;
    if (!prof) return '';
    const area = prof.radius != null || prof.shape ? this.areaLands(f, prof, e.time) : null;
    const landsIn = area ? area.ok : prof.target || prof.overhead ? true : this.reaches(prof, this.pos(f, e.time), this.pos(o, e.time));
    const out = landsIn ? '' : area ? ` · when it lands: ${area.why}` : ' · out of range or blocked when it lands';
    if (a.kind === 'pulse' || prof.effect === 'pulse') {
      const names = this.pulseTargets(o, prof.madra, prof.ranges).map((x) => x.name);
      return `Cancels ${names.length ? names.join(', ') : `nothing of ${o.name}'s right now`} unless ${o.name} blocks${out}`;
    }
    if (prof.effect === 'disrupt') return `${pct(this.hitChance(f, o, prof))} to hit · breaks ${o.name}'s wind-ups and stances${out}`;
    const w = f.windups.find((x) => x.eventId === e.id);
    const boosted = w && w.boost ? { ...prof, damage: prof.damage + w.boost } : prof;
    if (boosted.target) {
      const c = o.constructs.find((x) => x.id === boosted.target);
      return c ? `${this.constructDamage(boosted)} damage to ${o.name}'s ${c.name} (${fmt(c.hp)} HP) · ${pct(this.constructHitChance(f, boosted, c))} to hit` : '';
    }
    const hits = this.hitsAgainst(f, o, boosted);
    const each = this.hitResults(f, o, boosted, hits);
    const track = each[0].track === 'spirit' ? ' spirit' : '';
    const dmg = boosted.hitDamages || hits > 1 ? `${each.map((r) => r.dmg).join(' + ')}${track} damage` : `${each[0].dmg}${track} damage`;
    const roll = boosted.area ? 'area attack, no roll' : `${pct(this.hitChance(f, o, boosted))} to hit${hits > 1 ? ' each' : ''}`;
    return `${dmg} to ${o.name} after reduction · ${roll}${breaks(each)}${out}`;
  }

  // The same as a projection for the bars; null for events that don't hit anyone.
  projectEvent(id) {
    const e = this.events.find((x) => x.id === Number(id));
    if (!e) return null;
    const f = this.fighters[e.actor];
    const o = this.opponent(f);
    const a = e.action;
    const out = { deltas: [{}, {}], notes: ['', ''], queue: [], replacesTurn: null };
    const hit = (results, note) => {
      const total = results.reduce((sum, r) => sum + r.dmg, 0);
      if (total > 0) out.deltas[o.index][results[0].track] = -total;
      const breaks = results.some((r) => r.breaksStances) ? ' · breaks stances' : results.some((r) => r.interrupts) && o.windups.some((w) => !this.isPlainStrike(w)) ? ' · breaks wind-ups' : '';
      out.notes[o.index] = `${note}${breaks}`;
      return out;
    };
    if (a.kind === 'forged') {
      const sp = this.starProfile(f, a.madra);
      return hit([this.hitResult(f, o, sp)], `when dropped, if it hits (${pct(this.hitChance(f, o, sp))})`);
    }
    if (a.kind === 'zonePulse') {
      const zone = f.zones.find((z) => z.id === a.zone);
      if (!zone || !this.inArea(zone.shape, this.pos(o)).inside) return null;
      return hit([this.hitResult(f, o, zone.pulse)], 'if still inside');
    }
    const prof = a.profile;
    if (!prof) return null;
    if (prof.effect === 'pulse') {
      const names = this.pulseTargets(o, prof.madra, prof.ranges).map((x) => x.name);
      out.notes[o.index] = names.length ? `unless blocked: ${names.join(', ')} break` : 'nothing cheap enough to break';
      return out;
    }
    if (prof.effect === 'disrupt') {
      out.notes[o.index] = `if it hits (${pct(this.hitChance(f, o, prof))}): wind-ups and stances break`;
      return out;
    }
    if (prof.target) { out.notes[o.index] = 'aimed at a construct'; return out; }
    const w = f.windups.find((x) => x.eventId === e.id);
    const boosted = w && w.boost ? { ...prof, damage: prof.damage + w.boost } : prof;
    if (prof.radius != null || prof.shape) {
      const l = this.areaLands(f, boosted, e.time);
      if (!l.ok) { out.notes[o.index] = `misses as things stand: ${l.why}`; return out; }
      if (boosted.zone) {
        const pulses = Math.floor(boosted.zone.duration / boosted.zone.every + EPS) + 1;
        return hit([this.hitResult(f, o, { ...boosted, damage: (boosted.damage * R.ZONE_TOTAL) / pulses })], `per pulse while inside${boosted.zone.slow ? `, Speed −${pct(boosted.zone.slow)}` : ''}`);
      }
    } else if (!boosted.overhead && !this.reaches(boosted, this.pos(f, e.time), this.pos(o, e.time))) {
      out.notes[o.index] = 'out of reach or blocked as things stand';
      return out;
    }
    const hits = this.hitsAgainst(f, o, boosted);
    return hit(this.hitResults(f, o, boosted, hits), boosted.area ? 'no roll' : `if ${hits > 1 ? 'all hit' : 'it hits'} (${pct(this.hitChance(f, o, boosted))}${hits > 1 ? ' each' : ''})`);
  }

  describeWindup(w) {
    return this.describeEvent(this.events.find((e) => e.id === w.eventId));
  }

  windupProfile(w) {
    const ev = this.events.find((e) => e.id === w.eventId);
    return ev && ev.action.kind === 'attack' ? ev.action.profile : null;
  }

  // Physical attacks: a plain strike has no madra to break; an enforced strike (madra in a
  // physical blow) can lose its madra but still lands as a plain strike.
  isPlainStrike(w) { const p = this.windupProfile(w); return !!p && p.dtype === 'physical' && !p.madra; }
  isEnforcedStrike(w) { const p = this.windupProfile(w); return !!p && p.dtype === 'physical' && p.madra > 0; }

  // Breaks wind-ups: all of them, or only the ones given (Madra Pulse picks the cheap ones).
  interrupt(f, only = null) {
    const hit = (only || f.windups).filter((w) => !this.isPlainStrike(w));
    if (!hit.length) return;
    let cancelled = false;
    for (const p of hit) {
      const frac = Math.max(0, (p.end - this.time) / (p.end - p.start));
      const kept = p.madra * frac;
      f.madra = Math.min(f.stats.pool, f.madra + kept);
      // Madra that comes back was never spent, so it feeds nothing.
      for (const w of f.windups) if (w !== p && w.boostPerMadra) w.boost = Math.max(0, w.boost - kept * w.boostPerMadra);
      const lost = `${fmt(p.madra - kept)} madra lost${kept > 0 ? `, ${fmt(kept)} kept` : ''}`;
      if (this.isEnforcedStrike(p)) {
        const ev = this.events.find((e) => e.id === p.eventId);
        ev.action.profile = { ...this.attackProfile(f, 'strike'), target: ev.action.profile.target || '' };
        this.addLog(`${f.name}'s ${p.label} is broken down to a plain strike! ${lost}.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${p.label} broken` });
        p.label = ev.action.profile.name;
        p.madra = 0;
        p.boost = 0;
        p.boostPerMadra = 0;
        continue;
      }
      const ids = p.eventIds || [p.eventId];
      this.events = this.events.filter((e) => !ids.includes(e.id));
      const stepLost = f.step && !f.step.fly && ids.includes(f.step.ev);
      if (stepLost) f.step = null;
      this.addLog(`${f.name}'s ${p.label} is interrupted${stepLost ? ', and the step with it' : ''}! ${lost}.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${p.label} broken`, evs: ids });
      cancelled = true;
    }
    f.windups = f.windups.filter((w) => !hit.includes(w) || this.isPlainStrike(w));
    if (cancelled) f.nextTurn = Math.min(f.nextTurn, this.time + R.TIMING.interruptStagger);
  }

  // ---------- time ----------
  // Time moves on to t: upkeep is paid and madra comes back. (Steps end as triggers, in advance.)
  advanceTo(t) {
    let remaining = t - this.time;
    while (remaining > EPS) {
      const step = Math.min(0.25, remaining);
      for (const f of this.fighters) {
        for (const def of this.activeStances(f)) {
          const cost = this.upkeepRate(f, def) * step;
          if (f.madra + EPS < cost) {
            this.dropStance(f, def.id);
            this.addLog(`${f.name} runs out of madra; ${def.name} drops.`, 'warn', f.index);
          } else {
            this.spend(f, cost, this.path(f).selfBurn);
          }
        }
        f.madra = Math.min(f.stats.pool, f.madra + R.REGEN * f.stats.pool * step);
      }
      this.time += step;
      remaining -= step;
    }
    this.time = t;
  }

  advance() {
    while (!this.prompt && !this.result) {
      const ev = this.events.reduce((m, e) => (!m || e.time < m.time ? e : m), null);
      const fNext = this.fighters.reduce((m, f) => (!m || f.nextTurn < m.nextTurn ? f : m), null);
      // Steps land first (which may be someone leaving Close), so an action lands where its step put you.
      const trig = this.nextTrigger(Math.min(ev ? ev.time : Infinity, fNext.nextTurn));
      if (trig) {
        this.advanceTo(trig.time);
        if (this.checkEnd()) return;
        this.fireTrigger(trig);
        continue;
      }
      if (ev && ev.time <= fNext.nextTurn + EPS) {
        this.advanceTo(ev.time);
        if (this.checkEnd()) return;
        this.events = this.events.filter((e) => e !== ev);
        this.processEvent(ev);
      } else {
        this.advanceTo(fNext.nextTurn);
        if (this.checkEnd()) return;
        this.prompt = { kind: 'turn', fighter: fNext.index };
        this.decision++;
      }
      if (this.checkEnd()) return;
    }
  }

  processEvent(ev) {
    const { detail, ...item } = this.eventItem(ev);
    this.history.push(item);
    const f = this.fighters[ev.actor];
    const o = this.opponent(f);
    const a = ev.action;
    if (a.kind === 'zonePulse') {
      const zone = f.zones.find((z) => z.id === a.zone);
      if (zone) this.zonePulse(f, zone, a.last);
      return;
    }
    if (a.kind === 'piece') {
      // The wind-up only finishes with its last piece.
      if (a.n === a.of) f.windups = f.windups.filter((w) => !(w.eventIds || []).includes(ev.id));
      this.formPiece(f, this.tech(f, a.id), a.madra, a.n, a.of);
      return;
    }
    const done = f.windups.find((w) => w.eventId === ev.id);
    const boost = done ? done.boost : 0;
    f.windups = f.windups.filter((w) => w !== done);

    if (a.kind === 'forged') {
      const hp = Math.round(a.madra * ((this.crownTech(f) || {}).sizeMult || 1));
      f.constructs.push({ id: `c${this.nextId++}`, kind: 'star', name: `Star (${a.madra})`, hp, maxHp: hp, madra: a.madra });
      this.addLog(`${f.name}'s Crown gains a ${a.madra}-madra star: ${this.stars(f).length} overhead.`, '', f.index);
      return;
    }
    if (a.kind === 'ring') {
      const t = this.tech(f, a.id);
      f.constructs.push({ id: `c${this.nextId++}`, kind: 'ring', name: t.ringName, hp: t.fixedCost, maxHp: t.fixedCost, madra: t.fixedCost, speedBonus: t.speedBonus, meleeBonus: t.meleeBonus });
      const n = this.rings(f).length;
      this.addLog(`${f.name}'s ${t.ringName} forms: +${t.speedBonus} Speed, +${t.meleeBonus} melee damage (${n} ring${n > 1 ? 's' : ''}: Speed ${fmt(this.speed(f))}, strike ${fmt(this.attackProfile(f, 'strike').damage)}).`, '', f.index);
      return;
    }
    if (a.kind === 'stance') {
      f.stances[a.id] = { raisedAt: this.time };
      this.addLog(`${f.name}'s ${this.tech(f, a.id).name} is up.`, '', f.index);
      return;
    }

    const profile0 = a.profile;
    if (profile0.radius != null || profile0.shape) {
      this.landArea(f, o, profile0, boost);
      return;
    }
    if (!profile0.target && !profile0.overhead) {
      const s = this.sight(this.pos(f), this.pos(o));
      if (!R.inReach(this.specOf(profile0), s.dist)) {
        this.addLog(`${f.name}'s ${profile0.name} lands, but ${o.name} is out of range (${apart(s.dist)}).`, 'miss', f.index, { on: o.index, kind: 'miss', text: 'out of reach' });
        return;
      }
      if (s.blockedBy) {
        this.addLog(`${f.name}'s ${profile0.name} lands, but the ${s.blockedBy.name} is in the way.`, 'miss', f.index, { on: o.index, kind: 'miss', text: 'blocked by cover' });
        this.chipCover(s.blockedBy, profile0);
        return;
      }
    }
    if (a.kind === 'pulse') {
      if (this.pulseTargets(o, profile0.madra, profile0.ranges).length && this.maxMadra(o) >= 1) {
        this.askReaction(o, { attacker: f.index, profile: profile0, hits: 1 });
        return;
      }
      this.applyPulse(f, o, profile0, 0);
      return;
    }
    if (a.kind === 'disrupt' && profile0.area) {
      this.addLog(`${f.name}'s ${profile0.name} washes over ${o.name}.`, 'hit', f.index);
      this.disrupt(o, profile0, this.pos(f));
      return;
    }

    // Aimed at a construct: rolls against Defense 10. The owner may reinforce it (a block).
    if (profile0.target) {
      const c = o.constructs.find((x) => x.id === profile0.target);
      if (!c) {
        this.addLog(`${f.name}'s ${profile0.name} lands where its target used to be.`, 'miss', f.index);
        return;
      }
      if (!this.reaches(profile0, this.pos(f), this.constructPos(o, c))) {
        this.addLog(`${f.name}'s ${profile0.name} can't reach ${o.name}'s ${c.name}.`, 'miss', f.index);
        return;
      }
      if (this.maxMadra(o) >= 1) {
        this.askReaction(o, { attacker: f.index, profile: profile0, hits: profile0.hits, construct: c.id });
        return;
      }
      this.resolveConstructAttack(f, o, profile0, c, 0);
      return;
    }

    const profile = this.boosted(f, profile0, boost);
    this.askReaction(o, { attacker: f.index, profile, hits: this.hitsAgainst(f, o, profile) });
  }

  askReaction(def, attack) {
    this.prompt = { kind: 'reaction', fighter: def.index, attack };
    this.decision++;
  }

  // A wind-up fed while it built (Void Dragon's Dance and Black Flame) lands with the extra damage.
  boosted(f, prof, boost) {
    if (!(boost > 0)) return prof;
    this.addLog(`${f.name}'s ${prof.name} is boosted by ${fmt(boost)} from Black Flame spent while it built up.`, '', f.index);
    return { ...prof, damage: prof.damage + boost };
  }

  // The opponent gets to react if they're inside; constructs inside are hit either way.
  landArea(f, o, profile0, boost) {
    const l = this.areaLands(f, profile0, this.time);
    const profile = this.boosted(f, { ...profile0, ...(l.shape.shape === 'circle' ? { centre: l.centre } : {}), landed: l.shape }, boost);
    if (profile.zone) {
      this.formZone(f, o, profile, l.shape);
      return;
    }
    const where = profile.aim === 'set' ? ` at ${this.spotName(l.centre.x)}` : '';
    if (!l.ok) {
      this.addLog(`${f.name}'s ${profile.name} lands${where}, but ${l.why}.`, 'miss', f.index, { on: o.index, kind: 'miss', text: 'out of it' });
      this.areaConstructHits(f, o, profile, 1);
      this.chipCover(l.blockedBy, profile);
      this.checkEnd();
      return;
    }
    this.askReaction(o, { attacker: f.index, profile, hits: this.hitsAgainst(f, o, profile) });
  }

  resolveConstructAttack(att, owner, prof, c, block) {
    const roll = this.rollHit(att, CONSTRUCT_DEFENSE, prof, this.rangePenalty(prof, this.constructDist(att, c)));
    if (!roll.hit) {
      this.addLog(`${att.name}'s ${prof.name} misses ${owner.name}'s ${c.name}. ${roll.text}`, 'miss', att.index, { on: owner.index, kind: 'miss', text: 'miss' });
      return;
    }
    const total = Math.max(0, Math.round(this.constructDamage(prof) * prof.hits - block));
    this.damageConstruct(owner, c, total, `${att.name}'s ${prof.name}`, roll.text);
  }

  formPiece(f, t, madra, n, of) {
    let b = this.barrier(f);
    if (!b) {
      b = { id: `c${this.nextId++}`, kind: 'barrier', name: (t && t.barrierName) || 'Oathsign barrier', hp: 0, maxHp: 0 };
      f.constructs.push(b);
    }
    b.hp += madra * 2 * (t.sizeMult || 1);
    b.maxHp = Math.max(b.maxHp, b.hp);
    this.addLog(`${f.name}'s ${b.name} builds: ${fmt(b.hp)} HP (piece ${n}/${of}).`, n === of ? '' : 'dim', f.index);
  }

  // When both fighters are offering at once, the fight ends in a draw.
  setDrawOffer(index, on) {
    if (this.result || this.drawOffers[index] === on) return;
    const f = this.fighters[index];
    this.drawOffers[index] = on;
    this.addLog(on ? `${f.name} offers a draw.` : `${f.name} withdraws the draw offer.`, 'dim', index);
    if (this.drawOffers.every(Boolean)) {
      this.result = { draw: true, agreed: true };
      this.addLog('Both fighters agree to a draw.', 'system');
      this.prompt = { kind: 'over' };
      this.decision++;
    }
  }

  checkEnd() {
    if (this.result) return true;
    const down = this.fighters.filter((f) => f.health <= 0 || f.spirit <= 0);
    if (!down.length) return false;
    if (down.length === 2) {
      this.result = { draw: true };
      this.addLog('Both fighters fall.', 'system');
    } else {
      const loser = down[0];
      const winner = this.opponent(loser);
      const how = loser.health <= 0 ? 'health' : 'spirit';
      this.result = { winner: winner.index };
      this.addLog(`${loser.name} falls (${how} gone). ${winner.name} wins.`, 'system');
    }
    this.prompt = { kind: 'over' };
    this.decision++;
    return true;
  }

  // ---------- queue view ----------
  // A queued event as a queue item (the same key before and after it resolves).
  eventItem(e) {
    const f = this.fighters[e.actor];
    const k = e.action.kind;
    const label = k === 'stance' ? `${(this.tech(f, e.action.id) || {}).name} is up`
      : k === 'piece' ? `barrier piece ${e.action.n}/${e.action.of} forms`
      : k === 'forged' ? `Crown star (${e.action.madra}) forms`
      : k === 'ring' ? `${(this.tech(f, e.action.id) || {}).ringName} forms`
      : k === 'zonePulse' ? `${(f.zones.find((z) => z.id === e.action.zone) || {}).name || 'zone'} pulses${e.action.last ? ' and fades' : ''}`
      : `${e.action.profile.name} ${e.action.profile.zone ? 'forms' : 'lands'}`;
    const type = k === 'stance' ? 'stance' : k === 'piece' || k === 'forged' || k === 'ring' ? 'construct' : 'attack';
    return { key: `ev:${e.id}`, time: e.time, label: `${f.name}: ${label}`, detail: this.describeEvent(e), who: e.actor, kind: 'resolve', type };
  }

  upcoming() {
    const items = [];
    for (const f of this.fighters) {
      const acting = this.prompt && this.prompt.fighter === f.index && this.prompt.kind === 'turn';
      const time = f.nextTurn;
      // Keys stay the same while an item is waiting, so the timeline can animate it between updates.
      items.push({ key: `turn:${f.index}:${Math.round(time * 1000)}`, time, label: acting ? `${f.name} acts now` : `${f.name}'s next turn`, who: f.index, kind: 'turn', type: 'turn' });
      const o = this.opponent(f);
      const st = f.step;
      if (st) items.push({ key: `step:${f.index}:${Math.round(st.end * 1000)}`, time: st.end, label: `${f.name}: ${st.fly ? 'lands on' : st.to === o.cell ? `reaches ${o.name} at` : 'steps to'} spot ${st.to}`, who: f.index, kind: 'resolve', type: 'move' });
    }
    for (const e of this.events) items.push(this.eventItem(e));
    for (const f of this.fighters) {
      for (const def of this.activeStances(f)) {
        const t = this.nextBuildUp(f, def);
        const n = this.buildUp(f, def) + 1;
        if (t != null) items.push({ key: `bu:${f.index}:${def.id}:${n}`, time: t, label: `${f.name}: ${def.name} builds up (${n})`, who: f.index, kind: 'resolve', type: 'buildup' });
      }
    }
    return items.sort((a, b) => a.time - b.time);
  }
}

export { fmt, pct };
