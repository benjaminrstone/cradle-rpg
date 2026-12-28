// The table of steps in techniques.md, written from src/steps.js so the two can't disagree.
//   node tools/step_table.mjs          prints it
//   node tools/step_table.mjs --write  puts it in techniques.md
import { readFileSync, writeFileSync } from 'node:fs';
import { PATHS } from '../src/data.js';
import { STEPS, KINDS, stepsOf, mostOf, stepText } from '../src/steps.js';

const START = '<!-- steps -->';
const END = '<!-- /steps -->';
export function table() {
  const rows = ['| Technique | Step | One step | Most |', '| --- | --- | --- | --- |'];
  for (const p of Object.values(PATHS)) {
    for (const t of p.techniques.filter((x) => STEPS[x.id])) {
      for (const s of stepsOf(t.id)) rows.push(`| ${t.name} | ${s.kind === 'use' ? `New use: ${s.label}` : KINDS[s.kind].label} | ${stepText(t, s.key).replace(/^./, (c) => c.toUpperCase())} | ${mostOf(s)} |`);
    }
  }
  return rows.join('\n');
}
const file = new URL('../techniques.md', import.meta.url);
export const written = () => { const s = readFileSync(file, 'utf8'); return s.slice(s.indexOf(START) + START.length, s.indexOf(END)).trim(); };
if (process.argv[1] && process.argv[1].endsWith('step_table.mjs')) {
  if (!process.argv.includes('--write')) console.log(table());
  else {
    const s = readFileSync(file, 'utf8');
    writeFileSync(file, `${s.slice(0, s.indexOf(START) + START.length)}\n${table()}\n${s.slice(s.indexOf(END))}`);
  }
}
