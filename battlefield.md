# Battlefield

A fight happens on a lane: a row of numbered spots, about 4 m apart, seen from the side. A fighter stands on a spot. What matters is how far apart the fighters are, how much room each has behind them, and what the spots hold.

## The arena

The Courtyard is 9 spots long, walled at both ends, with a pillar on spots 2 and 8. Fighters start on spots 4 and 6: two steps apart, at Mid range, each with a pillar two steps behind them and a wall one step beyond that.

An arena is its length and what stands on its spots. A bridge is a lane of 3; an open plain is a long one with nothing on it.

## Range

Distances are counted in steps (spots). Two fighters on the same spot are at Close range.

| Word | Distance |
| --- | --- |
| Close | The same spot |
| Mid | Up to 2 steps |
| Far | Up to 5 steps |

Each attack has a reach (how far it gets at all) and a best distance, and takes −1 to hit for every step past its best. "Close only" reaches the same spot. "Any range, best at Mid" reaches anywhere and is accurate within 2 steps: −1 at 3, −2 at 4, and so on.

## Movement

Moving is footwork: one step that goes with whatever you do on your turn. There are no move orders and no separate movement track. On your turn you pick an action and, if you like, a step toward the opponent or away; the step lands when the action does.

- **The step:** toward the opponent (onto their spot from a step away; on past them if you already share one) or away from them. Until it lands you stand on the old spot, so everything that lands before it finds you there.
- **It lands with the action,** and before it on the same tick: a strike with a step toward, from one step away, lands at Close (a lunge); an Endless Sword with a step toward goes off around the spot you arrive on; a strike with a step back from Close lands short.
- **It adds to the action's time.** The cost is a physical time, so it shrinks with Speed (× (100 / Speed)²) like a strike's.

| Stepping with | Adds (at Speed 100) |
| --- | --- |
| A strike, an Enforcer's blow, raising a stance | 1 |
| A Striker technique, a Madra Pulse | 1.5 |
| A wait (just moving) | 2: the step is all you're doing, and the wait is at least that long |
| Forger and Ruler techniques, Launch | No step: they're worked standing still |

- **Where everyone will be** when an action lands is known when you choose it: your step and any step the opponent has already begun. Previews use that, so "out of reach when it lands" means exactly that.
- **Fighters don't block each other.** You can step onto the opponent's spot and on past it. Two fighters closing on each other from a step apart don't swap places: the second can't step toward.
- **If the action is broken, the step goes with it.** A wind-up that's interrupted takes its step down too; an empowered strike broken down to a plain one keeps its step.
- **Giving ground:** when you dodge an attack that rolls to hit, you can step back as you dodge, if there's room. The attack is judged from the new distance (−1 to hit for each step past its best), you're on the new spot at once, and the opponent gets no strike as you go. It costs what the dodge costs, drops a step of your own that hadn't landed, and spends the room behind you.
- **Launch** (Oathsign) flies you up to 2 steps either way in 0.5 ticks, past the opponent if you like.

### Leaving Close

Stepping off a spot you share with the opponent lets them strike you as you go. They choose: the strike lands at once (you react to it as usual), and their next turn comes later by the strike's time. Launch is too fast to catch, and giving ground is a dodge, not a walk away. You can't give ground from the strike itself. Keeping distance is free; getting out of melee costs something.

### Room

Stepping back from an opponent who keeps stepping in holds the gap, but spends the room behind you, and so does giving ground. At the wall there is nowhere left to back off to: you are cornered, and the only ways out are through them (a step onto their spot and off the far side, which they can strike) or over them (a Launch). A sidestep out of an area needs room too.

## Terrain

Terrain is what a spot holds.

- **Cover** (a pillar): whoever stands on its spot is sheltered from anything more than a step away, and their own attacks are blocked the same way. An attack stopped by cover hits the cover instead: a pillar takes 40 damage before it breaks, and then the spot is open ground. To dig someone out, come within a step, break the cover, or use something cover doesn't stop.
- **Overhead is clear.** Crown stars come down from above, so cover doesn't stop them, and attacks aimed up at a star clear it.

More kinds of spot are meant to follow the same pattern (aura that feeds an element, hazards, ground prepared with scripts), each as something a spot holds that both fighters can see and fight over.

## Area attacks

An area attack doesn't roll, so its counterplay is position: it's fixed in place before the defender can react, and it shows on the lane while it winds up. It hits the opponent and their constructs inside it, never the attacker.

An area covers a spot and so many steps either side of it. Its size grows with the madra put in, at a rate set by the technique (Endless Sword and Void Dragon's Dance: 1 step, 2 from 8 madra, 3 from 16), up to 3 steps. A technique's size is written in metres, 4 to a step, rounded down.

Each area either **emanates** from its centre (a burst), so cover shelters you from it, or **fills** its area (aura set alight or set resonating: Void Dragon's Dance, Endless Sword, a gas cloud), so it reaches behind cover too.

Where the centre goes depends on the technique's aim:

- **Around you:** centred on the attacker, wherever they are when it lands. Endless Sword and Void Dragon's Dance work this way.
- **Set at a spot:** you pick a spot within the technique's reach that you can see. It forms there however anyone moves afterwards, so the opponent can get out before it lands.

The defender can step out on their turn (a step with whatever they do, if it lands first), sidestep at the last moment (a dodge), or block. A sidestep is one step straight away from the centre (two at Speed 142, three at 174), so it gets you out only from the edge, and only if there is room. Madra Pulse is a burst around you that reaches your own spot.

### Lines

A line is a beam along the lane from the spot the attacker stands on when they start it, whichever way they pick. Its length grows with madra (Heaven's Lance: 2 steps from 2 madra, a step more for every 4, up to 6), and it stops at cover. It hits everyone on the spots it crosses, the attacker's own included. A dodge slips aside without leaving your spot: it works if your sidestep (2 m at Speed 100, × (Speed / 100)²) covers half the beam's width plus half a metre, so a wide beam or a slowed defender can't.

### Zones

A zone is an area that stays where it formed for a number of ticks: the Ruler's way of reshaping the lane. It's visible while it winds up, and it pulses when it forms and every few ticks after:

- **Each pulse** hits whoever of the opponent's is inside then, with no roll and no reaction: damage reduction and barriers apply, a block doesn't. All its pulses together deal 1.5× what a one-off area attack of the same madra would, so standing in it the whole time costs more than one blast, and leaving early costs less.
- **A slow** cuts the Speed of an opponent standing in it (Paralytic Cloud: 2% per madra, up to 50%), which makes a step out of it take longer too.
- **Madra Pulse** disperses a zone its user stands in, if the zone cost at most half the pulse's madra.

You can't attack a zone; you leave it, or wait it out.

## Constructs

- **Barriers and Accelerate rings** sit on their owner and move with them.
- **Crown stars** hang high above their owner and follow them, over any cover. Nothing short-ranged reaches them: a star is at least 3 steps from anyone, and attacks on it take the range penalty for the distance.
