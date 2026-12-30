// Improving techniques, an upgrade at a time. One upgrade changes one technique on one dimension.
//
//   UPGRADES[technique id]        the upgrades that technique can take, each with its own size
//   STAGES                     how many upgrades a technique can hold at each stage
//   improve(def, taken, stage) a fighter with those upgrades in their techniques
//   whyNotUpgrade(...)            why an upgrade can't be taken now, or ''
//
// `taken` is { technique id: { upgrade: how many } }. A fighter carries it as `improved`, so a saved
// fight can be rebuilt with the current sizes. The sizes come from thousands of fights between
// computer players (tools/price_upgrades.mjs): each upgrade should win about 3 more fights in 100.
import { PATHS } from './data.js';
import { fmt, pct } from './format.js';

export const STAGES = {
  lowgold: { label: 'Lowgold', slots: 2, uses: 0 },
  highgold: { label: 'Highgold', slots: 4, uses: 1 },
  truegold: { label: 'Truegold', slots: 6, uses: 2 },
};
// Power, speed, cost and accuracy sharpen a technique. The rest change how it's used.
export const KINDS = {
  use: { label: 'New use' },
  reach: { label: 'Reach' }, wide: { label: 'Width' }, steady: { label: 'Steadiness' }, lasting: { label: 'Lasting' },
  power: { label: 'Power', sharpens: true }, quick: { label: 'Speed', sharpens: true },
  cheap: { label: 'Cost', sharpens: true }, sure: { label: 'Accuracy', sharpens: true },
};

const r2 = (x) => Math.round(x * 100) / 100;
const pathOf = (id) => Object.values(PATHS).find((p) => p.techniques.some((t) => t.id === id));
const bigger = (x) => (Math.abs(x - 1) < 0.01 ? 'twice as big' : Math.abs(x - 2) < 0.01 ? 'three times as big' : `${pct(x)} bigger`);

// What x (an upgrade's size times how many were taken) does to a technique: { set, text }.
const DO = {
  power: (t, x) => {
    if (t.kind === 'attack') return { set: { effBonus: (t.effBonus || 0) + x }, text: `+${fmt(15 * x * (pathOf(t.id)?.efficiencyMult || 1) * (t.effMult || 1) * (t.area ? 0.75 : 1))} damage at 15 madra` };
    if (t.buildUp) { const every = r2(t.buildUp.every / (1 + x)); return { set: { buildUp: { ...t.buildUp, every } }, text: `builds up every ${fmt(every)} ticks, not ${t.buildUp.every}` }; }
    return { set: { physBonus: (t.physBonus || 0) + x }, text: `+${fmt(x)} damage on each strike` };
  },
  quick: (t, x) => ({ set: { windupMult: (t.windupMult || 1) * (1 - x) }, text: `${t.kind === 'stance' ? 'comes up' : 'winds up'} ${pct(x)} faster` }),
  cheap: (t, x) => (t.kind === 'stance'
    ? { set: { raiseCost: r2(t.raiseCost * (1 - x)), upkeep: r2(t.upkeep * (1 - x)) }, text: `${pct(x)} less madra to raise and hold` }
    : { set: { thrift: 1 - x }, text: `costs ${pct(x)} less madra` }),
  sure: (t, x) => ({ set: { tracks: x }, text: `dodging it helps them ${x} less` }),
  reach: (t, x) => {
    if (t.kind === 'stance') return { set: { strikeFar: x }, text: `your strikes reach ${1 + x} segments away` };
    if (t.area) return { set: { aim: 'set', home: true, reachSpec: { min: 0, max: x, best: x, lunge: false } }, text: `you can centre it up to ${x} segment${x > 1 ? 's' : ''} away` };
    return { set: { bestRange: 2 }, text: 'full accuracy out to 5 segments, not 2' };
  },
  // from: the least madra that covers the extra ground.
  wide: (t, x, { from }) => ({ set: { wider: x, ...(from ? { widerFrom: from } : {}) }, text: `covers ${x === 1 ? 'one more segment' : `${x} more segments`} each side${from ? ` from ${from} madra` : ''}` }),
  steady: (t, x) => ({ set: t.kind === 'stance' ? { stanceBreakMult: (t.stanceBreakMult || 1) * (1 + x) } : { steady: 1 + x }, text: `takes a hit ${bigger(x)} to break` }),
  lasting: (t, x) => {
    if (t.kind === 'stance') return { set: { linger: x }, text: `holds ${fmt(x)} more ticks after it's broken` };
    const bleeds = pathOf(t.id) === PATHS.endlessSword;
    return { set: { burns: x, burnWord: bleeds ? 'bleeds' : 'burns' }, text: `${bleeds ? 'its cuts bleed' : 'it burns on'} for ${pct(x)} more, 3 ticks later` };
  },
};

