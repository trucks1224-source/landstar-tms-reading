// DAT load-board posting (DAT Freight API, /posting/v2/loads).
//
// Runs only inside the local TMS server (vite.config.js, 127.0.0.1): it posts under your
// DAT account, so it is never a public Vercel function. The server remembers every
// posting it makes in bot/dat-postings.json and, while it runs, reposts each load every
// DAT_REPOST_MINUTES (the old posting deleted, then the same load posted again right away,
// so its age starts over) and takes it down once its pickup window has ended. The old one
// has to go first: DAT refuses a second posting with the same referenceId (staging,
// 2026-11-25: "The referenceId is already in use").
// Daniel chose delete-and-repost over DAT's refresh (2026-11-25): DAT only allows a refresh
// every 15 minutes, and a refresh does not make the posting new.
//
// Endpoints follow DAT's "Playing with REST" Postman collection (2026-10-30):
//   POST   {freight}/posting/v2/loads              create a load posting
//   DELETE {freight}/posting/v2/loads/{id}         remove one posting
// Auth is the same two-step org/user token the rate lookup uses (api/dat-rate.js).
import fs from 'node:fs';
import path from 'node:path';
import {
  getDatConfig, getDatUserToken, forgetDatUserToken, getDatPostingUserToken, forgetDatPostingUserToken, datPartnerHeaders
} from '../dat-rate.js';

// Every 15 minutes (Daniel 2026-12-08: "DAT every 15 minutes"; was 5).
export const DAT_REPOST_MINUTES = 15;
const defaultFreightBase = 'https://freight.api.dat.com';
// DAT's own codes too (VF van or flatbed, FT flatbed with tarps, FD flatbed or step deck): the TMS builds them
// since 12/09, and on 12/11 two AMERI FD loads were refused here.
const datEquipmentTypes = new Set(['V', 'R', 'F', 'SD', 'VR', 'VF', 'FT', 'FD']);

export function getDatPostingConfig(env = process.env) {
  return { ...getDatConfig(env), freightBase: (env.DAT_FREIGHT_BASE || defaultFreightBase).replace(/\/+$/, '') };
}

const text = (value, max) => String(value ?? '').trim().slice(0, max);

// A "YYYY-MM-DDT20:00:00.000Z" date from the TMS, or ''.
const datDay = value => (/^\d{4}-\d{2}-\d{2}T20:00:00\.000Z$/.test(String(value || '')) ? String(value) : '');

function toDatPlace(place) {
  const city = text(place?.city, 60);
  const stateProv = text(place?.state, 2).toUpperCase();
  const postalCode = text(place?.zip, 10);
  if (!city || !/^[A-Z]{2}$/.test(stateProv)) return null;
  return postalCode ? { city, stateProv, postalCode } : { city, stateProv };
}

