import test from 'node:test';
import assert from 'node:assert/strict';
import { paperworkPage, savePaperworkFile, listUploadedPaperwork, downloadUploadedPaperwork, sendPaperworkLinkText, paperworkText, paperworkLinkUrl, MAX_FILE_BYTES } from './_lib/paperworkUpload.js';
import { TMS_OWNER_ID } from '../src/lib/teamAdmin.js';

const TOKEN = 'j4BYQlnk8AdmQv367HdBsA';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 2)]);

// A stand-in for the database and its file storage.
function fakeDb({ link = { token: TOKEN, owner_id: TMS_OWNER_ID, customer: 'Para 1522166 - VAN', load_id: '2283600', freight_bill: '4431900', details: { origin: 'Kearny, NJ', destination: 'Jacksonville, FL', driver: 'DAVID CARTER' }, driver_phone: '(954) 708-1810', texted_at: null, active: true }, user = { id: TMS_OWNER_ID } } = {}) {
  const files = new Map();
  const updates = [];
  return {
    files, updates, link,
    auth: { getUser: async token => ({ data: token === 'good' ? { user } : null }) },
    from: () => ({
      select: () => ({ eq: (column, value) => ({ maybeSingle: async () => ({ data: link && value === link.token ? link : null, error: null }) }) }),
      update: patch => ({ eq: async () => { updates.push(patch); Object.assign(link, patch); return { error: null }; } })
    }),
    storage: { from: () => ({
      list: async folder => ({ data: [...files.entries()].filter(([path]) => path.startsWith(`${folder}/`)).map(([path, file]) => ({ id: path, name: path.split('/')[1], created_at: file.at, metadata: { size: file.data.length, mimetype: file.type } })), error: null }),
      upload: async (path, data, options) => { files.set(path, { data, type: options.contentType, at: new Date(1797290000000 + files.size).toISOString() }); return { error: null }; },
      download: async path => ({ data: { arrayBuffer: async () => files.get(path).data }, error: files.has(path) ? null : new Error('missing') })
    }) }
  };
}

test("the driver's page shows the freight bill and lane only; a wrong or switched-off link shows nothing", async () => {
  const db = fakeDb();
  const page = await paperworkPage(db, TOKEN);
  assert.deepEqual(page, { status: 200, body: { load: { ref: '4431900', origin: 'Kearny, NJ', destination: 'Jacksonville, FL', driver: 'DAVID CARTER' }, received: [] } });
  assert.equal(JSON.stringify(page).includes('Para'), false, 'never the customer');
  assert.equal((await paperworkPage(db, 'x'.repeat(22))).status, 404);
  assert.equal((await paperworkPage(db, '../etc')).status, 404);
  assert.equal((await paperworkPage(fakeDb({ link: { token: TOKEN, active: false } }), TOKEN)).status, 404);
});

test('a photo or a PDF from the link is kept under the load; anything else is refused', async () => {
  const db = fakeDb();
  const send = (extra = {}) => savePaperworkFile(db, { p: TOKEN, name: 'IMG_0042.HEIC', type: 'image/jpeg', data: JPEG.toString('base64'), ...extra }, 1797290000000);
  assert.deepEqual(await send(), { status: 200, body: { ok: true, received: 1 } });
  assert.deepEqual(await send({ name: 'signed bol.pdf', type: 'application/pdf', data: PDF.toString('base64') }), { status: 200, body: { ok: true, received: 2 } });
  const listed = await listUploadedPaperwork(db, TOKEN);
  assert.deepEqual(listed.map(file => [file.filename, file.mimeType, file.uploaded]), [['IMG_0042-4431900-1.jpg', 'image/jpeg', true], ['signed-bol-4431900-2.pdf', 'application/pdf', true]]);
  assert.ok(listed.every(file => file.uploadPath.startsWith(`${TOKEN}/`)));
  assert.deepEqual(await downloadUploadedPaperwork(db, listed[0].uploadPath), JPEG);
  await assert.rejects(downloadUploadedPaperwork(db, '../secret'), /Unknown uploaded file/);
  assert.equal((await send({ type: 'text/html' })).status, 400, 'only photos and PDFs');
  assert.equal((await send({ type: 'application/pdf' })).status, 400, 'a picture called a PDF is refused');
  assert.equal((await send({ data: '' })).status, 400);
  assert.equal((await send({ data: Buffer.concat([JPEG, Buffer.alloc(MAX_FILE_BYTES)]).toString('base64') })).status, 413);
  assert.equal((await send({ p: 'A'.repeat(22) })).status, 404, 'another link: nothing saved');
  assert.equal(db.files.size, 2);
  assert.deepEqual((await paperworkPage(db, TOKEN)).body.received.length, 2);
});

test('the link is texted once, only by the owner, only to a real cell number', async () => {
  const texts = [];
  const text = async message => { texts.push(message); return { sent: true }; };
  process.env.TWILIO_FROM_NUMBER = '+14845071149';
  process.env.TWILIO_ACCOUNT_SID = 'AC-test';
  const db = fakeDb();
  const ask = (authorization, body = { token: TOKEN }, base = db) => sendPaperworkLinkText({ authorization, body, site: 'https://tms.example.com' }, { db: base, text, now: new Date('2026-12-14T23:00:00Z') });
  assert.equal((await ask('Bearer bad')).status, 401);
  assert.deepEqual((await ask('Bearer good')).body, { sent: true });
  assert.deepEqual(texts, [{ to: '+19547081810', from: '+14845071149', body: 'Hi DAVID, this is Daniel with Landstar. Thank you for delivering load 4431900! Please send the signed POD here (take a picture of each page): https://tms.example.com/p/' + TOKEN }]);
  assert.equal(db.link.texted_at, '2026-12-14T23:00:00.000Z');
  assert.deepEqual((await ask('Bearer good')).body, { sent: false, already: true }, 'never twice');
  assert.equal(texts.length, 1);
  const noPhone = fakeDb();
  noPhone.link.driver_phone = '';
  assert.match((await ask('Bearer good', { token: TOKEN }, noPhone)).body.note, /No cell number/);
  const teammate = fakeDb({ user: { id: 'd78b5b34-c585-4424-9b96-5621b8a4af0b' } });
  assert.equal((await ask('Bearer good', { token: TOKEN }, teammate)).status, 401);
  assert.equal(paperworkLinkUrl('https://tms.example.com/', TOKEN), 'https://tms.example.com/p/' + TOKEN);
  assert.match(paperworkText({ freight_bill: '1', details: {} }, 'u'), /^this is Daniel with Landstar/);
});
