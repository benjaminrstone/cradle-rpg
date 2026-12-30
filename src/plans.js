// Turn plans, one per kind of action (see Game.plan in engine.js).
import * as R from './rules.js';
import * as A from './arena.js';
import { fmt, pct } from './format.js';

const EPS = 1e-9;
const { STAR } = R;
// Each takes the game, the acting fighter and { key, t, amount, target, o, spd, tc } (t: the
// technique, o: the opponent, tc: the construct aimed at, if any).
export const TURN = { turn: true }; // a plan's queue entry for the fighter's next turn
const notEnough = { enabled: false, reason: 'Not enough madra', lines: [] };

export const PLANS = {
  // A strike reaches the fighter's own segment or the next; from the next, it carries them in.
  strike(g, f, { target, spd, tc }) {
    const prof = { ...g.attackProfile(f, 'strike'), target };
    const w = R.physTime(R.TIMING.strikeWindup, spd);
    const gate = g.rangeGate(f, prof, g.time + w, tc);
    const lines = [`Wind-up ${fmt(w)} · next turn in ${fmt(w)}`, g.attackLines(f, prof, prof.hits, tc, g.time + w)];
    if (gate.note) lines.push(gate.note);
    return {
      enabled: true, reason: '', warning: gate.warning, lines,
      nextTurn: g.time + w,
      queue: [{ time: g.time + w, label: `${prof.name} lands`, type: 'attack' }, TURN],
      project: (p) => p.hit(prof, prof.hits),
      apply: () => {
        g.startWindup(f, w, { kind: 'attack', profile: prof }, 0);
        g.addLog(`${f.name} winds up a strike${g.aimedAt(f, target)}.`, '', f.index);
      },
    };
  },

  // One segment along the strip. You are in the new segment when the Move finishes.
  move(g, f, { target, o }) {
    const w = g.moveTime(f);
    const head = `One segment · takes ${fmt(w)}${g.isSpent(f) ? ' (slower while spent)' : ' at your Speed'} · next turn then`;
    const plan = g.planMove(f, target);
    if (plan.error) return { enabled: false, reason: plan.error, lines: [head] };
    const land = g.time + w;
    const gap = A.dist(plan.dest, g.pos(o, land));
    return {
      enabled: true, reason: '',
      lines: [
        `To ${A.segName(plan.dest)}${A.isCover(g.arena, plan.dest) ? ' (cover)' : ''} · arrives t=${fmt(land)} · next turn then`,
        `Then: ${g.rangeText(gap)}${o.moving ? ', counting their move' : ''}`,
        ...(plan.leaves ? [`Leaving the segment you share: ${o.name} may strike you as you go, if they're still there`] : []),
      ],
      nextTurn: land,
      queue: [{ time: land, label: 'arrives', type: 'move' }, TURN],
      path: { who: f.index, from: plan.from, to: plan.dest },
      apply: () => {
        g.startMove(f, plan, w);
        g.addLog(`${f.name} moves to ${A.segName(plan.dest)} (arrives t=${fmt(land)}).`, '', f.index);
      },
    };
  },

  wait(g, f, { amount }) {
    const t = R.waitTime(amount);
    const gain = g.cycleGain(f, t);
    const left = g.aura[f.seg];
    return {
      enabled: true, reason: '',
      lines: [
        `${gain > 0.05 ? `Draws ${fmt(gain)} madra` : f.madra >= f.stats.pool ? 'Your pool is full, so it only passes time' : left < 0.05 ? 'No aura left in this segment, so it only passes time' : 'The first tick only settles your breath, so this draws nothing'} · next turn in ${fmt(t)}`,
        `Aura here: ${fmt(left)}${gain > 0.05 ? ` → ${fmt(left - gain)}` : ''}`,
        ...(gain > 0.05 ? [`You're open while you cycle: +${R.SPENT.toHit} to hit you, hits do ×${R.SPENT.damage}, and being hurt or defending breaks it off`] : []),
      ],
      nextTurn: g.time + t,
      queue: [TURN],
      project: (p) => { if (gain > 0.05) { p.add(f.index, 'madra', gain); p.out.notes[f.index] = `if nothing breaks it off · +${R.SPENT.toHit} to hit you, hits do ×${R.SPENT.damage}`; } },
      apply: () => {
        f.cycling = gain > 0.05 ? { from: g.time + R.CYCLE.settle } : null;
        g.addLog(f.cycling ? `${f.name} cycles for ${fmt(t)} ticks in ${A.segName(f.seg)} (${fmt(gain)} madra if nothing breaks it off).` : `${f.name} waits ${fmt(t)} ticks.`, 'dim', f.index);
      },
    };
  },

  drop(g, f, { key }) {
    const def = g.tech(f, key.slice(5));
    return {
      enabled: true, reason: '', free: true,
      lines: [`Free. Can be raised again after ${fmt(g.reraiseDelay(f))} ticks${def.buildUp ? '; build-up is lost' : ''}`],
      apply: () => {
        g.dropStance(f, def.id);
        g.addLog(`${f.name} drops ${def.name}.`, '', f.index);
      },
    };
  },

  stance(g, f, { t }) {
    const locked = f.lockedUntil[t.id] && f.lockedUntil[t.id] > g.time + EPS;
    const w = g.twind(t, R.TIMING.stanceWindup, f.stats.control);
    const enough = f.madra >= t.raiseCost;
    return {
      enabled: !locked && enough,
      reason: locked ? `Can be raised again at t=${fmt(f.lockedUntil[t.id])}` : !enough ? 'Not enough madra' : '',
      lines: [
        `Costs ${t.raiseCost} madra · wind-up ${fmt(w)} · next turn in ${fmt(w)}`,
        `Upkeep ${fmt(t.upkeep * R.controlFactor(f.stats.control))} madra per tick${t.buildUp ? ', rising with build-up' : ''}`,
      ],
      cost: t.raiseCost,
      nextTurn: g.time + w,
      queue: [{ time: g.time + w, label: `${t.name} is up`, type: 'stance' }, TURN],
      apply: () => {
        g.startWindup(f, w, { kind: 'stance', id: t.id }, t.raiseCost);
        g.addLog(`${f.name} begins raising ${t.name} (${t.raiseCost} madra).`, '', f.index);
      },
    };
  },

  // A fast jump of up to two segments. Too fast to strike at as it leaves.
  launch(g, f, { t, target, o }) {
    const reach = g.launchReach(t);
    const plan = g.planMove(f, target, reach, true);
    const enough = f.madra >= t.fixedCost;
    const head = `Costs ${t.fixedCost} madra · flies up to ${reach} segments in ${fmt(t.travel)} ticks`;
    if (plan.error) return { enabled: false, reason: plan.error, lines: [head] };
    const land = g.time + t.travel;
    const gap = A.dist(plan.dest, g.pos(o, land));
    return {
      enabled: enough, reason: enough ? '' : 'Not enough madra',
      lines: [head,
        `To ${A.segName(plan.dest)}${A.isCover(g.arena, plan.dest) ? ' (cover)' : ''} · lands t=${fmt(land)} · next turn in ${fmt(t.travel + t.recovery)}`,
        `Then: ${g.rangeText(gap)}${o.moving ? ', counting their move' : ''}`],
      cost: t.fixedCost,
      nextTurn: g.time + t.travel + t.recovery,
      queue: [{ time: land, label: 'lands', type: 'move' }, TURN],
      path: { who: f.index, from: plan.from, to: plan.dest },
      apply: () => {
        g.startMove(f, plan, t.travel, t.name);
        g.addLog(`${f.name} uses ${t.name} to fly to ${A.segName(plan.dest)} (lands t=${fmt(land)}).`, '', f.index);
      },
    };
  },

  // Dropping Crown stars: biggest first, as one attack with a hit per star.
  command(g, f, { amount, o }) {
    const stars = g.stars(f).sort((a, b) => g.starPower(b) - g.starPower(a));
    const beside = (g.crownTech(f) || {}).beside;
    const what = beside ? 'orb' : 'star';
    if (!stars.length) return { enabled: false, reason: beside ? 'No orb ready' : 'No stars forged', lines: [] };
    const n = Math.min(Math.max(1, Math.round(amount) || stars.length), stars.length);
    const chosen = stars.slice(0, n);
    const after = chosen.map((c) => g.hitResult(f, o, g.starProfile(f, g.starPower(c))).dmg);
    const chance = g.hitChance(f, o, g.starProfile(f, g.starPower(chosen[0])));
    const land = g.time + STAR.dropTime;
    return {
      enabled: true, reason: '',
      lines: [
        `${beside ? 'Lets go of' : 'Drops'} ${n} of ${stars.length} ${what}(s), biggest first · they land t=${fmt(land)} · next turn then`,
        `${chosen.map((c) => g.starPower(c)).join(' + ')} madra: ${after.join(' + ')}${beside ? '' : ' spirit'} damage after reduction · ${pct(chance)} to hit each`,
      ],
      nextTurn: land,
      queue: [{ time: land, label: `${n} ${what}(s) land`, type: 'attack' }, TURN],
      project: (p) => {
        for (const d of after) p.add(o.index, beside ? 'health' : 'spirit', -d);
        p.out.notes[o.index] = `if every ${what} hits${beside ? ` (${pct(chance)}${n > 1 ? ' each' : ''})` : ''}`;
      },
      apply: () => {
        f.constructs = f.constructs.filter((c) => !chosen.includes(c));
        const profile = { ...g.starsProfile(f, chosen.map((c) => g.starPower(c))), target: '' };
        g.events.push({ id: g.nextId++, time: land, type: 'resolve', actor: f.index, action: { kind: 'attack', profile } });
        g.addLog(`${f.name} ${beside ? `lets ${n} orb${n > 1 ? 's' : ''} go` : `drops ${n} star${n > 1 ? 's' : ''} from the Crown`} (${chosen.map((c) => g.starPower(c)).join(', ')} madra; landing t=${fmt(land)}).`, '', f.index);
      },
    };
  },

  pulse(g, f, { t, amount, o }) {
    if (g.maxMadra(f, t) < t.minMadra) return notEnough;
    const madra = g.madraFor(f, t, amount);
    const w = g.scaledWindup(f, t, madra);
    const gate = g.rangeGate(f, { ...t, area: true }, g.time + w);
    const targets = g.pulseTargets(o, madra, t.ranges);
    const lines = [
      `Wind-up ${fmt(w)} (lands t=${fmt(g.time + w)}) · next turn in ${fmt(w)}`,
      `Cancels ${o.name}'s wind-ups, stances, constructs and zones (ones you stand in) costing up to ${fmt(madra / 2)} · no roll`,
      targets.length ? `Right now: ${targets.map((x) => `${x.name} (${fmt(x.cost)})`).join(', ')}` : `Nothing of ${o.name}'s is that cheap right now`,
      `${o.name} can block it: each madra takes ${R.BLOCK_SOAK} off its strength`,
    ];
    if (gate.note) lines.push(gate.note);
    return {
      enabled: true, reason: '', warning: gate.warning, lines,
      cost: madra,
      nextTurn: g.time + w,
      queue: [{ time: g.time + w, label: `${t.name} lands`, type: 'attack' }, TURN],
      project: (p) => {
        p.out.notes[o.index] = targets.length ? `unless blocked: ${targets.map((x) => x.name).join(', ')} break` : 'nothing cheap enough to break';
      },
      apply: () => {
        g.startWindup(f, w, { kind: 'pulse', id: t.id, profile: g.pulseProfile(f, t, madra) }, madra);
        g.addLog(`${f.name} winds up ${t.name} with ${madra} madra (lands t=${fmt(g.time + w)}).`, '', f.index);
      },
    };
  },

  disrupt(g, f, { t, o }) {
    const enough = f.madra >= t.fixedCost;
    const w = g.twind(t, t.windup, f.stats.control);
    const bands = R.reachText(g.specOf(t));
    const gate = g.rangeGate(f, t, g.time + w);
    const prof = g.disruptProfile(f, t);
    const lines = [`Costs ${t.fixedCost} madra · wind-up ${fmt(w)} (lands t=${fmt(g.time + w)}) · next turn in ${fmt(w)}`];
    lines.push(t.area
      ? `Breaks ${o.name}'s wind-ups, stances${t.destroysConstructs ? ' and constructs' : ''} within ${bands} · no roll`
      : `If it hits, breaks ${o.name}'s wind-ups and stances · ${g.hitText(f, o, prof, g.time + w)}`);
    if (gate.note) lines.push(gate.note);
    return {
      enabled: enough, reason: enough ? '' : 'Not enough madra', warning: gate.warning, lines,
      cost: t.fixedCost,
      nextTurn: g.time + w,
      queue: [{ time: g.time + w, label: `${t.name} lands`, type: 'attack' }, TURN],
      project: (p) => { p.out.notes[o.index] = t.area ? 'wind-ups, stances and constructs break' : 'if it hits: wind-ups and stances break'; },
      apply: () => {
        g.startWindup(f, w, { kind: 'disrupt', id: t.id, profile: prof }, t.fixedCost);
        g.addLog(`${f.name} winds up ${t.name} (lands t=${fmt(g.time + w)}).`, '', f.index);
      },
    };
  },

  // A ring construct Forged on yourself (Oathsign: Accelerate).
  ring(g, f, { t }) {
    const enough = f.madra >= t.fixedCost;
    const w = g.twind(t, t.windup, f.stats.control);
    const n = g.rings(f).length;
    const strike = g.attackProfile(f, 'strike').damage;
    return {
      enabled: enough, reason: enough ? '' : 'Not enough madra',
      lines: [
        `Costs ${t.fixedCost} madra · ring forms at t=${fmt(g.time + w)} · next turn then`,
        `Speed ${fmt(g.speed(f))} → ${fmt(g.speed(f, t.speedBonus))}, melee damage +${t.meleeBonus} (strike ${fmt(strike)} → ${fmt(strike + t.meleeBonus)})${n ? ` · ${n + 1} rings` : ''}`,
        `Ring HP ${t.fixedCost}, on you: it can be targeted, and area attacks hit it`,
      ],
      cost: t.fixedCost,
      nextTurn: g.time + w,
      queue: [{ time: g.time + w, label: `${t.ringName} forms`, type: 'construct' }, TURN],
      project: (p) => { p.out.notes[f.index] = `+${t.speedBonus} Speed and +${t.meleeBonus} melee damage once it forms`; },
      apply: () => {
        g.startWindup(f, w, { kind: 'ring', id: t.id }, t.fixedCost, { label: t.ringName });
        g.addLog(`${f.name} begins Forging an ${t.ringName} (${t.fixedCost} madra; forms t=${fmt(g.time + w)}).`, '', f.index);
      },
    };
  },

  // Forging one Crown star: it forms over its wind-up while you keep acting.
  forge(g, f, ctx) {
    const s = scaled(g, f, ctx);
    if (!s) return notEnough;
    const { t, o } = ctx;
    const { madra, w } = s;
    const sp = g.starProfile(f, madra);
    return {
      enabled: true, reason: '',
      lines: [
        `${t.beside ? 'It' : 'Star'} forms at t=${fmt(g.time + w)} (${fmt(w)} ticks) · next turn in ${fmt(R.TIMING.actWhileBuilding)} (keep acting while it forms)`,
        t.beside
          ? `When you let it go: ${fmt(sp.damage)} damage (${g.hitResult(f, o, sp).dmg} after ${o.name}'s reduction), landing 0.5 ticks later · ${fmt(Math.round(madra * (t.sizeMult || 1)))} HP until then: they can smash it`
          : `When dropped: ${fmt(sp.damage)} spiritual (${g.hitResult(f, o, sp).dmg} after ${o.name}'s reduction) · star HP ${fmt(madra * (t.sizeMult || 1))}, high overhead`,
      ],
      cost: s.cost,
      nextTurn: g.time + R.TIMING.actWhileBuilding,
      queue: [TURN, { time: g.time + w, label: `${t.beside ? 'orb' : 'star'} (${madra}) forms`, type: 'construct' }],
      apply: () => {
        g.startWindup(f, w, { kind: 'forged', id: t.id, madra }, s.cost, { label: `${g.starName(f)} (${madra})`, ...(t.steady ? { steady: t.steady } : {}) });
        g.addLog(`${f.name} begins ${t.beside ? `shaping a ${madra}-madra orb` : `Forging a ${madra}-madra star`} (forms t=${fmt(g.time + w)}).`, '', f.index);
      },
    };
  },

  // A Forged barrier: it builds piece by piece while you keep acting.
  construct(g, f, ctx) {
    const s = scaled(g, f, ctx);
    if (!s) return notEnough;
    const { t } = ctx;
    const { madra, w } = s;
    const pieces = g.forgePieces(t, madra);
    const barrier = g.barrier(f);
    return {
      enabled: true, reason: '',
      lines: [
        `Builds over ${fmt(w)} ticks, one piece every ${fmt(w / pieces.length)} · next turn in ${fmt(R.TIMING.actWhileBuilding)} (Forger: act while it builds)`,
        `Barrier HP +${fmt(madra * 2 * (t.sizeMult || 1))}${barrier ? ` (now ${fmt(barrier.hp)})` : ''}, filling in as it builds`,
      ],
      cost: s.cost,
      nextTurn: g.time + R.TIMING.actWhileBuilding,
      queue: [TURN, ...pieces.map((pc, i) => ({ time: g.time + w * ((i + 1) / pieces.length), label: `barrier piece ${i + 1}/${pieces.length} forms`, type: 'construct' }))],
      apply: () => {
        g.startForge(f, t, w, madra);
        g.addLog(`${f.name} begins Forging ${t.name} with ${madra} madra (complete at t=${fmt(g.time + w)}).`, '', f.index);
      },
    };
  },

  // A Striker technique can carry a step (ctx.step: which way). The fighter is in the new
  // segment once the step's time is up, and the technique lands that much later, from there.
  attack(g, f, ctx) {
    // A use that lets a stance go needs it up.
    if (ctx.t.needs && !f.stances[ctx.t.needs]) return { enabled: false, reason: `Needs ${g.tech(f, ctx.t.needs).name} up`, lines: [] };
    if (!ctx.step) return attackPlan(g, f, ctx, null);
    // Set on a segment, an area stays where it was put, so there is nothing for the step to carry.
    const step = ctx.t.home && ctx.target ? { error: 'Only around you can it carry a step' } : g.planStep(f, ctx.t, ctx.step);
    if (step.error) {
      const s = scaled(g, f, ctx);
      return s ? { enabled: false, reason: step.error, lines: [s.timing] } : notEnough;
    }
    // Everything about where it lands is worked out with the step already under way.
    const plan = g.during(f, step.moving, () => attackPlan(g, f, ctx, step));
    const project = plan.project;
    if (project) plan.project = (p) => g.during(f, step.moving, () => project(p));
    return plan;
  },
};

