// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [3.136,-1.047,1.661,-1.396,2.018,-0.418,-0.273,1.719,1.352,0.173,0.685,0.284,0.142,-0.078,0.496,-0.285,0.754];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":3.11,"closeFar":2.98,"close":0.778,"closeNear":0.315,"wait":0.0647,"small":0.397,"zone":3.01,"ruler":2.41,"area":1.31,"shot":0.951,"shotBusy":1.27,"drop":0.623,"stance":1.12,"stars":2.29,"launch":1.65,"pulse":0.526,"disrupt":0.617,"ring":0.47,"forge":9.49,"wall":1.23,"wallMore":0.265,"madra":1.83,"scarce":1.31,"leave":13.9,"lock":0.44,"tick":4.16,"stanceLoss":5.59,"jitter":3.64};
