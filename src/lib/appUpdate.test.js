import test from 'node:test';
import assert from 'node:assert/strict';
import { entryScriptOf, safeToReload } from './appUpdate.js';

test('entryScriptOf finds the built main code file', () => {
  assert.equal(entryScriptOf('<script type="module" crossorigin src="/assets/index-AbC123.js"></script>'), '/assets/index-AbC123.js');
  assert.equal(entryScriptOf('<script src="/assets/index-X.js" type="module"></script>'), '/assets/index-X.js');
  assert.equal(entryScriptOf('<script type="module" src="/src/main.jsx"></script>'), '');
});

test('safeToReload waits until he is not using the TMS', () => {
  assert.equal(safeToReload({ idleFor: 10_000, typing: false, visible: true }), false);
  assert.equal(safeToReload({ idleFor: 200_000, typing: false, visible: true }), true);
  assert.equal(safeToReload({ idleFor: 200_000, typing: true, visible: true }), false);
  assert.equal(safeToReload({ idleFor: 0, typing: false, visible: false }), true);
});

test("Daniel's own TMS reloads after 20 quiet seconds, never over an open window or while typing (12/14)", async () => {
  const { safeToReload } = await import('./appUpdate.js');
  assert.equal(safeToReload({ idleFor: 25000, typing: false, visible: true, idleMs: 20000 }), true);
  assert.equal(safeToReload({ idleFor: 10000, typing: false, visible: true, idleMs: 20000 }), false);
  assert.equal(safeToReload({ idleFor: 25000, typing: true, visible: true, idleMs: 20000 }), false);
  assert.equal(safeToReload({ idleFor: 999999, typing: false, visible: true, idleMs: 20000, windowOpen: true }), false);
  assert.equal(safeToReload({ idleFor: 25000, typing: false, visible: true }), false, 'the website still waits 2 minutes');
});