// ---------- new uses ----------
// Each makes one or two more techniques on the same card out of the improved one, so what you
// taught the technique carries over wherever it can apply.
// A new use is 20% quicker than its technique would be: in test fights, one more way to use
// something was worth nothing by itself. (Wildfire was worth plenty, so it isn't.)
const KNACK = 0.8;
const kin = (t, id, name, label, more) => ({ ...t, id, name, label, windupMult: (t.windupMult || 1) * KNACK, ...more });
const orb = (t, id, perMadra, base) => {
  const own = (t.toHit || 0) - 1;
  const power = 1 + ((t.effBonus || 0) - (base.effBonus || 0)) / 1.7;
  const per = r2(perMadra * power);
  return [
    {
      id, name: `${t.name} orb`, label: 'Shape an orb', starName: 'Orb', kind: 'forge', type: 'Forger', beside: true, perMadra: per, divisor: 2, toHit: own,
      windupMult: (t.windupMult || 1) * KNACK, ...(t.thrift ? { thrift: t.thrift } : {}), ...(t.steady ? { steady: t.steady, sizeMult: t.steady } : {}),
      ...(t.burns ? { burns: t.burns, burnWord: t.burnWord } : {}), ...(t.tracks ? { tracks: t.tracks } : {}),
      desc: `Shape it into an orb that hangs beside you, ready to go. It takes a while to form (madra ÷ 2), but your next turn comes after 1.5 ticks. It has HP equal to its madra, and they can smash it.`,
    },
    {
      id: `${id}Go`, name: `${t.name} orb`, label: 'Let orbs go', counts: 'Orbs', kind: 'command', type: 'Forger',
      desc: `Let your orbs go. They land 0.5 ticks later: ${per} damage per madra, at any range. Sent together, they are one attack with a hit per orb.`,
    },
  ];
};
const fist = (t, id) => [kin(t, id, `${t.name} fist`, 'Put it in a punch', {
  strike: true, ranges: [0], bestRange: 0, toHit: 0, type: 'Enforcer',
  desc: 'A strike with the technique riding on it: the damage of both, and the time of both. Your segment or the next.',
})];
const sweep = (t, id) => [kin(t, id, `${t.name} sweep`, 'Sweep', {
  area: true, shape: 'line', length: 1, growEvery: 4, toHit: 0, tracks: undefined, type: 'Striker / Ruler',
  desc: 'Drag it along the ground, left or right. No roll: it hits everything from your segment to the next, one further for every 4 madra. Step out of its far end, or stand in cover.',
})];

// loses: the dimensions that mean nothing to this use, or that it doesn't inherit.
const use = (label, text, make, loses = ['reach', 'wide']) => ({ kind: 'use', label, text, make, loses });
const ALL = ['reach', 'wide', 'steady', 'lasting', 'power', 'quick', 'cheap', 'sure'];

