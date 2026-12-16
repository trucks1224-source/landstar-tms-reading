// What the posting bot does when Landstar's upload window will not open, try after try (Daniel 2026-12-16,
// "Can we minimize the files that failed": 166 of that day's 183 failed tries were the same 5 files sent again
// every 2 minutes while the window would not open, 138 of them one file from 2:00 to 7:24 AM; it only worked
// again when the bot's window was restarted at 7:27).
//   1st time in a row: Bulk Postings is opened again (signs in if Landstar signed the bot out), as before.
//   2nd: the browser's saved copies of Landstar's pages are cleared first (sign-in kept).
//   3rd: a fresh bot window.
//   after that: the tries are spaced out (5, 10, then every 15 minutes), with a fresh window every 6th try,
//   so a long Landstar outage is a handful of tries, not one every 2 minutes all night.
// A file that goes up resets the count. Tested in upload-recovery.test.js.
const MINUTE = 60 * 1000;

// streak: how many times in a row the upload window did not open (1 = the first).
function recoveryStep(streak) {
  if (streak <= 1) return { action: 'reopen', waitMs: 30 * 1000 };
  if (streak === 2) return { action: 'clear-cache', waitMs: 30 * 1000 };
  if (streak === 3) return { action: 'fresh-window', waitMs: 30 * 1000 };
  const waitMs = Math.min(15, 5 * (streak - 3)) * MINUTE;
  return { action: (streak - 3) % 6 === 0 ? 'fresh-window' : 'reopen', waitMs };
}

let streak = 0;
const noteNoWindow = () => { streak += 1; return { streak, ...recoveryStep(streak) }; };
const noteUploadOk = () => { streak = 0; };
const currentStreak = () => streak;

// Thrown out of the bot's watch loop to get a fresh window (upload.js runWatch closes this one and opens another).
class FreshWindowNeeded extends Error {
  constructor(message) { super(message); this.name = 'FreshWindowNeeded'; this.freshWindow = true; }
}

module.exports = { recoveryStep, noteNoWindow, noteUploadOk, currentStreak, FreshWindowNeeded };
