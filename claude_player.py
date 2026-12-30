"""Claude as a player, through the Claude API.

While "Claude plays" is set to play via the API, serve.py hands every saved board to
AutoPlayer.on_state(). When it's Claude's decision, AutoPlayer asks the Claude API for a move
in a background thread and writes it where the app picks moves up (the same move.json the
chat scripts write). The design docs go in the system prompt, so Claude knows the rules.

Settings (all optional except the key):
  API key     ANTHROPIC_API_KEY, or the file <CRADLE_DATA>/anthropic.key
  model       CRADLE_CLAUDE_MODEL (default claude-opus-5-5)
  effort      CRADLE_CLAUDE_EFFORT: low, medium, high, xhigh or max (default medium)

Also holds describe(), the text board that both this and the chat scripts (tools/) show Claude.
"""
import json
import os
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DOCS = ["seed.md", "battlefield.md", "stats.md", "techniques.md", "paths.md", "traits.md"]
DEFAULT_MODEL = "claude-opus-5-5"
DEFAULT_EFFORT = "medium"
MAX_ATTEMPTS = 3
MAX_THOUGHTS = 12  # recent decisions kept per game for the app's thinking panel
# Dollars per million tokens: input, output, cache read, cache write (5-minute).
PRICES = {
    "claude-opus-5-5": (4.0, 20.0, 0.20, 5.0),
    "claude-sonnet-5-5": (2.0, 10.0, 0.20, 2.5),
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
}


# ---------- the board as text ----------


def pct(p):
    return f"{round(p * 100)}%"


def span_text(a):
    return f"segment {a['from']}" if a["from"] == a["to"] else f"segments {a['from']}-{a['to']}"


def fighter_line(f):
    # Some of what follows only exists in versions of the game with their own rules (versions.md).
    spent = f" (spent below {f['spentBelow']})" if f.get("spentBelow") is not None else ""
    lines = [
        f"{f['name']} ({f['path']}): health {f['health']}/{f['maxHealth']}, spirit {f['spirit']}/{f['maxSpirit']}, "
        f"madra {f['madra']}/{f['maxMadra']}{spent}, speed {f['speed']}, next turn t={f['nextTurn']}, "
        f"interrupt threshold {f['threshold']} (stances {f.get('stanceThreshold', '?')}; spiritual damage counts double), weapon {f['weapon'] or 'none'}"
    ]
    if f.get("spent"):
        lines.append(f"    SPENT: under {f['spentBelow']} madra, so attacks on them get +2 to hit and do 1.5x damage before reduction, and their Moves are slower")
    if f.get("dodges"):
        lines.append(f"    has dodged {f['dodges']} time(s) since their last turn: the next dodge is worth {f['dodges']} less Defense")
    if f.get("pushed"):
        lines.append(f"    dodges and blocks have pushed their next turn back {f['pushed']} ticks since their last one (4 at most; after that defending costs no time)")
    if f.get("cycling"):
        lines.append("    CYCLING: drawing in madra; attacks on them get +2 to hit and do 1.5x damage before reduction, and being hurt or defending breaks it off")
    for s in f["stances"]:
        nxt = f", next at t={s['nextBuildUp']}" if s.get("nextBuildUp") is not None else ""
        lines.append(f"    stance: {s['name']} (build-up {s['buildUp']}{nxt}, upkeep {s['upkeep']}/tick)")
    for c in f.get("constructs", []):
        stars = f", {c['stars']} stars left" if c.get("stars") is not None else ""
        lines.append(f"    construct {c['id']}: {c['name']} ({c['hp']} HP{stars})")
    for p in f.get("windups", []):
        boost = f", boosted +{p['boost']}" if p.get("boost") else ""
        area = p.get("area")
        where = ""
        if area:
            kind = "a beam" if area.get("shape") == "line" else "an area that fills (cover doesn't help)" if area.get("fills") else "a burst"
            aim = ", centred on whoever is winding it up when it lands" if area.get("aim") == "self" else ""
            where = f", {kind} over {span_text(area)}{aim}"
            if area.get("zone"):
                where += ", a zone that stays and pulses"
        lines.append(f"    winding up: {p['label']} ({p['madra']} madra committed{boost}{where}), lands t={p['lands']}")
    for z in f.get("zones", []):
        lines.append(f"    zone: {z['name']} over {span_text(z)}, until t={z['until']}" + (f", slows {round(z['slow'] * 100)}% inside" if z.get("slow") else ""))
    if f.get("segment") is not None:
        lines.append(f"    in segment {f['segment']}" + (" (in cover from the opponent)" if f.get("inCover") else ""))
    m = f.get("moving")
    if m:
        lines.append(f"    {'flying' if m.get('flight') else 'moving'} to segment {m['to']}, there at t={m['arrives']} (in segment {f.get('segment')} until then)")
    return "\n".join(lines)


