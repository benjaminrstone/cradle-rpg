# Battlefield

Fights take place on a strip: a row of segments, with a wall at each end. A fighter stands in one segment, and all that matters is which. Height exists only for Crown stars for now.

## The arena

The Courtyard is 9 segments long, numbered 1 to 9, each about 4 m. Segments 2 and 8 have cover. Fighters start in segments 4 and 6: two apart, at Mid range, each with three segments behind them, and cover two steps back.

## Aura

Each segment starts with 20 madra of plain aura, which any fighter can cycle (techniques.md). It doesn't come back.

Techniques change the ground they're used on. 30% of the madra a technique spends stays behind as aura of its user's kind (fire for Black Flame, sword, force, venom, light), up to 20 of each kind in a segment:

- **Attacks** leave it where they land, hit or miss. An area attack spreads it over the segments it covers.
- **Everything else** leaves it in the segment its user stands in: raising a stance and its upkeep, Forging, launches, and the madra lost when a wind-up is broken.
- **Pure madra** has no kind, so what it leaves is plain aura again.

Only a fighter with that kind of madra can draw it, and it comes in twice as fast. So holding the ground you've burned, or pushing someone off theirs, decides who gets to refuel. Eithan's pure madra is the exception: nothing is his own, but he can draw what his opponent's techniques leave, and does so before he touches plain aura. That takes it away from them.

The strip shows what's in each segment: plain aura at the bottom, and each fighter's own above it in their color.

## Range

Distance is the number of segments between two fighters. Each attack has a reach (how far it gets at all) and a best distance, and takes −1 to hit for every segment past its best. Close, Mid and Far name the distances:

| Word | Distance |
| --- | --- |
| Close | The same segment |
| Mid | Up to 2 segments |
| Far | Up to 5 segments |

So "any range, best at Mid" reaches anywhere and is accurate within 2 segments: −1 at 3, −2 at 4, and so on.

**Strikes step in.** A strike or other Close-only physical blow reaches the next segment as well as your own. From the next segment it carries you into the target's segment as it lands, with no penalty. If the target has got further away by then, it lands short, and you still follow through one segment toward them.

## Movement

- **Move** is an action: one segment left or right, 1.5 ticks at Speed 100 (a physical action, so × (100 / Speed)²; half as long again for a spent fighter, stats.md). You're in your old segment until it finishes, and in the new one from then. Your next turn comes when you arrive.
- **Nothing else moves you.** Stances and cycling leave you where you are, and so do most techniques. The exceptions are stepping in with a strike, a step carried by a Striker technique, stepping out of an area with a dodge, and Launch.
- **Fighters don't block each other.** Two can share a segment, and one can move past the other.
- **Leaving a shared segment** lets the opponent strike you as you go, if they were already in it when your Move began. They choose when your Move finishes: the strike lands at once (you react to it as usual), and their next turn comes later by the strike's time. Keeping distance is free; getting out of melee costs something.
- **A step with a Striker technique.** A Striker technique can carry one step, left or right. The step takes 1 tick at Speed 100 (physical, like a Move, and as much slower for a spent fighter), and the technique winds up that much longer. You're in the new segment once the step's time is up, and the technique lands from there: its range, its cover and where a burst around you falls are all read from where you then stand. So you can back off while a shot builds, or close to where it reaches, without spending a turn on a Move. Stepping out of a shared segment still lets the opponent strike you as you go. If the technique is interrupted before the step is done, the step is lost with it. Beams, areas set at a point and techniques that build while you act (Void Dragon's Dance, Paralytic Cloud) can't carry a step: they are fixed from where they were begun. Endless Sword is half Striker, so it can.
- **Launch** (Oathsign) flies you up to 2 segments in 0.5 ticks. It's too fast to strike at as it leaves.

## Cover

A fighter standing in a cover segment is sheltered from anyone 2 or more segments away:

- **Single-target attacks** from that far take −2 to hit.
- **Bursts and beams** from that far don't reach them (below).
- **From closer** than that, cover does nothing: the attacker is round it.
- **Overhead is clear.** Crown stars come down from above, so cover doesn't help against them, or shelter the stars.

## Area attacks

An area attack doesn't roll, so its counterplay is position: it's fixed in place before the defender can react, and it shows on the strip while it winds up. It covers a run of segments, and hits the opponent and their constructs inside it, never the attacker.

Each area either **emanates** from its centre (a burst: Madra Pulse), so cover shelters you from it, or **fills** its segments (aura set alight or set resonating: Void Dragon's Dance, Endless Sword, a gas cloud), so it reaches behind cover too. Its spread, the number of segments it covers each side of its centre, grows with the madra put in, at a rate set by the technique (Endless Sword: 1 segment each side, +1 from 8 power), up to 2.

Where the centre goes depends on the technique's aim:

- **Around you:** centred on the attacker's segment, wherever they are when it lands. Endless Sword and Void Dragon's Dance work this way.
- **Set at a point:** you pick a segment within the technique's reach. It forms there however anyone moves afterwards, so the opponent can get out before it lands.

The defender can move out before it lands, dodge, or block. A dodge from the area's edge segment steps you into the next segment outside it, and the attack misses you; a Move you had under way is given up. Anywhere else in it, or on the edge with a wall behind you, there's no way out: the dodge cuts its damage by 15% for each point of the dodge's Defense bonus, up to 75%. Madra Pulse is a burst that covers only your own segment.

### Lines

A line is a beam from the attacker's segment, left or right, picked when they start it. It doesn't cover the attacker's own segment. Its length grows with madra (Heaven's Lance: 1 segment, +1 per 4 madra, up to 6), and it stops at the wall. Cover shelters a target 2 or more segments away, as it does from a burst.

### Zones

A zone is an area that stays on its segments for a number of ticks: the Ruler's way of reshaping the field. It's visible while it winds up, and it pulses when it forms and every few ticks after:

- **Each pulse** hits whoever of the opponent's is inside then, with no roll and no reaction: damage reduction and barriers apply, a block doesn't. All its pulses together deal 1.5× what a one-off area attack of the same madra would, so standing in it the whole time costs more than one blast, and leaving early costs less.
- **A slow** cuts the Speed of an opponent standing in it (Paralytic Cloud: 2% per madra, up to 50%), which makes leaving slower too. Where zones overlap, only the worst slow counts.
- **Madra Pulse** disperses a zone its user stands in, if the zone cost at most half the pulse's madra.

You can't attack a zone; you leave it, or wait it out.

## Constructs

- **Barriers and Accelerate rings** sit on their owner and move with them.
- **Crown stars** hang high over their owner and follow them. They count as 3 segments further away than their owner: nothing short-ranged reaches them, attacks on them take the range penalty for that distance, and an area reaches them only if its spread covers that distance.
