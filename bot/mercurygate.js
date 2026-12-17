// Landstar's MercuryGate TMS (landstar.mercurygate.net) for booked Paramount loads, the way
// Daniel does it by hand:
//   1. Customer Reference Number = Paramount order #     (load window -> References -> + Reference)
//   2. Pickup and drop stops from the rate confirmation  (Plan -> pencil by the stop -> Edit Stop)
//   3. Special Instructions (tracking notice)             (search results -> Add Special Instructions)
//   4. After pickup: the rate confirmation PDF as a "Customer Confirmation Sheet"
//                                                         (Handoff to CorpAdmin -> Documents -> add)
// Every step can run as practice (dryRun): it fills the form, takes a screenshot and clicks
// Cancel, so Daniel can check the first few before anything is saved.
// Signing in uses Landstar Online's own TMS link (single sign-on); it never types a password.

const path = require('path');
const fs = require('fs');

const MG_HOME = 'https://landstar.mercurygate.net/MercuryGate/dashboard/wide/dashboardFrameless.jsp#/routeList';
// The link behind Landstar Online's More Items -> TMS -> TMS: signs in with the Landstar
// Online session (no MercuryGate login page), the way Daniel opens it.
const MG_SSO = 'https://landstar.mercurygate.net/MercuryGate/web/sso/login';
const SEARCH_BOX = 'input[placeholder="Search..."]';
const SHOTS_DIR = path.join(__dirname, 'mercurygate-shots');

// Opens the route board through Landstar's single sign-on link (the bot must be signed in to
// Landstar Online). Throws when it still isn't signed in after ~2 minutes.
async function openMercuryGate(page, log = () => {}) {
  const deadline = Date.now() + 120000;
  let triedSso = 0;
  // A background tab doesn't finish drawing MercuryGate's results: keep this one in front.
  await page.bringToFront().catch(() => {});
  await page.goto(MG_SSO, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForURL(/dashboard/i, { timeout: 60000 }).catch(() => {});
  if (/dashboard/i.test(page.url()) && !/routeList/i.test(page.url())) {
    await page.goto(MG_HOME, { waitUntil: 'domcontentloaded' }).catch(() => {});
  }
  while (Date.now() < deadline) {
    if (await page.locator(SEARCH_BOX).first().isVisible().catch(() => false)) return page;
    if (/\/login\//i.test(page.url())) {
      const sso = page.getByText('Single Sign-on', { exact: false }).first();
      if (triedSso < 3 && await sso.isVisible().catch(() => false)) {
        triedSso += 1;
        log('  MercuryGate: signing in with Single Sign-on...');
        await sso.click().catch(() => {});
        await page.waitForURL(/dashboard/i, { timeout: 45000 }).catch(() => {});
        if (/dashboard/i.test(page.url()) && !/routeList/i.test(page.url())) await page.goto(MG_HOME, { waitUntil: 'domcontentloaded' }).catch(() => {});
        continue;
      }
    }
    await page.waitForTimeout(2000);
  }
  await saveDebug(page, 'not-signed-in');
  throw new Error(`MercuryGate is not signed in (is the bot signed in to Landstar Online?). Last page: ${page.url()}`);
}

// MercuryGate's id for the load (the "route"), from the search box: its search asks the server
// for matching loads (POST /rest/routes/) and the answer carries the route oid. The result
// cards on screen can stay gray for a long time, so they aren't waited for.
async function findRouteOid(page, freightBill) {
  await page.bringToFront().catch(() => {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    const search = page.locator(SEARCH_BOX).first();
    const answer = page.waitForResponse(response => /\/rest\/routes\/?$/.test(new URL(response.url()).pathname)
      && response.request().method() === 'POST' && /anyRef/.test(response.request().postData() || ''), { timeout: 45000 }).catch(() => null);
    await search.click({ clickCount: 3 });
    await search.fill(String(freightBill));
    await search.press('Enter');
    const response = await answer;
    const routes = response ? await response.json().catch(() => []) : [];
    const route = (Array.isArray(routes) ? routes : []).find(item => item?.oid > 0);
    await page.locator('.icon-close').filter({ visible: true }).first().click().catch(() => {});
    if (route) return String(route.oid);
    await page.waitForTimeout(3000);
  }
  throw new Error(`MercuryGate found no load for freight bill ${freightBill}.`);
}

// Opens the load window directly (what Landstar Online's "SEE IN TMS" button opens).
async function openLoadWindow(context, page, freightBill) {
  const oid = await findRouteOid(page, freightBill);
  const loadPage = await context.newPage();
  await loadPage.bringToFront().catch(() => {});
  await loadPage.goto(`https://landstar.mercurygate.net/MercuryGate/mgreact/reactMultiWindowController.jsp#/${oid}`, { waitUntil: 'domcontentloaded' });
  await loadPage.locator('.event-details-panel').first().waitFor({ state: 'attached', timeout: 60000 }).catch(() => {});
  await loadPage.waitForTimeout(5000);
  return loadPage;
}

// ---------- ExtJS form helpers (MercuryGate's edit windows) ----------
async function visible(locator) {
  return locator.isVisible().catch(() => false);
}

// Clicks an ExtJS button (<a class="x-btn">) by its label in any frame of the page.
async function clickExtButton(page, label) {
  for (const frame of page.frames()) {
    const candidates = [
      frame.locator('a.x-btn >> visible=true, button >> visible=true').filter({ hasText: label }).last(),
      frame.locator('.x-btn-inner >> visible=true').filter({ hasText: label }).last(),
      frame.getByText(label).filter({ visible: true }).last()
    ];
    for (const button of candidates) {
      if (!(await visible(button))) continue;
      await button.click({ force: true }).catch(() => {});
      await page.waitForTimeout(2000);
      // MercuryGate dims the page while a window is open; wait for that to clear.
      await page.locator('.mg-form-overlay-mask').first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
      return true;
    }
  }
  return false;
}

// MercuryGate dims the load window while an edit window is open; every click then hits
// the dimmed layer. Closes whatever window is still open (Cancel, its X, or Escape).
// Returns true when nothing is left open.
async function closeLeftoverWindow(page) {
  const mask = page.locator('.mg-form-overlay-mask >> visible=true').first();
  for (let attempt = 0; attempt < 3 && await visible(mask); attempt += 1) {
    if (!(await clickExtButton(page, /^\s*Cancel\s*$/))) {
      const close = page.locator('.x-window:visible .x-tool-close, #MGReact-form-overlay [class*="close"] >> visible=true').first();
      if (await visible(close)) await close.click({ force: true }).catch(() => {});
      else await page.keyboard.press('Escape').catch(() => {});
    }
    await mask.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
  return !(await visible(mask));
}

// After Save: the edit window must be gone. If MercuryGate refused the form (a required
// field is empty), photograph it, cancel it so the next step can click, and stop with why.
async function expectSaved(page, fieldSelector, what, shotName) {
  await page.waitForTimeout(2000);
  if (!(await frameWith(page, fieldSelector))) return;
  const shot = await screenshot(page, `${shotName}-not-saved`);
  await closeLeftoverWindow(page);
  throw new Error(`MercuryGate did not save the ${what} (a required field was empty; see ${path.basename(shot)}). Nothing was saved for it.`);
}

// The frame (or page) showing an element that matches (hidden copies don't count).
async function frameWith(page, selector) {
  for (const frame of page.frames()) {
    if (await visible(frame.locator(`${selector} >> visible=true`).first())) return frame;
  }
  return null;
}

// When a MercuryGate window doesn't look as expected: a screenshot and the page's HTML.
async function saveDebug(page, name) {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, `debug-${name}.png`) }).catch(() => {});
  const parts = [];
  for (const frame of page.frames()) parts.push(`<!-- FRAME ${frame.url()} -->\n${await frame.content().catch(() => '')}`);
  fs.writeFileSync(path.join(SHOTS_DIR, `debug-${name}.html`), parts.join('\n\n'));
}