def describe(s, served_version=None):
    """The board as text. Pass served_version to warn when the app tab runs older code."""
    gap = s.get("gap")
    apart = "sharing a segment" if gap == 0 else f"{gap} segment{'' if gap == 1 else 's'} apart"
    out = [f"=== t={s['time']}  range {s['range']} ({apart})  decision {s['decision']}  (Claude plays {s['claudeSide']}) ==="]
    ar = s.get("arena")
    if ar:
        bd = ar.get("bands") or {}
        cover = ", ".join(str(c) for c in ar.get("cover", []))
        out.append(
            f"Arena {ar['name']}: a strip of segments 1-{ar['segments']} in a row, a wall at each end. Close is the same segment, "
            f"Mid up to {bd.get('midUpTo', 2)} segments away, Far up to {bd.get('farUpTo', 5)}. Cover in segments {cover}: whoever stands there takes "
            f"-{ar.get('coverPenalty', 2)} to be hit from {ar.get('coverFrom', 2)}+ segments away, and bursts and beams from that far don't reach them. "
            f"Crown stars count as {ar.get('starHeight', 3)} segments further away."
        )
    if served_version is not None and s.get("codeVersion") != served_version:
        out.append("WARNING: the app tab is running old code; ask the user to reload (Ctrl+Shift+R).")
    if s.get("aura"):
        out.append("Aura left to cycle, by segment: " + ", ".join(f"{i + 1}: {a}" for i, a in enumerate(s["aura"])))
    if s.get("result"):
        out.append(f"FIGHT OVER: {s['result']}")
    for f in s["fighters"]:
        out.append(fighter_line(f))
    out.append("Queue: " + " | ".join(f"t={q['time']} {q['label']}" for q in s["queue"]))
    out.append("Recent log:")
    out.extend("    " + l for l in s["log"])
    if s.get("drawOffers"):
        out.append("Draw offered by: " + ", ".join(s["drawOffers"]) + " (draw happens when both offer)")
    if s.get("error"):
        out.append(f"ERROR: {s['error']}")
    p = s.get("prompt")
    if p:
        out.append(f"Prompt: {p['kind']} for {p['fighter']}")
    if s.get("options"):
        out.append("Options (key: label):")
        for o in s["options"]:
            slider = ""
            if o["slider"]:
                sl = o["slider"]
                slider = f" [{sl['label']} {sl['min']}-{sl['max']}, preview at {sl['previewAt']}]"
            status = f"  (unavailable: {o['reason']})" if not o["enabled"] else f"  (warning: {o['warning']})" if o.get("warning") else ""
            if o.get("point") and not o["enabled"]:
                status = "  (give it a direction)" if o["point"].get("line") else "  (give it a centre segment)" if o["point"].get("area") else "  (give it a destination)"
            out.append(f"  {o['key']}: {o['label']}{slider}{status}")
            if o.get("targets"):
                out.append("      can target: " + ", ".join(f"@{t['id']} {t['label']}" for t in o["targets"]))
            if o.get("step"):
                out.append(f"      can carry a step: add \">left\" or \">right\" to the target; you are there {o['step']['time']} ticks in, and it lands that much later, from there")
            for line in o["preview"]:
                out.append(f"      {line}")
            if o.get("point"):
                if o["point"].get("line"):
                    out.append(f"      direction: @left, @right, or @them (toward the opponent), e.g. {o['key']} @them")
                elif o["point"].get("area"):
                    out.append(f"      centre: a segment number (e.g. {o['key']} @6), or @them for the opponent's segment now")
                else:
                    out.append(f"      destination: @toward, @away, @left, @right, or a segment number (e.g. {o['key']} @4)")
                for way, w in (o["point"].get("ways") or {}).items():
                    status = "" if w["enabled"] else f" (unavailable: {w['reason']})"
                    warn = f" (warning: {w['warning']})" if w.get("warning") else ""
                    out.append(f"      @{way}{status}{warn}: " + " / ".join(w["preview"][:3]))
    if s.get("reaction"):
        r = s["reaction"]
        a = r["attack"]
        out.append(
            f"Incoming: {r['attacker']}'s {a['name']}: {a['hits']} hit(s) of {a['damage']} {a.get('dtype', '')}"
            f"{', area (no roll)' if a['area'] else ''}, sharpness {a['sharpness']}"
        )
        if r.get("pulse"):
            pu = r["pulse"]
            broken = ", ".join(f"{x['name']} ({x['cost']})" for x in pu["breaks"]) or "nothing"
            out.append(f"  pulse of {pu['madra']} madra: cancels things costing up to {pu['madra'] / 2} -> breaks {broken}; 'block N' takes {r['block']['soakPerMadra']:g}N off its strength")
        if r.get("construct"):
            cn = r["construct"]
            out.append(f"  aimed at {cn['name']} ({cn['hp']} HP): no dodge; 'block N' reinforces it")
        each = " on each hit" if a["hits"] > 1 and "+" not in str(r["take"]["damageEach"]) else ""
        out.append(f"  take: {pct(r['take']['chance'])} to hit, {r['take']['damageEach']} damage{each} after reduction (and any barrier)")
        d = r["dodge"]
        if d.get("available") is not False:
            st = d.get("step")
            if st and st.get("escapes"):
                out.append(f"  dodge: you're on its edge, so you step out of it into segment {st['to']} and it misses; next turn +{d['delay']}")
            elif st:
                out.append(f"  dodge: no way out of it from here, so it only cuts the damage by {pct(st['reduction'])}; next turn +{d['delay']}")
            else:
                out.append(f"  dodge: {pct(d['chance'])} to hit on every hit (+{d['bonus']} Defense), next turn +{d['delay']}{', or half of that if it misses' if d.get('slips') else ''}")
        b = r["block"]
        if r.get("effect") == "disrupt":
            pass  # nothing for a block to soak
        elif b["maxMadra"] <= 0:
            out.append("  block: not possible, no madra to spend")
        else:
            most = f"{b['zeroAt']} soaks everything" if b.get("zeroAt") is not None else f"even {b['maxMadra']} lets some through"
            out.append(
                f"  block N: costs N madra and soaks {b['soakPerMadra']}N damage in all, across every hit{'' if a['area'] else ', spent even if it misses'} (N up to {b['maxMadra']}; {most}), next turn +{b['delay']}"
            )
            if d.get("available") is not False:
                out.append("  dodgeBlock N: both at once (the dodge's effect and time, plus the block; a step that gets you out saves the block)")
        if r.get("effect") == "disrupt":
            out.append("  (no damage: if it hits, it breaks your wind-ups and stances)")
        rd = r.get("redirect") or {}
        if rd.get("shown"):
            out.append(f"  redirect: throw it back for {rd['cost']} madra" + ("" if rd.get("available") else " (not enough madra)"))
    if s.get("opportunity"):
        op = s["opportunity"]
        st = op["strike"]
        out.append(f"{op['mover']} is moving out of the segment you share. Strike as they go? Lands at once: {pct(st['chance'])} to hit, {st['damage']} damage;"
                   f" your next turn comes {st['delay']} later{' (breaks their wind-ups)' if st['interrupts'] else ''}.")
        out.append("  strike / let")
    return "\n".join(out)


