// Rows of a customer's Excel list -> TMS loads (moved out of App.jsx's handleExcelImport,
// Daniel 2026-12-09: the bot PC splits RXO's big list the moment it arrives, so SNB gets its loads
// without waiting for Daniel's TMS; both must build the loads exactly the same way). No browser
// parts here: App.jsx and the TMS server (api/_lib/bigListPresplit.js) both use it.
import { normalizeCircleWorkbook } from './circleList.js';
import { getLoadSheetNames, addMissingPhalanxHeader, formatExcelDateTime } from './excelHelpers.js';
import { formatRxoExcelDateTime } from './dates.js';
import { isSkippableEquipment } from './importRules.js';
import { normalizeEquipmentCode } from './equipment.js';
import { getSavedLaneRate } from './laneRates.js';
import { isRxoCustomer } from './customers.js';
import { ruleLaneRate, startingRate } from './customerRules.js';
import { normalizeCustomerName, rxoPayerCustomerName } from '../lib/trackingEmails.js';
import { restoreZipZero } from '../lib/usZip.js';

// Customer lists mark hazmat and tanker freight in the equipment type ("Van Hazmat",
// "Tanker") or the commodity ("HAZMAT CHEMICALS"). "NON-HAZMAT ..." is not hazmat.
export function getImportedHazmatTanker(equipment, commodities = []) {
  const flags = {};
  const text = [equipment, ...commodities].map(value => String(value || '')).join(' | ');
  if (/(?<!NON[-\s]?)\bHAZ\s*MAT\b/i.test(text)) flags.hazmat = 'true';
  if (/\bTANK(ER)?\b/i.test(String(equipment || ''))) flags.tanker = 'true';
  return flags;
}

// Circle 1514458 (ATZ and ATK's customer, Daniel 2026-12-02), any spelling ("circle 1514458").
export function isCircleCustomer(name) {
  return /^CIRCLE\s*151-?4458/.test(String(normalizeCustomerName(name) || '').toUpperCase());
}

// When Google Routes can't answer, driving miles are estimated from the two ZIP codes:
// straight-line miles between them times 1.2 (roads are about 20% longer than a straight line).
const zipRoadMilesFactor = 1.2;
export function estimateRoadMilesFromZips(zipData, originZip, destZip) {
  const zip5 = value => String(value || '').trim().slice(0, 5);
  if (!/^\d{5}$/.test(zip5(originZip)) || !/^\d{5}$/.test(zip5(destZip))) return '';
  if (!zipData?.lookup?.(zip5(originZip)) || !zipData?.lookup?.(zip5(destZip))) return '';
  const straightMiles = Number(zipData.distance(zip5(originZip), zip5(destZip)));
  return straightMiles > 0 ? String(Math.round(straightMiles * zipRoadMilesFactor)) : '';
}