async function setField(frame, name, value) {
  const field = frame.locator(`[name="${name}"]`).first();
  await field.click({ clickCount: 3 });
  await field.fill(String(value ?? ''));
  await field.press('Tab').catch(() => {});
}

// Picks an entry in an ExtJS combo box: types it, then clicks the matching list item.
async function pickCombo(page, frame, name, text) {
  const field = frame.locator(`[name="${name}"]`).first();
  await field.click({ clickCount: 3 });
  await field.fill('');
  await field.pressSequentially(String(text), { delay: 40 });
  await page.waitForTimeout(1500);
  const item = frame.locator('.x-boundlist-item').filter({ hasText: text }).first();
  if (await visible(item)) await item.click();
  else await field.press('Enter').catch(() => {});
  await page.waitForTimeout(800);
}

async function screenshot(page, name) {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const file = path.join(SHOTS_DIR, `${name}.png`);
  await page.screenshot({ path: file }).catch(() => {});
  return file;
}

// ---------- The four steps ----------

// 1. Customer Reference Number (load window -> References -> + Reference). Skips it when the
// load already has that reference.
async function addCustomerReference(loadPage, orderNumber, { dryRun = true, shotName = 'reference' } = {}) {
  await closeLeftoverWindow(loadPage);
  const nav =loadPage.locator('.details-menu-item').filter({ hasText: /^\s*References\s*$/ }).first();
  await nav.click();
  await loadPage.waitForTimeout(4000);
  const existing = loadPage.locator('tr').filter({ hasText: /Customer Reference Number/i }).filter({ hasText: String(orderNumber) });
  if (await visible(existing.first())) return { skipped: true, message: `Customer Reference Number ${orderNumber} is already on the load.` };
  await loadPage.locator('[title="Add Reference"]').first().click();
  const frame = await waitForFrameWith(loadPage, '.x-window input.x-form-text', 20000).catch(() => null);
  if (!frame) {
    await saveDebug(loadPage, 'add-reference');
    throw new Error('The Add Reference window did not open.');
  }
  // Type and Value: the first combo is Type, the first plain text field after it is Value.
  const typeField = frame.locator('.x-window:visible input[role="combobox"], .x-window:visible input.x-form-text').first();
  await typeField.click();
  await typeField.fill('');
  await typeField.pressSequentially('Customer Reference Number', { delay: 30 });
  await loadPage.waitForTimeout(1500);
  const option = frame.locator('.x-boundlist-item').filter({ hasText: /^Customer Reference Number$/ }).first();
  if (await visible(option)) await option.click();
  await loadPage.waitForTimeout(800);
  const valueField = frame.locator('.x-window:visible input.x-form-text').nth(1);
  await valueField.fill(String(orderNumber));
  const shot = await screenshot(loadPage, shotName);
  await clickExtButton(loadPage, dryRun ? /^\s*Cancel\s*$/ : /^\s*Save\s*$/);
  if (!dryRun) await expectSaved(loadPage, '.x-window input.x-form-text', 'Customer Reference Number', shotName);
  return { shot, message: `${dryRun ? 'Filled (practice)' : 'Added'} Customer Reference Number ${orderNumber}` };
}

// 2. One stop (0 = pickup, 1 = drop) from the rate confirmation:
//    { name, address, city, state, zip, early: {date, time}, late: {date, time}, comments }
async function fillStop(loadPage, index, stop, { dryRun = true, shotName = `stop-${index}` } = {}) {
  await closeLeftoverWindow(loadPage);
  const plan =loadPage.locator('.details-menu-item').filter({ hasText: /^\s*Plan\s*$/ }).first();
  if (await visible(plan)) { await plan.click(); await loadPage.waitForTimeout(3000); }
  const panel = loadPage.locator('.event-details-panel').nth(index);
  await panel.scrollIntoViewIfNeeded();
  await panel.locator('.column-location i.icon-edit-pencil').first().click();
  const frame = await waitForFrameWith(loadPage, '[name="locationEventName"]');
  return fillStopForm(loadPage, frame, stop, { dryRun, shotName, label: index === 0 ? 'pickup' : 'delivery' });
}

