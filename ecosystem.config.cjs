// pm2 config for the hosted site (cradle.ben-stone.xyz, behind nginx on Ben's EC2 box).
// Deploys put each release in /srv/cradle/current; data (Claude sync, saved fights, the sync
// key, the Claude API key) lives in /srv/cradle/data and survives deploys. The other playable
// versions live in /srv/cradle/versions, which a deploy of the main game doesn't touch.
module.exports = {
  apps: [
    {
      name: 'cradle',
      script: 'serve.py',
      interpreter: 'python3',
      args: '3010',
      cwd: '/srv/cradle/current',
      env: { CRADLE_DATA: '/srv/cradle/data', CRADLE_VERSIONS: '/srv/cradle/versions', PYTHONUNBUFFERED: '1' },
    },
  ],
};