// ---------- the upgrades ----------
export const UPGRADES = {
  dragonsBreath: {
    core: 'Beam',
    orb: use('Orb', 'hangs beside you, ready to let go in half a tick', (t, b) => orb(t, 'breathOrb', 2, b)),
    fist: use('Fist', 'rides on a punch', (t) => fist(t, 'breathFist')),
    sweep: use('Sweep', 'a line along the ground that never rolls to hit', (t) => sweep(t, 'breathSweep'), ['reach', 'sure']),
    reach: { size: 1, max: 1 }, steady: { size: 1 }, lasting: { size: 0.2 },
    power: { size: 0.1 }, quick: { size: 0.15 }, cheap: { size: 0.15 }, sure: { size: 1, max: 1 },
  },
  burningCloak: {
    core: 'Raise',
    blast: use('Blast', 'throw the Cloak off as a burst of fire', (t) => [{
      id: 'cloakBlast', name: 'Burning Cloak blast', label: 'Throw it off', kind: 'attack', type: 'Enforcer / Ruler', needs: t.id,
      divisor: 8, effBonus: 0.3, toHit: 0, ranges: [0], area: true, spread: 1, fills: true,
      desc: 'Let the Cloak go all at once: a burst over your segment and the one each side, with no roll, twice as fast as a Breath. The Cloak drops as you start.',
    }], ALL),
    reach: { size: 1, max: 1 }, steady: { size: 1 }, lasting: { size: 4 },
    power: { size: 2 }, cheap: { size: 0.15 },
  },
  voidDragonsDance: {
    core: 'Around you',
    wildfire: use('Wildfire', 'set it down somewhere and it stays, burning', (t) => [kin(t, 'danceWildfire', 'Wildfire', 'Leave it burning', {
      aim: 'set', home: undefined, reachSpec: undefined, ranges: [0, 1], spread: 1, zone: { duration: 8, every: 4 }, burns: undefined, wider: undefined, windupMult: t.windupMult,
      desc: 'Set the aura alight on a segment up to 2 away. It takes hold there and one segment each side and burns for 8 ticks, hitting whoever is inside when it forms and every 4 ticks after. No roll. Walk out of it.',
    })], ['reach', 'wide', 'lasting']),
    reach: { size: 1 }, wide: { size: 1, max: 1, from: 20 }, steady: { size: 0.7 }, lasting: { size: 0.5 },
    power: { size: 0.4 }, quick: { size: 0.15 }, cheap: { size: 0.12 },
  },
  ripplingSword: {
    core: 'Wave',
    orb: use('Hanging edge', 'hangs beside you, ready to let go in half a tick', (t, b) => orb(t, 'rippleOrb', 1.9, b)),
    fist: use('On the blade', 'rides on a strike', (t) => fist(t, 'rippleFist').map((x) => ({ ...x, name: `${t.name} cut`, label: 'Keep it on the blade', bothArms: true, desc: 'A strike with the technique riding on it: the damage of both, and the time of both. With two sword arms, both blades carry half of it. Your segment or the next.' }))),
    sweep: use('Sweep', 'a line along the ground that never rolls to hit', (t) => sweep(t, 'rippleSweep'), ['reach', 'sure']),
    reach: { size: 1, max: 1 }, steady: { size: 0.25 }, lasting: { size: 0.15 },
    power: { size: 0.13 }, quick: { size: 0.1 }, cheap: { size: 0.1 }, sure: { size: 1, max: 1 },
  },
  endlessSword: {
    core: 'Around you',
    whisper: use('Whisper', 'one exact cut, as far as you can see', (t) => [kin(t, 'swordWhisper', 'Endless Sword whisper', 'Whisper', {
      area: undefined, aim: undefined, home: undefined, reachSpec: undefined, wider: undefined, spread: undefined, growEvery: undefined, bladeHits: undefined, fills: undefined,
      toHit: 2, ranges: [0, 1, 2], bestRange: 2,
      desc: 'All of the resonance gathered into one cut, on one target, at any range. +2 to hit, and full accuracy out to 5 segments. It costs 1.5 madra per point of power.',
    })]),
    reach: { size: 1 }, wide: { size: 1, max: 1 }, steady: { size: 1 }, lasting: { size: 0.2 },
    power: { size: 0.15 }, quick: { size: 0.15 }, cheap: { size: 0.15 },
  },
  flowingSword: {
    core: 'Raise',
    release: use('Release', 'let everything it built up go in one cut', (t) => [{
      id: 'flowRelease', name: 'Flowing Sword release', label: 'Release', kind: 'attack', type: 'Striker', needs: t.id, perBuildUp: 4,
      divisor: 6, toHit: 1, ranges: [0, 1], bestRange: 1,
      desc: 'Everything the stance has built up goes into one cut, within 2 segments: +4 damage for each time it built up. +1 to hit. The stance drops as you start.',
    }], ALL),
    reach: { size: 1, max: 1 }, steady: { size: 0.4 }, lasting: { size: 4 },
    power: { size: 0.12 }, quick: { size: 0.3 }, cheap: { size: 0.3 },
  },
};

// ---------- rules ----------
export const upgradesOf = (id) => Object.entries(UPGRADES[id] || {}).filter(([k]) => k !== 'core').map(([key, s]) => ({ key, kind: s.kind || key, ...s }));
export const canImprove = (def) => techniquesOf(def).some((t) => UPGRADES[t.id]);
export const mostOf = (s) => (s.kind === 'use' ? 1 : s.max || 2);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const plain = (def) => def.plainTechniques || def.techniques || (def.pathDef || PATHS[def.path]).techniques;
export const techniquesOf = (def) => plain(def);
export const countIn = (one = {}) => sum(Object.values(one));
export const countUpgrades = (taken = {}) => sum(Object.values(taken).map(countIn));

