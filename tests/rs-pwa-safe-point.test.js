// Controlled PWA update + paid-character consent lock (2026-11-10).
// - index.html loads the release/update dependency chain in order; rs-app.js no longer registers sw.js itself.
// - ReadySetPwaSafePoint is true only on an idle, persisted home screen (never onboarding/session/result/photo/modal).
// - The paid /api/rs-character request is never started automatically; it needs adult approval + per-request confirmation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('index.html'), app = read('rs/rs-app.js'), sw = read('sw.js');

// script order: release contract -> update state -> release descriptor -> app -> controlled updater
const order = ['vendor/taky/release-contract.js', 'vendor/taky/pwa-update-state.js', 'ready-release-v01.js', 'rs/rs-app.js', 'ready-pwa-update-v01.js'];
const pos = order.map(f => html.indexOf(`src="${f}`));
pos.forEach((p, i) => assert.ok(p > 0, `index.html loads ${order[i]}`));
for (let i = 1; i < pos.length; i++) assert.ok(pos[i - 1] < pos[i], `${order[i - 1]} loads before ${order[i]}`);
for (const f of order) if (!f.startsWith('rs/')) assert.ok(fs.existsSync(path.join(root, f)), `${f} exists`);
assert.ok(!/serviceWorker\.register\(/.test(app), 'rs-app.js does not register the service worker directly');
assert.ok(/postMessage\(\{type:'APPLY_UPDATE',release_id:RELEASE\.release_id\}\)/.test(read('ready-pwa-update-v01.js')), 'updater posts RELEASE.release_id');
assert.ok(/APPLY_UPDATE'&&typeof event\.data\.release_id==='string'/.test(sw), 'sw requires a release_id on APPLY_UPDATE');

// safe point evaluated against the real function source
const m = app.match(/function pwaSafePoint\(\) \{ (return [^\n]*?;) \}/);
assert.ok(m, 'pwaSafePoint defined in rs-app.js');
assert.ok(app.includes('globalThis.ReadySetPwaSafePoint = pwaSafePoint;'), 'safe point exported');
const safe = (S, UI) => vm.runInNewContext(`(function(){ ${m[1]} })()`, { S, UI, Boolean });
const idle = () => [{ profile: { name: 'a' }, session: null }, { screen: 'home', ov: null, share: null, campVisit: false, obEdit: false, draft: null }];
{ const [S, UI] = idle(); assert.equal(safe(S, UI), true, 'idle home is a safe point'); }
const unsafe = {
  'no profile (onboarding)': (S, UI) => { S.profile = null; UI.screen = 'ob3'; },
  'onboarding draft': (S, UI) => { UI.draft = { photo: 'x' }; },
  'live session': (S, UI) => { S.session = { startedAt: 1 }; },
  'result screen': (S, UI) => { UI.screen = 'result'; },
  'photo/record screen': (S, UI) => { UI.screen = 'record'; },
  'modal overlay': (S, UI) => { UI.ov = 'sheet'; },
  'share sheet': (S, UI) => { UI.share = { kind: 'x' }; },
  'camp visit': (S, UI) => { UI.campVisit = true; },
  'guide edit': (S, UI) => { UI.obEdit = true; },
};
for (const [name, mut] of Object.entries(unsafe)) { const [S, UI] = idle(); mut(S, UI); assert.equal(safe(S, UI), false, `${name} is not a safe point`); }
assert.ok(/readyset-state-saved/.test(app) && /readyset-safe-point/.test(app), 'app dispatches saved + safe-point events');

// paid character generation locked
const calls = [...app.matchAll(/aiCharacters\(/g)].length;
assert.equal(calls, 1, 'aiCharacters has no call site (definition only)');
assert.ok(/function aiCharacters\(d, dirs, key, approval\) \{\s*if \(!\(approval && approval\.adultApproved === true && approval\.requestConfirmed === true\)\) return false;/.test(app), 'aiCharacters refuses without adult approval + per-request confirmation');
assert.ok(/toonify\(d\.photo, v\)/.test(app), 'free on-device toonify A/B/C preserved');
assert.ok(/capture="user" data-photo/.test(app), 'photo capture input preserved');
console.log('rs-pwa-safe-point: ok');
