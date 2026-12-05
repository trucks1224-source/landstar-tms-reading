// Landstar's own miles on every export (Daniel 2026-12-05: "Is there any way to match Landstar
// Miles"). Landstar figures a load's Total Miles with PCMiler 19; the TMS used Google driving miles
// for "Bill as Miles", so the two numbers differed (612 vs 614 on #192936209). Right before a file
// is uploaded, the posting bot asks Landstar the same thing its Edit Load page asks
// (POST /loadboards/v1/tms/distance-determiner, signed in like the bot's other Landstar calls) and
// writes the answer into "Bill as Miles". Every teammate's bot does the same.
//   - Each lane is asked once and remembered (landstar-miles.json): the miles of a lane don't change.
//   - If Landstar can't answer, the load keeps the TMS miles; the upload never waits on this.
//   - What changed is reported to the TMS (status-server reportLandstarMiles), which uses the same
//     miles on the load and for that lane's future imports.
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const JSZip = require('jszip');

const CACHE_FILE = process.env.LANDSTAR_MILES_FILE || path.join(__dirname, 'landstar-miles.json');
const CACHE_LIMIT = 20000;
const LOOKUPS_AT_ONCE = 3;

const normalizeHeader = h => String(h || '').replace(/\s+/g, ' ').replace(/\(Required\)/gi, '').trim().toLowerCase();
const text = value => String(value ?? '').trim();
const zip5 = value => text(value).toUpperCase().replace(/\s+/g, '');

// The loads of an export file, with what Landstar needs to figure their miles.
function readMilesRows(buffer) {
  const workbook = XLSX.read(buffer);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true });
  const header = (rows[0] || []).map(normalizeHeader);
  const col = name => header.indexOf(name);
  const c = {
    customer: col('customer id'), milesColumn: col('bill as miles'), rate: col('rate'), fuel: col('fuel surcharge'),
    originCity: col('origin city'), originZip: col('origin zipcode'), originState: col('origin state'), originCountry: col('origin country'),
    destCity: col('destination city'), destZip: col('destination zipcode'), destState: col('destination state'), destCountry: col('destination country')
  };
  if (c.milesColumn < 0 || c.customer < 0 || c.originState < 0 || c.destState < 0) return { rows: [], milesColumn: -1, rateColumn: -1, fuelColumn: -1 };
  const loads = [];
  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r] || [];
    if (!row[c.originZip] && !row[c.originCity]) continue;
    loads.push({
      rowNumber: r + 1,
      customer: text(row[c.customer]),
      miles: Number(row[c.milesColumn]) || 0,
      rate: c.rate >= 0 ? Number(row[c.rate]) || 0 : 0,
      fuel: c.fuel >= 0 ? Number(row[c.fuel]) || 0 : 0,
      from: { city: text(row[c.originCity]), state: text(row[c.originState]).toUpperCase(), country: text(row[c.originCountry]).toUpperCase() || 'US', postal: zip5(row[c.originZip]) },
      to: { city: text(row[c.destCity]), state: text(row[c.destState]).toUpperCase(), country: text(row[c.destCountry]).toUpperCase() || 'US', postal: zip5(row[c.destZip]) }
    });
  }
  return { rows: loads, milesColumn: c.milesColumn, rateColumn: c.rate, fuelColumn: c.fuel };
}

const placeKey = place => `${place.city.toUpperCase().replace(/[^A-Z]/g, '')},${place.state},${place.postal}`;
const laneKey = row => `${row.customer}|${placeKey(row.from)}>${placeKey(row.to)}`;
const complete = place => Boolean(place.city && place.state && place.country);

function readCache(file = CACHE_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveCache(cache, file = CACHE_FILE) {
  const entries = Object.entries(cache);
  const kept = entries.length > CACHE_LIMIT
    ? Object.fromEntries(entries.sort((a, b) => (a[1].at || 0) - (b[1].at || 0)).slice(-CACHE_LIMIT))
    : cache;
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(kept));
  fs.renameSync(temp, file);
}

// Rewrites only the "Bill as Miles" values, so the official Landstar template stays as it is.
async function writeMiles(filePath, milesColumn, changes, { rateColumn = -1, fuelColumn = -1 } = {}) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const workbookXml = await zip.file('xl/workbook.xml').async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const firstSheetRid = workbookXml.match(/<sheet\b[^>]*r:id="([^"]+)"/)[1];
  const target = relsXml.match(new RegExp(`<Relationship\\b[^>]*Id="${firstSheetRid}"[^>]*Target="([^"]+)"`))
    || relsXml.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstSheetRid}"`));
  const sheetPath = `xl/${target[1].replace(/^\/?xl\//, '')}`;
  let xml = await zip.file(sheetPath).async('string');
  let written = 0;
  const cellPattern = (row, column) => {
    const address = XLSX.utils.encode_cell({ r: row - 1, c: column });
    return { address, pattern: new RegExp(`<c r="${address}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`) };
  };
  const setCell = (row, column, value) => {
    const { address, pattern } = cellPattern(row, column);
    xml = xml.replace(pattern, (_, attrs) => `<c r="${address}"${attrs.replace(/\s+t="[^"]*"/, '')}><v>${value}</v></c>`);
  };
  for (const { rowNumber, miles, rate, fuel } of changes) {
    if (!cellPattern(rowNumber, milesColumn).pattern.test(xml)) continue; // a cell the template doesn't have: that load keeps its miles
    // Fuel and linehaul move together (same total), or neither moves.
    const withFuel = fuel !== undefined && rateColumn >= 0 && fuelColumn >= 0
      && cellPattern(rowNumber, rateColumn).pattern.test(xml) && cellPattern(rowNumber, fuelColumn).pattern.test(xml);
    setCell(rowNumber, milesColumn, miles);
    if (withFuel) {
      setCell(rowNumber, fuelColumn, fuel);
      setCell(rowNumber, rateColumn, rate);
    }
    written += 1;
  }
  if (!written) return 0;
  zip.file(sheetPath, xml);
  fs.writeFileSync(filePath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }));
  return written;
}

