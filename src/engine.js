// The fight engine. Turn choices are worked out in plans.js.
import * as R from './rules.js';
import * as A from './arena.js';
import { PATHS } from './data.js';
import { fmt, pct } from './format.js';
import { PLANS, TURN } from './plans.js';

const EPS = 1e-9;
// Bump when saved fights stop making sense under the current rules.
const SAVE = 3;
const { STAR, CONSTRUCT_DEFENSE } = R;

export class Game {
  constructor(defs, rng = Math.random) {
    this.rng = rng;
    this.time = 0;
    this.arena = A.ARENA;
    this.aura = Array(this.arena.segments).fill(R.CYCLE.aura); // what's left to cycle in each segment
    this.events = [];
    this.log = [];
    this.nextId = 1;
    this.prompt = null;
    this.result = null;
    this.decision = 0; // counts every new decision point, so outside moves can't be applied twice
    this.drawOffers = [false, false]; // the fight ends in a draw when both fighters are offering one
    this.history = [];                // turns taken and events resolved, for the whole-fight queue view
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
      seg: this.arena.starts[i], // the segment of the strip the fighter stands in
      dodges: 0,          // dodges made since their last turn: each is worth less than the one before
      pushed: 0,          // ticks their dodges and blocks have cost since their last turn
      cycling: null,      // drawing in madra until the next turn: { from }; a hit or a defence ends it
      moving: null,       // a Move, Launch or step under way: { start, end, from, to, flight, step }
      constructs: [],     // Forged constructs: { id, kind, name, hp, maxHp, madra? }
      zones: [],          // areas this fighter has left lingering on the field (see zones)
      seen: [],           // technique ids this fighter has used, so the opponent can look them up
    }));
    this.addLog(`The fight begins in the ${this.arena.name}: ${this.rangeText()}.`, 'system');
    this.advance();
  }

  // ---------- save and restore ----------
  // Everything but the dice is plain data, so a fight survives a page reload.
  serialize() {
    const { rng, ...state } = this;
    return JSON.parse(JSON.stringify({ ...state, save: SAVE }));
  }

  // Rebuild a saved fight with the current code. Each fighter's fixed details (stats, Path,
  // traits, weapon) come from the current data, so rule and number changes apply from here on;
  // health, madra, stances, wind-ups and the queue carry over.
  // A save from other rules throws, and the app starts a new fight instead.
  static restore(state, defs, rng = Math.random) {
    if (state.save !== SAVE) throw new Error('This fight was saved under other rules.');
    const g = Object.create(Game.prototype);
    Object.assign(g, state, { rng, arena: A.ARENA });
    g.aura ??= Array(g.arena.segments).fill(R.CYCLE.aura);
    g.fighters = state.fighters.map((f) => {
      const def = defs.find((d) => d.id === f.id);
      const out = def ? { ...f, ...def, stats: { ...def.stats } } : f;
      out.health = Math.min(out.health, out.stats.health);
      out.spirit = Math.min(out.spirit, out.stats.spirit);
      out.madra = Math.min(out.madra, out.stats.pool);
      return out;
    });
    for (const f of g.fighters) {
      f.dodges ??= 0; // a save from before these were counted
      f.pushed ??= 0;
      f.cycling ??= null;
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

  // extra: Speed from a ring that isn't formed yet, for previews.
  speed(f, extra = 0) {
    let s = f.stats.speed + extra + this.rings(f).reduce((sum, c) => sum + c.speedBonus, 0);
    for (const def of this.activeStances(f)) {
      if (def.speedMult) s *= def.speedMult;
      if (def.buildUp) s *= 1 + def.buildUp.speed * this.buildUp(f, def);
    }
    // The opponent's zones slow you while you stand in them; where they overlap, the worst counts.
    return s * (1 - Math.max(0, ...this.zoneAt(this.opponent(f), f.seg).map((z) => z.slow || 0)));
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

  // ---------- positions ----------
  // Each fighter stands in one segment of the strip (f.seg). A Move or a Launch changes it when
  // it finishes (f.moving), so anything that lands first finds the fighter where they were.
  // Where a fighter will be at time t, as things stand.
  pos(f, t = this.time) {
    const m = f.moving;
    return m && t >= m.end - EPS ? m.to : f.seg;
  }

  gap(t = this.time) { return A.dist(this.pos(this.fighters[0], t), this.pos(this.fighters[1], t)); }
  band(t = this.time) { return R.bandOf(this.gap(t)); }

  // How the range between the fighters reads: "Mid range, 2 segments apart".
  rangeText(d = this.gap()) {
    return d === 0 ? 'Close range, sharing a segment' : `${R.RANGES[R.bandOf(d)]} range, ${d} segment${d === 1 ? '' : 's'} apart`;
  }

  // Crown stars hang high over their owner; an orb hangs beside them.
  overhead(c) { return !!c && c.kind === 'star' && !c.beside; }

  ownerOf(c) { return this.fighters.find((f) => f.constructs.includes(c)); }

  // How far `att` is from `def`, or from one of def's constructs: barriers and rings sit on their
  // owner; Crown stars hang overhead and count as further away.
  distTo(att, def, c = null, t = this.time) {
    return A.dist(this.pos(att, t), this.pos(def, t)) + (this.overhead(c) ? A.STAR_HEIGHT : 0);
  }

  // Is def in cover from att: standing in a cover segment, with att far enough away?
  covered(att, def, t = this.time) {
    return A.isCover(this.arena, this.pos(def, t)) && A.dist(this.pos(att, t), this.pos(def, t)) >= A.COVER_FROM;
  }

  // What something reaches, in segments ({ min, max, best, lunge }): a technique or an attack profile.
  specOf(x) { return R.rangeSpec(x); }

  // Can att's attack get to def (or def's construct c)? Overhead attacks (Crown stars) always can.
  reaches(x, att, def, c = null, t = this.time) {
    return !!x.overhead || R.inReach(this.specOf(x), this.distTo(att, def, c, t));
  }

  // Range check for an attack: what counts is where both fighters are when it lands. An attack
  // that won't reach can still be chosen; it just gets a warning.
  rangeGate(f, x, landAt, c = null) {
    const o = this.opponent(f);
    const spec = this.specOf(x);
    const now = this.distTo(f, o, c);
    const later = this.distTo(f, o, c, landAt);
    const what = c ? c.name : o.name;
    if (!R.inReach(spec, later)) {
      const where = later === 0 ? 'in your segment' : `${R.distText(later)} away`;
      return { warning: `Out of reach${later !== now ? ' when it lands' : ''}: ${what} is ${where}, and it reaches ${R.reachText(spec)}. ${spec.lunge && !c ? 'It lands short and only carries you one segment closer' : 'Wasted'} unless the range changes`, note: null };
    }
    const notes = [];
    if (later !== now) notes.push(`${what} will be ${R.distText(later)} away when it lands`);
    if (spec.lunge && later === 1) notes.push(`You step into ${o.name}'s segment as it lands`);
    return { warning: null, note: notes.join(' · ') || null };
  }

  // Where a Move or a Launch would take a fighter. `to` is a direction ("toward", "away", "left",
  // "right") or a segment number; `reach` is how many segments it can cover. Toward stops in the
  // opponent's segment; the other directions go as far as they can.
  planMove(f, to, reach = 1, flight = false) {
    const o = this.opponent(f);
    const from = f.seg;
    const them = this.pos(o);
    let dest = A.parseSeg(to);
    const picked = dest != null;
    if (!picked) {
      if (!['toward', 'away', 'left', 'right'].includes(to)) return { error: 'Choose where to go' };
      const dir = A.dirOf(to, from, them);
      if (!dir) return { error: to === 'toward' ? `Already in ${o.name}'s segment` : `Sharing a segment with ${o.name}: choose left or right` };
      const want = to === 'toward' ? Math.min(reach, A.dist(from, them)) : reach;
      dest = Math.min(this.arena.segments - 1, Math.max(0, from + dir * want));
    }
    if (!A.inside(this.arena, dest)) return { error: 'Outside the arena' };
    if (dest === from) return { error: picked ? 'Already there' : 'The wall is in the way', dest };
    const length = A.dist(from, dest);
    if (length > reach) return { error: reach === 1 ? 'A Move goes one segment' : `Too far: it reaches ${reach} segments`, dest };
    return { from, dest, length, flight, leaves: !flight && from === them };
  }

  // What defending that takes d ticks costs a fighter: less once their defences have pushed their
  // next turn back as far as they can, so nobody can be kept from ever acting.
  defenceTime(f, d) { return Math.min(d, Math.max(0, R.DEFEND_MAX - f.pushed)); }

  // Push a fighter's next turn later.
  delayTurn(f, d) { f.nextTurn += d; }

  // A Move or a Launch sets off: the fighter is in the new segment when the event resolves.
  startMove(f, plan, travel, via = null) {
    const ev = { id: this.nextId++, time: this.time + travel, type: 'resolve', actor: f.index, action: { kind: 'move', to: plan.dest, via, shared: this.opponent(f).seg === f.seg } };
    this.events.push(ev);
    f.moving = { start: this.time, end: ev.time, from: f.seg, to: plan.dest, flight: !!via, step: !!plan.moving };
  }

  // A Move under way is dropped: the fighter stays where they are.
  cancelMove(f) {
    if (!f.moving) return;
    f.moving = null;
    this.events = this.events.filter((e) => !(e.actor === f.index && e.action.kind === 'move'));
  }

  // ---------- a step with a Striker technique ----------
  // A Striker technique can carry one step, left or right. The step takes stepTime, the fighter
  // is in the new segment from then, and the technique winds up that much longer. In a choice
  // the step rides on the target: "right", or "c3>left" for a shot at a construct.

  // Can this technique carry a step? Striker attacks that go where the fighter is when they
  // land: not beams or areas set at a point (those are fixed from where they were begun), and
  // not anything that builds while its user acts. An area that can do either (home) carries one
  // when it goes with them.
  carriesStep(t) {
    return !!t && t.kind === 'attack' && /Striker/.test(t.type || '') && !t.strike && !t.ruler && !t.zone && t.shape !== 'line' && (t.aim !== 'set' || !!t.home);
  }

  stepTime(f) { return R.physTime(R.TIMING.step, this.speed(f)) * (this.isSpent(f) ? R.SPENT.move : 1); }

  // A choice's target, split into what it's aimed at and the step it carries.
  splitTarget(target) {
    const s = String(target ?? '');
    const i = s.indexOf('>');
    return i < 0 ? { aim: s, step: '' } : { aim: s.slice(0, i), step: s.slice(i + 1) };
  }

  // The step a technique would carry: { error } or { from, dest, leaves, time, moving }.
  planStep(f, t, way) {
    if (!this.carriesStep(t)) return { error: `${t ? t.name : 'That'} can't carry a step` };
    const plan = this.planMove(f, way);
    if (plan.error) return { error: plan.error };
    const time = this.stepTime(f);
    return { ...plan, time, moving: { start: this.time, end: this.time + time, from: plan.from, to: plan.dest, flight: false, step: true } };
  }

  // Something worked out as if a fighter's move were already under way.
  during(f, moving, work) {
    const was = f.moving;
    f.moving = moving;
    try { return work(); } finally { f.moving = was; }
  }

  // ---------- area attacks ----------
  // An area attack covers a run of segments, fixed before anyone can react to it, and hits
  // everything in them with no roll:
  //   spread, aim self: centred on the attacker's segment, wherever they are when it lands;
  //   spread, aim set:  centred on a segment picked when it starts, within reach;
  //   line:             a beam from the attacker's segment when it starts, one way along the strip.
  // A spread either emanates from its centre, so cover shelters whoever stands in it from a
  // centre 2 or more segments away, or fills its area (`fills`: Endless Sword's resonance, a gas
  // cloud) and reaches into cover too. Beams always stop at cover. Spreads grow with madra up to
  // SPREAD_MAX segments each side; lines grow in length up to LINE_MAX. An area with `zone` stays
  // where it formed for a while and pulses (see zones below) instead of landing once.
  grown(base, t, madra) {
    return base + (t.growEvery ? Math.floor(madra / t.growEvery + EPS) : 0);
  }

  areaSpread(t, madra) {
    return Math.min(A.SPREAD_MAX, this.grown(t.spread ?? 1, t, madra)) + (t.wider && madra >= (t.widerFrom || 0) ? t.wider : 0);
  }

  areaFields(t, madra) {
    const zone = t.zone ? { zone: { duration: t.zone.duration, every: t.zone.every, slow: Math.min(R.ZONE_SLOW_MAX, (t.zone.slowPerMadra || 0) * madra) } } : {};
    if (t.shape === 'line') return { shape: 'line', aim: 'line', length: Math.min(A.LINE_MAX, this.grown(t.length ?? 1, t, madra)), ...zone };
    return { shape: 'spread', aim: t.aim === 'set' ? 'set' : 'self', ...(t.home ? { home: true } : {}), spread: this.areaSpread(t, madra), fills: !!t.fills, ...zone };
  }

  // Fill in where an area is aimed: the centre segment of a spread set at a point, or the
  // direction of a line (a segment number, "left" / "right", or "them" for the opponent's
  // segment now). Returns an error message, or null.
  aimArea(f, prof, target) {
    if (prof.aim === 'line') {
      const plan = this.planLine(f, prof, target);
      if (plan.error) return plan.error;
      Object.assign(prof, { origin: plan.origin, dir: plan.dir, target: '' });
      return null;
    }
    if (prof.aim !== 'set') return null;
    prof.target = '';
    // One that can also be set elsewhere (home) stays centred on its user unless they pick a place.
    if (prof.home && !target) { prof.aim = 'self'; return null; }
    const plan = this.planArea(f, prof, target);
    if (plan.error) return plan.error;
    prof.centre = plan.centre;
    return null;
  }

  planArea(f, prof, to) {
    const centre = to === 'them' ? this.pos(this.opponent(f)) : A.parseSeg(to);
    if (centre == null) return { error: 'Choose a segment for its centre' };
    if (!A.inside(this.arena, centre)) return { error: 'Outside the arena', centre };
    const d = A.dist(f.seg, centre);
    if (!R.inReach(this.specOf(prof), d)) return { error: `Too far: it reaches ${R.reachText(this.specOf(prof))} (that's ${R.distText(d)})`, centre };
    return { centre, dist: d };
  }

  // A line from f's segment, one way along the strip.
  planLine(f, prof, to) {
    const origin = f.seg;
    const seg = A.parseSeg(to);
    // Aimed at the opponent in your own segment, either way catches them.
    const dir = seg != null ? Math.sign(seg - origin) : to === 'them' ? Math.sign(this.pos(this.opponent(f)) - origin) || 1 : A.dirOf(to, origin, this.pos(this.opponent(f)));
    if (!to) return { error: 'Choose its direction' };
    if (!dir) return { error: 'Pick a direction: a segment to your left or right' };
    return { origin, dir };
  }

  // The run of segments an area attack covers if it lands at time t:
  // { shape, origin, lo, hi, fills } (origin: where it comes from, for cover).
  areaShape(f, prof, t = this.time) {
    const last = this.arena.segments - 1;
    if (prof.shape === 'line') {
      const end = Math.min(last, Math.max(0, prof.origin + prof.dir * prof.length));
      return { shape: 'line', origin: prof.origin, dir: prof.dir, lo: Math.min(prof.origin, end), hi: Math.max(prof.origin, end), fills: false };
    }
    const c = prof.aim === 'set' && prof.centre != null ? prof.centre : this.pos(f, t);
    return { shape: 'spread', origin: c, spread: prof.spread, lo: Math.max(0, c - prof.spread), hi: Math.min(last, c + prof.spread), fills: !!prof.fills };
  }

  // Is someone standing in segment s caught by a shape? Cover shelters them unless it fills.
  inArea(shape, s) {
    const within = s >= shape.lo && s <= shape.hi;
    const sheltered = within && !shape.fills && A.isCover(this.arena, s) && A.dist(shape.origin, s) >= A.COVER_FROM;
    return { inside: within && !sheltered, sheltered, outside: !within };
  }

  shapeText(shape) {
    return shape.lo === shape.hi ? A.segName(shape.lo) : `segments ${shape.lo + 1}–${shape.hi + 1}`;
  }

  areaLands(f, prof, t) {
    const o = this.opponent(f);
    const shape = this.areaShape(f, prof, t);
    const k = this.inArea(shape, this.pos(o, t));
    if (k.inside) return { ok: true, shape };
    return { ok: false, shape, why: k.sheltered ? `${o.name} is in cover` : `${o.name} is outside it` };
  }

  areaGate(f, prof, landAt) {
    const o = this.opponent(f);
    const l = this.areaLands(f, prof, landAt);
    const later = landAt > this.time + EPS;
    const verb = prof.zone ? 'forms' : 'lands';
    if (l.ok) return { warning: null, note: later ? `${o.name} will be inside it when it ${verb}, as things stand` : null };
    return { warning: `${later ? `When it ${verb}, ` : ''}${l.why}: it only hits what is inside, unless someone moves`, note: null };
  }

  areaLine(f, prof, t = this.time) {
    const shape = this.areaShape(f, prof, t);
    const n = (k) => `${k} segment${k === 1 ? '' : 's'}`;
    if (prof.shape === 'line') return `A beam to the ${prof.dir < 0 ? 'left' : 'right'}, ${n(prof.length)} past yours (${this.shapeText(shape)}): everything in its path`;
    const size = prof.spread ? `${A.segName(shape.origin)} and ${n(prof.spread)} each side (${this.shapeText(shape)})` : A.segName(shape.origin);
    if (prof.aim === 'set') return `${prof.zone ? 'Settles' : 'Forms'} on ${size}, wherever anyone moves`;
    return prof.spread
      ? `${prof.zone ? 'Settles on' : 'Hits'} your segment and ${n(prof.spread)} each side when it ${prof.zone ? 'forms, staying there' : 'lands'} (${this.shapeText(shape)} from here)`
      : `${prof.zone ? 'Settles on' : 'Hits'} your segment when it ${prof.zone ? 'forms, staying there' : 'lands'}`;
  }

  // An area attack also hits the defender's constructs inside it (barriers only soak). Rings sit
  // on their owner; stars hang overhead, so only a wide spread centred under them reaches.
  areaConstructHits(att, def, prof, hits, shape = prof.landed) {
    if (!shape) return;
    for (const c of [...def.constructs]) {
      if (c.kind === 'barrier') continue;
      const ok = this.overhead(c)
        ? shape.shape === 'spread' && A.dist(shape.origin, def.seg) + A.STAR_HEIGHT <= shape.spread
        : this.inArea(shape, def.seg).inside;
      if (ok) this.damageConstruct(def, c, this.constructDamage(prof) * hits, prof.name);
    }
  }

  // ---------- zones ----------
  // A zone is an area that stays where it formed for `duration` ticks. It pulses when it forms
  // and every `every` ticks after: each pulse hits whoever of the opponent's is inside then (no
  // roll and no reaction; reduction and barriers apply), and its slow cuts the Speed of an
  // opponent standing in it. Its pulses together deal ZONE_TOTAL times a one-off area attack of
  // the same madra. Leaving early takes less; Madra Pulse can disperse it.
  zoneAt(f, seg) { return f.zones.filter((z) => this.inArea(z.shape, seg).inside); }

  formZone(f, o, prof, shape) {
    const z = prof.zone;
    const pulses = Math.floor(z.duration / z.every + EPS) + 1;
    const fixed = { ...shape };
    const zone = {
      id: `z${this.nextId++}`, name: prof.name, shape: fixed, madra: prof.madra, slow: z.slow,
      until: this.time + z.duration, pulses,
      pulse: { ...prof, zone: undefined, damage: (prof.damage * R.ZONE_TOTAL) / pulses, landed: fixed },
    };
    f.zones.push(zone);
    this.addLog(`${f.name}'s ${prof.name} settles on ${this.shapeText(fixed)} for ${fmt(z.duration)} ticks${zone.slow ? `: Speed −${pct(zone.slow)} inside` : ''}.`, 'hit', f.index);
    for (let n = 1; n < pulses; n++) {
      this.events.push({ id: this.nextId++, time: this.time + n * z.every, type: 'resolve', actor: f.index, action: { kind: 'zonePulse', zone: zone.id, n, last: n === pulses - 1 } });
    }
    this.zonePulse(f, zone, pulses === 1);
  }

  zonePulse(f, zone, last) {
    const o = this.opponent(f);
    if (zone.pulse.damage > 0.05) {
      if (this.inArea(zone.shape, o.seg).inside) {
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
  // Spent: nearly out of madra, so every hit does more (see SPENT in rules.js).
  spentBelow(f) { return R.SPENT.below * f.stats.pool; }
  isSpent(f) { return f.madra < this.spentBelow(f) - EPS; }

  // Hits do more to a fighter who is spent, and to one who is cycling.
  // (t: when an attack lands, for a preview: cycling is over by their next turn.)
  isOpen(f, t = this.time) { return (!!f.cycling && (f.cycling.ending || t < f.nextTurn - EPS)) || this.isSpent(f); }
  openWhy(f) { return f.cycling ? 'cycling' : 'spent'; }

  // Madra per tick a fighter would draw by cycling where they stand.
  cycleRate(f) { return this.aura[f.seg] > EPS ? R.CYCLE.rate * f.stats.pool : 0; }
  // What cycling for t ticks would bring in, with the usual regeneration left out.
  cycleGain(f, t) { return this.drawn(f, Math.max(0, t - R.CYCLE.settle)); }
  drawn(f, t) { return Math.max(0, Math.min(this.aura[f.seg], R.CYCLE.rate * f.stats.pool * t, f.stats.pool - f.madra)); }

  // Cycling stops: what was drawn so far is kept, and the next turn comes soon.
  // stillOpen: they defended, and stay open until the attack is over.
  endCycle(f, why, stillOpen = false) {
    if (!f.cycling || f.cycling.ending) return;
    f.cycling = stillOpen ? { ...f.cycling, ending: true } : null;
    f.nextTurn = Math.min(f.nextTurn, this.time + R.TIMING.interruptStagger);
    this.addLog(`${f.name}'s cycling is broken off${why}.`, 'warn', f.index, { on: f.index, kind: 'break', text: 'cycling broken' });
  }

  // Say so when a fighter becomes spent, or recovers from it.
  tellSpent(f, was) {
    const now = this.isSpent(f);
    if (now === was) return;
    this.addLog(now ? `${f.name} is spent: easier to hit, and every hit does ${pct(R.SPENT.damage - 1)} more, until they have ${fmt(this.spentBelow(f))} madra.` : `${f.name} is no longer spent.`,
      now ? 'warn' : '', f.index, now ? { on: f.index, kind: 'break', text: 'spent' } : null);
  }

  spend(f, amount, burn, feeds = true) {
    const was = this.isSpent(f);
    this.drain(f, amount, burn, feeds);
    this.tellSpent(f, was);
  }

  drain(f, amount, burn, feeds = true) {
    f.madra = Math.max(0, f.madra - amount);
    if (burn) {
      const b = R.burn(amount);
      f.health -= b.health;
      f.spirit -= b.spirit;
      // Fire and destruction in the area feed a boostable wind-up (Void Dragon's Dance).
      // Building another such technique doesn't: they draw on the same fire.
      if (feeds) for (const w of f.windups) if (w.boostPerMadra) w.boost += amount * w.boostPerMadra;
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
        ...(this.strikeFar(f) ? { far: this.strikeFar(f) } : {}),
        area: false,
        hits: this.hasTrait(f, 'swordArms') ? 2 : 1,
        madra: 0,
      };
    }
    const t = this.tech(f, key);
    const p = this.path(f);
    let damage = madra * (R.efficiency(madra, t.divisor) + (t.effBonus || 0)) * p.efficiencyMult * (t.effMult || 1) * (t.area ? R.AREA_EFFICIENCY : 1);
    if (t.strike) damage += R.STRIKE_DAMAGE + this.weaponDamage(f) + this.physBonus(f);
    // Two blades: the technique rides on both, half each (an improved one; see upgrades.js).
    const arms = t.bothArms && this.hasTrait(f, 'swordArms') ? 2 : 1;
    if (arms > 1) damage += R.STRIKE_DAMAGE + this.weaponDamage(f) + this.physBonus(f);
    if (t.perBuildUp) damage += t.perBuildUp * this.heldBuildUp(f, t);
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
      ...(t.burns ? { burns: t.burns, burnWord: t.burnWord } : {}),
      ...(t.tracks ? { tracks: t.tracks } : {}),
      bladeHits: !!t.bladeHits,
      ...(t.hits > 1 ? { hits: t.hits, damage: damage / t.hits } : {}),
      ...(arms > 1 ? { hits: arms, damage: damage / arms } : {}),
      madra,
    };
  }

  // Improved stances and the uses that spend one (upgrades.js).
  strikeFar(f) { return Math.max(0, ...this.activeStances(f).map((d) => d.strikeFar || 0)); }
  // What a stance has built up, for a use that lets it all go at once.
  heldBuildUp(f, t) { const d = t.needs && this.tech(f, t.needs); return d && f.stances[d.id] ? this.buildUp(f, d) : 0; }
  // What a Forged star or orb is called.
  starName(f) { return (this.crownTech(f) || {}).starName || 'Crown star'; }

  // Stars dropped together land as one attack with one hit per star (biggest first).
  starsProfile(owner, madras) {
    const first = this.starProfile(owner, madras[0]);
    if (madras.length === 1) return first;
    return {
      ...first,
      name: `${this.starName(owner)}s (${madras.join(', ')})`,
      hits: madras.length,
      hitDamages: madras.map((m) => this.starProfile(owner, m).damage),
      madra: madras.reduce((s, m) => s + m, 0),
    };
  }

  // The profile of each hit of an attack: the same profile repeated, unless hits differ (dropped stars).
  hitProfiles(prof, hits) {
    return Array.from({ length: hits }, (_, i) =>
      prof.hitDamages ? { ...prof, damage: prof.hitDamages[i] ?? prof.hitDamages[prof.hitDamages.length - 1] } : prof);
  }

  // The madra still in a star: one that has been damaged lands for less.
  starPower(c) { return Math.max(1, Math.round((c.madra * c.hp) / c.maxHp)); }

  starProfile(owner, madra) {
    const t = this.crownTech(owner) || {};
    return {
      name: `${this.starName(owner)} (${madra})`,
      damage: madra * (t.perMadra || STAR.damagePerMadra),
      dtype: t.beside ? 'technique' : 'spiritual',
      toHit: STAR.toHit + (t.toHit || 0),
      sharpness: t.beside ? this.path(owner).sharpness : 0,
      ...(t.burns ? { burns: t.burns, burnWord: t.burnWord } : {}),
      ...(t.tracks ? { tracks: t.tracks } : {}),
      ranges: [0, 1, 2],
      bestRange: 2,
      area: false,
      hits: 1,
      madra,
      fromConstruct: true,
      overhead: !t.beside, // they come down from above: any range, over every obstacle. An orb flies straight.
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

  // prof: the attack, if it's one that follows a dodge (an improved technique's accuracy).
  defense(attacker, defender, dodging, t = this.time, prof = null) {
    let d = 6 + defender.stats.perception - (this.isOpen(defender, t) ? R.SPENT.toHit : 0);
    if (dodging) d += this.dodgeBonus(defender, prof);
    return d;
  }

  // Defense from dodging: a point less for every dodge since the defender's last turn.
  dodgeBonus(def, prof = null) { return Math.max(0, R.DODGE_BONUS - (def.dodges || 0) - ((prof && prof.tracks) || 0)); }

  // What an attack from att at def (or def's construct c) takes to hit, where they'll be at
  // time t: -1 per segment past its best distance, and -2 if the target is in cover.
  // Area attacks and overhead attacks (Crown stars) take neither.
  shot(att, def, prof, c = null, t = this.time) {
    const d = this.distTo(att, def, c, t);
    if (prof.area || prof.overhead) return { d, range: 0, cover: 0, pen: 0 };
    const range = R.rangePenalty(d, this.specOf(prof));
    const cover = !this.overhead(c) && this.covered(att, def, t) ? A.COVER_PENALTY : 0;
    return { d, range, cover, pen: range + cover };
  }

  // Area attacks don't roll, so they always hit.
  // t: when it lands, for a wind-up (someone may be moving).
  hitChance(attacker, defender, prof, dodging = false, t = this.time) {
    if (prof.area) return 1;
    const need = this.defense(attacker, defender, dodging, t, prof) - attacker.stats.precision - prof.toHit + this.shot(attacker, defender, prof, null, t).pen;
    return R.chanceAtLeast(need);
  }

  constructHitChance(attacker, prof, c) {
    if (prof.area) return 1;
    const pen = this.shot(attacker, this.ownerOf(c), prof, c).pen;
    return R.chanceAtLeast(CONSTRUCT_DEFENSE - attacker.stats.precision - prof.toHit + pen);
  }

  penText(s) {
    return [s.range ? `−${s.range} range` : '', s.cover ? `−${s.cover} cover` : ''].filter(Boolean).join(', ');
  }

  hitText(attacker, defender, prof, t = this.time) {
    if (prof.area) return 'area attack, no roll';
    const s = this.shot(attacker, defender, prof, null, t);
    return `${pct(this.hitChance(attacker, defender, prof, false, t))} to hit, ${pct(this.hitChance(attacker, defender, prof, true, t))} if they dodge${s.pen ? ` (${this.penText(s)})` : ''}`;
  }

  // What one hit does to a fighter. Pure: doesn't change anything. In order:
  //   an open fighter (spent or cycling) takes more;
  //   a dodge that doesn't get out of an area cuts its damage (cut: the fraction taken off);
  //   Hollow Armor halves technique and spiritual damage;
  //   damage reduction comes off: Spirit/10 for spiritual hits, otherwise Toughness (less
  //   sharpness) plus stance reduction;
  //   what gets through is soaked by a barrier (not spiritual hits), then by a block (blockLeft:
  //   what the block has left to soak, shared by the attack's hits).
  //   Spiritual damage goes to the spirit track and counts double against thresholds.
  hitResult(att, def, prof, { blockLeft = 0, barrierHp = null, cut = 0, t = this.time } = {}) {
    let raw = prof.damage * (1 - cut) * (this.isOpen(def, t) ? R.SPENT.damage : 1);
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
      ...(prof.burns && dmg > 0 ? { after: this.burnAfter(prof, dmg) } : {}),
      pressure,
      interrupts: dmg > 0 && pressure >= this.leastThreshold(def) - EPS,
      breaksStances: dmg > 0 && pressure >= this.stanceThreshold(def) - EPS && this.activeStances(def).length > 0,
    };
  }

  // A technique can be steadier than most (upgrades.js): the hit that breaks it has to be bigger.
  windupThreshold(f, w) { return this.threshold(f) * (w.steady || 1); }
  // The smallest hit that breaks something of theirs (or would, with an ordinary wind-up going).
  leastThreshold(f) {
    const held = f.windups.filter((w) => !this.isPlainStrike(w));
    return held.some((w) => w.steady) ? Math.min(...held.map((w) => this.windupThreshold(f, w))) : this.threshold(f);
  }
  // The wind-ups a hit this hard would break.
  brokenBy(f, pressure) { return f.windups.filter((w) => !this.isPlainStrike(w) && pressure >= this.windupThreshold(f, w) - EPS); }

  // What a hit of dmg goes on to do a little later, if it burns on.
  burnAfter(prof, dmg) { return prof.burns && dmg > 0 ? Math.max(1, Math.round(dmg * prof.burns)) : 0; }

  // Every hit of an attack in turn, as if all land: the barrier and the block soak what each
  // hit gets through until they run out.
  hitResults(att, def, prof, hits, block = 0, cut = 0) {
    const barrier = this.barrier(def);
    let barrierHp = barrier ? barrier.hp : 0;
    let blockLeft = block;
    return this.hitProfiles(prof, hits).map((hp) => {
      const res = this.hitResult(att, def, hp, { blockLeft, barrierHp, cut });
      barrierHp -= res.absorbed;
      blockLeft -= res.blocked;
      return res;
    });
  }

  constructDamage(prof, raw = prof.damage) {
    return Math.round(raw * (prof.dtype === 'spiritual' ? 2 : 1));
  }

  // A dodge against an area attack: from the edge of the area, a step out of it into the next
  // segment (away from the attacker if both ways are open). Anywhere else, or with a wall in the
  // way, the dodge only cuts the damage.
  dodgeStep(def, prof) {
    const shape = prof.landed || this.areaShape(this.opponent(def), prof);
    const from = def.seg;
    const att = this.opponent(def).seg;
    const outs = [];
    if (from === shape.lo && from > 0) outs.push(from - 1);
    if (from === shape.hi && from < this.arena.segments - 1) outs.push(from + 1);
    outs.sort((a, b) => A.dist(b, att) - A.dist(a, att));
    return { to: outs.length ? outs[0] : null, escapes: outs.length > 0 };
  }

  // ---------- turn options ----------
  turnOptions(f) {
    const o = this.opponent(f);
    const opts = [
      { key: 'strike', label: 'Strike', group: 'basic' },
      { key: 'move', label: 'Move', group: 'basic', point: { reach: 1 } },
      {
        key: 'wait', label: 'Cycle', group: 'basic',
        desc: 'Breathe, and draw madra out of the segment you stand in until its aura is gone. The first tick only settles your breath. You are open while you do: easier to hit, and hurt half again as much. Being hurt or defending yourself breaks it off. What you drew by then is yours.',
        slider: { label: 'Ticks', min: R.TIMING.waitMin, max: R.TIMING.waitMax, step: 0.1, initial: R.TIMING.waitDefault },
      },
    ];
    // Single-target attacks can also be aimed at the opponent's constructs in reach (not barriers).
    const withTargets = (opt, reach) => {
      const targets = o.constructs.filter((c) => c.kind !== 'barrier' && this.reaches(reach, f, o, c))
        .map((c) => ({ id: c.id, label: `${o.name}'s ${c.name} (${fmt(c.hp)} HP, ${this.overhead(c) ? 'overhead, ' : ''}${R.distText(this.distTo(f, o, c))} away)` }));
      return targets.length ? { ...opt, targets: [{ id: '', label: o.name }, ...targets] } : opt;
    };
    opts[0] = withTargets(opts[0], this.attackProfile(f, 'strike'));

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
        if (n >= 1) opt.slider = { label: t.counts || 'Stars', min: 1, max: n, step: 1, initial: n };
        opts.push(opt);
        continue;
      }
      const max = this.maxMadra(f, t);
      if ((t.kind === 'attack' || t.kind === 'construct' || t.kind === 'forge' || t.kind === 'pulse') && max >= (t.minMadra || 1)) {
        const min = t.minMadra || 1;
        opt.slider = { label: 'Madra', min, max, step: 1, initial: Math.max(min, Math.min(10, max)) };
      }
      if (t.kind === 'attack' && !t.area) opt = withTargets(opt, t);
      if (this.carriesStep(t)) opt.step = { time: this.stepTime(f) };
      if (t.kind === 'attack' && t.area && t.shape === 'line') opt.point = { area: true, line: true };
      else if (t.kind === 'attack' && t.area && t.aim === 'set') opt.point = { area: true, ...(t.home ? { home: true } : {}) };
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
  //   path      a move, for the field: { who, from, to }
  //   project   (p) => adds the expected effect on the bars to a projection
  //   apply     () => starts it: wind-ups, events, log (act pays the cost and sets nextTurn)
  //   free      a free action (dropping a stance): act applies it and the turn goes on
  // target: a construct id, or for a Move, a Launch or an aimed area, where (see planMove, aimArea).
  plan(f, key, amount = 0, target = '') {
    const o = this.opponent(f);
    const t = this.tech(f, key);
    const kind = key === 'strike' || key === 'move' || key === 'wait' ? key : key.startsWith('drop:') ? 'drop' : t.kind;
    // Only a technique that can carry a step reads one off its target.
    const { aim, step } = kind === 'attack' && this.carriesStep(t) ? this.splitTarget(target) : { aim: target, step: '' };
    const ctx = { key, t, amount, target: aim, step, o, spd: this.speed(f), tc: aim ? o.constructs.find((c) => c.id === aim) : null };
    return PLANS[kind](this, f, ctx);
  }

  // Preview of a turn choice: { enabled, reason, warning, lines }
  preview(f, key, amount = 0, target = '') {
    const { enabled, reason, warning, lines } = this.plan(f, key, amount, target);
    return { enabled, reason, warning, lines };
  }

  madraFor(f, t, amount) {
    return Math.min(Math.max(t.minMadra || 1, Math.round(amount)), this.maxMadra(f, t));
  }

  reraiseDelay(f) { return R.TIMING.reraiseDelay * R.controlFactor(f.stats.control); }

  // A preview line for an attack: damage after the target's reduction, and the chance to hit.
  attackLines(f, prof, hits, tc = null, landAt = this.time) {
    const o = this.opponent(f);
    if (tc) {
      const dmg = this.constructDamage(prof);
      return `${hits > 1 ? hits + ' hits × ' : ''}${dmg} damage to ${tc.name} · ${pct(this.constructHitChance(f, prof, tc))} to hit`;
    }
    const res = this.hitResult(f, o, prof, { t: landAt });
    const soak = res.absorbed ? ` (barrier soaks ${fmt(res.absorbed)})` : '';
    const where = res.track === 'spirit' ? ' to spirit' : '';
    return `${hits > 1 ? hits + ' hits × ' : ''}${fmt(prof.damage)} damage (${res.dmg}${where} after reduction${soak}${this.isOpen(o, landAt) ? `, ×${R.SPENT.damage} because ${o.name} is ${this.openWhy(o)}` : ''}) · ${this.hitText(f, o, prof, landAt)}${res.after ? ` · then ${prof.burnWord || 'burns'} for ${res.after * hits} more ${R.BURN_DELAY} ticks later` : ''}`;
  }

  attackNotes(f, t, prof, madra, cost = madra) {
    const lines = [];
    if (prof.sharpness) lines.push(`Sharpness ${prof.sharpness}`);
    if (t.boostPerMadra) lines.push(`+${t.boostPerMadra} damage per Black Flame madra you spend while it winds up`);
    if (this.path(f).selfBurn) { const b = R.burn(cost); lines.push(`Burns you for ${fmt(b.health)} health and ${fmt(b.spirit)} spirit`); }
    return lines;
  }

  // " at Yerin's Star (5)" when a target is one of the opponent's constructs.
  aimedAt(f, target) {
    const o = this.opponent(f);
    const c = target ? o.constructs.find((x) => x.id === target) : null;
    return c ? ` at ${o.name}'s ${c.name}` : '';
  }

  launchReach(t) { return t.reach || A.LAUNCH_REACH; }

  // Madra Pulse: what it would cancel on f at a given strength (madra, less blocks). It cancels
  // wind-ups, stances and constructs (in range of the opponent) that cost at most half its strength.
  pulseTargets(f, strength, ranges) {
    const limit = strength / 2 + EPS;
    const out = [];
    for (const w of f.windups) {
      if (this.isPlainStrike(w)) continue;
      if (w.madra <= limit) out.push({ kind: 'windup', ref: w, name: `${w.label} (winding up)`, cost: w.madra });
    }
    for (const s of this.activeStances(f)) if (s.raiseCost <= limit) out.push({ kind: 'stance', ref: s, name: s.name, cost: s.raiseCost });
    for (const c of f.constructs) {
      const cost = c.kind === 'barrier' ? c.hp / 2 : c.madra;
      if (this.reaches({ ranges }, this.opponent(f), f, c) && cost <= limit) out.push({ kind: 'construct', ref: c, name: c.name, cost });
    }
    // Zones the pulsing fighter stands in.
    for (const z of this.zoneAt(f, this.opponent(f).seg)) if (z.madra <= limit) out.push({ kind: 'zone', ref: z, name: z.name, cost: z.madra });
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
  project(f, key, amount = 0, target = '') {
    const p = this.plan(f, key, amount, target);
    if (!p.enabled || p.free) return null;
    return this.projectPlan(f, p, this.carriesStep(this.tech(f, key)) ? this.splitTarget(target).aim : target);
  }

  projectPlan(f, p, target) {
    const o = this.opponent(f);
    const out = { deltas: [{}, {}], notes: ['', ''], queue: [], replacesTurn: f.index };
    const add = (who, k, v) => { out.deltas[who][k] = (out.deltas[who][k] || 0) + v; };
    if (p.cost != null) {
      add(f.index, 'madra', -p.cost);
      if (!this.isSpent(f) && f.madra - p.cost < this.spentBelow(f) - EPS) out.notes[f.index] = `leaves you spent: +${R.SPENT.toHit} to hit you, and hits do ×${R.SPENT.damage}`;
      if (this.path(f).selfBurn) { const b = R.burn(p.cost); add(f.index, 'health', -b.health); add(f.index, 'spirit', -b.spirit); }
    }
    // Queue item types: turn, attack, move, stance, construct, buildup (each gets its own marker shape).
    for (const q of p.queue) {
      out.queue.push(q === TURN
        ? { time: p.nextTurn, label: `${f.name}'s next turn`, who: f.index, kind: 'turn', type: 'turn', ghost: true }
        : { time: q.time, label: `${f.name}: ${q.label}`, who: f.index, kind: 'resolve', type: q.type, ghost: true });
    }
    if (p.path) out.path = p.path;
    // The expected damage of an attack on the opponent, if it lands.
    const landing = p.queue.find((q) => q.type === 'attack');
    const hit = (prof, hits) => {
      if (target) { out.notes[o.index] = 'aimed at a construct'; return; }
      const res = this.hitResult(f, o, prof, { t: landing ? landing.time : this.time });
      add(o.index, res.track, -res.dmg * hits);
      out.notes[o.index] = prof.area
        ? `${hits > 1 ? `${hits} hits, ` : ''}no roll`
        : `if ${hits > 1 ? `all ${hits} hit` : 'it hits'} (${pct(this.hitChance(f, o, prof, false, landing ? landing.time : this.time))}${hits > 1 ? ' each' : ''})`;
      if (res.after) out.notes[o.index] += `, then ${prof.burnWord || 'burns'} for ${res.after * hits}`;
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
    // zeroAt: the block that would soak everything that gets through, or null when the most
    // the defender can channel falls short of that.
    const block = (chance, total = 0) => {
      const need = Math.ceil(total / R.blockReduction(1) - EPS);
      return {
        chance, factor: 1, hits: a.hits, maxBase: this.maxMadra(def), delay: this.defenceTime(def, R.TIMING.blockDelay),
        soakPerMadra: R.blockReduction(1), zeroAt: need <= this.maxMadra(def) ? need : null,
      };
    };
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
    const bonus = this.dodgeBonus(def, a.profile);
    const dodgeChance = this.hitChance(att, def, a.profile, true);
    // Against an area, a dodge steps out of it from its edge; otherwise it cuts the damage.
    const step = a.profile.area && !pulse ? this.dodgeStep(def, a.profile) : null;
    const cut = step ? (step.escapes ? 1 : R.areaDodgeReduction(bonus)) : 0;
    return {
      take: { chance, damage: each[0] || 0, damageText: a.profile.hitDamages ? each.join(' + ') : `${each[0] || 0}` },
      dodge: {
        available: !pulse,
        chance: dodgeChance,
        chances: Array.from({ length: a.hits }, () => dodgeChance),
        bonuses: Array.from({ length: a.hits }, () => bonus),
        bonus,
        step: step && { escapes: step.escapes, to: step.to },
        reduction: cut,
        delay: this.defenceTime(def, R.physTime(R.TIMING.dodge, this.speed(def))),
      },
      block: block(chance, pulse ? a.profile.madra : each.reduce((s, d) => s + d, 0)),
      redirect: { available: canRedirect && def.madra >= redirectCost, shown: canRedirect, cost: redirectCost },
    };
  }

  blockAmount(ro, blockBase) {
    return Math.min(Math.max(0, Math.round(blockBase)), ro.block.maxBase);
  }

  // The result of a reaction choice: damage per hit, chance per hit, madra and time it costs.
  reactionOutcome(choice, blockBase = 0) {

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
    const escapes = dodging && ro.dodge.step && ro.dodge.step.escapes;
    // A step that gets you out of an area means the block isn't needed, so it isn't spent.
    const m = escapes ? 0 : (pulse || ro.construct ? choice === 'block' : blocking) ? this.blockAmount(ro, blockBase) : 0;
    const madraCost = m;
    const blockDelay = m > 0 ? ro.block.delay : 0;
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
      : this.hitResults(att, def, a.profile, a.hits, R.blockReduction(m), dodging && ro.dodge.step ? ro.dodge.reduction : 0);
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
      delay: this.defenceTime(def, (dodging ? R.physTime(R.TIMING.dodge, this.speed(def)) : 0) + (m > 0 ? R.TIMING.blockDelay : 0)),
      slips: dodging && this.slippery(a.profile),
      interrupts: each.some((r) => r.interrupts),
      breaksStances: each.some((r) => r.breaksStances),
      ...(def.windups.some((w) => w.steady) ? { broken: def.windups.filter((w) => each.some((r) => r.interrupts && this.brokenBy(def, r.pressure).includes(w))).map((w) => w.label) } : {}),
      ...(a.profile.burns ? { after: this.burnAfter(a.profile, each.reduce((s, r) => s + r.dmg, 0)) } : {}),
    };
  }

  // What a reaction would change for the defender.
  projectReaction(choice, blockBase = 0) {
    if (!this.prompt || this.prompt.kind !== 'reaction') return null;
    const a = this.prompt.attack;
    const def = this.fighters[this.prompt.fighter];
    const o = this.reactionOutcome(choice, blockBase);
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
    return out;
  }

  // ---------- acting ----------
  act(key, amount = 0, target = '') {
    const f = this.current();
    if (!f || this.prompt.kind !== 'turn') return;
    const o = this.opponent(f);
    const tk = this.tech(f, key) || {};
    const pointed = key === 'move' || tk.kind === 'launch' || (tk.area && (tk.aim === 'set' || tk.shape === 'line'));
    if (this.carriesStep(tk)) {
      const { aim, step } = this.splitTarget(target);
      target = `${tk.home || o.constructs.some((c) => c.id === aim) ? aim : ''}${step ? `>${step}` : ''}`;
    } else if (target && !pointed && !o.constructs.some((c) => c.id === target)) target = '';
    const p = this.plan(f, key, amount, target);
    if (!p.enabled) return;
    if (p.free) { p.apply(); return; } // still their turn

    const what = key === 'strike' ? 'strikes' : key === 'move' ? 'moves' : key === 'wait' ? 'cycles' : tk.label || tk.name || key;
    this.history.push({ key: `turn:${f.index}:${Math.round(f.nextTurn * 1000)}`, time: this.time, label: `${f.name}: ${what}`, who: f.index, kind: 'turn', type: 'turn' });
    if (!['strike', 'move', 'wait'].includes(key)) {
      const id = key.split(':')[0];
      if (!f.seen.includes(id)) {
        f.seen.push(id);
        const name = tk.card && tk.label ? `${tk.cardTitle || tk.name}: ${tk.label}` : tk.name;
        this.addLog(`${f.name} shows ${name} for the first time.`, 'first', f.index, { on: f.index, kind: 'reveal', text: name });
      }
    }
    if (p.cost != null) this.spend(f, p.cost, this.path(f).selfBurn, !tk.boostPerMadra);
    f.nextTurn = p.nextTurn;
    p.apply();
    this.prompt = null;
    this.advance();
  }

  // ---------- opportunity strikes ----------
  // When a fighter Moves out of a segment they share with the opponent, the opponent may strike
  // them as they go (a Launch is too fast to catch). The strike
  // lands at once, and pushes the striker's next turn back by the strike's time.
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
    this.endCycle(f, ' to strike');
    this.delayTurn(f, delay);
    this.addLog(`${f.name} strikes at ${mover.name} as they leave (next turn ${fmt(delay)} later).`, '', f.index);
    const profile = { ...this.attackProfile(f, 'strike'), target: '' };
    this.askReaction(mover, { attacker: f.index, profile, hits: this.hitsAgainst(f, mover, profile) });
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

  react(choice, blockBase = 0) {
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
    const step = dodging && ro.dodge.step ? this.dodgeStep(def, a.profile) : null;
    const m = blocking && !(step && step.escapes) ? this.blockAmount(ro, blockBase) : 0;
    const cost = m;
    const dr = R.blockReduction(m);
    const dodgeTime = dodging ? R.physTime(R.TIMING.dodge, this.speed(def)) : 0;
    const time = dodgeTime + (m > 0 ? R.TIMING.blockDelay : 0);
    // An interrupt frees a fighter's turn, but not from the time this defence takes.
    def.defending = this.defenceTime(def, time);
    def.dodging = time ? (def.defending * dodgeTime) / time : 0;
    // Defending breaks off cycling, but the attack still finds them open.
    if (choice !== 'take') this.endCycle(def, ' to defend', true);
    this.delayTurn(def, def.defending);
    def.pushed += def.defending;

    if (choice === 'redirect') {
      this.spend(def, ro.redirect.cost, false);
      const back = { ...a.profile, name: `${a.profile.name} (redirected)`, target: '', redirected: true };
      this.events.push({ id: this.nextId++, time: this.time + 1, type: 'resolve', actor: def.index, action: { kind: 'attack', profile: back } });
      this.addLog(`${def.name} catches ${att.name}'s ${a.profile.name} in the Mantle and throws it back (${ro.redirect.cost} madra, lands t=${fmt(this.time + 1)}).`, 'hit', def.index, { on: def.index, kind: 'miss', text: 'thrown back' });
    } else if (pulse) {
      if (m > 0) {
        this.addLog(`${def.name} braces against the pulse with ${fmt(cost)} madra (−${fmt(dr)} strength).`, '', def.index);
      } else this.addLog(`${def.name} lets the pulse come.`, 'dim', def.index);
    } else if (c) {
      if (m > 0) {
        this.addLog(`${def.name} reinforces ${c.name} with ${fmt(cost)} madra (soaks ${fmt(dr)}).`, '', def.index);
      } else this.addLog(`${def.name} leaves ${c.name} to take it.`, 'dim', def.index);
    } else {
      if (dodging) {
        if (step && step.escapes) {
          const going = !!def.moving;
          this.cancelMove(def);
          def.seg = step.to;
          this.addLog(`${def.name} steps out of it, into ${A.segName(step.to)}${going ? ', giving up the move' : ''}.`, '', def.index);
        } else if (step) {
          this.addLog(`${def.name} dodges, but can't get out of it: −${pct(ro.dodge.reduction)} damage.`, '', def.index);
        } else this.addLog(`${def.name} dodges (+${ro.dodge.bonus} Defense).`, '', def.index);
      }
      if (m > 0) {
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
    } else if (choice !== 'redirect') this.resolveAttack(att, def, a.profile, a.hits, dodging && !step, dr, step ? ro.dodge.reduction : 0);
    def.defending = 0;
    if (choice !== 'take') def.cycling = null;
    if (dodging) def.dodges = (def.dodges || 0) + 1;
    // The block is paid for once the attack is over, so emptying the pool on it can't make this
    // same attack worse.
    if (m > 0) this.spend(def, cost, false);
    this.advance();
  }

  // shot: what the attack takes to hit for range and cover (see shot).
  rollHit(att, defense, prof, shot) {
    const [d1, d2] = R.roll2d6(this.rng);
    const total = d1 + d2 + att.stats.precision + prof.toHit - shot.pen;
    const text = `2d6 ${d1}+${d2} +${att.stats.precision}${prof.toHit ? ` +${prof.toHit}` : ''}${shot.range ? ` −${shot.range} range` : ''}${shot.cover ? ` −${shot.cover} cover` : ''} = ${total} vs ${defense}`;
    return { hit: total >= defense, text };
  }

  // A dodge that makes a physical attack miss altogether costs only part of its time (SLIP).
  slippery(prof) { return prof.dtype === 'physical' && !prof.area; }

  // Ticks a Move takes a fighter right now.
  moveTime(f) { return R.physTime(R.TIMING.move, this.speed(f)) * (this.isSpent(f) ? R.SPENT.move : 1); }

  // cut: the fraction a dodge takes off an area attack it couldn't get out of.
  resolveAttack(att, def, prof, hits, dodging, block, cut = 0) {
    const perHit = this.hitProfiles(prof, hits);
    let blockLeft = block;
    let landed = 0;
    let done = 0;
    let track = 'health';
    for (let i = 0; i < hits; i++) {
      if (this.checkEnd()) return;
      const hp = perHit[i];
      const label = hits > 1 ? `${prof.name} (hit ${i + 1}/${hits})` : prof.name;
      let rollText = 'area attack, no roll';
      if (!prof.area) {
        const roll = this.rollHit(att, this.defense(att, def, dodging, this.time, prof), hp, this.shot(att, def, hp));
        rollText = roll.text;
        if (!roll.hit) {
          this.addLog(`${att.name}'s ${label} misses. ${rollText}`, 'miss', att.index, { on: def.index, kind: 'miss', text: dodging ? 'dodged' : 'miss' });
          continue;
        }
      }
      landed++;
      if (prof.effect === 'disrupt') {
        this.addLog(`${att.name}'s ${label} hits ${def.name}. ${rollText}`, 'hit', att.index, { on: def.index, kind: 'break', text: 'sealed' });
        this.disrupt(def, prof);
        continue;
      }
      const res = this.hitResult(att, def, hp, { blockLeft, cut });
      blockLeft -= res.blocked;
      const soaked = [res.absorbed ? `barrier soaks ${fmt(res.absorbed)}` : '', res.blocked ? `block soaks ${fmt(res.blocked)}` : ''].filter(Boolean);
      const soak = soaked.length ? ` (${soaked.join(', ')})` : '';
      this.addLog(`${att.name}'s ${label} hits ${def.name} for ${res.dmg}${res.track === 'spirit' ? ' spirit' : ''}${soak}. ${rollText}`, 'hit', att.index, this.hitFx(def, res));
      this.applyHit(def, res);
      done += res.dmg;
      track = res.track;
    }
    const after = this.burnAfter(prof, done);
    if (after) this.events.push({ id: this.nextId++, time: this.time + R.BURN_DELAY, type: 'resolve', actor: att.index, action: { kind: 'afterburn', name: prof.name, word: prof.burnWord || 'burns', dmg: after, track } });
    if (dodging && !landed && this.slippery(prof)) {
      const back = (1 - R.SLIP) * def.dodging;
      this.delayTurn(def, -back);
      def.pushed -= back;
      this.addLog(`${def.name} slips it: the dodge costs half its time.`, '', def.index);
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
    if (res.dmg > 0) this.endCycle(def, ' by the hit');
    if (res.interrupts) this.interrupt(def, this.brokenBy(def, res.pressure));
    if (res.breaksStances) this.breakStances(def);
  }

  breakStances(f, reason = 'is broken and drops') {
    for (const s of this.activeStances(f)) this.breakStance(f, s, reason);
  }

  breakStance(f, s, reason = 'is broken and drops') {
    // An improved stance can hold on for a while after it's broken; nothing breaks it twice.
    if (s.linger) {
      const st = f.stances[s.id];
      if (st.endsAt) return;
      st.endsAt = this.time + s.linger;
      this.events.push({ id: this.nextId++, time: st.endsAt, type: 'resolve', actor: f.index, action: { kind: 'stanceEnds', id: s.id, at: st.endsAt } });
      this.addLog(`${f.name}'s ${s.name} is broken, but holds for ${fmt(s.linger)} more ticks.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${s.name} is failing` });
      return;
    }
    this.dropStance(f, s.id);
    this.addLog(`${f.name}'s ${s.name} ${reason}.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${s.name} breaks` });
  }

  // However a stance comes down (dropped, broken, or out of madra), it can't be raised again
  // until the re-raise delay passes.
  dropStance(f, id) {
    delete f.stances[id];
    this.events = this.events.filter((e) => !(e.actor === f.index && e.action.kind === 'stanceEnds' && e.action.id === id));
    f.lockedUntil[id] = this.time + this.reraiseDelay(f);
  }

  // Disruption (Madra Pulse, Oathsign Seal): breaks wind-ups and stances, and constructs if it can.
  disrupt(f, prof) {
    this.interrupt(f);
    this.breakStances(f);
    if (prof.destroysConstructs) {
      const hit = f.constructs.filter((c) => this.reaches(prof, this.opponent(f), f, c));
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
      return `${(this.crownTech(f) || {}).beside ? 'When let go' : 'When dropped'}: ${res.dmg}${res.track === 'spirit' ? ' spirit' : ''} damage to ${o.name} · ${pct(this.hitChance(f, o, this.starProfile(f, a.madra)))} to hit${breaks([res])}`;
    }
    if (a.kind === 'stance') return `Raises ${this.tech(f, a.id).name}`;
    if (a.kind === 'stanceEnds') return `${f.name}'s ${this.tech(f, a.id).name} drops`;
    if (a.kind === 'afterburn') return `${a.dmg}${a.track === 'spirit' ? ' spirit' : ''} damage to ${o.name}, whatever they do`;
    if (a.kind === 'ring') { const t = this.tech(f, a.id); return `+${t.speedBonus} Speed and +${t.meleeBonus} melee damage for ${f.name}`; }
    if (a.kind === 'piece') return `Adds ${fmt(a.madra * 2 * ((this.tech(f, a.id) || {}).sizeMult || 1))} HP to ${f.name}'s barrier`;
    if (a.kind === 'move') return '';
    if (a.kind === 'zonePulse') {
      const zone = f.zones.find((z) => z.id === a.zone);
      if (!zone) return '';
      const inside = this.inArea(zone.shape, o.seg).inside;
      return inside ? `${this.hitResult(f, o, zone.pulse).dmg} damage to ${o.name} if they're still inside` : `${o.name} is outside it now`;
    }
    const prof = a.profile;
    if (!prof) return '';
    const area = prof.shape ? this.areaLands(f, prof, e.time) : null;
    const landsIn = area ? area.ok : prof.target || prof.overhead ? true : this.reaches(prof, f, o, null, e.time);
    const out = landsIn ? '' : area ? ` · when it lands: ${area.why}` : ' · out of reach when it lands, as things stand';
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
    const after = this.burnAfter(boosted, each.reduce((sum, r) => sum + r.dmg, 0));
    return `${dmg} to ${o.name} after reduction · ${roll}${breaks(each)}${after ? ` · then ${boosted.burnWord || 'burns'} for ${after} more` : ''}${out}`;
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
      return hit([this.hitResult(f, o, sp)], `${(this.crownTech(f) || {}).beside ? 'when let go' : 'when dropped'}, if it hits (${pct(this.hitChance(f, o, sp))})`);
    }
    if (a.kind === 'afterburn') { out.deltas[o.index][a.track] = -a.dmg; out.notes[o.index] = a.word === 'burns' ? 'burning on' : 'still bleeding'; return out; }
    if (a.kind === 'zonePulse') {
      const zone = f.zones.find((z) => z.id === a.zone);
      if (!zone || !this.inArea(zone.shape, o.seg).inside) return null;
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
    if (prof.shape) {
      const l = this.areaLands(f, boosted, e.time);
      if (!l.ok) { out.notes[o.index] = `misses as things stand: ${l.why}`; return out; }
      if (boosted.zone) {
        const pulses = Math.floor(boosted.zone.duration / boosted.zone.every + EPS) + 1;
        return hit([this.hitResult(f, o, { ...boosted, damage: (boosted.damage * R.ZONE_TOTAL) / pulses })], `per pulse while inside${boosted.zone.slow ? `, Speed −${pct(boosted.zone.slow)}` : ''}`);
      }
    } else if (!this.reaches(boosted, f, o, null, e.time)) {
      out.notes[o.index] = 'out of reach as things stand';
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
      const was = this.isSpent(f);
      f.madra = Math.min(f.stats.pool, f.madra + kept);
      this.tellSpent(f, was);
      // Madra that comes back was never spent, so it feeds nothing.
      if (!p.boostPerMadra) for (const w of f.windups) if (w !== p && w.boostPerMadra) w.boost = Math.max(0, w.boost - kept * w.boostPerMadra);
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
      // A step it carried that hasn't arrived is lost with it.
      const stepLost = p.step && f.moving && f.moving.step;
      if (stepLost) this.cancelMove(f);
      this.addLog(`${f.name}'s ${p.label} is interrupted${stepLost ? ', and the step with it' : ''}! ${lost}.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${p.label} broken`, evs: ids });
      cancelled = true;
    }
    f.windups = f.windups.filter((w) => !hit.includes(w) || this.isPlainStrike(w));
    if (cancelled) f.nextTurn = Math.min(f.nextTurn, this.time + R.TIMING.interruptStagger + (f.defending || 0));
  }

  // ---------- time ----------
  // Time moves on to t: upkeep is paid.
  advanceTo(t) {
    let remaining = t - this.time;
    const was = this.fighters.map((f) => this.isSpent(f));
    while (remaining > EPS) {
      const step = Math.min(0.25, remaining);
      for (const f of this.fighters) {
        for (const def of this.activeStances(f)) {
          const cost = this.upkeepRate(f, def) * step;
          if (f.madra + EPS < cost) {
            this.dropStance(f, def.id);
            this.addLog(`${f.name} runs out of madra; ${def.name} drops.`, 'warn', f.index);
          } else {
            this.drain(f, cost, this.path(f).selfBurn);
          }
        }
        f.madra = Math.min(f.stats.pool, f.madra + R.REGEN * f.stats.pool * step);
        if (f.cycling) {
          const got = this.drawn(f, Math.max(0, Math.min(step, this.time + step - f.cycling.from)));
          f.madra += got;
          this.aura[f.seg] -= got;
        }
      }
      this.time += step;
      remaining -= step;
    }
    this.time = t;
    this.fighters.forEach((f, i) => this.tellSpent(f, was[i]));
  }

  advance() {
    while (!this.prompt && !this.result) {
      const ev = this.events.reduce((m, e) => (!m || e.time < m.time ? e : m), null);
      const fNext = this.fighters.reduce((m, f) => (!m || f.nextTurn < m.nextTurn ? f : m), null);
      if (ev && ev.time <= fNext.nextTurn + EPS) {
        this.advanceTo(ev.time);
        if (this.checkEnd()) return;
        this.events = this.events.filter((e) => e !== ev);
        this.processEvent(ev);
      } else {
        this.advanceTo(fNext.nextTurn);
        if (this.checkEnd()) return;
        fNext.pushed = 0;
        fNext.cycling = null;
        fNext.dodges = 0;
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
    if (a.kind === 'move') {
      // Leaving a segment shared with the opponent (not by Launch) lets them strike as you go,
      // if they were already there when the Move began.
      const leaves = !a.via && a.shared && o.seg === f.seg;
      f.seg = a.to;
      f.moving = null;
      this.addLog(`${f.name} ${a.via ? 'lands' : 'arrives'} in ${A.segName(f.seg)}${A.isCover(this.arena, f.seg) ? ' (cover)' : ''}: ${this.rangeText()}.`, '', f.index);
      if (leaves) {
        this.prompt = { kind: 'opportunity', fighter: o.index, mover: f.index };
        this.decision++;
      }
      return;
    }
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
      const beside = (this.crownTech(f) || {}).beside;
      f.constructs.push({ id: `c${this.nextId++}`, kind: 'star', name: `${beside ? this.starName(f) : 'Star'} (${a.madra})`, hp, maxHp: hp, madra: a.madra, ...(beside ? { beside } : {}) });
      this.addLog(beside ? `${f.name}'s ${a.madra}-madra ${this.starName(f).toLowerCase()} hangs ready: ${this.stars(f).length} beside them.` : `${f.name}'s Crown gains a ${a.madra}-madra star: ${this.stars(f).length} overhead.`, '', f.index);
      return;
    }
    if (a.kind === 'ring') {
      const t = this.tech(f, a.id);
      f.constructs.push({ id: `c${this.nextId++}`, kind: 'ring', name: t.ringName, hp: t.fixedCost, maxHp: t.fixedCost, madra: t.fixedCost, speedBonus: t.speedBonus, meleeBonus: t.meleeBonus });
      const n = this.rings(f).length;
      this.addLog(`${f.name}'s ${t.ringName} forms: +${t.speedBonus} Speed, +${t.meleeBonus} melee damage (${n} ring${n > 1 ? 's' : ''}: Speed ${fmt(this.speed(f))}, strike ${fmt(this.attackProfile(f, 'strike').damage)}).`, '', f.index);
      return;
    }
    if (a.kind === 'afterburn') {
      o[a.track] -= a.dmg;
      this.addLog(`${f.name}'s ${a.name} ${a.word} on: ${a.dmg} more${a.track === 'spirit' ? ' spirit' : ''} to ${o.name}.`, 'hit', f.index, this.hitFx(o, { dmg: a.dmg, track: a.track }));
      this.checkEnd();
      return;
    }
    if (a.kind === 'stanceEnds') {
      this.dropStance(f, a.id);
      this.addLog(`${f.name}'s ${this.tech(f, a.id).name} drops.`, 'warn', f.index, { on: f.index, kind: 'break', text: `${this.tech(f, a.id).name} drops` });
      return;
    }
    if (a.kind === 'stance') {
      f.stances[a.id] = { raisedAt: this.time };
      this.addLog(`${f.name}'s ${this.tech(f, a.id).name} is up.`, '', f.index);
      return;
    }

    const profile0 = a.profile;
    if (profile0.shape) {
      this.landArea(f, o, profile0, boost);
      return;
    }
    if (!profile0.target && !profile0.overhead) {
      const d = this.gap();
      if (!R.inReach(this.specOf(profile0), d)) {
        this.addLog(`${f.name}'s ${profile0.name} lands short: ${o.name} is ${R.distText(d)} away.`, 'miss', f.index, { on: o.index, kind: 'miss', text: 'out of reach' });
        // A lunge that falls short still carries the attacker one segment after its target.
        if (this.specOf(profile0).lunge) {
          this.cancelMove(f);
          f.seg += Math.sign(o.seg - f.seg);
          this.addLog(`${f.name} follows through, into ${A.segName(f.seg)}: ${this.rangeText()}.`, 'dim', f.index);
        }
        return;
      }
      this.stepIn(f, o, profile0);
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
      this.disrupt(o, profile0);
      return;
    }

    // Aimed at a construct: rolls against Defense 10. The owner may reinforce it (a block).
    if (profile0.target) {
      const c = o.constructs.find((x) => x.id === profile0.target);
      if (!c) {
        this.addLog(`${f.name}'s ${profile0.name} lands where its target used to be.`, 'miss', f.index);
        return;
      }
      if (!this.reaches(profile0, f, o, c)) {
        this.addLog(`${f.name}'s ${profile0.name} can't reach ${o.name}'s ${c.name}.`, 'miss', f.index);
        return;
      }
      this.stepIn(f, o, profile0);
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

  // A strike (or any Close-only physical blow) from the next segment carries the attacker into
  // the target's segment as it lands.
  stepIn(f, o, prof) {
    if (!this.specOf(prof).lunge || A.dist(f.seg, o.seg) !== 1) return; // farther off, the blow goes without them
    this.cancelMove(f);
    f.seg = o.seg;
    this.addLog(`${f.name} steps in, into ${A.segName(f.seg)}.`, 'dim', f.index);
  }

  // The defender gets to choose how to react to an attack that is landing.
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
    const profile = this.boosted(f, { ...profile0, landed: l.shape }, boost);
    if (profile.zone) {
      this.formZone(f, o, profile, l.shape);
      return;
    }
    const where = ` on ${this.shapeText(l.shape)}`;
    if (!l.ok) {
      this.addLog(`${f.name}'s ${profile.name} lands${where}, but ${l.why}.`, 'miss', f.index, { on: o.index, kind: 'miss', text: 'out of it' });
      this.areaConstructHits(f, o, profile, 1);
      this.checkEnd();
      return;
    }
    this.askReaction(o, { attacker: f.index, profile, hits: this.hitsAgainst(f, o, profile) });
  }

  resolveConstructAttack(att, owner, prof, c, block) {
    const roll = this.rollHit(att, CONSTRUCT_DEFENSE, prof, this.shot(att, owner, prof, c));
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
    const label = k === 'move' ? (e.action.via ? 'lands' : 'arrives')
      : k === 'stance' ? `${(this.tech(f, e.action.id) || {}).name} is up`
      : k === 'piece' ? `barrier piece ${e.action.n}/${e.action.of} forms`
      : k === 'forged' ? `${this.starName(f)} (${e.action.madra}) forms`
      : k === 'afterburn' ? `${e.action.name} ${e.action.word} on (${e.action.dmg})`
      : k === 'stanceEnds' ? `${(this.tech(f, e.action.id) || {}).name} drops`
      : k === 'ring' ? `${(this.tech(f, e.action.id) || {}).ringName} forms`
      : k === 'zonePulse' ? `${(f.zones.find((z) => z.id === e.action.zone) || {}).name || 'zone'} pulses${e.action.last ? ' and fades' : ''}`
      : `${e.action.profile.name} ${e.action.profile.zone ? 'forms' : 'lands'}`;
    const type = k === 'move' ? 'move' : k === 'stance' || k === 'stanceEnds' ? 'stance' : k === 'piece' || k === 'forged' || k === 'ring' ? 'construct' : 'attack';
    return { key: `ev:${e.id}`, time: e.time, label: `${f.name}: ${label}`, detail: this.describeEvent(e), who: e.actor, kind: 'resolve', type };
  }

  upcoming() {
    const items = [];
    for (const f of this.fighters) {
      const acting = this.prompt && this.prompt.fighter === f.index && this.prompt.kind === 'turn';
      const time = f.nextTurn;
      // Keys stay the same while an item is waiting, so the timeline can animate it between updates.
      items.push({ key: `turn:${f.index}:${Math.round(time * 1000)}`, time, label: acting ? `${f.name} acts now` : `${f.name}'s next turn`, who: f.index, kind: 'turn', type: 'turn' });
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