// 🔁 Only the dates and times of a stop that is already filled in (Daniel 12/17: "when I make a change on my TMS can you
// automatically make the change on the Landstar freight bill"): the same "Edit Stop Location And Dates" window, the four
// date / time boxes, Save. A stop still "TBD" is left alone (its stop comes from the tender later). index: 0 = pickup,
// 'last' = the last delivery. window: { early: { date: 'MM/DD/YYYY', time: 'HH:MM' }, late: {...} }.
async function editStopTimes(loadPage, index, window, { dryRun = true, shotName = 'stop-times', label = 'stop' } = {}) {
  await closeLeftoverWindow(loadPage);
  const plan = loadPage.locator('.details-menu-item').filter({ hasText: /^\s*Plan\s*$/ }).first();
  if (await visible(plan)) { await plan.click(); await loadPage.waitForTimeout(3000); }
  const panels = loadPage.locator('.event-details-panel');
  const count = await panels.count();
  if (!count) throw new Error(`No stops showed on the freight bill (nothing saved for the ${label})`);
  const at = index === 'last' ? count - 1 : index;
  const panel = panels.nth(at);
  await panel.scrollIntoViewIfNeeded();
  const shown = String(await panel.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  if (/\bTBD\b/i.test(shown)) return { skipped: true, message: `${label} still TBD in MercuryGate: times not changed (they come with the stop from the tender)` };
  await panel.locator('.column-location i.icon-edit-pencil').first().click();
  const frame = await waitForFrameWith(loadPage, '[name="locationEventName"]');
  const F = EDIT_STOP_FIELDS;
  await setField(frame, F.earlyDate, window.early.date);
  await setField(frame, F.earlyTime, window.early.time);
  await setField(frame, F.lateDate, window.late.date);
  await setField(frame, F.lateTime, window.late.time);
  const shot = await screenshot(loadPage, shotName);
  await clickExtButton(loadPage, dryRun ? /^\s*Cancel\s*$/ : /^\s*Save\s*$/);
  await loadPage.waitForTimeout(1000);
  if (!dryRun) await expectSaved(loadPage, `[name="${F.name}"]`, `${label} times`, shotName);
  await closeLeftoverWindow(loadPage);
  const text = `${window.early.date} ${window.early.time}${window.late.date === window.early.date && window.late.time === window.early.time ? '' : ` - ${window.late.date === window.early.date ? '' : `${window.late.date} `}${window.late.time}`}`;
  return { shot, message: `${dryRun ? 'Practice:' : 'Changed'} ${label} times ${dryRun ? 'typed (cancelled): ' : 'to '}${text}` };
}

// The stop window's form, the same in "edit stop" and "Append New Drop" (Daniel's video 12/16): Name, Address 1, the ZIP
// in Search By Zip (City / State / Postal fill in), Comments (the rate confirmation's Reference # box), Early / Late date
// and time, then Save (practice: Cancel).
// Box names: the "Edit Stop Location And Dates" window, and the "Append New Drop" window (read from it in practice, 12/16).
const EDIT_STOP_FIELDS = { name: 'locationEventName', address1: 'locationEventAddress1', citySearch: 'locationEventCitySearch', postalSearch: 'locationEventPostalSearch', city: 'locationEventCity', postal: 'locationEventPostal', comments: 'locationEventComments', earlyDate: 'targetEarlyDate', earlyTime: 'targetEarlyTime', lateDate: 'targetLateDate', lateTime: 'targetLateTime' };
const APPEND_STOP_FIELDS = { name: 'locationName', address1: 'locationAddress1', citySearch: 'locationCitySearch', postalSearch: 'locationPostalSearch', city: 'locationCity', postal: 'locationPostal', comments: 'locationComments', earlyDate: 'locationStartDateDate', earlyTime: 'locationStartDateTime', lateDate: 'locationEndDateDate', lateTime: 'locationEndDateTime' };
async function fillStopForm(loadPage, frame, stop, { dryRun = true, shotName = 'stop', label = 'delivery', fields = EDIT_STOP_FIELDS } = {}) {
  const F = fields;
  await setField(frame, F.name, stop.name);
  await setField(frame, F.address1, stop.address);
  // City / State / Postal are filled by the zip lookup: pick the entry for the stop's city.
  const cityPattern = new RegExp(String(stop.city || '').replace(/[^A-Za-z ]/g, '').trim().split(/\s+/).join('\\s+'), 'i');
  // Only the field you can see counts (MercuryGate keeps hidden copies with other values),
  // and the stop needs both City and Postal Code or MercuryGate refuses the Save.
  const visibleValue = name => frame.locator(`[name="${name}"] >> visible=true`).first().inputValue().catch(() => '');
  const cityValue = async () => ((await visibleValue(F.city)).trim() && (await visibleValue(F.postal)).trim()) || '';
  // Types into a lookup box and picks the list entry for the stop's city (or the first one).
  const lookUp = async (fieldName, text) => {
    const box = frame.locator(`[name="${fieldName}"]`).first();
    await box.click();
    await box.fill('');
    await box.pressSequentially(String(text), { delay: 60 });
    const items = frame.locator('.x-boundlist-item >> visible=true');
    await items.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    const match = items.filter({ hasText: cityPattern }).first();
    if (await visible(match)) await match.click();
    else if (await visible(items.first())) await items.first().click();
    await loadPage.waitForTimeout(1500);
  };
  await lookUp(F.postalSearch, String(stop.zip).slice(0, 5));
  if (!(await cityValue())) await lookUp(F.citySearch, stop.city);
  if (!(await cityValue())) {
    await screenshot(loadPage, `${shotName}-no-city`);
    await clickExtButton(loadPage, /^\s*Cancel\s*$/);
    throw new Error(`MercuryGate's address lookup didn't find ${stop.city}, ${stop.state} ${stop.zip} for the ${label} (nothing saved for that stop)`);
  }
  if (stop.comments) {
    const comments = frame.locator(`[name="${F.comments}"]`).first();
    await comments.fill(stop.comments);
  }
  await setField(frame, F.earlyDate, stop.early.date);
  await setField(frame, F.earlyTime, stop.early.time);
  await setField(frame, F.lateDate, stop.late.date);
  await setField(frame, F.lateTime, stop.late.time);
  const filled = {
    city: await visibleValue(F.city),
    postal: await visibleValue(F.postal)
  };
  const shot = await screenshot(loadPage, shotName);
  await clickExtButton(loadPage, dryRun ? /^\s*Cancel\s*$/ : /^\s*Save\s*$/);
  await loadPage.waitForTimeout(1000);
  if (!dryRun) await expectSaved(loadPage, `[name="${F.name}"]`, `${label} stop`, shotName);
  await closeLeftoverWindow(loadPage);
  return { shot, filled, message: `${dryRun ? 'Filled (practice)' : 'Saved'} ${label}: ${stop.name}, ${filled.city} ${filled.postal}` };
}

// The pickup stop (Daniel's video 12/16, "add the pickup address to the dispatch ... the same way you add the delivery address,
// but you have to find a location code; you can pick any as long as they match the name and the address"):
//   the pickup's edit window -> Address 1 (the street number) -> the magnifier next to Location Code -> "Select Location"
//   (address, city, state and ZIP filled in) -> Search -> a row whose Name and Address 1 match the shipper -> its Location Code,
//   Type, Name and Address fill in -> dates -> Save (practice: Cancel).
// Picks a row only when it matches; otherwise nothing is saved and the window is pictured.
const words = text => String(text || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
function pickLocationRow(rows, stop) {
  const number = words(stop.address).find(word => /^\d+$/.test(word)) || '';
  const street = words(stop.address).filter(word => !/^\d+$/.test(word))[0] || '';
  const nameWords = words(stop.name).filter(word => word.length > 2 && !['THE', 'INC', 'LLC', 'CORP', 'CO'].includes(word));
  // A known location (bot/known-pickups.js): the row with its Location Code, when MercuryGate lists it.
  if (stop.locationCode) {
    const code = String(stop.locationCode).toUpperCase();
    const byCode = rows.findIndex(text => String(text || '').toUpperCase().includes(code));
    if (byCode >= 0) return byCode;
  }
  return rows.findIndex(text => {
    const row = ` ${words(text).join(' ')} `;
    const addressOk = number && row.includes(` ${number} `) && (!street || row.includes(` ${street.slice(0, 4)}`));
    const nameOk = nameWords.length && nameWords.slice(0, 2).every(word => row.includes(` ${word}`));
    return addressOk && nameOk;
  });
}
// The Location Code magnifier found by where it sits (12/17, RXO 25021572: it shows as a plain blue box with no icon, and the
// class/image search missed it): the box on the "Location Code:" label's row, then whatever is drawn just right of that box.
// Marks it with data-tms-lookup="1" and returns true, or false when there is no such box.
async function markLookupTrigger(frame, labelPattern = '^\\s*Location Code:?\\s*$') {
  return frame.evaluate(pattern => {
    const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    document.querySelectorAll('[data-tms-lookup]').forEach(el => el.removeAttribute('data-tms-lookup'));
    const re = new RegExp(pattern, 'i');
    const label = [...document.querySelectorAll('label, td, div, span')].find(el => shown(el) && re.test(el.textContent || '') && ![...el.children].some(child => re.test(child.textContent || '')));
    if (!label) return false;
    const lr = label.getBoundingClientRect();
    const middle = lr.top + lr.height / 2;
    const box = [...document.querySelectorAll('input')]
      .filter(el => shown(el) && el.type !== 'hidden' && el.getBoundingClientRect().left >= lr.left && Math.abs(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - middle) < 12)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0];
    if (!box) return false;
    const br = box.getBoundingClientRect();
    const y = br.top + br.height / 2;
    for (let dx = 3; dx <= 30; dx += 3) {
      const hit = document.elementsFromPoint(br.right + dx, y).find(el => el !== box && !el.contains(box) && el.tagName !== 'INPUT' && shown(el));
      if (hit) { hit.setAttribute('data-tms-lookup', '1'); return true; }
    }
    return false;
  }, labelPattern);
}

// The "Select Location" window's own Location Code box (in its Location Filter, not the edit window's box behind it): the input
// on the "Location Code:" row nearest the "Location Filter" heading. Marks it with data-tms-code="1"; false when not found.
async function markFilterCodeBox(frame) {
  return frame.evaluate(() => {
    const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    document.querySelectorAll('[data-tms-code]').forEach(el => el.removeAttribute('data-tms-code'));
    const heading = [...document.querySelectorAll('div, span, label, td')].find(el => shown(el) && /^\s*Location Filter\s*$/i.test(el.textContent || ''));
    if (!heading) return false;
    const hr = heading.getBoundingClientRect();
    const labels = [...document.querySelectorAll('label, td, div, span')]
      .filter(el => shown(el) && /^\s*Location Code:?\s*$/i.test(el.textContent || '') && ![...el.children].some(child => /Location Code/i.test(child.textContent || '')))
      .filter(el => el.getBoundingClientRect().top > hr.top)
      .sort((a, b) => Math.hypot(a.getBoundingClientRect().left - hr.left, a.getBoundingClientRect().top - hr.top) - Math.hypot(b.getBoundingClientRect().left - hr.left, b.getBoundingClientRect().top - hr.top));
    const label = labels[0];
    if (!label) return false;
    const lr = label.getBoundingClientRect();
    const middle = lr.top + lr.height / 2;
    const box = [...document.querySelectorAll('input')]
      .filter(el => shown(el) && el.type !== 'hidden' && el.getBoundingClientRect().left >= lr.left && Math.abs(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - middle) < 12)
      .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)[0];
    if (!box) return false;
    box.setAttribute('data-tms-code', '1');
    return true;
  });
}

