// 📎 Driver paperwork by link (Daniel 2026-12-14: "can we also send the drivers a link so they can upload their
// paperwork when they complete the load ... text him that link ... once the driver uploads, send it directly
// to the customer email chain"). Each delivered load gets one private link (table paperwork_links, made by
// the TMS). The driver opens /p/<token> (public/paperwork.html), takes pictures of the POD or picks files and
// sends them: one request per file, kept in the private bucket driver-paperwork/<token>/. The TMS then finds
// them next to the files a driver emails (api/_lib/gmailThread.js handlePaperwork) and forwards them on the
// customer's own email thread like any other POD. Tested in api/paperworkUpload.test.js.
import { isTmsOwner } from '../../src/lib/teamAdmin.js';

export const PAPERWORK_BUCKET = 'driver-paperwork';
export const MAX_FILES = 25;
export const MAX_FILE_BYTES = 3.2 * 1024 * 1024; // one file per request; the website takes about 4.5 MB a request
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

export async function findPaperworkLink(db, token) {
  if (!TOKEN.test(String(token || ''))) return null;
  const { data, error } = await db.from('paperwork_links')
    .select('token, owner_id, customer, load_id, freight_bill, details, driver_phone, texted_at, active').eq('token', token).maybeSingle();
  if (error) throw error;
  return data?.active ? data : null;
}

// The files a driver sent through the link, oldest first: [{ filename, mimeType, at, size, uploadPath }].
export async function listUploadedPaperwork(db, token) {
  if (!db || !TOKEN.test(String(token || ''))) return [];
  const { data, error } = await db.storage.from(PAPERWORK_BUCKET).list(token, { limit: 100, sortBy: { column: 'created_at', order: 'asc' } });
  if (error) throw error;
  return (data || []).filter(item => item?.name && item.id).map(item => ({
    filename: item.name.replace(/^\d{13}-/, ''), mimeType: item.metadata?.mimetype || 'application/octet-stream',
    at: item.created_at || new Date().toISOString(), size: Number(item.metadata?.size) || 0, uploadPath: `${token}/${item.name}`, uploaded: true
  }));
}

export async function downloadUploadedPaperwork(db, uploadPath) {
  if (!/^[A-Za-z0-9_-]{20,64}\/[^/]+$/.test(String(uploadPath || ''))) throw new Error('Unknown uploaded file.');
  const { data, error } = await db.storage.from(PAPERWORK_BUCKET).download(uploadPath);
  if (error) throw error;
  return Buffer.from(await data.arrayBuffer());
}

// What the driver's page shows: the freight bill and the lane, never the customer or a rate.
export async function paperworkPage(db, token) {
  const link = await findPaperworkLink(db, token);
  if (!link) return { status: 404, body: { error: 'This link is no longer available. Please reply to the email with your paperwork instead.' } };
  const details = link.details || {};
  const files = await listUploadedPaperwork(db, link.token);
  return { status: 200, body: { load: { ref: clean(link.freight_bill, 20), origin: clean(details.origin, 80), destination: clean(details.destination, 80), driver: clean(details.driver, 40) }, received: files.map(file => file.filename) } };
}

// One file from the driver's phone: { p: token, name, type, data (base64) }.
export async function savePaperworkFile(db, body, now = Date.now()) {
  const link = await findPaperworkLink(db, body?.p);
  if (!link) return { status: 404, body: { error: 'This link is no longer available. Please reply to the email with your paperwork instead.' } };
  const type = String(body?.type || '').toLowerCase();
  const extension = TYPES[type];
  if (!extension) return { status: 400, body: { error: 'Please send a photo (JPG or PNG) or a PDF.' } };
  const text = String(body?.data || '');
  if (!text || !/^[A-Za-z0-9+/=\s]+$/.test(text)) return { status: 400, body: { error: 'That file did not come through. Please try again.' } };
  const data = Buffer.from(text, 'base64');
  if (!data.length) return { status: 400, body: { error: 'That file is empty. Please try again.' } };
  if (data.length > MAX_FILE_BYTES) return { status: 413, body: { error: 'That file is too big. Please take a picture of each page instead, or reply to the email with it.' } };
  // The first bytes must be what the type says (a renamed file is refused).
  const head = data.subarray(0, 8);
  const looksRight = (type === 'image/jpeg' && head[0] === 0xff && head[1] === 0xd8)
    || (type === 'image/png' && head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])))
    || (type === 'application/pdf' && head.subarray(0, 4).toString('latin1') === '%PDF');
  if (!looksRight) return { status: 400, body: { error: 'Please send a photo (JPG or PNG) or a PDF.' } };
  const already = await listUploadedPaperwork(db, link.token);
  if (already.length >= MAX_FILES) return { status: 429, body: { error: 'We already have a lot of files for this load. Please call if you need to send more.' } };
  const base = clean(body?.name, 80).replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'POD';
  const name = `${now}-${base}-${link.freight_bill}-${already.length + 1}.${extension}`;
  const { error } = await db.storage.from(PAPERWORK_BUCKET).upload(`${link.token}/${name}`, data, { contentType: type, upsert: false });
  if (error) throw error;
  await db.from('paperwork_links').update({ updated_at: new Date(now).toISOString() }).eq('token', link.token);
  return { status: 200, body: { ok: true, received: already.length + 1 } };
}

// The text with the link (POST /api/voice?mode=podlink with the owner's sign-in, { token }): once per link.
export const paperworkLinkUrl = (site, token) => `${String(site || '').replace(/\/$/, '')}/p/${token}`;
export function paperworkText(link, url) {
  const first = clean(link.details?.driver, 40).split(/\s+/)[0] || '';
  return `${first ? `Hi ${first}, ` : ''}this is Daniel with Landstar. Thank you for delivering load ${link.freight_bill}! Please send the signed POD here (take a picture of each page): ${url}`;
}
export async function sendPaperworkLinkText({ authorization, body, site }, { db, text, now = new Date() }) {
  if (!db) return { status: 503, body: { error: 'No database.' } };
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const { data: caller } = token ? await db.auth.getUser(token) : { data: null };
  if (!caller?.user || !isTmsOwner(caller.user.id)) return { status: 401, body: { error: 'Only the TMS owner can text a paperwork link.' } };
  const link = await findPaperworkLink(db, body?.token);
  if (!link || link.owner_id !== caller.user.id) return { status: 404, body: { error: 'No such paperwork link.' } };
  if (link.texted_at) return { status: 200, body: { sent: false, already: true } };
  const digits = String(link.driver_phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (digits.length !== 10) return { status: 200, body: { sent: false, note: 'No cell number for the driver on this load.' } };
  const from = process.env.TWILIO_FROM_NUMBER;
  if (!from || !process.env.TWILIO_ACCOUNT_SID) return { status: 200, body: { sent: false, note: 'Texting is not set up yet (Twilio).' } };
  const result = await text({ to: `+1${digits}`, from, body: paperworkText(link, paperworkLinkUrl(site, link.token)) });
  if (!result.sent) return { status: 200, body: { sent: false, note: result.reason || 'The text was not sent.' } };
  await db.from('paperwork_links').update({ texted_at: now.toISOString() }).eq('token', link.token);
  return { status: 200, body: { sent: true } };
}
