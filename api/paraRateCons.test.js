import assert from 'node:assert/strict';
import test from 'node:test';
import { paraRateConFromThread } from './_lib/gmailThread.js';

const part = text => ({ mimeType: 'text/html', body: { data: Buffer.from(text, 'utf8').toString('base64url') } });
const message = (at, subject, html) => ({ internalDate: String(at), payload: { headers: [{ name: 'Subject', value: subject }], mimeType: 'multipart/alternative', parts: [part(html)] } });

test("Para's rate confirmation email gives the order, the form link and whether it was accepted (Daniel 12/16)", () => {
  const thread = { id: 't1', messages: [message(1000, 'Paramount Transportation Logistics Svcs Rate Confirmation for order: 2298548',
    '<a href="https://www.google.com/url?q=x">x</a> <a href="https://services.goptls.com/dp/dpeforms?eN=ccldcdcegkcedd">Click here to view rate confirmation</a>')] };
  assert.deepEqual(paraRateConFromThread(thread), { order: '2298548', url: 'https://services.goptls.com/dp/dpeforms?eN=ccldcdcegkcedd', threadId: 't1', at: new Date(1000).toISOString(), accepted: false, confirmation: '' });
  thread.messages.push(message(2000, 'Re: Paramount Transportation Logistics Svcs Rate Confirmation for order: 2298548', 'Rate Confirmation for order: 2298548 has been Accepted. Your Confirmation Number: 1024638'));
  const accepted = paraRateConFromThread(thread);
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.confirmation, '1024638');
  assert.equal(paraRateConFromThread({ id: 't2', messages: [message(1, 'Hello', 'no order')] }), null);
});
