// Checks that the game's scripts would load: every file parses, every import points at a file
// that exists, and that file has what is imported from it. Nothing in the scripts is run.
// Usage: node --experimental-vm-modules deploy/check_app.mjs [folder]   (default: this repo)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(process.argv[2] || path.join(import.meta.dirname, '..'));
const context = vm.createContext({});
const modules = new Map();

function load(file) {
  if (!modules.has(file)) {
    modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), { identifier: path.relative(root, file), context }));
  }
  return modules.get(file);
}

let failed = 0;
for (const name of fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js')).sort()) {
  const file = path.join(root, 'src', name);
  try {
    const m = load(file);
    if (m.status === 'unlinked') await m.link((to, from) => load(path.resolve(root, path.dirname(from.identifier), to)));
  } catch (e) {
    failed += 1;
    console.log(`::error::src/${name} would not load: ${e.message}`);
  }
}
console.log(failed ? `${failed} script(s) would not load.` : 'Every script would load.');
process.exit(failed ? 1 : 0);
