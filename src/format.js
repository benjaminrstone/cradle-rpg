// Number formatting shared by the engine's text and the UI.
export const fmt = (n) => (Math.round(n * 10) / 10).toString();
export const pct = (p) => `${Math.round(p * 100)}%`;
// A distance on the lane: "1 step", "3 steps".
export const steps = (n) => `${n} step${n === 1 ? '' : 's'}`;
// How far apart two fighters are: "Close" (the same spot) or "3 steps apart".
export const apart = (n) => (n === 0 ? 'Close' : `${steps(n)} apart`);
