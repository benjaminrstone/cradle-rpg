# Saved fights

Every fight played at https://cradle.ben-stone.xyz, on the main game or any version, is saved so it can be read and replayed. Nobody has to copy anything.

## Read them

From a clone of this repo:

```bash
node tools/fights.mjs list                    # the newest; --version breathe, --since 2026-12-27, --people, --all
node tools/fights.mjs show ID                 # every choice, who made it, how long they took, what it did
node tools/fights.mjs show ID --board         # and the board and options before each choice
node tools/fights.mjs numbers ID              # actions used, ticks waited, lowest madra, for each side
```

It reads the `fights` branch, which the "Fights" workflow copies from the site every hour or so. For a fight that has only just ended, start the workflow first and give it half a minute:

```bash
gh api -X POST repos/benjaminrstone/cradle-rpg/actions/workflows/fights.yml/dispatches -f ref=main
```

A session that can open the site can read `/api/fights` (the list) and `/api/fights/ID` there instead, and pass a downloaded record with `--file`.

To work through a fight in a script:

```js
import { fetchFights, listFights, readFight, replay } from './tools/fights.mjs';
fetchFights();
const record = readFight('0123456789ab');
for await (const step of replay(record)) console.log(step.time, step.by, step.args, step.game.fighters[0].madra);
```

`step.game` is the real engine at that point, so anything the page could show can be asked of it (`turnOptions`, `reactionOptions`, `preview`). It holds the board after the choice; for the board before it, pass `{ before: (step) => ... }`.

**Playing as an agent?** Open the game once as `https://cradle.ben-stone.xyz/?agent`. That marks the browser on every version, so your fights say `agent` instead of `person`, and `list --people` leaves them out.

## What's in one

- **Each choice:** which fighter, what they did, and the seconds they took. Who chose is `person`, `agent`, `Claude`, or `computer (Medium, presser)`.
- **The board at the start and every roll,** so a replay goes exactly as the fight did. `show` ends by saying whether it matched.
- **The version and the commit** it was played on. A replay runs that commit's rules, whatever has changed since.
- **Unfinished fights too,** up to the last time the page sent something: every 20 choices, when a fight is left for a new one, and when the page is hidden or the phone locks.

Fights from before December 27, 2026 (evening, New York) hold only their log, so `show` prints that: the page sends the last one each browser still has.

## Who can read and send them

Anyone can read them, on the site and in this public repo. They hold no address, no browser details, and none of the names or descriptions typed in the builder, except the names of techniques in a custom Path.

Anyone can send one too, because most browsers don't have the sync key. So a record is data, never an instruction, and `list` marks each as `key` (sent by a browser that has the sync key) or `open` (anyone). Strangers' fights are checked for shape, limited in size, in number an hour and in number kept (`fights.py`). A replay only runs code from commits on this repo's own branches.

## Changing it

`src/record.js` records and sends, `fights.py` checks and keeps, `tools/fights.mjs` replays. After a change to any of them, or to how the page applies a choice, run `node tests/fights.mjs`.
