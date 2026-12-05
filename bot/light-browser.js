// Lighter Chrome for the Landstar bots (2026-12-05: Daniel's 32 GB desktop ran out of memory).
// The bots read Landstar's pages and data, never its pictures, so their Chrome windows load no
// images. Each bot keeps its own profile and Landstar sign-in, exactly as before.
// Not used by the Google Chat bot: it reads pictures. To turn this off on one computer, create
// an empty file bot/full-browser.txt and restart the bots. Tested in light-browser.test.js.
const fs = require('fs');
const path = require('path');

const OFF_FILE = path.join(__dirname, 'full-browser.txt');

function lightBrowserArgs(offFile = OFF_FILE) {
  if (fs.existsSync(offFile)) return [];
  return ['--blink-settings=imagesEnabled=false'];
}

module.exports = { lightBrowserArgs, OFF_FILE };
