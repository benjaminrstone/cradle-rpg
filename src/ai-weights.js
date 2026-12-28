// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered.
export const WEIGHTS = [3.119,-0.977,1.614,-1.46,1.549,-0.228,-0.314,1.626,0.961,0.401,0.791,0.111,-0.045,-0.062,0.49,-0.131];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":4.95,"closeFar":2.34,"close":0.911,"closeNear":0.252,"wait":0.0616,"small":0.338,"zone":2.74,"ruler":1.57,"area":1.29,"shot":0.645,"shotBusy":1.22,"drop":0.548,"stance":1.44,"stars":2.67,"launch":1.24,"pulse":0.518,"disrupt":0.676,"ring":0.715,"forge":9.99,"wall":1.03,"wallMore":0.182,"madra":1.65,"scarce":1.19,"leave":16.4,"lock":0.347,"tick":4.57,"stanceLoss":6.63,"jitter":3.26};
