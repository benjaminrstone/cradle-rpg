// Added by the server to every page it serves, ahead of the game's own scripts (see versions.py).
// It says which version is being played, with a link to the list. On a version it also gives the
// game its own saves: the versions share one site, so without this they would overwrite each
// other's fights and builds. The main game's saves are left exactly as they are.
(() => {
  const { name, title } = document.currentScript.dataset;

  // An agent trying the game opens it once with ?agent on the address. Its browser is then marked
  // for good, on every version, so its fights aren't taken for a person's (src/record.js).
  try {
    if (new URLSearchParams(window.location.search).has('agent')) window.localStorage.setItem('agentPlays', '1');
    if (window.localStorage.getItem('agentPlays')) document.documentElement.dataset.agent = '1';
  } catch { /* storage unavailable */ }

  if (name) {
    const prefix = `v/${name}/`;
    // The server's key is the same everywhere, so it only has to be typed once.
    const keyFor = (k) => (String(k) === 'syncKey' ? 'syncKey' : prefix + k);
    try {
      const real = window.localStorage;
      const own = () => Object.keys(real).filter((k) => k.startsWith(prefix));
      const saves = {
        getItem: (k) => real.getItem(keyFor(k)),
        setItem: (k, v) => real.setItem(keyFor(k), v),
        removeItem: (k) => real.removeItem(keyFor(k)),
        clear: () => own().forEach((k) => real.removeItem(k)),
        key: (i) => own()[i]?.slice(prefix.length) ?? null,
        get length() { return own().length; },
      };
      Object.defineProperty(window, 'localStorage', { configurable: true, get: () => saves });
    } catch { /* storage unavailable: the game already copes with that */ }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (name) document.title = `${title} · ${document.title}`;
    const chip = document.createElement('a');
    chip.id = 'version-chip';
    chip.href = '/versions';
    chip.textContent = title;
    chip.setAttribute('aria-label', `Playing: ${title}. See all versions`);
    chip.style.cssText = 'display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;'
      + 'white-space:nowrap;text-decoration:none;'
      + (name ? 'background:#ffd166;color:#171a21;font-weight:600;' : 'border:1px solid #3a4152;color:#8b93a3;');
    const heading = document.querySelector('.topbar h1');
    if (heading) heading.after(chip);
    else document.body.prepend(chip);
  }, { once: true });
})();
