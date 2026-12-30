// Technique kinds:
//   attack    - a damaging technique (scales with madra)
//   stance    - held technique with upkeep
//   construct - Forged object that persists on the field (scales with madra)
//   disrupt   - breaks the target's wind-ups and stances (fixed cost)
//   launch    - fast movement, up to two segments (fixed cost)
// Damage types (dtype): 'technique' (default), 'physical', 'spiritual'.

export const BASE_STATS = {
  health: 100, toughness: 3, speed: 100,
  pool: 100, cap: 15, spirit: 50,
  precision: 5, control: 5, perception: 5,
};

// One point-buy step of each stat.
export const STAT_STEP = { health: 10, toughness: 1, speed: 5, pool: 15, cap: 2, spirit: 10, precision: 1, control: 1, perception: 1 };

export function statsFrom(steps = {}) {
  const stats = { ...BASE_STATS };
  for (const [k, step] of Object.entries(STAT_STEP)) stats[k] = BASE_STATS[k] + step * (steps[k] || 0);
  return stats;
}

export const STAT_GROUPS = [
  ['Body', [['health', 'Health'], ['toughness', 'Toughness'], ['speed', 'Speed']]],
  ['Spirit', [['pool', 'Madra pool'], ['cap', 'Channel cap'], ['spirit', 'Spirit']]],
  ['Mind', [['precision', 'Precision'], ['control', 'Control'], ['perception', 'Perception']]],
];

// Oathsign is one technique with many uses; they share a card.
const OATHSIGN = {
  card: 'oathsign', cardTitle: 'Oathsign', cardType: 'Forger',
  cardDesc: 'Script circles of force madra, Forged for whatever the fight needs: a shield, rings for Speed and heavier blows, a ring that flings you across the field, and a seal that breaks the opponent’s techniques.',
};