// Asks Landstar, from the bot's signed-in Landstar portal page, for each lane's miles.
// questions: [{ customer, from, to }] -> [miles or null], in the same order.
async function askLandstar(page, questions) {
  return page.evaluate(async ({ questions, atOnce }) => {
    let token = '';
    for (const store of [window.sessionStorage, window.localStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!/^oidc\.user:/i.test(key)) continue;
        try { token = JSON.parse(store.getItem(key)).access_token || token; } catch { /* next */ }
      }
    }
    if (!token) throw new Error('not signed in to the Landstar portal');
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const enterprise = new Map();
    const enterpriseOf = customer => {
      if (!enterprise.has(customer)) {
        enterprise.set(customer, fetch(`/loadboards/v1/customers/${encodeURIComponent(customer)}?isTms=true`, { headers })
          .then(r => (r.ok ? r.json() : null)).then(c => c?.tmsCustomerOeid || '').catch(() => ''));
      }
      return enterprise.get(customer);
    };
    const one = async ({ customer, from, to }) => {
      try {
        const oeid = await enterpriseOf(customer);
        if (!oeid) return null;
        const response = await fetch('/loadboards/v1/tms/distance-determiner', {
          method: 'POST', headers,
          body: JSON.stringify({
            mileageAndTransitTimeLocations: [{ from, to, leg: 0 }],
            tmsCustomerNumber: Number(oeid), owningEnterpriseId: Number(oeid), transitTimeCalculatorName: ''
          })
        });
        if (!response.ok) return null;
        const miles = Number((await response.json())?.legs?.[0]?.distance);
        return miles > 0 ? miles : null;
      } catch {
        return null;
      }
    };
    const answers = new Array(questions.length).fill(null);
    for (let start = 0; start < questions.length; start += atOnce) {
      const batch = questions.slice(start, start + atOnce);
      // eslint-disable-next-line no-await-in-loop
      const got = await Promise.all(batch.map(one));
      got.forEach((miles, index) => { answers[start + index] = miles; });
    }
    return answers;
  }, { questions, atOnce: LOOKUPS_AT_ONCE });
}

// Puts Landstar's miles into a file's "Bill as Miles". Returns what changed, for the log and the TMS.
// Never throws: on any problem the file goes up with the miles it already has.
async function fillLandstarMiles(page, filePath, { ask = askLandstar, cacheFile = CACHE_FILE, log = () => {}, now = Date.now } = {}) {
  try {
    const { rows, milesColumn, rateColumn, fuelColumn } = readMilesRows(fs.readFileSync(filePath));
    const usable = rows.filter(row => row.customer && complete(row.from) && complete(row.to));
    if (milesColumn < 0 || !usable.length) return { changed: [] };
    const cache = readCache(cacheFile);
    const missing = [...new Map(usable.filter(row => !(cache[laneKey(row)]?.miles > 0)).map(row => [laneKey(row), row])).values()];
    if (missing.length) {
      const answers = await ask(page, missing.map(({ customer, from, to }) => ({ customer, from, to })));
      missing.forEach((row, index) => {
        if (answers[index] > 0) cache[laneKey(row)] = { miles: Math.round(answers[index]), at: now() };
      });
      saveCache(cache, cacheFile);
    }
    const changes = usable
      .map(row => ({ row, miles: cache[laneKey(row)]?.miles }))
      .filter(({ row, miles }) => miles > 0 && miles !== row.miles)
      .map(({ row, miles }) => {
        const change = { rowNumber: row.rowNumber, miles, before: row.miles, from: row.from, to: row.to };
        // A flat fuel surcharge was figured for the old miles: same $/mile on Landstar's miles, and
        // the linehaul moves the other way so the posted total stays the same (Daniel 2026-12-05).
        if (row.fuel > 0 && row.miles > 0 && row.rate > 0) {
          const fuel = Math.round(row.fuel * (miles / row.miles) * 100) / 100;
          const rate = Math.round((row.rate + row.fuel - fuel) * 100) / 100;
          if (rate > 0) Object.assign(change, { fuel, rate });
        }
        return change;
      });
    if (!changes.length) return { changed: [] };
    const written = await writeMiles(filePath, milesColumn, changes, { rateColumn, fuelColumn });
    if (written) log(`    Landstar miles (PCMiler) on ${written} load(s): ${changes.slice(0, 3).map(c => `${c.from.city} -> ${c.to.city} ${c.before} -> ${c.miles}`).join('; ')}${changes.length > 3 ? '; ...' : ''}`);
    return { changed: written ? changes : [] };
  } catch (error) {
    log(`    Landstar miles not checked (the file keeps its miles): ${error.message}`);
    return { changed: [] };
  }
}

module.exports = { fillLandstarMiles, readMilesRows, laneKey, askLandstar, CACHE_FILE };