// workbooks: XLSX workbooks already read; XLSX: the xlsx library; customer: the account;
// importRules: getCustomerRules(profile.customerRules, customer); laneRates: saved lane rates.
// -> { importedRows, sheetCount, skippedEquipmentCount, anyRxoDateTimeFormat }
export function readExcelLoadRows(workbooks, XLSX, { customer, importRules, laneRates = {}, now = Date.now() }) {
  const ruleColumns = importRules?.excelColumns || {};
  const isRxoPayerImport = normalizeCustomerName(customer) === rxoPayerCustomerName;
  const isRxoImport = isRxoCustomer(customer);
  // Every data row of every load tab, with that tab's column positions.
  const sheetRows = [];
  let anyRxoDateTimeFormat = false;
  let sheetCount = 0;
  for (const workbook of workbooks) {
    // Circle 1514458 tabs ("City, ST ZIP" places, dates over several lines): src/app/circleList.js.
    normalizeCircleWorkbook(workbook, XLSX);
    for (const sheetName of getLoadSheetNames(workbook, XLSX)) {
      const worksheet = workbook.Sheets[sheetName];
      const rawRows = addMissingPhalanxHeader(XLSX.utils.sheet_to_json(worksheet, { header: 1 }));
      if (rawRows.length <= 1) continue;
      sheetCount += 1;

      const headerRow = rawRows[0] || [];
      const findColIndex = (possibleNames, defaultIdx) => {
        for (let name of possibleNames) {
          const idx = headerRow.findIndex(h => String(h || '').trim().toLowerCase() === name.toLowerCase());
          if (idx !== -1) return idx;
        }
        return defaultIdx;
      };
      // "Early P/U dt" / "Late P/U dt" / "Early del dt" / "Late del dt": the Phalanx list
      // (Pha 882255 - ATZ, Daniel 2026-11-25), dates like "11/30/2026 1200".
      // A column matched in this customer's ⚙ Rules wins over the usual names.
      const ruleCol = (field, names, defaultIdx) => (ruleColumns[field] ? findColIndex([ruleColumns[field]], defaultIdx) : findColIndex(names, defaultIdx));
      const pickupTimeCol = ruleCol('pickup', ['Pickup Date (From)', 'Pickup Time', 'PU Time', 'Early P/U dt'], -1);
      const deliveryTimeCol = ruleCol('delivery', ['Delivery Date (From)', 'Delivery Time', 'Del Time', 'Early del dt'], -1);
      const pickupLateCol = ruleCol('pickupLate', ['Late P/U dt'], -1);
      const deliveryLateCol = ruleCol('deliveryLate', ['Late del dt'], -1);
      const hasRxoTimeColumns = pickupTimeCol >= 0 && deliveryTimeCol >= 0;
      // A list with named city columns but no ZIP columns has no ZIPs: don't read whatever
      // sits in the usual ZIP position (Phalanx has pickup and commodity there).
      const hasNamedCities = Boolean(ruleColumns.origCity) || findColIndex(['Origin City', 'Orig City', 'Origin - City'], -1) >= 0;
      // Circle 1514458 lists carry their own rate (Target / LBR, kept as "Rate" by circleList.js).
      const rateCol = ruleColumns.rate ? findColIndex([ruleColumns.rate], -1)
        : findColIndex(['Early P/U dt'], -1) >= 0 || isCircleCustomer(customer) ? findColIndex(['Rate'], -1) : -1;
      const columns = {
        colA: ruleCol('loadId', ['Order #', 'Load ID', 'Order Number', 'Load Posting Code'], 0),
        colB: ruleCol('equipment', ['Equipment', 'Equipment Type', 'Equipment 1', 'Equip', 'Equip type'], 1),
        colG: ruleCol('origCity', ['Origin City', 'Orig City', 'Origin', 'Origin - City'], 6),
        colH: ruleCol('origSt', ['Origin State', 'Origin St', 'Orig State', 'Origin - State'], 7),
        colI: ruleCol('origZip', ['Origin Zipcode', 'Origin Zip', 'Orig Zip', 'Origin - Zip'], hasNamedCities ? -1 : 8),
        colL: ruleCol('destCity', ['Destination City', 'Dest City', 'Destination', 'Destination - City'], 11),
        colM: ruleCol('destSt', ['Destination State', 'Destination St', 'Dest State', 'Destination - State'], 12),
        colN: ruleCol('destZip', ['Destination Zipcode', 'Destination Zip', 'Dest Zip', 'Destination - Zip'], hasNamedCities ? -1 : 13),
        colO: ruleCol('weight', ['Weight', 'Wgt', 'Weight (lbs)'], 14),
        useRxoDateTimeFormat: isRxoImport || hasRxoTimeColumns || Boolean(ruleColumns.pickup),
        colQ: ruleColumns.pickup && pickupTimeCol >= 0 ? pickupTimeCol : isRxoImport && !hasRxoTimeColumns ? 16 : pickupTimeCol >= 0 ? pickupTimeCol : 16,
        colR: ruleColumns.delivery && deliveryTimeCol >= 0 ? deliveryTimeCol : isRxoImport && !hasRxoTimeColumns ? 17 : deliveryTimeCol >= 0 ? deliveryTimeCol : 17,
        colS: ruleCol('miles', ['Bill as Miles', 'Miles', 'Distance', 'Loaded Miles'], 18),
        pickupLateCol,
        deliveryLateCol,
        rateCol,
        // Only real column names here (no position fallback): other files put weight or
        // dates where an RXO list has its commodity.
        commodityCols: ['Commodity', 'Commodity Description']
          .map(name => findColIndex([name], -1))
          .filter(index => index >= 0)
      };
      if (columns.useRxoDateTimeFormat) anyRxoDateTimeFormat = true;
      rawRows.slice(1).forEach((row, rowIndex) => {
        const getRxoDateTime = colIndex => {
          const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex + 1, c: colIndex })];
          return formatRxoExcelDateTime(cell ? XLSX.utils.format_cell(cell) : row[colIndex]);
        };
        sheetRows.push({ ...columns, row, getRxoDateTime });
      });
    }
  }

  let skippedEquipmentCount = 0;
  const importedRows = [];
  for (let idx = 0; idx < sheetRows.length; idx++) {
    const {
      row, colA, colB, colG, colH, colI, colL, colM, colN, colO, colQ, colR, colS,
      commodityCols, useRxoDateTimeFormat, getRxoDateTime, pickupLateCol = -1, deliveryLateCol = -1, rateCol = -1
    } = sheetRows[idx];
    if (!row || row.length === 0) continue;

    // Skip oversized/specialized equipment we don't haul (Over Dimensional, RGN, etc.).
    if (isSkippableEquipment(row[colB])) {
      skippedEquipmentCount += 1;
      continue;
    }

    const loadId = String(row[colA] || `IMP-${now}-${idx}`).trim();
    const origC = String(row[colG] || 'UNKNOWN').toUpperCase().trim();
    const origS = String(row[colH] || '').toUpperCase().trim();
    // Excel gives ZIP codes as numbers: "2766" for Norton, MA 02766 gets its zero back (src/lib/usZip.js).
    const origZ = restoreZipZero(String(row[colI] || '00000').trim(), origS);
    const destC = String(row[colL] || 'UNKNOWN').toUpperCase().trim();
    const destS = String(row[colM] || '').toUpperCase().trim();
    const destZ = restoreZipZero(String(row[colN] || '00000').trim(), destS);
    // "40000.0 LB" -> "40000 lbs"
    const rawWeight = String(row[colO] || '').trim();
    const weightVal = isRxoPayerImport ? '42000 lbs'
      : /^[\d,.]+\s*(?:LB|LBS)?$/i.test(rawWeight) && rawWeight
        ? `${Math.round(Number(rawWeight.replace(/[^\d.]/g, '')))} lbs`
        : rawWeight || '40000 lbs';

    // Early and late times on the same day become one window ("11/30/2026 0800 - 1500").
    const withLateTime = (early, lateCol) => {
      if (lateCol < 0 || !early) return early;
      const late = getRxoDateTime(lateCol);
      const [earlyDate, earlyTime] = early.split(' ');
      const [lateDate, lateTime] = String(late || '').split(' ');
      return earlyDate === lateDate && /^\d{4}$/.test(earlyTime || '') && /^\d{4}$/.test(lateTime || '') && lateTime !== earlyTime
        ? `${earlyDate} ${earlyTime} - ${lateTime}` : early;
    };
    const puTimeVal = useRxoDateTimeFormat
      ? withLateTime(getRxoDateTime(colQ), pickupLateCol)
      : formatExcelDateTime(row[colQ]);
    const delTimeVal = useRxoDateTimeFormat
      ? withLateTime(getRxoDateTime(colR), deliveryLateCol)
      : formatExcelDateTime(row[colR]);
    // Broker exports append a unit to miles, e.g. '396.3 miles'; store the number only.
    const milesVal = String(row[colS] || '500').replace(/,/g, '').match(/\d+(?:\.\d+)?/)?.[0] || '500';

    const laneKey = `${origC}${origS ? ', ' + origS : ''} → ${destC}${destS ? ', ' + destS : ''}`;

    const rawEquip = row[colB];
    const normalizedEquip = normalizeEquipmentCode(rawEquip);
    // RXO defaults to VAN:VAN, but reefer/flatbed/etc. equipment text wins.
    const eCodeVal = isRxoCustomer(customer)
      ? (normalizedEquip && normalizedEquip !== 'V' ? normalizedEquip : 'VAN:VAN')
      : normalizedEquip || 'VZ';

    const tempOrder = {
      origCity: origC, origSt: origS, origZip: origZ,
      destCity: destC, destSt: destS, destZip: destZ,
      eCode: eCodeVal
    };

    // The Phalanx list carries its own rate; a rate you saved for the lane still wins.
    const listRate = rateCol >= 0 ? Number(String(row[rateCol] ?? '').replace(/[$,]/g, '')) : 0;
    // ⚙ Rules: a fixed lane rate always wins; then the rate source (as usual: your saved
    // lane rate, then the file's rate; DAT fills anything left blank below).
    const ruleRate = ruleLaneRate(importRules, tempOrder);
    const starting = startingRate(importRules, { fileRate: listRate, savedRate: getSavedLaneRate(laneRates, customer, tempOrder) });
    // Circle 1514458: the list's rate as is, and a 0 stays 0 (no DAT) (Daniel 2026-12-02:
    // "Use the list rate. If it shows a zero just leave it at zero").
    const circleRate = isCircleCustomer(customer) && rateCol >= 0
      ? String(Math.max(0, Math.round(Number.isFinite(listRate) ? listRate : 0))) : '';
    const rateVal = circleRate || ruleRate || starting.rate;
    const rateSrc = circleRate ? 'customer-list' : rateVal ? 'user-entered' : undefined;
    const waitForHigher = !circleRate && !ruleRate && starting.waitForDat;

    const hazmatTanker = getImportedHazmatTanker(rawEquip, commodityCols.map(index => row[index]));
    importedRows.push({
      id: loadId,
      eCode: eCodeVal,
      ...hazmatTanker,
      // "Higher of the customer's rate and DAT": the file's rate, compared once DAT is in.
      ...(waitForHigher ? { ruleFileRate: listRate } : {}),
      status: 'OPEN',
      tag: 'OPEN',
      route: laneKey,
      puDate: useRxoDateTimeFormat && puTimeVal ? `PU: ${puTimeVal.split(' ')[0]}` : 'PU: Today',
      delDate: useRxoDateTimeFormat && delTimeVal ? `DFL: ${delTimeVal.split(' ')[0]}` : 'DFL: Upcoming',
      pickupTime: puTimeVal,
      origCity: origC,
      origSt: origS,
      origZip: origZ,
      weight: weightVal,
      deliveryTime: delTimeVal,
      destCity: destC,
      destSt: destS,
      destZip: destZ,
      miles: milesVal,
      planningComment: 'Imported from Excel',
      carrier: '',
      driver: '',
      truck: '',
      trailer: '',
      rateInput: rateVal,
      ...(rateSrc ? { rateSource: rateSrc } : {}),
      brokerable: 'false',
      notes: ''
    });
  }
  return { importedRows, sheetCount, skippedEquipmentCount, anyRxoDateTimeFormat };
}