async function fillPickupStop(loadPage, stop, { dryRun = true, shotName = 'pickup' } = {}) {
  await closeLeftoverWindow(loadPage);
  const plan = loadPage.locator('.details-menu-item').filter({ hasText: /^\s*Plan\s*$/ }).first();
  if (await visible(plan)) { await plan.click(); await loadPage.waitForTimeout(3000); }
  const panel = loadPage.locator('.event-details-panel').nth(0);
  await panel.scrollIntoViewIfNeeded();
  await panel.locator('.column-location i.icon-edit-pencil').first().click();
  const frame = await waitForFrameWith(loadPage, '[name="locationEventName"]');
  const F = EDIT_STOP_FIELDS;
  const number = words(stop.address).find(word => /^\d+$/.test(word));
  await setField(frame, F.address1, number || stop.address);
  // Name "TBD" goes into MercuryGate's location search too and finds nothing (12/17, 2296909: 0 results; Daniel's video: he
  // cleared it, typed only the street number, and the magnifier listed the 5 locations at 2801 State Road, Bartow).
  const nameBox = frame.locator(`[name="${F.name}"] >> visible=true`).first();
  if (/^\s*TBD\s*$/i.test(await nameBox.inputValue().catch(() => ''))) await setField(frame, F.name, '').catch(() => {});
  // The magnifier next to Location Code.
  const codeField = frame.locator('.x-field, .x-form-item, tr').filter({ has: frame.getByText(/^\s*Location Code:?\s*$/) }).last();
  let trigger = codeField.locator('.x-form-trigger, .x-form-search-trigger, [class*="trigger"], img, i').last();
  if (!(await visible(trigger)) && await markLookupTrigger(frame).catch(() => false)) trigger = frame.locator('[data-tms-lookup="1"]').first();
  if (!(await visible(trigger))) {
    await saveDebug(loadPage, `${shotName}-no-lookup`);
    await clickExtButton(loadPage, /^\s*Cancel\s*$/);
    throw new Error('Could not find the magnifier next to Location Code on the pickup (nothing saved; picture saved for Claude).');
  }
  await trigger.click({ force: true });
  await loadPage.waitForTimeout(2500);
  // The "Select Location" window: fill what is empty, then Search.
  let lookupFrame = null;
  for (let i = 0; i < 20 && !lookupFrame; i += 1) {
    for (const f of loadPage.frames()) if (await visible(f.getByText(/^\s*Select Location\s*$/).first())) { lookupFrame = f; break; }
    if (!lookupFrame) await loadPage.waitForTimeout(500);
  }
  if (!lookupFrame) {
    await saveDebug(loadPage, `${shotName}-no-select-window`);
    await closeLeftoverWindow(loadPage);
    throw new Error('MercuryGate did not open its "Select Location" window for the pickup (nothing saved).');
  }
  // The search's own Name box, if "TBD" still came over: emptied before Search (typed like a person, so MercuryGate sees it).
  const filterInputs = lookupFrame.locator('input[type="text"] >> visible=true, input:not([type]) >> visible=true');
  for (let i = 0, n = Math.min(await filterInputs.count().catch(() => 0), 20); i < n; i += 1) {
    const input = filterInputs.nth(i);
    if (/^\s*TBD\s*$/i.test(await input.inputValue().catch(() => ''))) { await input.fill('').catch(() => {}); await input.press('Tab').catch(() => {}); }
  }
  // A known location (bot/known-pickups.js; Daniel's video 12/17): Clear the filter (it carries the load's city, Aladdin, and
  // finds nothing), type the Location Code's number in the filter's Location Code box, then Search: one row.
  if (stop.locationCode) {
    await clickExtButton(loadPage, /^\s*Clear\s*$/);
    if (!(await markFilterCodeBox(lookupFrame).catch(() => false))) {
      await saveDebug(loadPage, `${shotName}-no-code-box`);
      await closeLeftoverWindow(loadPage);
      throw new Error('Could not find the Location Code box in the "Select Location" window (nothing saved; picture saved for Claude).');
    }
    const codeBox = lookupFrame.locator('[data-tms-code="1"]').first();
    await codeBox.click();
    await codeBox.fill('');
    await codeBox.pressSequentially(String(stop.locationCode).split('-')[0], { delay: 60 });
  }
  await clickExtButton(loadPage, /^\s*Search\s*$/);
  await loadPage.waitForTimeout(3000);
  const rowLocator = lookupFrame.locator('.x-grid-row >> visible=true, .x-grid-item >> visible=true, tr.x-grid-data-row >> visible=true');
  const rows = await rowLocator.allInnerTexts().catch(() => []);
  const index = pickLocationRow(rows, stop);
  const resultsShot = await screenshot(loadPage, `${shotName}-locations`);
  if (index < 0) {
    await clickExtButton(loadPage, /^\s*Cancel\s*$/);
    await closeLeftoverWindow(loadPage);
    throw new Error(`No location in MercuryGate matches ${stop.name}, ${stop.address} (${rows.length} found${rows.length ? `: ${rows.slice(0, 3).map(row => row.replace(/\s+/g, ' ').trim().slice(0, 60)).join(' | ')}` : ''}). Nothing saved; pick it by hand.`);
  }
  const row = rowLocator.nth(index);
  const radio = row.locator('input[type="radio"], .x-grid-checkcolumn, .x-form-radio, td').first();
  await radio.click({ force: true }).catch(() => {});
  await loadPage.waitForTimeout(1500);
  if (await visible(lookupFrame.getByText(/^\s*Select Location\s*$/).first())) {
    await row.dblclick({ force: true }).catch(() => {});
    await loadPage.waitForTimeout(1500);
  }
  if (await visible(lookupFrame.getByText(/^\s*Select Location\s*$/).first())) await clickExtButton(loadPage, /^\s*(OK|Select)\s*$/);
  const editFrame = await waitForFrameWith(loadPage, '[name="locationEventName"]', 8000);
  const nameNow = await editFrame.locator(`[name="${F.name}"] >> visible=true`).first().inputValue().catch(() => '');
  if (!String(nameNow).trim()) {
    await saveDebug(loadPage, `${shotName}-not-picked`);
    await closeLeftoverWindow(loadPage);
    throw new Error('The location was not filled in after picking it (nothing saved; picture saved for Claude).');
  }
  if (stop.comments) await editFrame.locator(`[name="${F.comments}"]`).first().fill(stop.comments).catch(() => {});
  await setField(editFrame, F.earlyDate, stop.early.date);
  await setField(editFrame, F.earlyTime, stop.early.time);
  await setField(editFrame, F.lateDate, stop.late.date);
  await setField(editFrame, F.lateTime, stop.late.time);
  const shot = await screenshot(loadPage, shotName);
  await clickExtButton(loadPage, dryRun ? /^\s*Cancel\s*$/ : /^\s*Save\s*$/);
  await loadPage.waitForTimeout(1000);
  if (!dryRun) await expectSaved(loadPage, `[name="${F.name}"]`, 'pickup stop', shotName);
  await closeLeftoverWindow(loadPage);
  return { shot, resultsShot, message: `${dryRun ? 'Filled (practice)' : 'Saved'} pickup: ${nameNow} (location picked from ${rows.length} found)` };
}

