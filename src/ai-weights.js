// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [2.905,-1.006,2.028,-1.463,1.761,-0.259,-0.252,1.662,1.298,0.374,0.769,0.074,-0.018,-0.152,0.487,-0.319,0.829];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":2.85,"closeFar":2.51,"close":0.715,"closeNear":0.374,"wait":0.0563,"small":0.429,"zone":2.38,"ruler":2.32,"area":1.58,"shot":1.07,"shotBusy":1.09,"drop":0.735,"stance":1.45,"stars":1.91,"launch":1.4,"pulse":0.555,"disrupt":0.836,"ring":0.417,"forge":11.2,"wall":1.16,"wallMore":0.185,"madra":1.73,"scarce":1.3,"leave":10.3,"lock":0.446,"tick":4.92,"stanceLoss":4.76,"jitter":3.14};
