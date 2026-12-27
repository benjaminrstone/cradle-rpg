# Cradle Duel

A dueling game set in Will Wight's Cradle, played on a shared initiative timeline, with a browser app to play it.

- **Design:** `seed.md` (the overview), `battlefield.md`, `stats.md`, `techniques.md`, `paths.md`, `traits.md`.
- **App:** `index.html`, `styles.css`, `src/` (vanilla ES modules, no build step), served by `serve.py`. `claude_player.py` lets Claude play through the API.
- **Versions:** ideas get their own playable copy at `/v/<name>/`, listed at https://cradle.ben-stone.xyz/versions. A push to a branch named `v/<name>` publishes one. See `versions.md`.
- **Hosted at** https://cradle.ben-stone.xyz. Pushes to `main` that touch the app deploy automatically (`.github/workflows/deploy.yml`; ops notes in `.claude/skills/prod-ops/`).

## Run it locally

```bash
python serve.py 8123
```

Then open http://localhost:8123. Fights, builds and custom Paths are saved in the browser.

## Saved fights

Every fight played on the hosted game, on any version, is saved so it can be replayed: the board at the start, each choice by both sides, and the dice. See `fights.md`.

```bash
node tools/fights.mjs list
node tools/fights.mjs show ID
```

## Regression check

```bash
node tests/regress.mjs
```

Plays a few hundred seeded random fights and checks every preview, projection, reaction and resulting state against `tests/baseline.json`. A refactor should leave it matching; after an intended rule change, rerun with `--update` to save a new baseline (and `--dump DIR` on the old and new code to diff exactly what changed).

## Playing against the computer

"You face" at the top of the app picks which side is played for you, and by whom. The computer thinks in the browser, with no server and no Claude, and usually answers in well under a tenth of a second.

- **Level:** Easy, Medium or Hard. Weaker levels make the mistakes a newer player makes (missing a wind-up, not planning far ahead, running out of madra) rather than random ones.
- **Style:** each fighter has their own, or pick one: Balanced, Presser, Builder, Counterpuncher, Wall, Zoner, Gambler, Turtle. A built fighter gets the one its techniques suggest.
- **What it knows:** only what you could see in its place. Techniques stay unknown to it until you use them, and it rolls its own dice.
- **"What the computer weighed"**, folded under the choices, shows its favourite options for its last decision.

The code is `src/ai-*.js`: `ai-opponent.js` holds the levels and styles, `ai-search.js` the thinking. It reads every option and number from the engine, so new fighters and rules need no code there. After a rules change, `node tests/ai.mjs` checks it still plays by the rules and `node tools/tune.mjs` refits its judgement (a few minutes). `tools/arena.md` covers bulk test fights.

## Playing against Claude

Pick Claude under "You face", and how:

- **via the API:** the server asks the Claude API for each move, so no chat is needed. It needs `pip install anthropic` and a Claude API key, either in `ANTHROPIC_API_KEY` or in the file `anthropic.key` next to `serve.py` (`<CRADLE_DATA>/anthropic.key` on the hosted site). It uses Claude Opus 5.5 at medium effort; set `CRADLE_CLAUDE_MODEL` or `CRADLE_CLAUDE_EFFORT` to change that. The app shows what each fight has cost so far, and a folded "Claude's thinking" panel holds a summary of Claude's thinking, its note to itself, and its move for each recent decision.
- **via a chat:** Claude reads the board and sends moves with `tools/duel_wait.py` and `tools/duel_move.py` (add `--remote` to play on the hosted site; see `tools/duelsync.py`).
