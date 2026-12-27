// The road's first fight, on the page: Kral plays himself, a bar above the board follows the
// advancement, and the fight opens and closes with a few words. The rules it needs are in
// engine.js (openWith), the setup is in road-fights.js, and Kral's thinking is in road-ai.js.
import { Game, fmt } from './engine.js';
import { roadFight, roadEnds, ROAD } from './road-fights.js';
import { applyChoice } from './ai-sim.js';
import { think } from './road-ai.js';

const KRAL = 1;
const PAUSE = 650;   // a beat before he acts, so you can see what just happened
const KINDS = { advance: 'Kral catches you advancing', plain: 'The same fight, nothing building' };
const state = { kind: load(), intro: true, timer: null, rerender: () => {}, get: () => null, count: null };

function load() {
  try { return localStorage.getItem('roadKind') === 'plain' ? 'plain' : 'advance'; } catch { return 'advance'; }
}

export const roadDefs = () => roadFight(state.kind);

export function newRoadFight() {
  const g = new Game(roadDefs(), Math.random, ROAD);
  g.road = state.kind;
  state.intro = true;
  return g;
}

export const sameRoadFight = (saved) => saved.road === state.kind && saved.arena && saved.arena.name === ROAD.name;
export { ROAD };
export const resumed = (g) => { state.intro = g.decision <= 1; };

export function initRoad(get, rerender, restart) {
  state.get = get;
  state.rerender = rerender;
  const pick = document.getElementById('road-kind');
  pick.innerHTML = Object.entries(KINDS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('');
  pick.value = state.kind;
  const choose = (kind) => {
    state.kind = kind;
    pick.value = kind;
    try { localStorage.setItem('roadKind', kind); } catch { /* storage unavailable */ }
    restart();
  };
  pick.addEventListener('change', () => choose(pick.value));
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-road-begin]')) { state.intro = false; rerender(); }
    const k = e.target.closest('[data-road-kind]');
    if (k) choose(k.dataset.roadKind);
  });
}

// Is the choice on the board Kral's? Also true while the opening words are up, so nothing can
// be picked behind them.
export const kralToAct = (g) => !!g.prompt && g.prompt.kind !== 'over' && (state.intro || g.prompt.fighter === KRAL);

// Who chooses for a fighter, for the fight's record.
export const playedBy = (i) => (i === KRAL ? 'computer (Kral, road-ai)' : 'person');

// Call after every render: ends the fight when Kral runs, or lets him choose.
export function syncRoad(g) {
  clearTimeout(state.timer);
  if (roadEnds(g)) { state.rerender(); return; }
  if (state.intro || !g.prompt || g.prompt.kind === 'over' || g.prompt.fighter !== KRAL) return;
  const decision = g.decision;
  state.timer = setTimeout(() => {
    if (state.get() !== g || g.decision !== decision) return;
    applyChoice(g, think(g, KRAL).choice);
    state.rerender();
  }, PAUSE);
}

const projectOf = (f) => { const w = f.windups.find((x) => x.project); return { w, p: w ? w.project : f.paused }; };

export function roadPanel(g) {
  if (state.intro) {
    if (g.road === 'plain') {
      return `<div class="prompt-title theme-flame">Kral finds you</div>
        <p>You're Lindon, with nothing building this time. Same Kral, same madra. Beat him.</p>
        <button class="primary" data-road-begin>Begin</button>`;
    }
    const { p } = projectOf(g.fighters[0]);
    return `<div class="prompt-title theme-flame">Kral finds you too early</div>
      <p>You're Lindon, partway through advancing to Highgold. It needs ${p.steps} more steps of ${p.ticks} ticks, and Kral has come to stop it.</p>
      <ul class="road-points">
        <li>It builds by itself while you act.</li>
        <li>One hit of <b>${fmt(g.threshold(g.fighters[0]))} or more</b> breaks the step you're on. Finished steps are safe.</li>
        <li>After a break you can <b>resume</b>, for ${p.madra} madra and that step again.</li>
        <li>Finish it and you're a Highgold in the middle of the fight. After that Kral runs, once you've hurt him and he's at half health or nearly out of madra. Until then he fights to the end.</li>
        <li>You can't dodge or block Kral's gas. A big cloud breaks the step, so be out of it when it pulses.</li>
      </ul>
      <button class="primary" data-road-begin>Begin</button>`;
  }
  const p = g.prompt;
  const a = p.kind === 'reaction' ? p.attack : null;
  return `<div class="prompt-title theme-venom">Kral ${a ? 'reacts' : 'is choosing'}</div>
    ${a ? `<div class="incoming theme-flame"><b>Your ${a.profile.name}</b> is landing.</div>` : ''}
    <p class="waiting"><span class="dot"></span>${a ? 'He decides how to take it…' : 'He decides what to do…'}</p>`;
}

export function roadOver(g) {
  const [me, kral] = g.fighters;
  const won = g.result.winner === 0;
  const advanced = !!me.grew;
  const line = g.result.draw ? 'You both go down.'
    : won ? (g.result.ran ? 'Kral has seen enough, and runs.' : 'Kral goes down.')
    : 'Kral leaves you in the dirt.';
  const what = g.road === 'plain' ? '' : advanced ? "You're a Highgold." : won ? "You didn't even need to finish advancing." : 'You never finished advancing.';
  const other = g.road === 'plain' ? 'advance' : 'plain';
  return `<div class="prompt-title">${won ? 'You win' : g.result.draw ? 'Nobody wins' : 'You lose'}</div>
    <p class="big">${line}</p><p>${what} ${fmt(g.time)} ticks, ${fmt(Math.max(0, me.health))} health left to his ${fmt(Math.max(0, kral.health))}.</p>
    <button class="primary" data-restart>Fight again</button> <button data-road-kind="${other}">${other === 'plain' ? 'Try it with nothing building' : 'Try it with the advancement'}</button>`;
}

// The bar above the board: the steps, and what would break the one under way.
export function renderRoadBar(g) {
  const el = document.getElementById('road-bar');
  if (!el) return;
  const me = g.fighters[0];
  const { w, p } = projectOf(me);
  el.hidden = g.road === 'plain' || (!p && !me.grew);
  if (el.hidden) return;
  if (me.grew) {
    el.className = 'panel road-bar done';
    el.innerHTML = `<b>Highgold</b><span>Body and Spirit ×1.5 (placeholder). Hurt Kral: he runs at half health, or nearly out of madra.</span>`;
    return;
  }
  const pips = Array.from({ length: p.steps }, (_, i) => {
    const n = i + 1;
    const fill = n < p.step ? 1 : n === p.step && w ? Math.min(1, Math.max(0, (g.time - w.start) / (w.end - w.start))) : 0;
    return `<span class="pip${n < p.step ? ' safe' : n === p.step && !w ? ' broken' : ''}"><i style="width:${fill * 100}%"></i></span>`;
  }).join('');
  const left = w ? w.end - g.time + (p.steps - p.step) * p.ticks : (p.steps - p.step + 1) * p.ticks;
  el.className = `panel road-bar${w ? '' : ' off'}`;
  el.innerHTML = `<b>${w ? 'Advancing' : 'Broken off'}</b><span class="pips">${pips}</span>
    <span>${w ? `Highgold in ${fmt(left)} ticks · a hit of ${fmt(g.threshold(me))} or more breaks this step` : `Resume on your turn: ${p.madra} madra, then ${fmt(left)} ticks to go`}</span>`;
}
