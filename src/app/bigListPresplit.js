// RXO's big list, split on the bot PC the moment the chat bot saves it (Daniel 2026-12-09: "split it
// before you import it to my TMS, that way SNB gets his loads as soon as it gets on"). Same steps as
// Daniel's Excel import (src/App.jsx handleExcelImport): the rows are read by src/app/excelLoads.js,
// Google driving miles decide the split (src/lib/bigListSplit.js), SNB's share gets its DAT rate and
// goes into R X O 2429200 - SNB with the same list rules (src/lib/snbLists.js). Daniel's TMS still
// imports the whole list later: it finds SNB's loads already there and keeps only its own part.
// Everything outside (Google, DAT, Supabase) is passed in, so this is tested without them.
import { readExcelLoadRows } from './excelLoads.js';
import { getCustomerRules, filterByImportEquipment, higherRate } from './customerRules.js';
import { autoFillLoadZipCodes } from './gmailLoads.js';
import { applyRxoPayerBusinessHours } from './excelHelpers.js';
import { getSavedLaneRate, createLaneRateKey } from './laneRates.js';
import { splitBigList, addToSnbList } from '../lib/bigListSplit.js';
import { replaceSnbList } from '../lib/snbLists.js';
import { applyVanRateCut } from '../lib/vanRateCut.js';

export const BIG_LIST_ACCOUNT = 'R X O 2429200 - VAN';
export const SNB_ACCOUNT = 'R X O 2429200 - SNB';
// AHP (Daniel 2026-12-11: "We can go ahead and turn on AHP, he's gonna start"): 0-450 miles, outside Texas.
export const AHP_ACCOUNT = 'R X O 2429200 - AHP';
const MILES_AT_ONCE = 8;
const DAT_AT_ONCE = 5;

// getMiles(load) -> miles (string or number) or throws; getDatRate(load) -> { rate, details } or
// { error }; readSnb() -> SNB's loads now; writeSnb(next, before) saves them. readAhp / writeAhp: the
// same for AHP's list; without them AHP's share stays with Daniel.
export async function presplitBigList({ buffer, XLSX, profile = {}, laneRates = {}, getMiles, getDatRate, readSnb, writeSnb, readAhp = null, writeAhp = null, keepIds = null, now = Date.now() }) {
  const customer = BIG_LIST_ACCOUNT;
  const importRules = getCustomerRules(profile.customerRules, customer);
  // A Node Buffer or a browser ArrayBuffer/Uint8Array (Ivan's TMS runs the backup split, 12/09).
  const workbook = XLSX.read(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), { type: 'array', cellDates: false });
  let rows = readExcelLoadRows([workbook], XLSX, { customer, importRules, laneRates, now }).importedRows;
  rows = filterByImportEquipment(rows, importRules).kept;
  rows = applyRxoPayerBusinessHours(autoFillLoadZipCodes(rows), customer);

  // Google driving miles, as the import does (the miles printed on the list are only a fallback).
  const eligible = rows.filter(load => load.origCity && load.origSt && load.destCity && load.destSt);
  let milesError = '';
  for (let start = 0; start < eligible.length && !milesError; start += MILES_AT_ONCE) {
    await Promise.all(eligible.slice(start, start + MILES_AT_ONCE).map(async load => {
      if (milesError) return;
      try {
        const miles = Number(await getMiles(load));
        if (!(miles > 0)) throw new Error('Google Routes returned no valid mileage.');
        load.miles = String(miles);
        load.planningComment = `${load.planningComment || 'Imported from Excel'}; driving miles calculated by Google Routes`;
      } catch (error) {
        milesError = error.message || 'Google Routes could not calculate the driving miles.';
      }
    }));
  }
  if (milesError) {
    // Like the import: the rest keep the list's miles, with a note.
    eligible.filter(load => !load.planningComment.includes('Google Routes')).forEach(load => {
      load.planningComment = `${load.planningComment}; ${Number(load.miles) > 0 ? 'Google Routes unavailable; miles kept from the import' : 'driving miles need to be entered manually'}`;
    });
  }

  const withAhp = typeof readAhp === 'function' && typeof writeAhp === 'function';
  const { snb, ahp } = splitBigList(rows, { ahp: withAhp, keepIds });
  if (!snb.length && !ahp.length) return { rows: rows.length, snb: 0, ahp: 0, added: 0, milesError };
  const shared = [...snb, ...ahp];

  // DAT rates for SNB's share (a saved lane rate first), one lookup per lane.
  const lanes = new Map();
  shared.filter(load => !(Number(load.rateInput) > 0)).forEach((load, index) => {
    const key = `${createLaneRateKey(customer, load) || `#${index}`}|${load.origZip || ''}|${load.destZip || ''}`;
    if (!lanes.has(key)) lanes.set(key, []);
    lanes.get(key).push(load);
  });
  let datError = '';
  const groups = [...lanes.values()];
  for (let start = 0; start < groups.length; start += DAT_AT_ONCE) {
    await Promise.all(groups.slice(start, start + DAT_AT_ONCE).map(async group => {
      const saved = getSavedLaneRate(laneRates, customer, group[0]);
      let info = saved ? { rateInput: String(saved), rateSource: 'user-entered' } : null;
      if (!info) {
        const result = await getDatRate(group[0]).catch(error => ({ error: error.message }));
        // SNB's and AHP's vans from the big list take the van cut too (Daniel 2026-12-16, src/lib/vanRateCut.js).
        if (result?.rate) info = applyVanRateCut({ rateInput: String(result.rate), rateSource: 'dat-api', ...(result.details ? { datRate: result.details } : {}) }, customer, group[0]);
        else if (!datError) datError = result?.error || 'No DAT rate.';
      }
      if (info) group.forEach(load => Object.assign(load, info));
    }));
  }
  shared.forEach(load => {
    if (load.ruleFileRate === undefined) return;
    const best = higherRate(load.rateInput, load.ruleFileRate);
    if (best && best !== load.rateInput) { load.rateInput = best; load.rateSource = 'user-entered'; }
    delete load.ruleFileRate;
  });

  let added = 0;
  if (snb.length) {
    const before = await readSnb();
    const result = addToSnbList(before, snb);
    added += result.added;
    await writeSnb(replaceSnbList(result.list, snb, 'big', now).loads, before);
  }
  if (ahp.length) {
    const before = await readAhp();
    const result = addToSnbList(before, ahp);
    added += result.added;
    await writeAhp(replaceSnbList(result.list, ahp, 'big', now).loads, before);
  }
  return { rows: rows.length, snb: snb.length, ahp: ahp.length, added, milesError, datError };
}

// Which saved rows change: { upsert: [load], remove: [id], order: [id] }.
export function snbChanges(next, before) {
  const old = new Map((before || []).map(load => [String(load.id), JSON.stringify(load)]));
  const nextIds = new Set((next || []).map(load => String(load.id)));
  return {
    upsert: (next || []).filter(load => old.get(String(load.id)) !== JSON.stringify(load)),
    remove: [...old.keys()].filter(id => !nextIds.has(id)),
    order: (next || []).map(load => String(load.id))
  };
}