export const PATHS = {
  blackFlame: {
    name: 'Path of Black Flame',
    signatureStat: 'cap',
    summary: '1.3× damage per madra. Burns its user: 1 health per 5 madra and 1 spirit per 10, upkeep included.',
    efficiencyMult: 1.3,
    sharpness: 0,
    selfBurn: true,
    techniques: [
      {
        id: 'dragonsBreath', name: "Dragon's Breath", kind: 'attack', type: 'Striker',
        divisor: 4, toHit: 2, ranges: [0, 1, 2], bestRange: 1, throughBarriers: true,
        desc: 'A beam of black fire that burns through barriers. +2 to hit. Any range; best within 2 segments.',
      },
      {
        id: 'burningCloak', name: 'Burning Cloak', kind: 'stance', type: 'Enforcer stance',
        raiseCost: 6, upkeep: 5, speedMult: 1.5, physBonus: 5,
        desc: 'Speed ×1.5 and +5 physical damage. Upkeep 5 madra per tick.',
      },
      {
        id: 'voidDragonsDance', name: "Void Dragon's Dance", kind: 'attack', type: 'Ruler',
        divisor: 2, minMadra: 10, toHit: 0, ranges: [0, 1], area: true, spread: 2, boostPerMadra: 0.5, ruler: true, fills: true, throughBarriers: true,
        desc: 'Finisher: a long build-up, then a wide blast that burns through barriers. Takes at least 10 madra. Ruler: up to twice your channel cap, and your next turn comes 1.5 ticks after you start, so you keep acting while it builds. Area attack centred on you, no roll: the fire and destruction aura around you ignites, hitting everything in your segment and the two each side, in cover or not. +0.5 damage per Black Flame madra you spend on anything else while it winds up.',
      },
    ],
  },
  endlessSword: {
    name: 'Path of the Endless Sword',
    signatureStat: 'precision',
    summary: 'Sharpness: Path techniques ignore 3 points of physical damage reduction.',
    efficiencyMult: 1,
    sharpness: 3,
    selfBurn: false,
    techniques: [
      {
        id: 'endlessSword', name: 'Endless Sword', kind: 'attack', type: 'Striker / Ruler',
        divisor: 4, costMult: 1.5, toHit: 0, ranges: [0, 1], area: true, spread: 1, growEvery: 8, bladeHits: true, fills: true,
        desc: 'An area attack centred on you, no roll: the sword aura around you resonates, slashing everything in your segment and the one each side, two each side from 8 points of power, in cover or not. One extra hit per other blade close to the target. It costs 1.5 madra per point of power.',
      },
      {
        id: 'ripplingSword', name: 'Rippling Sword', kind: 'attack', type: 'Striker',
        divisor: 4, toHit: 0, ranges: [0, 1, 2], bestRange: 1,
        desc: 'A wave of sword aura thrown off the edge of a blade. Any range; best within 2 segments.',
      },
      {
        id: 'flowingSword', name: 'Flowing Sword', kind: 'stance', type: 'Enforcer stance',
        raiseCost: 4, upkeep: 0.5, buildUp: { every: 5, speed: 0.1, sharpness: 1, upkeep: 0.1 },
        desc: 'Every 5 ticks held: +10% Speed, +1 sharpness, +0.1 upkeep per tick. Like every stance, a hit of twice your interrupt threshold breaks it.',
      },
    ],
  },
  hollowKing: {
    name: 'Path of the Hollow King',
    signatureStat: 'pool',
    summary: 'Pure madra: tools for taking techniques apart. Spiritual attacks, disruption of stances, constructs and wind-ups, and attacks turned back on their owners.',
    efficiencyMult: 1,
    sharpness: 0,
    selfBurn: false,
    techniques: [
      {
        id: 'hollowSpear', name: "Hollow King's Spear", kind: 'attack', type: 'Striker',
        divisor: 4, toHit: 1, ranges: [0, 1, 2], bestRange: 1, effMult: 0.85, dtype: 'spiritual',
        desc: 'Hyper-compressed pure madra: a spiritual attack, so it passes through barriers and does double damage to constructs. +1 to hit. Any range; best within 2 segments.',
      },
      {
        id: 'hollowArmor', name: 'Hollow Armor', kind: 'stance', type: 'Enforcer stance',
        raiseCost: 5, upkeep: 1, halvesTechniques: true,
        desc: 'A layer of pure madra that halves technique and spiritual damage. No help against physical strikes. Upkeep 1 madra per tick.',
      },
      {
        id: 'crown', name: 'Crown of the Hollow King', label: 'Forge a star', card: 'crown', kind: 'forge', type: 'Forger',
        divisor: 2,
        cardDesc: 'Forge stars high over your head, then drop them when the timing is right. Each star is its own construct with HP equal to its madra.',
        desc: 'Forge one star for the Crown of the Hollow King, high over your head: it counts as 3 segments further away than you are. The madra you put in sets its size; it takes a while to form (wind-up ÷ 2), but your next turn comes after 1.5 ticks. Each star is its own construct with HP equal to its madra.',
      },
      {
        id: 'dropStars', name: 'Crown of the Hollow King', label: 'Drop stars', card: 'crown', kind: 'command', type: 'Forger',
        desc: 'Drop any number of your forged stars, biggest first. A quick action: they land 0.5 ticks later and your next turn comes then. Stars dropped together are one attack with a hit per star, so the defender reacts once, and one block soaks across all of them. Each hit is a rolled spiritual attack doing 2 × the star’s madra, +1 to hit, at any range.',
      },
      {
        id: 'hollowMantle', cost: 1, name: "Hollow King's Mantle", kind: 'stance', type: 'Striker stance',
        raiseCost: 5, upkeep: 1, redirect: true, dr: 5,
        desc: 'A whirlpool of madra. While it is up, it takes 5 off every physical and technique hit on you (not spiritual ones), and you can catch an incoming non-area technique and throw it back at its owner for half the madra that went into it. Upkeep 1 madra per tick.',
      },
      {
        id: 'madraPulse', cost: 2, name: 'Madra Pulse', kind: 'pulse', type: 'Striker / Ruler',
        divisor: 6, minMadra: 2, area: true, ranges: [0],
        desc: 'A wash of pure madra through your own segment. It cancels every wind-up, stance and construct of your opponent\u2019s there that cost at most half the madra you put in. They can block it: each madra of block takes 1 off its strength. No damage, no roll.',
      },
    ],
  },
  dawnOath: {
    name: 'Path of the Dawn Oath',
    signatureStat: 'toughness',
    summary: 'Force madra and Oathsign scripts: barriers, launches, seals and a heavy hammer. Holds ground and controls the fight.',
    efficiencyMult: 1,
    sharpness: 0,
    selfBurn: false,
    techniques: [
      {
        id: 'stoneAnchor', name: 'Stone Anchor', kind: 'stance', type: 'Enforcer stance',
        raiseCost: 5, upkeep: 0.5, dr: 6, stanceBreakMult: 1.5,
        desc: '+6 damage reduction (not against spiritual hits), and your stances take 50% more to break. Upkeep 0.5 madra per tick.',
      },
      {
        id: 'barrier', name: 'Oathsign: Barrier', label: 'Barrier', ...OATHSIGN, kind: 'construct', type: 'Forger', construct: 'barrier',
        divisor: 3,
        desc: 'A script-circle shield with HP of 2 × madra, filling in as it builds while you keep acting. It soaks the physical and technique damage that gets through your reduction; spiritual hits pass through it. Casting again adds to it.',
      },
      {
        id: 'accelerate', name: 'Oathsign: Accelerate', label: 'Accelerate', ...OATHSIGN, kind: 'ring', type: 'Forger',
        fixedCost: 6, windup: 2, speedBonus: 10, meleeBonus: 1, ringName: 'Accelerate ring',
        desc: 'A script ring Forged around you: +10 Speed and +1 melee damage while it lasts, and rings stack. It takes 2 ticks to form, and your next turn comes when it does. Each ring is a construct with 6 HP that sits on you: it can be targeted, area attacks hit it, and Madra Pulse can cancel it.',
      },
      {
        id: 'launch', name: 'Oathsign: Launch', label: 'Launch', ...OATHSIGN, kind: 'launch', type: 'Forger',
        fixedCost: 4, travel: 0.5, recovery: 1,
        desc: 'A ring flings you up to 2 segments in 0.5 ticks, too fast for anyone to strike you as you leave; your next turn comes 1 tick after you land.',
      },
      {
        id: 'seal', name: 'Oathsign: Seal', label: 'Seal', ...OATHSIGN, kind: 'disrupt', type: 'Forger',
        fixedCost: 10, windup: 2, toHit: 0, ranges: [0, 1, 2], bestRange: 1,
        desc: 'A script circle Forged on your opponent. Rolled; if it hits, it breaks all their wind-ups and stances. No damage. Any range; best within 2 segments.',
      },
    ],
  },
};

