// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered, growing.
export const WEIGHTS = [3.045,-1.019,2.086,-1.473,1.945,-0.061,-0.377,1.588,1.35,0.43,0.57,0.317,0.134,-0.047,0.577,-0.185,0.755];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"stepShot":0.309,"strike":3.51,"closeFar":3.92,"close":0.927,"closeNear":0.262,"wait":0.0856,"small":0.439,"zone":1.87,"ruler":2.22,"area":1.74,"shot":1.21,"shotBusy":1.07,"drop":0.546,"stance":1.46,"stars":3.09,"launch":1.54,"pulse":0.667,"disrupt":0.833,"ring":0.533,"forge":11.2,"wall":1.15,"wallMore":0.269,"madra":1.98,"scarce":1.2,"leave":13.2,"lock":0.388,"tick":4.35,"stanceLoss":4.66,"jitter":2.71};
