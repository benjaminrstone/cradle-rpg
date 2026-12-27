# Playable versions, side by side

The main game stays at https://cradle.ben-stone.xyz. Any idea can have its own playable copy beside it at `/v/<name>/`, and https://cradle.ben-stone.xyz/versions lists them all. Try things in a version; merge to `main` only what has earned a place.

## Publish

1. Start from an up-to-date `main` (`git fetch origin main && git merge origin/main`). A branch from before this file existed can't publish until it has.
2. Add a `version.json` at the top of the repo. The list and the game show these words, so write them for a player:

   ```json
   { "title": "Dry endgame", "summary": "Strikes cost no madra, so a fight doesn't stall once both pools are empty." }
   ```

   The title can have 30 characters and the summary 200. Say what differs from the main game, in one line.
3. Push to a branch called `v/<name>`: `git push origin HEAD:v/<name>`. The name is up to 30 lower-case letters, digits and hyphens, and becomes the address.

The "Version" run on that commit checks and publishes it, then opens the public address. When it's green, it's playable:

```bash
gh api 'repos/benjaminrstone/cradle-rpg/actions/workflows/version.yml/runs?per_page=5' --jq '.workflow_runs[] | [.display_title, .status, .conclusion, .html_url] | @tsv'
```

## Update

Push to the branch again. Open tabs show the "reload" banner, and a fight in progress carries on if the new rules can still read it (otherwise a new one starts). Merging to `main` doesn't change any version: to pick up something from `main`, merge it into the version's branch and push.

## Retire

Add `"retired": true` to `version.json` and push. The address then says the version is gone, and the branch stays as a record. Deleting the branch on GitHub does the same, but cloud sessions can't delete branches. Fights it saved on the server stay in the data folder.

When a version wins, merge it to `main` **without its `version.json`**, then retire it.

## What a version can change

Published: `index.html`, `styles.css`, `src/*.js` (no subfolders) and the six design docs. Everything else always comes from `main`: `serve.py`, `fights.py`, `versions.py`, `claude_player.py` and the workflows. So a broken version can't take down the main game or another version. To change one of those files, merge the change to `main`.

- **Addresses in the code:** write `api/state` and `src/main.js` without a leading slash, or they'd reach the main game. The check refuses `/api/` and `/src/`.
- **Saves:** each version has its own fights, builds, Paths and settings, starting empty. The server gives each version its own `localStorage` (`version-chip.js`), so use `getItem` and `setItem` as usual and don't add the version's name yourself. Don't use `indexedDB`, cookies or `sessionStorage`, which all versions share.
- **Which version is this?** The server adds the label by the page's heading. Leave `.topbar h1` in the page, or the label goes at the very top.
- **Trust:** all versions share one site, so a version's scripts could reach the sync key in the browser. Publish only code written for this project.

## Saved fights

Every fight is saved as a replay (`fights.md`), as long as the version keeps `src/record.js` and what `main.js` does with it: `track(game, playedBy)` when a fight starts or is restored, `sendFight(game)` after every change, and `rescueFights()` on load. A version with its own page or opponent has to do the same, with a `playedBy` that names who chooses. New ways to choose, beyond `act`, `react`, `opportunity` and `setDrawOffer`, need adding to `METHODS` in `src/record.js`, `fights.py` and `tools/fights.mjs`.

## Claude as an opponent

It works in every version, with the same key, and each version has its own game going, so two versions don't mix. Claude reads that version's own design docs, so keep them true to its rules. Its short instructions and the way the board is written out for it are in `claude_player.py`, which is always `main`'s: a version that adds a new kind of choice or new state to the board needs that part merged to `main` before Claude can see it. For Claude in a chat, put the version's address in `.duel/remote.json` as the `url` (`https://cradle.ben-stone.xyz/v/<name>`).

## Try it locally

`python3 serve.py 8123` serves your branch as the main game. To see several at once, put copies in `versions/<name>/` (not in git) and open `/versions`. After changing the server or the publishing scripts, run `python3 tests/versions.py`.