PATHS.sandviper = {
  name: 'Path of the Sandviper',
  signatureStat: 'control',
  summary: 'Venom madra from the Desolate Wilds: corrosive, so its techniques go through barriers, and ignore 2 points of Toughness and 4 of a stance\u2019s damage reduction. Zones opponents with paralytic gas and picks at them with needles.',
  efficiencyMult: 1,
  sharpness: 2,
  selfBurn: false,
  techniques: [
    {
      id: 'venomNeedles', name: 'Venom Needles', kind: 'attack', type: 'Striker',
      divisor: 4, toHit: 0, ranges: [0, 1, 2], bestRange: 1, throughBarriers: true, corrodes: 4,
      desc: 'A spray of finger-length needles of acid-green venom madra. Corrosive: goes through barriers, and ignores 2 Toughness and 4 of a stance\u2019s damage reduction. Any range; best within 2 segments.',
    },
    {
      id: 'paralyticCloud', name: 'Paralytic Cloud', kind: 'attack', type: 'Ruler',
      divisor: 2, minMadra: 6, ruler: true, area: true, aim: 'set', ranges: [0, 1], spread: 1, growEvery: 12, fills: true, throughBarriers: true, corrodes: 4,
      zone: { duration: 8, every: 4, slowPerMadra: 0.02 },
      desc: 'A Ruler technique that fills the air with toxic green gas. Takes at least 6 madra. Set it on a segment up to 2 away: after its wind-up it settles on that segment and the one each side (two each side from 12 madra) and stays 8 ticks, in cover or not. Anyone of your opponent\u2019s inside is slowed by 2% Speed per madra (up to 50%), and it pulses when it forms and every 4 ticks after. Corrosive: goes through barriers, and ignores 2 Toughness and 4 of a stance\u2019s damage reduction. Ruler: up to twice your channel cap, and your next turn comes 1.5 ticks after you start.',
    },
  ],
};

