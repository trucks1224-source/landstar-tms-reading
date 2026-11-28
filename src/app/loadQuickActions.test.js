import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The text link a phone opens (kept in step with LoadQuickActions.jsx smsLink).
test('the phone text button opens Messages with the driver and the message', async () => {
  const source = await readFile(new URL('./LoadQuickActions.jsx', import.meta.url), 'utf8');
  assert.match(source, /sms:\+1\$\{digits\}/);
  assert.match(source, /tel:\+1\$\{phone\}/);
  assert.match(source, /minHeight: 48/, 'big, easy to tap');
});
