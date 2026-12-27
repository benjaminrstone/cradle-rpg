// Written by tools/tune.mjs, which fits these numbers to the rules as they are.
// How much each measure of a position counts (ai-eval.js), in the same order:
// health, healthLow, spirit, spiritLow, madra, madraLow, soon, threat, stars, barrier, offence, race, upkeep, gassed, invested, cornered.
export const WEIGHTS = [3.107,-1.029,1.005,-1.455,1.506,-0.271,-0.204,1.74,0.612,0.621,0.545,0.53,-0.057,-0.023,0.405,-0.188];
// How readily the quick player (ai-quick.js) does each thing, and what madra and time are worth to it.
export const QUICK = {"strike":2.6,"closeFar":3.14,"close":0.796,"closeNear":0.271,"wait":0.0726,"small":0.553,"zone":2.57,"ruler":3.06,"area":2.52,"shot":1.18,"shotBusy":2.22,"drop":0.472,"stance":1.78,"stars":1.55,"launch":0.974,"pulse":0.826,"disrupt":0.806,"ring":0.924,"forge":5.32,"wall":1.48,"wallMore":0.329,"madra":1.16,"scarce":1.3,"leave":8,"lock":0.425,"tick":4.58,"stanceLoss":5.11,"jitter":3.51};