// Adds a delivery stop after the last one (Daniel's video 12/16, "how to add a stop": the stop's Stop menu -> Append New
// Drop). The menu is looked for by its words, in every frame; if it is not found the window is pictured and nothing is typed.
async function appendDrop(loadPage, stop, { dryRun = true, shotName = 'append-drop' } = {}) {
  await closeLeftoverWindow(loadPage);
  const plan = loadPage.locator('.details-menu-item').filter({ hasText: /^\s*Plan\s*$/ }).first();
  if (await visible(plan)) { await plan.click(); await loadPage.waitForTimeout(3000); }
  const findInFrames = async pattern => {
    for (const frame of loadPage.frames()) {
      const hit = frame.locator('a, button, span, div, li').filter({ hasText: pattern }).last();
      if (await visible(hit)) return hit;
    }
    return null;
  };
  const APPEND = /^\s*Append New Drop\s*$/;
  let item = await findInFrames(APPEND);
  if (!item) {
    // The last stop's menu, then the Stop menu, as in the video.
    const last = loadPage.locator('.event-details-panel').last();
    await last.scrollIntoViewIfNeeded().catch(() => {});
    // 12/16 practice: in the load window each stop has a ≡ menu at the right of its "Drop • Pending" bar (the first try looked
    // for a "Stop" button, which is only in the dashboard's pop-up). Its class names are not known, so: anything "menu"-like in
    // the last stop's bar, then a click on the spot where the ≡ sits.
    const openers = [
      last.locator('[class*="menu" i], [class*="hamburger" i], [class*="bars" i], [class*="list-ul" i]').first(),
      last.locator('a, button, span').filter({ hasText: /^\s*Stop\s*▾?\s*$/ }).first(),
      'spot',
      loadPage.locator('a, button, span').filter({ hasText: /^\s*Stop\s*▾?\s*$/ }).last()
    ];
    for (const opener of openers) {
      if (opener === 'spot') {
        const box = await last.boundingBox().catch(() => null);
        if (!box) continue;
        await loadPage.mouse.click(box.x + box.width - 30, box.y + 18).catch(() => {});
        await loadPage.waitForTimeout(1000);
        item = await findInFrames(APPEND);
        if (item) break;
        continue;
      }
      if (!(await visible(opener))) continue;
      await opener.click().catch(() => {});
      await loadPage.waitForTimeout(1000);
      item = await findInFrames(APPEND);
      if (item) break;
    }
  }
  if (!item) {
    const shot = await screenshot(loadPage, `${shotName}-no-append-menu`);
    throw new Error(`Could not find MercuryGate's "Append New Drop" for ${stop.name}, ${stop.city} (nothing typed; picture ${shot || 'not saved'}).`);
  }
  await item.click();
  let frame;
  try {
    frame = await waitForFrameWith(loadPage, '[name="locationName"]', 12000);
  } catch {
    // The Append New Drop window names its boxes differently: picture it and list its box names so the bot can learn them.
    const shot = await screenshot(loadPage, `${shotName}-append-window`);
    const names = [];
    for (const one of loadPage.frames()) {
      const found = await one.evaluate(() => Array.from(document.querySelectorAll('input[name], textarea[name]')).filter(el => el.offsetParent).map(el => el.name)).catch(() => []);
      names.push(...found);
    }
    await clickExtButton(loadPage, /^\s*Cancel\s*$/).catch(() => {});
    throw new Error(`The Append New Drop window opened but its boxes are named differently (nothing typed; picture ${shot || 'not saved'}; boxes: ${[...new Set(names)].slice(0, 40).join(', ')}).`);
  }
  return fillStopForm(loadPage, frame, stop, { dryRun, shotName, label: 'extra delivery', fields: APPEND_STOP_FIELDS });
}

// What each stop shows in its location column on the load window's Plan (name, street, city/state/ZIP),
// in stop order: the RXO delivery step checks it is the right stop and still "TBD" before typing.
async function stopTexts(loadPage) {
  await closeLeftoverWindow(loadPage);
  const plan = loadPage.locator('.details-menu-item').filter({ hasText: /^\s*Plan\s*$/ }).first();
  if (await visible(plan)) { await plan.click(); await loadPage.waitForTimeout(3000); }
  const panels = loadPage.locator('.event-details-panel');
  const texts = [];
  for (let i = 0, count = await panels.count(); i < count; i += 1) {
    const location = panels.nth(i).locator('.column-location').first();
    texts.push(await ((await visible(location)) ? location : panels.nth(i)).innerText().catch(() => ''));
  }
  return texts;
}

async function waitForFrameWith(page, selector, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const frame = await frameWith(page, selector);
    if (frame) return frame;
    await page.waitForTimeout(500);
  }
  throw new Error(`MercuryGate window with ${selector} did not open.`);
}