PATHS.heavensGlory = {
  name: 'Path of Heaven\u2019s Glory',
  signatureStat: 'cap',
  summary: 'Light madra drawn from Samara\u2019s Ring above the peak: burning golden beams, and walls of golden glass.',
  efficiencyMult: 1,
  sharpness: 0,
  selfBurn: false,
  techniques: [
    {
      id: 'heavensLance', name: 'Heaven\u2019s Lance', kind: 'attack', type: 'Striker',
      divisor: 4, area: true, shape: 'line', length: 1, growEvery: 4, ranges: [0, 1, 2],
      desc: 'A straight beam of burning golden light from your segment, left or right: it reaches 1 segment past yours, one more per 4 madra (up to 6). A line attack: no roll, it hits everything in its path, but not someone in cover 2 or more segments from you. Step out of its far end, or block.',
    },
    {
      id: 'glassWall', name: 'Wall of Golden Glass', kind: 'construct', type: 'Forger', construct: 'barrier', barrierName: 'golden glass wall',
      divisor: 3,
      desc: 'Panels of golden glass with HP of 2 × madra, filling in as they build while you keep acting. They soak the physical and technique damage that gets through your reduction; spiritual hits pass through. Casting again adds to it.',
    },
  ],
};

export const TRAITS = {
  swordArms: {
    name: 'Sword arms (Goldsign)',
    cost: 3,
    desc: 'Lowgold: strikes are made twice at once. The arms count as one blade for Endless Sword.',
  },
};

// Weapons a build can carry. Price: 1 point per +2 damage (rounded up); being a blade is free.
export const WEAPONS = [
  { name: 'unarmed', blade: false, damage: 0 },
  { name: 'sword', blade: true, damage: 0 },
  { name: 'scissors', blade: true, damage: 0 },
  { name: 'hammer', blade: false, damage: 4 },
  { name: 'awl', blade: false, damage: 2 },
];

export const FIGHTERS_RAW = [
  {
    id: 'lindon', name: 'Lindon', path: 'blackFlame', stage: 'Lowgold', theme: 'flame',
    // Black Flame and a Bloodforged Iron body; refined control, still learning to fight.
    steps: { pool: 2, control: 2, toughness: 2, perception: 1, cap: 1, precision: -1, speed: -1 },
    traits: [], weapon: null,
  },
  {
    id: 'yerin', name: 'Yerin', path: 'endlessSword', stage: 'Lowgold', theme: 'sword',
    // The fastest and sharpest; fights with her blades rather than finesse.
    steps: { precision: 3, speed: 1, perception: 1, toughness: 1, control: -1, pool: -1, spirit: -1 },
    traits: ['swordArms'], weapon: { name: 'sword', blade: true, damage: 0 },
  },
  {
    id: 'eithan', name: 'Eithan', path: 'hollowKing', stage: 'Lowgold', theme: 'pure',
    // Sees everything and moves well; fragile, with little raw power.
    steps: { perception: 3, pool: 3, speed: 1, precision: -1, cap: -1, toughness: -3, health: -2 },
    traits: [], weapon: { name: 'scissors', blade: true, damage: 0 },
  },
  {
    id: 'ziel', name: 'Ziel', path: 'dawnOath', stage: 'Lowgold', theme: 'force',
    // Hard to hurt; slow, with a damaged spirit.
    steps: { toughness: 3, health: 2, precision: 1, control: -1, speed: -1, spirit: -1 },
    traits: [], weapon: { name: 'hammer', blade: false, damage: 4 },
  },
  {
    id: 'kral', name: 'Kral', path: 'sandviper', stage: 'Lowgold', theme: 'venom',
    // Sandviper bandit prince: a Sandviper (Bloodforged) Iron body, good control, not much finesse.
    steps: { control: 2, toughness: 1, pool: 2, speed: 1, health: 1, precision: 1, perception: -1, spirit: -1 },
    traits: [], weapon: { name: 'awl', blade: false, damage: 2 },
  },
];

export const FIGHTERS = FIGHTERS_RAW.map((f) => ({ ...f, stats: statsFrom(f.steps) }));
