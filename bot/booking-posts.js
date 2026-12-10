// Loads Book Load posts only so their truck can be assigned (Daniel 2026-12-10: "Make Book Load post
// the load first when it isn't on Landstar"). The TMS sends the booking with waitForPosting and then
// the export file; status-server.js enqueueAssign notes the load here by its posting key (origin ZIP
// | destination ZIP | pickup end | weight). Such a load is booked at the rate agreed with the truck,
// so it goes on Landstar exactly as typed: the export rate check (rate-check.js) leaves its row
// alone - no raise, and it posts even when ATZ has the lane, like an export Daniel makes by hand -
// and the board rate worker (hazmat-watch.js) never raises it. Kept for KEEP_MS: the posting leaves
// the board when the truck is assigned.
const fs = require('fs');
const path = require('path');
const { signature, fileRowSignatures } = require('./bot-postings');

// Beside the assign queue (the tests keep both in a scratch folder: ASSIGN_QUEUE_FILE).
const defaultFile = () => process.env.BOOKING_POSTS_FILE
  || path.join(process.env.ASSIGN_QUEUE_FILE ? path.dirname(process.env.ASSIGN_QUEUE_FILE) : __dirname, 'booking-posts.json');
const KEEP_MS = 2 * 60 * 60 * 1000;

// { posting key: when it was noted }, without the ones older than KEEP_MS.
function readBookingPosts(file = defaultFile(), now = Date.now()) {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, at]) => now - Number(at) <= KEEP_MS));
}

// posting: { originZip, destZip, pickupThru, weight } as the TMS sends it with a booking.
function noteBookingPost(posting, now = Date.now(), file = defaultFile()) {
  if (!posting || !posting.originZip || !posting.destZip || !posting.pickupThru) return false;
  const saved = readBookingPosts(file, now);
  saved[signature(posting.originZip, posting.destZip, posting.pickupThru, posting.weight)] = now;
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(saved));
    fs.renameSync(temp, file);
  } catch {
    try { fs.writeFileSync(file, JSON.stringify(saved)); } catch { return false; }
    try { fs.unlinkSync(temp); } catch { /* gone */ }
  }
  return true;
}

// key: a posting key (bot-postings.js signature / postingSignature).
function isBookingPost(key, file = defaultFile(), now = Date.now()) {
  return Boolean(key) && Object.prototype.hasOwnProperty.call(readBookingPosts(file, now), key);
}

// The sheet rows (the header is row 1) of an export file that are such loads.
function bookingRows(filePath, file = defaultFile(), now = Date.now()) {
  const wanted = readBookingPosts(file, now);
  if (!Object.keys(wanted).length) return new Set();
  try {
    return new Set(fileRowSignatures(filePath)
      .filter(item => Object.prototype.hasOwnProperty.call(wanted, item.signature)).map(item => item.row));
  } catch {
    return new Set();
  }
}

module.exports = { noteBookingPost, isBookingPost, bookingRows, readBookingPosts, KEEP_MS };
