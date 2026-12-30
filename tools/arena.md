# Test fights in bulk

`tools/arena.mjs` makes bots fight each other, thousands of fights a minute, and reports who wins, how long fights last and which options get used. It runs the real engine in this folder, so it always tests the rules as they are here. It needs Node and nothing else.

```bash
node tools/arena.mjs                                  # canon fighters, every pairing, the game's own opponent in both seats
node tools/arena.mjs --bot quick --seeds 100          # a rougher but far faster player, thousands of fights a minute
node tools/arena.mjs --fighters yerin,ziel --seeds 200   # one matchup, closely
node tools/arena.mjs --a opponent:level=easy --b masher   # one bot against another, over every matchup
node tools/arena.mjs --bots quick,brawler,shooter         # a league table of bots
node tests/ai.mjs                                     # run after a rules change: are the bots still in step?
```

| Option | What it does |
| --- | --- |
| `--bot X`, or `--a X --b Y` | Who plays. Options go after a colon: `opponent:level=easy,style=wall` |
| `--bots X,Y,Z` | Every bot against every other. Separate with `;` if a bot has options. With `--against Z`, each only fights Z |
| `--habits` | How each bot fights: distance, strikes, waiting, how it answers attacks |
| `--fighters a,b,c` | Which fighters. Also `heavensGlory-elder`, a plain build of the Path with no canon fighter |
| `--file F.json` | Adds fighters: a list of `{ "id", "name", "path", "steps" }`, with `steps` as in `src/data.js`, and optionally `traits`, `weapon`, `techniques` |
| `--seeds N`, `--from-seed K` | How many different dice per pairing. The same seeds give the same fights |
| `--mirror` | Include each fighter against themselves |
| `--jobs N` | Fights at a time (default: one fewer than the computer's cores) |
| `--json F` | Save every fight's result as well |
| `--sims N`, `--ms N` | How long a thinking bot may think: by work done (repeatable) or by the clock |

## Reading the result

- **Win rate** counts a draw as half. The ± is how far chance alone could move it, so a change smaller than that isn't a change. Halving it takes four times the fights.
- **What its turns went on:** an option used in 0% of fights is one the bot never found worth it. That can be the option or the bot; check with a second bot before changing a rule.
- **A result is only as good as the bot.** Use `opponent:budget=160` for balance (the default, about 3 fights a second; without the budget it thinks as long as in the game, for a third of the speed), `quick` for a fast first look (hundreds a second). `opponent` plays each fighter in its own style, with a plan on top in the few matchups that needed one (`AGAINST` in `src/ai-opponent.js`); `opponent:style=balanced` takes the styles out.

## The bots

| Bot | What it does |
| --- | --- |
| `opponent` | The game's own (`src/ai-opponent.js`): `level=easy`, `medium` or `hard` (the default), `style=...` |
| `playouts` | The thinking under it, with no style: plays each choice on about 14 ticks, many times, and keeps the best |
| `greedy` | Looks at each choice's immediate result only |
| `quick` | The rough, fast player used inside `playouts` |
| `random` | Clicks anything |
| `masher`, `stepper`, `brawler`, `shooter` | One trick each: strike every turn; shoot and step out of areas; walk in and strike; fire the biggest shot. The opponent should beat them all |
| `search`, `tree`, `playout` | Other ways of thinking that did no better for the time (`tools/sparring.mjs`) |

## Comparing two versions of the rules

Run `node tools/tune.mjs` in a checkout of each version first, so the opponent has adjusted to both. Then run the same command with the same `--seeds` in each and compare. `--json` keeps the details.

## Writing a bot

A bot is `choose(view, { rng, sims, ms })`, which returns `{ key, amount, target }`. The view is a copy of the fight with everything that side hasn't been shown taken out (`src/ai-sim.js`). `legalChoices(view)` lists every choice the engine would take; `goodMoves(view)` in `src/ai-moves.js` lists the ones worth thinking about. Copy the view with `copyGame`, try a choice with `applyChoice`, and look at what happened. Register it with `registerBot` and every option above works with it.
