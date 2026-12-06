"""Send Claude's move to the running duel. The app picks it up within a second.

Usage:
  python tools/duel_move.py strike
  python tools/duel_move.py dragonsBreath 12
  python tools/duel_move.py drop:burningCloak , strike     (several actions, comma-separated)
  python tools/duel_move.py block 4                        (reactions: take, dodge, block N, dodgeBlock N)
  python tools/duel_move.py offerDraw , wait 2               (offerDraw / withdrawDraw can go with any move)
  python tools/duel_move.py hollowSpear 10 @c12              (aim a single-target attack at a construct)
  python tools/duel_move.py wait 3 ~3                        (just move: a wait with a standing order)
  python tools/duel_move.py launch @away                     (Launch: where to land, a spot like @3, @toward or @away)
  python tools/duel_move.py myArea 12 @5                     (an area set at a spot: its centre; or @them)
  python tools/duel_move.py hollowSpear 10 ~hold:2           (standing order: ~keep ~stop ~toward ~away ~hold:N ~spot)
  python tools/duel_move.py keep                             (an area would catch you: keep your course, or: course ~away)
  python tools/duel_move.py redirect                         (Hollow King's Mantle reaction)
  python tools/duel_move.py strike                           (when the opponent steps out of Close: strike as they go, or: let)
  python tools/duel_move.py --remote strike                  (play on the hosted site; see tools/duelsync.py)
"""
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from duelsync import DUEL, load_state, send_move, take_remote_flag  # noqa: E402


def parse(args):
    # Actions are separated by commas, whether or not the commas are separate arguments:
    # `drop:hollowArmor , dropStars 1`, `drop:hollowArmor, dropStars 1` and one quoted string all work.
    actions = []
    for chunk in " ".join(args).split(","):
        current = chunk.split()
        if not current:
            continue
        target = next((c[1:] for c in current if c.startswith("@")), "")
        walk = next((c[1:] for c in current if c.startswith("~")), "keep")
        plain = [c for c in current if c[0] not in "@~"]
        amount = float(plain[1]) if len(plain) > 1 else 0
        actions.append({"key": plain[0], "amount": amount, "target": target, "walk": walk})
    return actions


def main():
    args = sys.argv[1:]
    remote = take_remote_flag(args)
    actions = parse(args)
    if not actions:
        print(__doc__)
        sys.exit(1)
    state = load_state(remote)
    if not state or not state.get("claudeToAct"):
        print("It isn't Claude's decision right now; move not sent.")
        sys.exit(1)
    if state.get("claudeVia") == "api":
        print("The app has Claude playing through the API, so the server makes this move; not sent.")
        sys.exit(1)
    move = {"id": uuid.uuid4().hex, "gameId": state["gameId"], "decision": state["decision"], "actions": actions}
    send_move(move, remote)
    (DUEL / "handled").write_text(f"{state['gameId']}:{state['decision']}", encoding="utf-8")
    print(f"Sent for decision {state['decision']}: " + ", ".join(
        a["key"] + (f" {a['amount']:g}" if a["amount"] else "") + (f" @{a['target']}" if a["target"] else "")
        + (f" ~{a['walk']}" if a["walk"] != "keep" else "") for a in actions))


if __name__ == "__main__":
    main()