// 3. Special Instructions for the customer load (load window -> "Special Instructions (CL-)",
// the route-level notes Daniel adds from the list icon).
async function addSpecialInstructions(page, text, { dryRun = true, shotName = 'special-instructions' } = {}) {
  await page.bringToFront().catch(() => {});
  await closeLeftoverWindow(page);
  const link = page.locator('.mg-link, [title="Add Special Instructions"]').filter({ hasText: /Special Instructions \(CL-\)/ }).first();
  await link.scrollIntoViewIfNeeded().catch(() => {});
  await link.click();
  const frame = await waitForFrameWith(page, 'textarea[name="instructions"]');
  const box = frame.locator('textarea[name="instructions"]').first();
  const current = await box.inputValue().catch(() => '');
  if (current.includes(text.slice(0, 40))) {
    await page.locator('.x-tool-close, [data-qtip="Close"]').first().click().catch(() => {});
    return { skipped: true, message: 'Special instructions are already on the load.' };
  }
  await box.fill(current ? `${current}\n${text}` : text);
  const shot = await screenshot(page, shotName);
  if (dryRun) await page.locator('.x-window:visible .x-tool-close, .x-window:visible [class*="close"]').first().click().catch(() => page.keyboard.press('Escape'));
  else await clickExtButton(page, /^\s*OK\s*$/);
  await page.waitForTimeout(2000);
  return { shot, message: `${dryRun ? 'Filled (practice)' : 'Added'} special instructions` };
}

// 4. After pickup: upload the rate confirmation PDF (Handoff to CorpAdmin -> Documents ->
// add -> "Customer Confirmation Sheet"), then close the window with X (no Submit).
async function uploadConfirmation(page, pdfPath, { dryRun = true, shotName = 'upload' } = {}) {
  await page.bringToFront().catch(() => {});
  await page.locator('[title="Handoff to CorpAdmin"]').first().click();
  const frame = await waitForFrameWith(page, '[id^="mgdocumentsandlinks"]', 30000);
  await frame.locator('[id^="mgdocumentsandlinks"] a.x-btn').first().click();
  await page.waitForTimeout(3000);
  const docFrame = await waitForFrameWith(page, 'input[type="file"]', 15000).catch(() => frame);
  const typeField = docFrame.locator('.x-window:visible input.x-form-text').first();
  await typeField.click();
  await typeField.fill('');
  await typeField.pressSequentially('Customer Confirmation', { delay: 30 });
  await page.waitForTimeout(1500);
  const option = docFrame.locator('.x-boundlist-item').filter({ hasText: /Customer Confirmation Sheet/i }).first();
  if (await visible(option)) await option.click();
  await docFrame.locator('input[type="file"]').first().setInputFiles(pdfPath);
  await page.waitForTimeout(1500);
  const shot = await screenshot(page, shotName);
  await clickExtButton(page, dryRun ? /^\s*Cancel\s*$/ : /^\s*Save\s*$/);
  await page.waitForTimeout(4000);
  // Close the Handoff window with its X (Daniel doesn't Save & Submit).
  await page.locator('.x-window:visible .x-tool-close').first().click().catch(() => {});
  await page.waitForTimeout(2000);
  return { shot, message: `${dryRun ? 'Attached (practice)' : 'Uploaded'} the rate confirmation as Customer Confirmation Sheet` };
}

// Every MercuryGate route matching the freight bill. More than one means the bill was
// duplicated (two routes tendering the same BCO) - the helper bot reports those.
// Voids the load in MercuryGate (Daniel's video 12/16, "here is how you void loads": the row's ≡ Other Actions -> Void -> Void;
// the load drops off the list). Run when capacity is removed in the TMS. Practice: the menu is opened and pictured, nothing voided.
async function voidLoad(page, freightBill, { dryRun = true, shotName = 'void' } = {}) {
  await page.bringToFront().catch(() => {});
  // Only when the search finds exactly this one load: a search that fails shows the whole list, and the first row there is
  // somebody else's load.
  const search = page.locator(SEARCH_BOX).first();
  const answer = page.waitForResponse(response => /\/rest\/routes\/?$/.test(new URL(response.url()).pathname)
    && response.request().method() === 'POST' && /anyRef/.test(response.request().postData() || ''), { timeout: 45000 }).catch(() => null);
  await search.click({ clickCount: 3 });
  await search.fill(String(freightBill));
  await search.press('Enter');
  const response = await answer;
  const found = response ? (await response.json().catch(() => [])) : [];
  const routes = (Array.isArray(found) ? found : []).filter(item => item?.oid > 0);
  if (routes.length !== 1) {
    const shot = await screenshot(page, `${shotName}-search`);
    throw new Error(`MercuryGate found ${routes.length} loads for ${freightBill}; only exactly one is voided (nothing voided; picture ${shot || 'not saved'}).`);
  }
  await page.waitForTimeout(4000);
  const findInFrames = async (pattern, scope = 'a, button, span, div, li, td') => {
    const hits = [];
    for (const frame of page.frames()) {
      const list = frame.locator(scope).filter({ hasText: pattern });
      for (let i = 0, n = Math.min(await list.count().catch(() => 0), 20); i < n; i += 1) {
        const one = list.nth(i);
        if (await visible(one)) hits.push(one);
      }
    }
    return hits;
  };
  // The row of this freight bill (its number shows in the row), then its ≡ at the right of the row.
  const rowText = new RegExp(`\\b${String(freightBill).replace(/\D/g, '')}\\b`);
  const rows = page.locator('tr, .x-grid-row, [role="row"]').filter({ hasText: rowText });
  const anyRow = page.locator('tr, .x-grid-row, [role="row"]').filter({ hasText: /Freight Bill/i });
  // 12/16 practice: the search answer is a "Search Results" panel with one card per load (EL- and CL-), not a list row.
  // The execution load's card (header "EL- EL...") is used; its cards take a few seconds to fill in.
  await page.waitForTimeout(5000);
  const elHeader = page.locator('div, span').filter({ hasText: /^\s*EL-\s*EL\d+\s*$/ }).last();
  const elCard = elHeader.locator('xpath=ancestor::*[contains(@class, "card") or contains(@class, "result") or contains(@class, "panel")][1]');
  const row = (await visible(rows.first())) ? rows.first() : (await visible(elCard)) ? elCard : (await visible(elHeader)) ? elHeader.locator('xpath=..') : anyRow.first();
  if (!(await visible(row))) {
    const shot = await screenshot(page, `${shotName}-no-row`);
    throw new Error(`Freight bill ${freightBill} was not found in MercuryGate's list (nothing voided; picture ${shot || 'not saved'}).`);
  }
  const OTHER = /OTHER ACTIONS/i;
  const opened = async () => (await findInFrames(OTHER)).length > 0;
  const menuIcon = row.locator('[class*="menu" i], [class*="actions" i], [class*="list" i]').last();
  if (await visible(menuIcon)) { await menuIcon.click().catch(() => {}); await page.waitForTimeout(1500); }
  if (!(await opened())) {
    const box = await row.boundingBox().catch(() => null);
    if (box) { await page.mouse.click(box.x + box.width - 25, box.y + 14).catch(() => {}); await page.waitForTimeout(1500); }
  }
  if (!(await opened())) {
    const shot = await screenshot(page, `${shotName}-no-menu`);
    throw new Error(`MercuryGate's Other Actions menu did not open for ${freightBill} (nothing voided; picture ${shot || 'not saved'}).`);
  }
  // The "Void" group on the right, then the "Void" action it lists on the left.
  const VOID = /^\s*Void\s*$/;
  const groups = await findInFrames(VOID);
  if (!groups.length) {
    const shot = await screenshot(page, `${shotName}-no-void`);
    throw new Error(`MercuryGate's Other Actions has no Void for ${freightBill} (nothing voided; picture ${shot || 'not saved'}).`);
  }
  await groups[groups.length - 1].click().catch(() => {});
  await page.waitForTimeout(1200);
  const both = await findInFrames(VOID);
  // The action is the left-most "Void" now on screen.
  let action = null;
  let leftX = Infinity;
  for (const one of both) {
    const box = await one.boundingBox().catch(() => null);
    if (box && box.x < leftX) { leftX = box.x; action = one; }
  }
  const shot = await screenshot(page, shotName);
  if (dryRun || !action) {
    await page.keyboard.press('Escape').catch(() => {});
    if (!action && !dryRun) throw new Error(`MercuryGate showed no Void action for ${freightBill} (nothing voided; picture ${shot || 'not saved'}).`);
    return { shot, message: `Practice: Void is ready for freight bill ${freightBill} (not clicked)` };
  }
  await action.click();
  await page.waitForTimeout(1500);
  // A yes/OK question, if MercuryGate asks one.
  for (const label of [/^\s*Yes\s*$/, /^\s*OK\s*$/]) {
    const confirm = (await findInFrames(label, 'a, button, span'))[0];
    if (confirm) { await confirm.click().catch(() => {}); await page.waitForTimeout(1500); break; }
  }
  await page.waitForTimeout(4000);
  const after = await screenshot(page, `${shotName}-after`);
  return { shot: after || shot, message: `Voided freight bill ${freightBill} in MercuryGate` };
}

