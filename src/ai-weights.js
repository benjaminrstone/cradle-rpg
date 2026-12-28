// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [2.89,-1.018,1.712,-1.475,1.809,-0.35,-0.453,1.691,1.069,0.46,0.755,0.13,0.253,-0.193,0.502,0.151,0.9];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"stepShot":0.349,"strike":3.27,"closeFar":2.8,"close":0.848,"closeNear":0.232,"wait":0.057,"small":0.353,"zone":2.52,"ruler":1.39,"area":1.77,"shot":0.739,"shotBusy":1.22,"drop":0.566,"stance":2.08,"stars":2.47,"launch":1.32,"pulse":0.701,"disrupt":0.812,"ring":1.09,"forge":7.91,"wall":0.969,"wallMore":0.17,"madra":1.54,"scarce":1.64,"leave":11.7,"lock":0.491,"tick":4.59,"stanceLoss":9.74,"jitter":3.54};