# ---------- the request ----------

INSTRUCTIONS = """You are playing Cradle Duel, a dueling game set in Will Wight's Cradle, against a human. You control one fighter; play to win.

Each time your fighter has a decision, you get the board as text: both fighters, the shared initiative queue, the recent log, and what you're deciding: your options (on your turn), an incoming attack (a reaction), or a chance to strike an opponent who moves out of the segment you share. The numbers on the board and in each option's preview come from the game itself; trust them over anything in the design docs below. The docs explain the rules and the thinking behind them.

Answer every decision by calling make_move once. Each action has a key, an amount and a target:
- On your turn, the key is an option key from the Options list. amount is the slider value (e.g. madra to commit) when the option has a slider, else 0.
- target is for options that need one, and is what follows "@" on the board without the "@": a construct id ("c12"); for move and Launch, "toward", "away", "left", "right" or a segment number ("4"); for an area set at a point, its centre segment number or "them"; for a beam, "left", "right" or "them". Leave it "" when there's nothing to aim. An option that can carry a step takes ">left" or ">right" after its target (">left" alone, or "c12>right").
- Moving is its own action: the move option takes you one segment, and you are there when it finishes. Techniques don't move you, except a Striker technique that carries a step: you step one segment first, and it winds up that much longer and lands from where you then are. A strike reaches your own segment or the next one, and from the next one it carries you into the opponent's segment as it lands. If they have got further away by then it lands short, and you still go one segment after them.
- In a reaction, the key is take, dodge, block (amount N), dodgeBlock (amount N), or redirect when it's shown.
- When the opponent moves out of a segment you share, you get the chance to strike as they go: the key is strike or let.
- You can send several actions in order, e.g. dropping a stance ("drop:burningCloak") and then striking.
- offerDraw or withdrawDraw can go alongside any move. A draw happens only when both sides offer.

An option marked unavailable can't be chosen. If your last move was rejected, the board says why under ERROR; pick something else.

Use the plan field for a short note to yourself (a sentence or two): what you're setting up, what you've learned about the opponent. You'll see it at your next decision. The app has a folded-away panel where your opponent can choose to read this note and a summary of your thinking; play as you would anyway.

The design docs follow."""