// Turns the TMS's posting (built by buildDatPosting in App.jsx) into DAT's request body.
// Returns { body } or { error }.
export function buildDatLoadBody(posting) {
  const origin = toDatPlace(posting?.origin);
  const destination = toDatPlace(posting?.destination);
  if (!origin) return { error: 'origin city and state' };
  if (!destination) return { error: 'destination city and state' };
  const equipmentType = text(posting?.equipmentType, 4).toUpperCase();
  if (!datEquipmentTypes.has(equipmentType)) return { error: `equipment DAT can take (got "${posting?.equipmentType || ''}")` };
  const earliest = Date.parse(posting?.earliestAvailabilityWhen || '');
  const latest = Date.parse(posting?.latestAvailabilityWhen || '');
  if (!Number.isFinite(earliest) || !Number.isFinite(latest) || latest < earliest) return { error: 'pickup date' };
  const weightPounds = Math.round(Number(posting?.weightPounds) || 0);
  const lengthFeet = Math.round(Number(posting?.lengthFeet) || 0);
  const rateUsd = Math.round(Number(posting?.rateUsd) || 0);
  const comments = (Array.isArray(posting?.comments) ? posting.comments : [])
    .map(comment => text(comment, 70)).filter(Boolean).slice(0, 2);

  const loadBoard = { includesExtendedNetwork: false };
  if (rateUsd > 0) loadBoard.transactionDetails = { loadOfferRateUsd: rateUsd, transactionType: 'NONBOOKABLE_OFFER_RATE' };
  const freight = { equipmentType, fullPartial: 'FULL' };
  // Pasted on the load as is (70 characters; DAT support 2026-12-08), e.g. "Dec 9 @ 12pm MT".
  const pickupHours = text(posting?.pickupHours, 70);
  const dropOffHours = text(posting?.dropOffHours, 70);
  if (pickupHours) freight.pickupHours = pickupHours;
  if (dropOffHours) freight.dropOffHours = dropOffHours;
  if (lengthFeet > 0) freight.lengthFeet = lengthFeet;
  if (weightPounds > 0) freight.weightPounds = weightPounds;
  if (comments.length) freight.comments = comments.map(comment => ({ comment }));
  const body = {
    exposure: {
      audience: { loadBoard },
      // DAT shows only the date, as Pacific time reads it: the TMS sends each date at 20:00 UTC
      // (datEarliestWhen / datLatestWhen), so a midnight pickup in the East is not shown a day early.
      earliestAvailabilityWhen: datDay(posting?.datEarliestWhen) || new Date(earliest).toISOString(),
      latestAvailabilityWhen: datDay(posting?.datLatestWhen) || new Date(latest).toISOString(),
      // Email only, not the phone (Daniel 2026-12-08: "I only want them to use the email").
      // 'EMAIL' is one of DAT's contact methods (with PRIMARY_PHONE / ALTERNATE_PHONE) in its Postman examples.
      preferredContactMethod: 'EMAIL'
    },
    freight,
    lane: { origin, destination }
  };
  // DAT takes at most 8 characters here (staging 422, 2026-11-25); the TMS keeps the full
  // load # in its own posting record.
  // What DAT shows: the TMS's datReferenceId (hand-added loads get "1208VANL"-style ones), else the load #.
  const referenceId = String(posting?.datReferenceId || posting?.referenceId || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
  if (referenceId) body.referenceId = referenceId;
  return { body, takeDownAfter: new Date(latest).toISOString() };
}

// DAT answers a create with the new posting; the id field name is not in the Postman
// collection, so take the usual names and fall back to the Location header.
export function readPostingId(result, location = '') {
  const id = result?.id || result?.postingId || result?.assetId || result?.posting?.id;
  if (id) return String(id);
  const fromLocation = String(location || '').split('?')[0].split('/').filter(Boolean).pop();
  return fromLocation && fromLocation !== 'loads' ? fromLocation : '';
}

function errorMessage(result, status, fallback) {
  const first = result?.errors?.[0];
  if (first?.message) return `${first.dataPath ? `${first.dataPath.replace(/^\//, '')} ` : ''}${first.message.replace(/^:\s*/, '')}`;
  return result?.message || result?.error || `${fallback} (${status})`;
}

// The token postings are made with: the posting user's (DAT shows its email), or the rate user's
// when DAT will not sign that user in (not in the DAT account, no seat). Retried every 30 minutes.
const POSTING_USER_RETRY_MS = 30 * 60 * 1000;
let postingUserRefusedAt = 0;
export async function postingToken(config, {
  getPosting = getDatPostingUserToken, getRate = getDatUserToken, now = Date.now(), log = console.warn
} = {}) {
  if (config.postingUserUsername && !(postingUserRefusedAt && now - postingUserRefusedAt < POSTING_USER_RETRY_MS)) {
    try {
      return { token: await getPosting(config), posting: true };
    } catch (error) {
      if (!error?.datSignIn && !/authentication failed/i.test(error?.message || '')) throw error;
      postingUserRefusedAt = now;
      log(`DAT would not sign in ${config.postingUserUsername} for postings (${error.message}); posting as the rate user for now.`);
    }
  }
  return { token: await getRate(config), posting: false };
}
export function resetPostingUserRefusal() { postingUserRefusedAt = 0; }

// Calls the DAT Freight API with a cached user token.
export function createDatRequest(config, fetchImpl = fetch) {
  return async (method, apiPath, body) => {
    const { token: userToken, posting } = await postingToken(config);
    const response = await fetchImpl(`${config.freightBase}${apiPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}`, ...datPartnerHeaders() },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    // A token DAT refuses is dropped; the next call signs in once (one sign-in shared by all calls).
    if (response.status === 401) await (posting ? forgetDatPostingUserToken(userToken) : forgetDatUserToken(userToken));
    const raw = await response.text().catch(() => '');
    let result = {};
    try { result = raw ? JSON.parse(raw) : {}; } catch { result = { message: raw.slice(0, 200) }; }
    return { ok: response.ok, status: response.status, result, location: response.headers?.get?.('location') || '' };
  };
}

function readStore(storePath) {
  try {
    const data = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function writeStore(storePath, store) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const temp = `${storePath}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(store, null, 2));
  fs.renameSync(temp, storePath);
}

// request(method, path, body) -> { ok, status, result, location }; injectable for tests.
export function createDatPostingService({ request, storePath, now = () => Date.now(), repostMinutes = DAT_REPOST_MINUTES }) {
  const load = () => readStore(storePath);
  const save = store => writeStore(storePath, store);

  async function remove(postingId) {
    const id = String(postingId || '').trim();
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) return { postingId: id, ok: false, error: 'not a DAT posting id' };
    const { ok, status, result } = await request('DELETE', `/posting/v2/loads/${encodeURIComponent(id)}`);
    // Already gone on DAT (expired or removed there) counts as removed.
    if (!ok && status !== 404) return { postingId: id, ok: false, error: errorMessage(result, status, 'DAT would not remove the posting') };
    const store = load();
    delete store[id];
    save(store);
    return { postingId: id, ok: true };
  }

  async function post(posting) {
    const { body, error, takeDownAfter } = buildDatLoadBody(posting);
    const referenceId = text(posting?.referenceId, 30);
    if (error) return { referenceId, ok: false, error: `missing or invalid ${error}` };
    // Posting a load again replaces its earlier DAT posting (same customer + load #).
    const customer = text(posting?.customer, 80);
    const earlier = Object.values(load()).filter(record => referenceId && record.referenceId === referenceId && record.customer === customer);
    // Edits use DAT's PATCH (DAT 2026-12-08: "if I use any edits I need to use the PATCH"): same
    // load, same lane, still on DAT -> that posting is updated in place.
    // A PATCH cannot change the reference DAT shows, so a new reference is posted fresh too.
    const sameLane = record => !record.offBoard && JSON.stringify(record.body?.lane) === JSON.stringify(body.lane)
      && (record.body?.referenceId || '') === (body.referenceId || '');
    const editable = earlier.length === 1 && sameLane(earlier[0]) ? earlier[0] : null;
    if (editable) {
      const patch = { exposure: body.exposure, freight: body.freight };
      const patched = await request('PATCH', `/posting/v2/loads/${encodeURIComponent(editable.postingId)}`, patch);
      if (patched.ok) {
        const store = load();
        store[editable.postingId] = {
          ...store[editable.postingId],
          latestAvailabilityWhen: takeDownAfter || body.exposure.latestAvailabilityWhen,
          editedAt: new Date(now()).toISOString(), body, lastError: undefined
        };
        save(store);
        return { referenceId, ok: true, postingId: editable.postingId, postedAt: store[editable.postingId].postedAt, edited: true };
      }
      // 404: DAT no longer has it; anything else: post it fresh below (the old one is removed first).
    }
    for (const record of earlier) await remove(record.postingId);

    const { ok, status, result, location } = await request('POST', '/posting/v2/loads', body);
    if (!ok) return { referenceId, ok: false, error: errorMessage(result, status, 'DAT would not take the posting') };
    const postingId = readPostingId(result, location);
    if (!postingId) return { referenceId, ok: false, error: 'DAT took the posting but did not return its id' };
    const at = new Date(now()).toISOString();
    const store = load();
    store[postingId] = {
      postingId, referenceId, customer,
      // The real end of the pickup window (not DAT's date): when the posting comes down.
      latestAvailabilityWhen: takeDownAfter || body.exposure.latestAvailabilityWhen,
      firstPostedAt: at, postedAt: at, body
    };
    save(store);
    return { referenceId, ok: true, postingId, postedAt: at };
  }

  // Reposts loads posted repostMinutes or more ago: deletes the old posting, then posts the
  // same load again. If the new post fails, the load is marked offBoard and the next pass
  // (30 seconds later) posts it again. Takes down postings whose pickup window has ended.
  // Returns what it did, for the server log.
  async function repostDue() {
    const summary = { reposted: 0, removed: 0, failed: [] };
    const time = now();
    const label = record => record.referenceId || record.postingId;
    const markError = (record, fields) => {
      const store = load();
      if (store[record.postingId]) { store[record.postingId] = { ...store[record.postingId], ...fields }; save(store); }
    };
    for (const record of Object.values(load())) {
      if (Date.parse(record.latestAvailabilityWhen) < time) {
        const removed = await remove(record.postingId);
        if (removed.ok) summary.removed += 1;
        else summary.failed.push(`${label(record)}: ${removed.error}`);
        continue;
      }
      if (!record.body) continue;
      if (!record.offBoard && time - Date.parse(record.postedAt || 0) < repostMinutes * 60_000) continue;
      if (!record.offBoard) {
        const gone = await request('DELETE', `/posting/v2/loads/${encodeURIComponent(record.postingId)}`);
        if (!gone.ok && gone.status !== 404) {
          // Old posting is still up, so the load is still on the board; try again next pass.
          const error = errorMessage(gone.result, gone.status, 'DAT would not remove the old posting');
          markError(record, { lastError: error });
          summary.failed.push(`${label(record)}: ${error}`);
          continue;
        }
      }
      const { ok, status, result, location } = await request('POST', '/posting/v2/loads', record.body);
      const postingId = ok ? readPostingId(result, location) : '';
      if (!postingId) {
        const error = ok ? 'DAT took the repost but did not return its id' : errorMessage(result, status, 'DAT would not take the repost');
        markError(record, { offBoard: true, lastError: error });
        summary.failed.push(`${label(record)}: off DAT, reposting next pass: ${error}`);
        continue;
      }
      const store = load();
      const { lastError, offBoard, ...kept } = store[record.postingId] || record;
      delete store[record.postingId];
      store[postingId] = { ...kept, postingId, postedAt: new Date(time).toISOString() };
      save(store);
      summary.reposted += 1;
    }
    return summary;
  }

  // Postings the TMS is keeping on DAT (without the request bodies).
  const list = () => Object.values(load()).map(({ body, ...record }) => record);
  return { post, remove, repostDue, list };
}
