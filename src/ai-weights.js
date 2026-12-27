// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered.
export const WEIGHTS = [3.296,-0.94,1.116,-1.447,1.219,-0.146,-0.465,1.701,0.765,0.552,0.556,0.184,-0.005,-0.067,0.561,-0.194];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":2.98,"closeFar":3.55,"close":0.846,"closeNear":0.289,"wait":0.0696,"small":0.587,"zone":2.19,"ruler":2.71,"area":2.32,"shot":1.04,"shotBusy":1.58,"drop":0.393,"stance":1.83,"stars":1.28,"launch":1.46,"pulse":1.02,"disrupt":0.897,"ring":1.38,"forge":5.54,"wall":1.56,"wallMore":0.282,"madra":1.16,"scarce":1.22,"tick":5.13,"stanceLoss":4.45,"jitter":3.14};