// 💲 Accessorial charges on the Customer Rate (Daniel's videos 12/17): route list -> search the freight bill -> the load's
// Financials amount -> "Customer Loads" -> its amount -> "CUSTOMER LOAD" -> the pencil by the customer's name -> Edit Customer
// Rate -> "Select Charge to Add" -> the charge -> its Rate -> SAVE RATE. A charge the rate already lists is left as it is.
// charges: [{ name, amount }] with MercuryGate's own names. Practice (dryRun): everything is typed, photographed, CANCEL.
const MONEY = /^\s*✓?\s*\$\s?[\d,]+\.\d{2}\s*(USD)?\s*$/;
async function visibleAll(page, locatorFor, limit = 40) {
  const hits = [];
  for (const frame of page.frames()) {
    const list = locatorFor(frame);
    for (let i = 0, n = Math.min(await list.count().catch(() => 0), limit); i < n; i += 1) {
      const one = list.nth(i);
      if (await visible(one)) hits.push(one);
    }
  }
  return hits;
}
// Route list -> Financials -> Customer Loads -> CUSTOMER LOAD pencil -> "Edit Customer Rate" (Daniel's 12/17 videos).
// -> { editor, fail, button, opened } with the editor open. Used for the accessorials and for the rate (freight bill sync).
async function openCustomerRateEditor(page, freightBill, shotName) {
  const fail = async (what, name) => {
    await saveDebug(page, `${shotName}-${name}`);
    const shot = await screenshot(page, `${shotName}-${name}`);
    throw new Error(`${what} (nothing was saved; picture ${path.basename(shot)}).`);
  };
  // Only when the search finds exactly this one load.
  const routes = await (async () => {
    await page.bringToFront().catch(() => {});
    const search = page.locator(SEARCH_BOX).first();
    const answer = page.waitForResponse(response => /\/rest\/routes\/?$/.test(new URL(response.url()).pathname)
      && response.request().method() === 'POST' && /anyRef/.test(response.request().postData() || ''), { timeout: 45000 }).catch(() => null);
    await search.click({ clickCount: 3 });
    await search.fill(String(freightBill));
    await search.press('Enter');
    const response = await answer;
    const found = response ? await response.json().catch(() => []) : [];
    return (Array.isArray(found) ? found : []).filter(item => item?.oid > 0);
  })();
  if (routes.length !== 1) await fail(`MercuryGate found ${routes.length} loads for freight bill ${freightBill}; charges are added only when it finds exactly one`, 'search');
  await page.waitForTimeout(6000);
  // 1. The load's Financials amount ("✓ $2200.00").
  const amounts = await visibleAll(page, frame => frame.locator('a, span, div, td').filter({ hasText: MONEY }));
  const first = amounts.find(Boolean);
  if (!first) await fail(`No Financials amount showed for freight bill ${freightBill}`, 'no-financials');
  await first.click().catch(() => {});
  await page.waitForTimeout(2500);
  // 2. "Customer Loads (1)": its amount.
  const customerLoads = (await visibleAll(page, frame => frame.locator('div, section').filter({ hasText: /Customer Loads\s*\(\d+\)/ }))).pop();
  if (!customerLoads) await fail('The Customer Loads box did not open', 'no-customer-loads');
  const clAmount = customerLoads.locator('a, span, div').filter({ hasText: MONEY }).last();
  if (!(await visible(clAmount))) await fail('The Customer Loads box shows no amount', 'no-customer-amount');
  await clAmount.click().catch(() => {});
  await page.waitForTimeout(2500);
  // 3. "CUSTOMER LOAD": the pencil at the right of the customer's name row.
  const panel = (await visibleAll(page, frame => frame.locator('div, section').filter({ hasText: /CUSTOMER LOAD/ }).filter({ hasText: /CUSTOMER\s*Rate|Rated/i }))).pop();
  if (!panel) await fail('The Customer Load box did not open', 'no-customer-load');
  const pencil = panel.locator('[class*="edit" i], [class*="pencil" i], [title*="Edit" i], [aria-label*="Edit" i]').first();
  const opened = async () => (await visibleAll(page, frame => frame.getByText(/Edit Customer Rate/))).length > 0;
  if (await visible(pencil)) await pencil.click().catch(() => {});
  if (!(await opened())) {
    // The pencil has no name: it is the icon at the right end of the customer's name row (12/17 video).
    const nameRow = panel.locator('div, span').filter({ hasText: /\d{4,}\s*-\s*[A-Z]{2,4}\s*$/ }).first();
    const box = await nameRow.boundingBox().catch(() => null);
    if (box) await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2).catch(() => {});
    await page.waitForTimeout(3000);
  }
  if (!(await opened())) await fail('Edit Customer Rate did not open from the Customer Load box', 'no-edit-rate');
  await page.waitForTimeout(2000);
  // 4. Each charge not on the rate yet: Select Charge to Add -> the charge -> its Rate.
  const editor = (await visibleAll(page, frame => frame.locator('div, section, form').filter({ hasText: /Edit Customer Rate/ }).filter({ hasText: /SAVE RATE/i }))).pop();
  if (!editor) await fail('Edit Customer Rate opened without its SAVE RATE button', 'no-editor');
  const button = async label => (await visibleAll(page, frame => frame.locator('button, a, span').filter({ hasText: label }))).pop();
  return { editor, fail, button, opened };
}

