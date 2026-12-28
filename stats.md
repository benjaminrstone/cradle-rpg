# Statistics

Nine stats in three groups: Body, Spirit, and Mind. Stage multiplies Body and Spirit, never Mind.

| Group | Stat | What it does in a fight | Who wants it |
| --- | --- | --- | --- |
| **Body** | Health | Health track | Everyone |
| | Toughness | Flat damage reduction against physical hits | Guard, Enforcers |
| | Speed | Movement, physical attacks and dodges, how far physical actions push you down the queue, how hard you are to hit | Press, movement |
| **Spirit** | Madra pool | Total budget | Forgers, long fights |
| | Channel cap | Most madra per action (Ruler techniques take up to twice as much) | Build, Strikers |
| | Spirit | Spirit track, and damage reduction against spiritual hits | Spirit specialists, anyone facing them |
| **Mind** | Precision | Attack roll bonus | Strikers, Press |
| | Control | Technique speed, upkeep cost, delay before a dropped technique can be raised again, interrupt threshold | Build, Enforcer stances, Forgers |
| | Perception | How much you see or notice: reading wind-ups, scouting, how hard you are to hit | Rulers, reactive fighters |

## How the stats fit the fight

- **The triangle:** Press wants Speed and Precision. Build wants Channel cap and Control. Guard wants Toughness and Madra pool.
- **Being hard to hit** comes from both Speed and Perception.
- **Interrupts:** the threshold comes from Control: how firmly you hold a technique together. Spiritual hits count extra against it. Traits like an iron body can raise it.
- **Speed:** physical speed is a Body stat and scales with stage. Technique speed comes from Control and doesn't.
- **Perception:** a fighter with higher Perception sees more of a wind-up and notices more about an opponent than one with lower Perception.
- **Madra regeneration** isn't a stat: every fighter gets back 0.3% of their pool per tick, and 7% per tick while cycling, after the first tick (techniques.md).

## Where build expression comes from

- **Iron bodies** change Body stats and add traits.
- **Cores and madra elements** shape Spirit and decide which techniques you can use.
- **Paths** decide your techniques.
- **Training and insight** raise Mind.
- **Weapons and artifacts** add to physical damage and can carry their own effects.

## Numbers and scaling

Body and Spirit stats are big numbers that scale with stage. Mind stats run 0–10 (typical fighters have 3–6; 10 is a master) and never scale. Where the two meet, use ratios or percentages, so a point of Mind is worth the same at every stage.

### Stage multiplier

Each stage multiplies Body and Spirit stats:

- ×1.5 per stage within a realm.
- ×2 crossing into a new realm: Jade → Lowgold, Truegold → Underlord.
- Soulfire arrives at Underlord and is a big boost on top of that.

Realms: Foundation to Jade, Lowgold to Truegold, Underlord to Archlord.

### A typical fighter, in units of their own stage

| Stat | Typical value |
| --- | --- |
| Health | 100 |
| Toughness | 3 |
| Speed | 100 |
| Madra pool | 100 |
| Channel cap | 15 |
| Spirit | 50 |
| Precision, Control, Perception | 3–6 each |

### Building a fighter

Fighters are built with points. Every stat starts at the typical value for the stage, worth 0 points, and moves in steps:

| Stat | One step |
| --- | --- |
| Health | ±10 |
| Toughness | ±1 |
| Speed | ±5% |
| Madra pool | ±15 |
| Channel cap | ±2 |
| Spirit | ±10 |
| Precision, Control, Perception | ±1 |

Body and Spirit steps are fractions of the stage's typical value, so they scale when a fighter advances; Mind steps are flat.

- **Each step up costs one more than the last:** 1, then 2, then 3. So +3 in a stat costs 6 points, and no stat has a limit.
- **Each step down pays back 1 point,** down to −3 per stat.
- **A named fighter has 8 points to spend,** plus whatever their weaknesses pay back.
- **Each Path grants its signature stat's first step free:** madra pool for the Hollow King, Precision for the Endless Sword, Toughness for the Dawn Oath, channel cap for Black Flame.
- **Traits and weapons come out of the same budget,** so a Goldsign or a better weapon competes with stats.

### Formulas