function attackPlan(g, f, ctx, step) {
  const s = scaled(g, f, ctx, step ? step.time : 0);
  if (!s) return notEnough;
  const { key, t, target, o, tc } = ctx;
  const { madra, w, cost, timing } = s;
  const land = g.time + w;
  const prof = { ...g.attackProfile(f, key, madra), target };
  const nextTurn = g.time + (t.ruler ? R.TIMING.actWhileBuilding : w);
  const queue = [...(step ? [{ time: g.time + step.time, label: 'steps', type: 'move' }] : []), TURN, { time: land, label: `${t.name} lands`, type: 'attack' }];
  const notes = g.attackNotes(f, t, prof, madra, cost);
  if (t.needs) notes.push(`${g.tech(f, t.needs).name} drops as you start${t.perBuildUp ? ` · +${fmt(t.perBuildUp * g.heldBuildUp(f, t))} damage from its build-up` : ''}`);
  const stepLines = !step ? [] : [
    `Step to ${A.segName(step.dest)}${A.isCover(g.arena, step.dest) ? ' (cover)' : ''} first: there at t=${fmt(g.time + step.time)}, and it lands from there`,
    ...(step.leaves ? [`Leaving the segment you share: ${o.name} may strike you as you go, if they're still there`] : []),
  ];
  const path = step ? { path: { who: f.index, from: step.from, to: step.dest } } : {};
  const start = (aimedText) => {
    // The step first, so that it arrives before the technique if both come at once.
    if (step) g.startMove(f, step, step.time);
    g.startWindup(f, w, { kind: 'attack', profile: prof }, cost, { boostPerMadra: t.boostPerMadra || 0, step: !!step, ...(t.steady ? { steady: t.steady } : {}) });
    g.addLog(`${f.name} winds up ${t.name} with ${madra} madra${aimedText}${step ? `, stepping to ${A.segName(step.dest)} (there t=${fmt(g.time + step.time)})` : ''} (lands t=${fmt(land)}).`, '', f.index);
    if (t.needs) { g.dropStance(f, t.needs); g.addLog(`${f.name} lets ${g.tech(f, t.needs).name} go.`, 'dim', f.index); }
  };
  if (prof.area) {
    const err = g.aimArea(f, prof, target);
    if (err) return { enabled: false, reason: err, lines: [timing, prof.shape === 'line' ? `A beam ${prof.length} segment${prof.length === 1 ? '' : 's'} past yours; pick its direction on the strip` : `${prof.spread ? `Its centre segment and ${prof.spread} each side` : 'One segment'}; pick its centre on the strip`] };
    const gate = g.areaGate(f, prof, land);
    const z = prof.zone;
    const pulses = z ? Math.floor(z.duration / z.every + 1e-9) + 1 : 0;
    const pulseProf = z ? { ...prof, damage: (prof.damage * R.ZONE_TOTAL) / pulses } : null;
    const lines = [timing, ...stepLines, g.areaLine(f, prof, step ? land : g.time), z
      ? `Stays ${fmt(z.duration)} ticks, pulsing ${pulses} times${pulseProf.damage > 0.05 ? `: ${fmt(pulseProf.damage)} damage each (${g.hitResult(f, o, pulseProf).dmg} after ${o.name}'s reduction)` : ''}${z.slow ? ` · Speed −${pct(z.slow)} inside` : ''}`
      : g.attackLines(f, prof, g.hitsAgainst(f, o, prof))];
    if (gate.note) lines.push(gate.note);
    return {
      enabled: true, reason: '', warning: gate.warning, lines: [...lines, ...notes],
      cost, nextTurn, queue, ...path,
      project: (p) => {
        const l = g.areaLands(f, prof, land);
        p.out.area = { who: f.index, shape: l.shape, zone: !!z };
        if (l.ok && z) {
          if (pulseProf.damage > 0.05) p.add(o.index, g.hitResult(f, o, pulseProf).track, -g.hitResult(f, o, pulseProf).dmg);
          p.out.notes[o.index] = `per pulse while inside${z.slow ? `, Speed −${pct(z.slow)}` : ''}`;
        } else if (l.ok) {
          const hits = g.hitsAgainst(f, o, prof);
          const res = g.hitResult(f, o, prof);
          p.add(o.index, res.track, -res.dmg * hits);
          p.out.notes[o.index] = `${hits > 1 ? `${hits} hits, ` : ''}no roll`;
        } else p.out.notes[o.index] = `missed: ${l.why}`;
      },
      apply: () => {
        start(`: ${g.shapeText(g.areaShape(f, prof, step ? land : g.time))}${prof.aim === 'self' ? ' as things stand' : ''}`);
      },
    };
  }
  const gate = g.rangeGate(f, prof, land, tc);
  const lines = [timing, ...stepLines, g.attackLines(f, prof, tc ? 1 : g.hitsAgainst(f, o, prof), tc, land)];
  if (gate.note) lines.push(gate.note);
  return {
    enabled: true, reason: '', warning: gate.warning, lines: [...lines, ...notes],
    cost, nextTurn, queue, ...path,
    project: (p) => p.hit(prof, g.hitsAgainst(f, o, prof)),
    apply: () => start(g.aimedAt(f, target)),
  };
}

// extra: time a step adds to the wind-up.
function scaled(g, f, { t, amount }, extra = 0) {
  if (g.maxMadra(f, t) < (t.minMadra || 1)) return null;
  const madra = g.madraFor(f, t, amount);
  const w = g.scaledWindup(f, t, madra) + extra;
  const next = t.ruler ? R.TIMING.actWhileBuilding : w;
  const cost = madra * (t.costMult || 1) * (t.thrift || 1);
  const timing = `${t.costMult || t.thrift ? `Costs ${fmt(cost)} madra · ` : ''}Wind-up ${fmt(w)}${extra ? `, ${fmt(extra)} of it the step` : ''} (lands t=${fmt(g.time + w)}) · next turn in ${fmt(next)}${t.ruler ? ' (Ruler: act while it builds)' : ''}`;
  return { madra, w, cost, timing };
}
