// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [2.844,-1.072,1.681,-1.422,1.743,-0.043,-0.52,1.758,1.342,0.518,0.545,0.245,0.05,-0.042,0.447,0.069,0.676];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"stepShot":0.319,"strike":3.47,"closeFar":2.42,"close":1.48,"closeNear":0.269,"wait":0.0687,"small":0.385,"zone":2.54,"ruler":1.82,"area":2.11,"shot":1.21,"shotBusy":1.46,"drop":0.414,"stance":2,"stars":3.22,"launch":0.998,"pulse":0.674,"disrupt":0.751,"ring":0.519,"forge":10.6,"wall":0.907,"wallMore":0.239,"madra":2.17,"scarce":0.995,"leave":12.9,"lock":0.4,"tick":4.09,"stanceLoss":3.24,"jitter":2.62};
