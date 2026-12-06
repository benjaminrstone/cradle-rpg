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

Moving is a standing order that runs alongside everything else. On your turn you pick an action and, if you like, a new move order; you keep following it while the action plays out and after, until you change it. Moving never takes a turn of its own: to just move, give the order and wait.

- **Orders:** close in (follow the opponent onto their spot); back off (step away for as long as there is room); keep a distance (that many steps from the opponent wherever they go, closing or backing off as needed); go to a spot; or stay in place.
- **Steps:** an order is carried out a step at a time, and each step shows on the timeline. A step takes 2 ticks at Speed 100, the same as a strike, × (100 / Speed)² like other physical actions, ÷ your pace. You stand on the old spot until the step ends. How long a step takes is fixed when it starts.

| Doing | Pace | A step takes |
| --- | --- | --- |
| Nothing, waiting, strikes and other physical actions, raising a stance | Full | 2 |
| Striker techniques, and anything else not Forger or Ruler | ⅔ | 3 |
| Forger and Ruler techniques | ⅓ | 6 |

- **Building while you move:** techniques that build while you act (Ruler techniques, barriers, Crown stars) hold you to ⅓ until your next turn comes, then ⅔ for the rest of the build.
- **Changing your order** is free on your turn. A new order drops the step you're in the middle of, unless it's the step the new order would take anyway. You can also change it as a reaction: when the opponent starts an area that would catch you as things stand, and when you react to an attack. A reaction change pushes your next turn 0.5 ticks later (a physical action, so it shrinks with Speed) and drops a strike waiting to start. It doesn't give the opponent a reaction of their own.
- **Strike when in reach:** a strike chosen out of reach closes in and starts on its own at the first moment it would land in reach, given where everyone is headed, so it lands as you arrive. Once started it's committed: if they step off the spot before it lands, it lands short. If it hasn't started after 6 ticks you give up and your next turn comes.
- **Fighters don't block each other.** You can step onto the opponent's spot and on past it. Two fighters closing on each other from a step apart don't swap places: the second one waits.
- **Launch** (Oathsign) flies you up to 2 steps either way in 0.5 ticks, past the opponent if you like. It ends your move order.

### Leaving Close

Stepping off a spot you share with the opponent lets them strike you as you go. They choose: the strike lands at once (you react to it as usual), and their next turn comes later by the strike's time. Launch is too fast to catch. Keeping distance is free; getting out of melee costs something.

### Room

Backing off from an opponent as fast as you are holds the gap, but spends the room behind you. At the wall there is nowhere left to back off to: you are cornered, and the only ways out are through them (a step onto their spot and off the far side, which they can strike) or over them (a Launch). A sidestep out of an area needs room too.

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

The defender can step out (a new order on their turn, or as a reaction when it starts), sidestep at the last moment (a dodge), or block. A sidestep is one step straight away from the centre (two at Speed 142, three at 174), so it gets you out only from the edge, and only if there is room. Madra Pulse is a burst around you that reaches your own spot.

### Lines

A line is a beam along the lane from the spot the attacker stands on when they start it, whichever way they pick. Its length grows with madra (Heaven's Lance: 2 steps from 2 madra, a step more for every 4, up to 6), and it stops at cover. It hits everyone on the spots it crosses, the attacker's own included. A dodge slips aside without leaving your spot: it works if your sidestep (2 m at Speed 100, × (Speed / 100)²) covers half the beam's width plus half a metre, so a wide beam or a slowed defender can't.

### Zones

A zone is an area that stays where it formed for a number of ticks: the Ruler's way of reshaping the lane. It's visible while it winds up, and it pulses when it forms and every few ticks after:

- **Each pulse** hits whoever of the opponent's is inside then, with no roll and no reaction: damage reduction and barriers apply, a block doesn't. All its pulses together deal 1.5× what a one-off area attack of the same madra would, so standing in it the whole time costs more than one blast, and leaving early costs less.
- **A slow** cuts the Speed of an opponent standing in it (Paralytic Cloud: 2% per madra, up to 50%), which makes each step out of it take longer too.
- **Madra Pulse** disperses a zone its user stands in, if the zone cost at most half the pulse's madra.

You can't attack a zone; you leave it, or wait it out.

## Constructs

- **Barriers and Accelerate rings** sit on their owner and move with them.
- **Crown stars** hang high above their owner and follow them, over any cover. Nothing short-ranged reaches them: a star is at least 3 steps from anyone, and attacks on it take the range penalty for the distance.