MOVE_TOOL = {
    "name": "make_move",
    "description": "Make your fighter's move for this decision: one or more actions, applied in order.",
    "strict": True,
    "input_schema": {
        "type": "object",
        "additionalProperties": False,
        "required": ["actions", "plan"],
        "properties": {
            "actions": {
                "type": "array",
                "description": "The actions, in order.",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["key", "amount", "target"],
                    "properties": {
                        "key": {"type": "string", "description": "An option key, a reaction (take, dodge, block, dodgeBlock, redirect), strike or let, offerDraw or withdrawDraw."},
                        "amount": {"type": "number", "description": "Slider value or block size; 0 when there is none."},
                        "target": {"type": "string", "description": "Construct id, toward, away, left, right, them, a segment number, or \"\"; with \">left\" or \">right\" after it for a step."},
                    },
                },
            },
            "plan": {"type": "string", "description": "A short note to yourself for your next decisions."},
        },
    },
}


def system_blocks(folder=ROOT):
    docs = []
    for name in DOCS:
        path = folder / name
        if path.exists():
            docs.append(f"<doc name=\"{name}\">\n{path.read_text(encoding='utf-8')}\n</doc>")
    return [
        {"type": "text", "text": INSTRUCTIONS},
        # Stable across every decision, so it's cached: later decisions pay a tenth for it.
        {"type": "text", "text": "\n\n".join(docs), "cache_control": {"type": "ephemeral"}},
    ]


def cost_of(model, usage):
    prices = PRICES.get(model)
    if not prices:
        return None
    pin, pout, pread, pwrite = prices
    return (
        usage.input_tokens * pin
        + usage.output_tokens * pout
        + (usage.cache_read_input_tokens or 0) * pread
        + (usage.cache_creation_input_tokens or 0) * pwrite
    ) / 1e6


