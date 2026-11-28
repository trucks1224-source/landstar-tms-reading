import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// callOrder is copied from CallsPanel.jsx's source (a .jsx file cannot be imported here).
const source = await readFile(new URL('./CallsPanel.jsx', import.meta.url), 'utf8');
const body = source.match(/export function callOrder\(call\) \{([\s\S]*?)\n\}/)[1];
const callOrder = new Function('call', body);

test('the phone Calls screen: urgent issues, issues, offers waiting for approval, then the rest', () => {
  const calls = [
    { id: 'plain' },
    { id: 'offer', offers: [{ loadId: '1', rate: '900' }] },
    { id: 'sent', offers: [{ loadId: '2', sentAt: 'x' }] },
    { id: 'issue', issue: { kind: 'late' } },
    { id: 'urgent', issue: { kind: 'breakdown' }, urgent: true }
  ];
  assert.deepEqual(calls.slice().sort((a, b) => callOrder(a) - callOrder(b)).map(call => call.id), ['urgent', 'issue', 'offer', 'plain', 'sent']);
  assert.match(source, /Approve and send/, 'one-tap approve');
  assert.match(source, /tel:\+1/);
});