async function addAccessorials(page, freightBill, charges, { dryRun = true, shotName = 'accessorials' } = {}) {
  const wanted = (charges || []).filter(item => item && item.name && Number(item.amount) > 0);
  if (!wanted.length) return { skipped: true, message: 'No charges with an amount to add.' };
  const { editor, fail, button, opened } = await openCustomerRateEditor(page, freightBill, shotName);
  const lines = async () => {
    const values = await editor.locator('input').evaluateAll(nodes => nodes.map(node => node.value)).catch(() => []);
    return `${await editor.innerText().catch(() => '')}\n${values.join('\n')}`;
  };
  const added = [];
  const kept = [];
  for (const charge of wanted) {
    const text = await lines();
    const name = String(charge.name);
    if (new RegExp(`(^|\\n)\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(\\n|$)`, 'i').test(text)) { kept.push(name); continue; }
    const picker = editor.locator('select').filter({ has: page.locator('option', { hasText: /Select Charge to Add/i }) }).last();
    if (!(await visible(picker))) await fail('The "Select Charge to Add" list was not found', 'no-picker');
    const picked = await picker.selectOption({ label: name }).catch(() => null);
    if (!picked || !picked.length) await fail(`MercuryGate has no charge named "${name}"`, 'no-charge');
    await page.waitForTimeout(1500);
    // The new line's Rate box: the first box of the row that shows the charge's name.
    const row = editor.getByText(name, { exact: true }).last().locator('xpath=ancestor::*[.//input][1]');
    const rate = row.locator('input:not([type="hidden"])').first();
    if (!(await visible(rate))) await fail(`The Rate box for ${name} was not found`, 'no-rate-box');
    await rate.click({ clickCount: 3 });
    await rate.fill(Number(charge.amount).toFixed(2));
    await rate.press('Tab').catch(() => {});
    await page.waitForTimeout(800);
    added.push(`${name} $${Number(charge.amount).toFixed(2)}`);
  }
  const shot = await screenshot(page, shotName);
  if (dryRun || !added.length) {
    await (await button(/^\s*CANCEL\s*$/i))?.click().catch(() => {});
    await page.waitForTimeout(1500);
    if (!added.length) return { skipped: true, shot, message: `Charges already on the Customer Rate: ${kept.join(', ')}` };
    return { shot, message: `Practice: ${added.join(', ')} typed on the Customer Rate (cancelled)${kept.length ? `; already there: ${kept.join(', ')}` : ''}` };
  }
  const save = await button(/^\s*SAVE RATE\s*$/i);
  if (!save) await fail('SAVE RATE was not found', 'no-save');
  await save.click();
  await page.waitForTimeout(4000);
  if (await opened()) await fail('Edit Customer Rate is still open after SAVE RATE (MercuryGate may have refused it)', 'not-saved');
  return { shot, message: `Added to the Customer Rate: ${added.join(', ')}${kept.length ? `; already there: ${kept.join(', ')}` : ''}` };
}

// 🔁 The rate the TMS shows on the load, on the Customer Rate (freight bill sync, 12/17). amount = the load's Rate: Line Haul
// plus the Fuel line when there is one (the Landstar posting splits the rate that way, src/App.jsx export), so Line Haul
// becomes amount - fuel and the total of the two is the new rate. Accessorial lines are left as they are. Saves nothing
// unless it finds exactly one Line Haul line, and the fuel (if any) leaves a line haul above $0.
const LINE_HAUL = /^\s*(?:line\s*haul|linehaul)\b/i;
const FUEL = /fuel/i;
async function setCustomerRate(page, freightBill, amount, { dryRun = true, shotName = 'rate' } = {}) {
  const total = Math.round(Number(amount) * 100) / 100;
  if (!(total > 0)) return { skipped: true, message: 'No rate to set.' };
  const { editor, fail, button, opened } = await openCustomerRateEditor(page, freightBill, shotName);
  // Each charge line: its name and its first visible box (the Rate).
  const rows = await editor.locator('input:not([type="hidden"])').evaluateAll(nodes => nodes.map((node, i) => {
    let row = node.parentElement;
    while (row && !(row.innerText || '').trim()) row = row.parentElement;
    return { i, value: node.value, text: String(row?.innerText || '').split('\n').map(line => line.trim()).filter(Boolean)[0] || '' };
  })).catch(() => []);
  const firstBox = pattern => { const seen = new Set(); return rows.filter(row => pattern.test(row.text) && !seen.has(row.text) && seen.add(row.text)); };
  const lineHauls = firstBox(LINE_HAUL);
  if (lineHauls.length !== 1) await fail(`Found ${lineHauls.length} Line Haul lines on the Customer Rate; the rate is changed only when there is exactly one`, 'line-haul');
  const fuelRows = firstBox(FUEL);
  const fuel = fuelRows.reduce((sum, row) => sum + (Number(String(row.value).replace(/[$,]/g, '')) || 0), 0);
  const lineHaul = Math.round((total - fuel) * 100) / 100;
  if (!(lineHaul > 0)) await fail(`The fuel on the Customer Rate ($${fuel.toFixed(2)}) is more than the new rate ($${total.toFixed(2)})`, 'fuel');
  const box = editor.locator('input:not([type="hidden"])').nth(lineHauls[0].i);
  const before = Number(String(await box.inputValue().catch(() => '')).replace(/[$,]/g, ''));
  const said = `Line Haul $${lineHaul.toFixed(2)}${fuel ? ` + fuel $${fuel.toFixed(2)} = $${total.toFixed(2)}` : ''}`;
  if (Math.abs(before - lineHaul) < 0.005) {
    await (await button(/^\s*CANCEL\s*$/i))?.click().catch(() => {});
    return { skipped: true, message: `Customer Rate already ${said}` };
  }
  await box.click({ clickCount: 3 });
  await box.fill(lineHaul.toFixed(2));
  await box.press('Tab').catch(() => {});
  await page.waitForTimeout(800);
  const shot = await screenshot(page, shotName);
  if (dryRun) {
    await (await button(/^\s*CANCEL\s*$/i))?.click().catch(() => {});
    return { shot, message: `Practice: Customer Rate ${said} typed (was Line Haul $${before.toFixed(2)}; cancelled)` };
  }
  const save = await button(/^\s*SAVE RATE\s*$/i);
  if (!save) await fail('SAVE RATE was not found', 'no-save');
  await save.click();
  await page.waitForTimeout(4000);
  if (await opened()) await fail('Edit Customer Rate is still open after SAVE RATE (MercuryGate may have refused it)', 'not-saved');
  return { shot, message: `Customer Rate changed to ${said} (Line Haul was $${before.toFixed(2)})` };
}

async function findRoutes(page, freightBill) {
  await page.bringToFront().catch(() => {});
  const search = page.locator(SEARCH_BOX).first();
  const answer = page.waitForResponse(response => /\/rest\/routes\/?$/.test(new URL(response.url()).pathname)
    && response.request().method() === 'POST' && /anyRef/.test(response.request().postData() || ''), { timeout: 45000 }).catch(() => null);
  await search.click({ clickCount: 3 });
  await search.fill(String(freightBill));
  await search.press('Enter');
  const response = await answer;
  const routes = response ? await response.json().catch(() => []) : [];
  await page.locator('.icon-close').filter({ visible: true }).first().click().catch(() => {});
  return (Array.isArray(routes) ? routes : []).filter(item => item?.oid > 0).map(item => String(item.oid));
}

module.exports = {
  markLookupTrigger,
  MG_HOME, SHOTS_DIR, openMercuryGate, findRouteOid, findRoutes, openLoadWindow, closeLeftoverWindow,
  addCustomerReference, fillStop, fillPickupStop, pickLocationRow, appendDrop, voidLoad, stopTexts, addSpecialInstructions, uploadConfirmation, addAccessorials, editStopTimes, setCustomerRate
};