# ---------- the player ----------


class AutoPlayer:
    def __init__(self, data_dir, write_move, docs=ROOT):
        self.docs = docs  # the folder whose design docs Claude reads
        self.data_dir = Path(data_dir)
        self.write_move = write_move
        self.lock = threading.Lock()
        self.busy = None  # decision key being thought about
        self.latest = None  # the newest board, to look at again when a thought finishes
        self.tries = {}  # decision key -> {"attempts": n, "sent": move id or None}
        self.plans = {}  # game id -> Claude's note to itself
        self.thoughts = {}  # game id -> Claude's recent decisions: thinking summary, note and move
        self.spent = {}  # game id -> dollars so far
        self.error = ""
        self.client = None
        self.client_key = None

    # Settings are read each time, so adding the key file doesn't need a restart.
    def api_key(self):
        key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
        if not key:
            try:
                key = (self.data_dir / "anthropic.key").read_text(encoding="utf-8").strip()
            except OSError:
                key = ""
        return key

    def model(self):
        return os.environ.get("CRADLE_CLAUDE_MODEL", "").strip() or DEFAULT_MODEL

    def effort(self):
        return os.environ.get("CRADLE_CLAUDE_EFFORT", "").strip() or DEFAULT_EFFORT

    def problem(self):
        """Why the API player can't play, or '' when it can."""
        try:
            import anthropic  # noqa: F401
        except ImportError:
            return "The server is missing the anthropic package (pip install anthropic)."
        if not self.api_key():
            return f"The server has no Claude API key (set ANTHROPIC_API_KEY or put it in {self.data_dir / 'anthropic.key'})."
        return ""

    def status(self, game_id=None):
        problem = self.problem()
        spent = self.spent.get(game_id)
        return {
            "available": not problem,
            "problem": problem,
            "model": self.model(),
            "thinking": self.busy is not None,
            "error": self.error,
            "spent": None if spent is None else round(spent, 2),
            "thoughts": self.thoughts.get(game_id, []),
        }

    def on_state(self, s):
        """Look at a newly saved board; start thinking if it's Claude's decision."""
        with self.lock:
            self.latest = s
            if s.get("claudeVia") != "api" or not s.get("claudeToAct") or s.get("result"):
                return
            if self.busy or self.problem():
                return
            key = f"{s['gameId']}:{s['decision']}"
            tries = self.tries.get(key)
            if tries:
                # Try again only when the app took our last move and rejected it.
                rejected = tries["sent"] and s.get("error") and s.get("lastMoveId") == tries["sent"]
                if not rejected or tries["attempts"] >= MAX_ATTEMPTS:
                    if rejected:
                        self.error = "Claude couldn't find a valid move. Play this one yourself, or try again."
                    return
            else:
                tries = self.tries[key] = {"attempts": 0, "sent": None}
                if len(self.tries) > 500:
                    self.tries = {key: tries}
            tries["attempts"] += 1
            self.busy = key
            self.error = ""
        threading.Thread(target=self.think, args=(s, key, tries), daemon=True).start()

    def retry(self):
        """Forget the current decision's failed attempts and think again."""
        with self.lock:
            s = self.latest
            self.error = ""
            if s:
                self.tries.pop(f"{s['gameId']}:{s['decision']}", None)
        if s:
            self.on_state(s)

    def think(self, s, key, tries):
        try:
            actions, plan, thinking = self.ask(s)
            move = {"id": uuid.uuid4().hex, "gameId": s["gameId"], "decision": s["decision"], "actions": actions}
            # Record the thought before sending the move, so the app finds it when the move lands.
            recent = self.thoughts.setdefault(s["gameId"], [])
            recent.append({
                "decision": s["decision"],
                "time": s.get("time"),
                "kind": (s.get("prompt") or {}).get("kind"),
                "thinking": thinking,
                "plan": plan,
                "move": ", ".join(a["key"] + (f" {a['amount']:g}" if a["amount"] else "") + (f" @{a['target']}" if a["target"] else "") for a in actions),
            })
            del recent[:-MAX_THOUGHTS]
            if len(self.thoughts) > 20:
                self.thoughts = {s["gameId"]: recent}
            self.write_move(json.dumps(move).encode())
            tries["sent"] = move["id"]
            self.plans[s["gameId"]] = plan
        except Exception as e:  # noqa: BLE001 - anything that goes wrong is shown in the app
            self.error = explain(e)
            print(f"[claude] {key}: {self.error}", flush=True)
        finally:
            with self.lock:
                self.busy = None
                latest = self.latest
            if latest is not s:
                self.on_state(latest)

    def ask(self, s):
        import anthropic

        key = self.api_key()
        if self.client is None or self.client_key != key:
            self.client = anthropic.Anthropic(api_key=key)
            self.client_key = key
        board = describe(s)
        plan = self.plans.get(s["gameId"])
        if plan:
            board += f"\n\nYour note from your last decision: {plan}"
        messages = [{"role": "user", "content": board}]
        model = self.model()
        started = time.time()
        thinking = []
        for _ in range(2):
            response = self.client.beta.messages.create(
                model=model,
                max_tokens=16000,
                system=system_blocks(self.docs),
                tools=[MOVE_TOOL],
                messages=messages,
                output_config={"effort": self.effort()},
                # Summaries of Claude's thinking, shown folded away in the app. Without this the
                # model still thinks, but the API leaves the text out.
                thinking={"type": "adaptive", "display": "summarized"},
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
            )
            cost = cost_of(model, response.usage)
            if cost is not None:
                self.spent[s["gameId"]] = self.spent.get(s["gameId"], 0) + cost
            u = response.usage
            print(
                f"[claude] decision {s['decision']}: {time.time() - started:.0f}s, in {u.input_tokens} "
                f"(cache read {u.cache_read_input_tokens or 0}, write {u.cache_creation_input_tokens or 0}), "
                f"out {u.output_tokens}" + (f", ${cost:.3f}" if cost is not None else ""),
                flush=True,
            )
            if response.stop_reason == "refusal":
                raise RuntimeError("Claude declined to answer this one.")
            thinking += [b.thinking for b in response.content if b.type == "thinking" and b.thinking]
            call = next((b for b in response.content if b.type == "tool_use" and b.name == "make_move"), None)
            if call:
                return (*clean(call.input), "\n\n".join(thinking).strip())
            # No move: ask once more, keeping the reply so the history stays as it was.
            messages = messages + [
                {"role": "assistant", "content": response.content},
                {"role": "user", "content": "Please answer by calling make_move."},
            ]
        raise RuntimeError("Claude answered without making a move.")


def clean(move):
    actions = []
    for a in move.get("actions") or []:
        k = str(a.get("key", "")).strip()
        if not k:
            continue
        target = str(a.get("target") or "").strip().lstrip("@")
        actions.append({"key": k, "amount": float(a.get("amount") or 0), "target": target})
    if not actions:
        raise RuntimeError("Claude's move had no actions.")
    return actions, str(move.get("plan") or "")[:600]


def explain(e):
    import anthropic

    if isinstance(e, anthropic.AuthenticationError):
        return "The Claude API refused the key. Check the server's API key."
    if isinstance(e, anthropic.PermissionDeniedError):
        return "The Claude API key isn't allowed to use this model."
    if isinstance(e, anthropic.RateLimitError):
        return "The Claude API is rate-limiting this key. Wait a moment and try again."
    if isinstance(e, anthropic.BadRequestError):
        return f"The Claude API rejected the request: {e.message}"
    if isinstance(e, anthropic.APIStatusError):
        return f"The Claude API had an error ({e.status_code}). Try again."
    if isinstance(e, anthropic.APIConnectionError):
        return "The server couldn't reach the Claude API. Try again."
    return str(e) or type(e).__name__
