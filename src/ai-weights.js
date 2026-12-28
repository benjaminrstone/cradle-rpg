// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [2.891,-0.994,2.039,-1.558,1.756,-0.521,-0.51,1.819,1.187,0.18,0.68,0.116,0.168,-0.113,0.717,-0.149,0.949];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":3.59,"closeFar":1.95,"close":0.813,"closeNear":0.257,"wait":0.0502,"small":0.37,"zone":2.55,"ruler":1.87,"area":1.63,"shot":0.902,"shotBusy":1.08,"drop":0.493,"stance":2.04,"stars":2.74,"launch":1.21,"pulse":0.809,"disrupt":0.809,"ring":1.01,"forge":9.34,"wall":1.18,"wallMore":0.209,"madra":1.57,"scarce":0.97,"leave":12.9,"lock":0.437,"tick":4.87,"stanceLoss":5.71,"jitter":2.44};
