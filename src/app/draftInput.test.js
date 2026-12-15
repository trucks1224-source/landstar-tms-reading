import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// DraftInput.jsx cannot be imported here (a .jsx file). This keeps its rules in place (Daniel 2026-12-15,
// "1 through 5": typing in Search and the driver boxes froze 1-2 seconds per key).
const source = await readFile(new URL('./DraftInput.jsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../App.jsx', import.meta.url), 'utf8');

test('the typing box hands its text on after a pause, on Enter and on leaving, never to another load', () => {
  assert.match(source, /timer\.current = setTimeout\(commit, delay\)/, 'after a short pause');
  assert.match(source, /if \(event\.key === 'Enter'\) commit\(\)/, 'on Enter');
  assert.match(source, /if \(commit\(\)\) setTimeout\(\(\) => latest\.current\.onBlur/, 'on leaving the box, the TMS\'s own onBlur after it took the text in');
  assert.match(source, /if \(scopeRef\.current !== scope\) \{\s+scopeRef\.current = scope;\s+pending\.current = false;/, 'another load: waiting text is dropped');
  assert.match(source, /useEffect\(\(\) => \(\) => \{ commit\(\); \}, \[\]\)/, 'the box going away hands the text on first');
  assert.match(source, /if \(!pending\.current && textRef\.current !== shown\)/, 'what the TMS has shows unless typing is under way');
});

test('the Search box and the driver boxes use it, each tied to its load', () => {
  assert.match(app, /<DraftInput\s+type="text"\s+placeholder="🔍 Search all customers[^>]*aria-label="Search loads across all customers"/);
  for (const id of ['assignment-truck', 'assignment-driver', 'assignment-driver-phone', 'assignment-trailer', 'assignment-pickup-eta', 'assignment-delivery-eta', 'assignment-empty-location']) {
    assert.match(app, new RegExp(`<DraftInput id="${id}" scope=\\{\`\\$\\{selectedBroker\\}\\|\\$\\{selectedOrder\\.id\\}\`\\}`), id);
  }
  assert.match(app, /sortLoadEntries\(filteredOrderEntries, \{ laneSort, hotLanes \}\)/, 'the list uses the fast sort');
  assert.match(app, /const driverDirectory = useMemo\(\(\) => buildDriverDirectory\(customerOrdersMap\), \[customerOrdersMap\]\)/, 'the driver list is built when loads change, not on every redraw');
});