// Why this upgrade can't be taken now, in a few words, or '' if it can.
export function whyNotUpgrade(id, key, taken = {}, stage = 'highgold') {
  const { slots, uses } = STAGES[stage];
  const mine = taken[id] || {};
  const all = upgradesOf(id);
  const s = all.find((x) => x.key === key);
  if (!s) return 'It has no such upgrade';
  const have = (test) => sum(all.filter(test).map((x) => mine[x.key] || 0));
  if ((mine[key] || 0) >= mostOf(s)) return 'You have all of it';
  if (have(() => true) >= slots) return `${STAGES[stage].label} holds ${slots} upgrades`;
  if (s.kind === 'use' && !uses) return 'New uses start at Highgold';
  if (s.kind === 'use' && have((x) => x.kind === 'use') >= uses) return uses === 1 ? 'One new use at Highgold' : 'Two new uses at most';
  if (KINDS[s.kind].sharpens && have((x) => KINDS[x.kind].sharpens) >= slots / 2) return 'Half its upgrades have to change how it’s used';
  return '';
}

// Only what the rules allow at this stage, in the order given.
export function legalUpgrades(def, taken = {}, stage = 'highgold') {
  const out = {};
  for (const t of techniquesOf(def)) {
    for (const [key, n] of Object.entries(taken[t.id] || {})) {
      for (let i = 0; i < n; i++) if (!whyNotUpgrade(t.id, key, out, stage)) out[t.id] = { ...out[t.id], [key]: ((out[t.id] || {})[key] || 0) + 1 };
    }
  }
  return out;
}

// What n of an upgrade does, in words.
export function upgradeText(t, key, n = 1) {
  const s = UPGRADES[t.id][key];
  return s.kind === 'use' ? s.text : DO[key](t, r2(s.size * n), s).text;
}

// The upgrades a technique has, as short lines: "Steadiness ×2: takes a hit twice as big to break".
// use: only the ones that this new use gets something out of.
export function upgradeLines(t, one = {}, use = null) {
  const loses = use ? UPGRADES[t.id][use].loses : [];
  return upgradesOf(t.id).filter((s) => one[s.key] && !loses.includes(s.kind)).map((s) => ({ key: s.key, kind: s.kind, n: one[s.key], label: s.kind === 'use' ? s.label : KINDS[s.kind].label, text: upgradeText(t, s.key, one[s.key]) }));
}

function improveTechnique(t, one) {
  let core = { ...t };
  for (const s of upgradesOf(t.id)) if (s.kind !== 'use' && one[s.key]) core = { ...core, ...DO[s.key](t, r2(s.size * one[s.key]), s).set };
  const lines = upgradeLines(t, one);
  const tell = (x, loses = []) => {
    const said = lines.filter((l) => l.kind !== 'use' && !loses.includes(l.kind)).map((l) => l.text).join('; ');
    return said ? { ...x, desc: `${x.desc} (Improved: ${said}.)` } : x;
  };
  const uses = upgradesOf(t.id).filter((s) => s.kind === 'use' && one[s.key]);
  if (!uses.length) return [tell(core)];
  const card = { card: t.id, cardTitle: t.name, cardType: t.type };
  return [tell({ ...core, label: UPGRADES[t.id].core, ...card }), ...uses.flatMap((s) => s.make(core, t).map((x) => tell({ ...clean(x), ...card, use: s.key }, s.loses)))];
}
const clean = (x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined));

export function improve(def, taken = {}, stage = null) {
  const upgrades = stage ? legalUpgrades(def, taken, stage) : taken;
  if (!countUpgrades(upgrades)) return stage ? { ...def, stage: STAGES[stage].label } : def;
  return {
    ...def,
    ...(stage ? { stage: STAGES[stage].label } : {}),
    improved: upgrades,
    plainTechniques: plain(def),
    techniques: plain(def).flatMap((t) => (upgrades[t.id] ? improveTechnique(t, upgrades[t.id]) : [t])),
  };
}

// A set of n upgrades the rules allow, picked at random: a new use first where the stage has them,
// since those change a fight the most, then whatever comes.
export function randomUpgrades(def, n, stage = 'highgold', rng = Math.random) {
  const taken = {};
  const open = () => techniquesOf(def).flatMap((t) => upgradesOf(t.id).filter((s) => !whyNotUpgrade(t.id, s.key, taken, stage)).map((s) => ({ id: t.id, ...s })));
  const take = (list) => {
    if (!list.length) return false;
    const s = list[Math.floor(rng() * list.length)];
    taken[s.id] = { ...taken[s.id], [s.key]: ((taken[s.id] || {})[s.key] || 0) + 1 };
    return true;
  };
  let left = n;
  if (left > 1 && STAGES[stage].uses && take(open().filter((s) => s.kind === 'use'))) left--;
  while (left > 0 && take(open())) left--;
  return taken;
}
