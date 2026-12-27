# Test fights in bulk

`tools/arena.mjs` makes bots fight each other, thousands of fights a minute, and reports who wins, how long fights last and which options get used. It runs the real engine in this folder, so it always tests the rules as they are here. It needs Node and nothing else.

```bash
node tools/arena.mjs                                  # canon fighters, every pairing, 20 seeds from both seats
node tools/arena.mjs --bot shooter --seeds 50         # another bot in both seats, more fights
node tools/arena.mjs --fighters yerin,ziel --seeds 200   # one matchup, closely
node tools/arena.mjs --a brawler --b shooter          # one bot against another, over every matchup
node tools/arena.mjs --bots random,brawler,shooter    # a league table of bots
node tests/ai.mjs                                     # run after a rules change: are the bots still in step?
```

| Option | What it does |
| --- | --- |
| `--bot X`, or `--a X --b Y` | Who plays. Options go after a colon: `search:sims=400` |
| `--bots X,Y,Z` | Every bot against every other. Separate with `;` if a bot has options |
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
- **A result is only as good as the bot.** The simple bots each play one plan (`brawler` walks in and strikes, `shooter` keeps firing its biggest shot, `random` clicks anything), so they show crashes, runaway numbers and very lopsided matchups, not fine balance. Use the strongest bot in `src/ai-bots.js` for balance.

## Comparing two versions of the rules

Run the same command with the same `--seeds` in a checkout of each version and compare. `--json` keeps the details.

## Writing a bot

A bot is `choose(view, { rng, sims, ms })`, which returns `{ key, amount, target }`. The view is a copy of the fight with everything that side hasn't been shown taken out (`src/ai-sim.js`). `legalChoices(view)` lists every choice the engine would take; `goodMoves(view)` in `src/ai-moves.js` lists the ones worth thinking about. Copy the view with `copyGame`, try a choice with `applyChoice`, and look at what happened. Register it with `registerBot` and every option above works with it.
