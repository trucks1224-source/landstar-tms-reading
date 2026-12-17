// Moved out of App.jsx (Daniel 2026-11-27: splitting the TMS's main file). App.jsx imports
// everything here, so it is used exactly as before.
import { splitScheduleRange } from '../lib/trackingEmails.js';
import { parseWeightPounds } from './screenshotParsers.js';
import { toExcelDateTime, oneMinuteAfter } from './dates.js';

// Excel serial (local clock) -> "MM/DD/YY HH:MM", the way the Landstar board shows times.
function excelSerialToBoardTime(serial) {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) return '';
  const date = new Date(Math.round(serial * 86400000) + Date.UTC(1899, 11, 30));
  const pad = value => String(value).padStart(2, '0');
  return `${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())}/${pad(date.getUTCFullYear() % 100)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

// What identifies a load's posting on Landstar (Landstar postings carry no customer
// load number): both ZIPs, pickup and delivery END times, and weight, exactly as exported.
// End times are used because the export may move a past pickup START up to now.
// US ZIPs that lost their leading zeros as numbers (NJ 07036 -> 7036) get them back, so they
// match Landstar's posting. Canadian postal codes (letters) are left as they are.
const postingZip = value => {
  const zip = String(value || '').trim().toUpperCase();
  return /^\d{3,4}$/.test(zip) ? zip.padStart(5, '0') : zip;
};

function buildLandstarPosting(record) {
  // The posting code it goes up under (12/14): a board copy only judges its own code's postings
  // (src/lib/boardPostings.js isForeignPosting).
  const code = String(record['Load Posting Code'] || '').trim().toUpperCase();
  return {
    originZip: postingZip(record['Origin Zipcode(Required)']),
    destZip: postingZip(record['Destination Zipcode(Required)']),
    pickupThru: excelSerialToBoardTime(record['Pickup Date (Thru)(Required)']),
    deliveryThru: excelSerialToBoardTime(record['Delivery Date (Thru)(Required)']),
    weight: Number(record['Weight(Required)']) || 0,
    ...(code ? { code } : {})
  };
}

const BOT_UNPOST_URL = 'http://127.0.0.1:47615/unpost';

// Postings waiting to be removed from Landstar by the upload bot (loads that dropped
// off a customer's list). Kept in this browser until the bot confirms it has them.
const unpostQueueKey = 'landstar_unpostQueue';

function readUnpostQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(unpostQueueKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUnpostQueue(queue) {
  try {
    localStorage.setItem(unpostQueueKey, JSON.stringify(queue));
  } catch (error) {
    console.error('Could not save the Landstar removal queue:', error);
  }
}

// Loads booked in the TMS: the bot assigns the truck (BCO tractor number) to the load's
// Landstar posting. Kept in this browser until the bot confirms it has them.
const BOT_ASSIGN_URL = 'http://127.0.0.1:47615/assign';

const assignQueueKey = 'landstar_assignQueue';

// What the bot needs to assign a booked load on Landstar, or why it can't.
function buildAssignRequest(customer, load) {
  const truck = String(load?.truck || '').trim();
  // An approved carrier's MC number (AMERI 18347- ATZ) books a carrier instead of a BCO truck.
  const carrierMc = getCarrierMc(load);
  if (!truck && !carrierMc) return { reason: 'There is no truck number or carrier MC # on this load.' };
  let posting = load?.landstarPosting;
  const recoverPosting = !posting?.originZip;
  if (recoverPosting) {
    const pickup = splitScheduleRange(load.pickupTime);
    const delivery = splitScheduleRange(load.deliveryTime);
    const from = toExcelDateTime(pickup[0]);
    let thru = toExcelDateTime(pickup[1] || pickup[0], pickup[0]);
    const deliveryFrom = toExcelDateTime(delivery[0]);
    let deliveryThru = toExcelDateTime(delivery[1] || delivery[0], delivery[0]);
    // Same one-minute widening as the export (src/app/dates.js oneMinuteAfter).
    if (from !== null && thru !== null && thru <= from) thru = oneMinuteAfter(from);
    if (deliveryFrom !== null && deliveryThru !== null && deliveryThru <= deliveryFrom) deliveryThru = oneMinuteAfter(deliveryFrom);
    if (!load.origZip || !load.destZip || thru === null || deliveryThru === null || !(parseWeightPounds(load.weight) > 0)) {
      return { reason: 'Saved posting details are missing, and ZIPs, pickup/delivery times and weight are required to safely recover the bot-uploaded posting.' };
    }
    posting = buildLandstarPosting({
      'Origin Zipcode(Required)': load.origZip, 'Destination Zipcode(Required)': load.destZip,
      'Pickup Date (Thru)(Required)': thru, 'Delivery Date (Thru)(Required)': deliveryThru,
      'Weight(Required)': parseWeightPounds(load.weight)
    });
  }
  return {
    item: {
      customer, loadId: String(load.id), truck: carrierMc ? '' : truck,
      ...(carrierMc ? { carrierMc } : {}),
      // The carrier's name: picks the right one when the MC matches several on Landstar (12/10).
      ...(carrierMc && String(load.carrierName || '').trim() ? { carrierName: String(load.carrierName).trim() } : {}),
      // The carrier's own pay for Landstar's "Pay Capacity" (12/17): the bot assigns no carrier without it.
      ...(carrierMc && Number(load.carrierPay) > 0 ? { carrierPay: Math.round(Number(load.carrierPay) * 100) / 100 } : {}),
      driver: String(load.driver || '').trim(), posting, recoverPosting,
      // The bot says at once when the load is not on Landstar, so the TMS can post it first
      // (Daniel 2026-12-10; bot/assign.js judgeMissingPosting, App.jsx startPostFirst).
      askToPost: true
    }
  };
}

// How long one "post it first" counts for a booking: a second "not on Landstar" answer in that time
// is shown as it is (the load is never posted in a loop).
const POST_FIRST_ONCE_MS = 12 * 60 * 60 * 1000;

// Book Load on a load that is not on Landstar (Daniel 2026-12-10: order #45 was booked after its
// posting had left the board, and nothing showed on the Landstar side). May the TMS post it now and
// book it again? Only while the load is still booked with the same truck (or carrier) the bot
// answered about, and once per booking. result: the bot's answer { truck, carrierMc }.
function mayPostFirst(load, result, now = Date.now()) {
  if (!load || String(load.status || '').toUpperCase() !== 'BOOKED') return false;
  // Already assigned on Landstar, or it already has a freight bill (Daniel 12/17, 2298551: booked again after its truck was
  // assigned; the posting had left the board because the truck took it, so the bot said "not posted" and the TMS posted the
  // load a second time). Such a load is never posted again: a second posting would make a second freight bill.
  if (load.landstarAssignment?.ok || String(load.paramountTracking?.freightBill || '').trim()) return false;
  const triedAt = Date.parse(load.landstarPostFirst?.at || '');
  if (Number.isFinite(triedAt) && now - triedAt < POST_FIRST_ONCE_MS) return false;
  const carrierMc = getCarrierMc(load);
  if (carrierMc) return carrierMc === String(result?.carrierMc || '').replace(/\D/g, '');
  const truck = String(load.truck || '').trim();
  return Boolean(truck) && truck === String(result?.truck || '').trim();
}

// The approved carrier's MC number typed on the load (digits only; "MC-547847" -> "547847").
function getCarrierMc(load) {
  return String(load?.carrierMc || '').replace(/\D/g, '');
}

function readAssignQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(assignQueueKey));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Hands booked loads to the bot; returns how many it accepted (0 if the bot is off).
// A teammate's bookings the website cannot hand to their bot go through the cloud (Daniel
// 2026-12-07: Jorge's Book Load never assigned on Landstar). App.jsx sets it for teammates only.
let assignCloudSender = null;
function setAssignCloudSender(send) { assignCloudSender = typeof send === 'function' ? send : null; }

async function sendAssignQueueToBot() {
  const queue = readAssignQueue();
  if (!queue.length) return 0;
  const markSent = () => {
    const sent = new Set(queue.map(item => `${item.customer}|${item.loadId}|${item.truck}`));
    const left = readAssignQueue().filter(item => !sent.has(`${item.customer}|${item.loadId}|${item.truck}`));
    localStorage.setItem(assignQueueKey, JSON.stringify(left));
    return queue.length;
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  let direct = false;
  try {
    const response = await fetch(BOT_ASSIGN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookings: queue }),
      signal: controller.signal
    });
    direct = response.ok;
  } catch {
    direct = false;
  } finally {
    clearTimeout(timer);
  }
  if (direct) return markSent();
  if (assignCloudSender && await assignCloudSender(queue).catch(() => false)) return markSent();
  return 0;
}

// Posting a booked load first: this one booking goes straight to the bot on this computer, and the
// answer says whether the bot has it and can wait for the posting (postFirst; an older bot cannot).
// The export file is sent only after a yes, so the bot already knows the load is booked when it
// checks the file's rates (bot/booking-posts.js: its rate is never raised).
async function sendAssignToBotNow(item) {
  if (!item) return false;
  try {
    const response = await fetch(BOT_ASSIGN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookings: [item] }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return false;
    const reply = await response.json().catch(() => ({}));
    if (reply.ok !== true || reply.postFirst !== true) return false;
    // An older request for this load still waiting in this browser must not replace it later.
    const key = `${item.customer}|${item.loadId}`;
    const left = readAssignQueue().filter(existing => `${existing.customer}|${existing.loadId}` !== key);
    try { localStorage.setItem(assignQueueKey, JSON.stringify(left)); } catch { /* it is sent again; the bot keeps the newest */ }
    return true;
  } catch {
    return false;
  }
}

// When the website cannot reach this computer's bot (Daniel 2026-12-04: Jorge's Chrome blocks
// 127.0.0.1), the queue goes to the bot through the cloud instead (App.jsx sets this; api/_lib/teamBotRequest.js).
let unpostCloudSender = null;
function setUnpostCloudSender(send) { unpostCloudSender = typeof send === 'function' ? send : null; }

// Hands the queue to the bot; returns how many it accepted (0 if the bot is off).
async function sendUnpostQueueToBot() {
  const queue = readUnpostQueue();
  if (!queue.length) return 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  const markSent = () => {
    const sent = new Set(queue.map(item => `${item.customer}|${item.loadId}`));
    writeUnpostQueue(readUnpostQueue().filter(item => !sent.has(`${item.customer}|${item.loadId}`)));
    return queue.length;
  };
  let direct = false;
  try {
    const response = await fetch(BOT_UNPOST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postings: queue }),
      signal: controller.signal
    });
    direct = response.ok;
  } catch {
    direct = false;
  } finally {
    clearTimeout(timer);
  }
  if (direct) return markSent();
  if (unpostCloudSender && await unpostCloudSender(queue).catch(() => false)) return markSent();
  return 0;
}

export {
  setUnpostCloudSender,
  setAssignCloudSender,
  excelSerialToBoardTime,
  postingZip,
  buildLandstarPosting,
  BOT_UNPOST_URL,
  unpostQueueKey,
  readUnpostQueue,
  writeUnpostQueue,
  BOT_ASSIGN_URL,
  assignQueueKey,
  buildAssignRequest,
  mayPostFirst,
  POST_FIRST_ONCE_MS,
  sendAssignToBotNow,
  getCarrierMc,
  readAssignQueue,
  sendAssignQueueToBot,
  sendUnpostQueueToBot
};