- **Hitting:** hit if 2d6 + Precision + the attack's to-hit bonus − range penalty ≥ 6 + Perception + speed modifier. Fast, precise techniques carry a to-hit bonus; slow or clumsy ones a penalty.
- **Range penalty:** −1 for every segment past the attack's best distance, and −2 against a target in cover 2 or more segments away (battlefield.md).
- **Speed modifier:** 3 × log₂(defender's Speed ÷ attacker's Speed), rounded to the nearest whole number. About +1 for every 25% faster the defender is, −1 for every 20% slower: +2 one stage up, +3 across a realm jump.
- **No automatic hits on a roll.** A big enough gap can make a fighter unhittable by rolled attacks.
- **Area attacks don't roll.** They hit everything inside their circle with a clear line from its centre (battlefield.md). The defender can block, dodge to cut the damage, or be outside the circle when the attack lands.
- **Three ways to defend.** Every defense is one of three, each paid in a different currency. Dodges and blocks can push your next turn back at most 4 ticks in all; after that they cost no more time until you've had a turn, so nobody can be kept from ever acting:
  - **Take it (free):** static defenses only: damage reduction, stances, a barrier.
  - **Dodge (time):** pushes your next action 2 ticks later (a physical action, so it shrinks with Speed). Against a rolled attack it adds +2 to Defense plus the speed modifier a second time (minimum +0), on every hit. Each dodge since your last turn makes the next one worth 1 less, so dodging a barrage gets harder. If a physical attack misses you altogether, you slipped it and the dodge costs half its time, so a fighter who keeps dodging strikes still gets to act. With room behind you and the attacker within a segment, the dodge can also give ground: a step back for +1 more Defense (battlefield.md). Against an area attack: from the area's edge segment you step into the next segment outside it, and the attack misses you; anywhere else (or with a wall behind you) the dodge cuts its damage by 15% for each point of that Defense bonus, up to 75%.
  - **Block (madra):** up to your channel cap. Each madra soaks 1 damage, in all, shared by the attack's hits (so blocking several hits costs no more than one big one). You channel it before the roll, so it's spent even if the attack misses. Pushes your next action 1 tick later.
  - A defender can dodge and block the same attack, paying both. A step that gets you out of an area means the block isn't spent.
  - Some stances add their own option (the Hollow King's Mantle can redirect a technique).
- **Spent:** a fighter with less than a tenth of their pool left is spent: too little madra is holding their body together. Attacks on them get +2 to hit, every hit does 1.5 times its damage (before anything else), and their Moves take 1.5 times as long. A block paid for with the last of the pool still counts in full against the attack it was raised for; being spent starts with the next one.
- **Open:** a spent fighter is open, and so is one who is cycling: +2 to hit them and 1.5 times the damage. It doesn't stack. Cycling doesn't slow your Moves.
- **Order of a hit:** being spent raises its damage; Hollow Armor halves technique and spiritual damage; damage reduction comes off; then a barrier soaks what gets through (not spiritual hits), then a block.
- **Damage reduction:** Toughness against physical and technique hits; Spirit / 10 against spiritual hits. Comes off every hit, so small hits vanish against Guard while a block is insurance against one big hit. Resistance to one element doesn't help against another.
- **Physical damage:** a base value that scales with stage, changed by iron bodies, weapons, artifacts, and Enforcer techniques. Costs no madra.
- **Technique damage:** 1.2 damage per point of madra, plus 0.1 for every 3 madra in it, up to 2.2 (techniques.md).
- **Interrupts:** a hit interrupts if, after damage reduction, it deals at least 1.6 × Control% of the defender's max Health (8 at Control 5). Spiritual hits count double. It breaks everything the defender is winding up, except plain strikes; an enforced strike drops to a plain strike. If that cancels something, the defender's next turn comes 1 tick later (plus the time of any dodge or block they just made), or when it was due if that's sooner.
- **Breaking stances:** stances are held more firmly. A hit of at least twice the interrupt threshold (16 at Control 5) breaks every stance the defender holds: they drop and can't be raised again until the re-raise delay passes.
- **Physical action time:** base time × (100 / Speed)². A strike's base time is 2 ticks, a dodge's 2, and a Move of one segment 1.5 (battlefield.md).
- **Technique wind-up:** grows faster than the madra in it (techniques.md), and is 3% shorter per point of Control.
- **Upkeep and re-raise delay:** 5% lower per point of Control.
