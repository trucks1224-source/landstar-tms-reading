import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanMc, judgeCarrier, checkCarrierMc, parseSaferSnapshot, judgeSaferCarrier } from './_lib/fmcsa.js';
import { describeCarrierCheck } from '../src/lib/carrierOffers.js';

const good = {
  dotNumber: 1234567, legalName: 'PRB TRANSPORTATION AND LOGISTICS LLC', allowedToOperate: 'Y', statusCode: 'A',
  oosDate: null, safetyRating: null, bipdInsuranceOnFile: '1000', bipdInsuranceRequired: '750', cargoInsuranceOnFile: '100',
  totalPowerUnits: 3, phyCity: 'VAN BUREN', phyState: 'AR'
};
const authority = { commonAuthorityStatus: 'A', contractAuthorityStatus: 'N', authorizedForProperty: 'Y' };

test('MC numbers are cleaned', () => {
  assert.equal(cleanMc('MC-441786'), '441786');
  assert.equal(cleanMc('MC# 0441786'), '441786');
  assert.equal(cleanMc(' 1696729 '), '1696729');
});

test('a good carrier is ok', () => {
  const check = judgeCarrier('441786', good, authority);
  assert.equal(check.level, 'ok');
  assert.deepEqual(check.problems, []);
  assert.match(describeCarrierCheck(check), /^✅ MC 441786 PRB TRANSPORTATION AND LOGISTICS LLC \(DOT 1234567\): liability insurance \$1,000,000 on file · 3 truck\(s\) · VAN BUREN, AR$/);
});

test('problems make it bad', () => {
  assert.equal(judgeCarrier('1', null, null).level, 'bad');
  assert.match(judgeCarrier('1', null, null).problems[0], /not found/);
  const bad = judgeCarrier('2', { ...good, allowedToOperate: 'N', oosDate: '2026-11-01T00:00:00', bipdInsuranceOnFile: '0' }, { ...authority, commonAuthorityStatus: 'I' });
  assert.equal(bad.level, 'bad');
  assert.deepEqual(bad.problems, ['NOT allowed to operate', 'out of service since 2026-11-01', 'no active common or contract authority', 'no liability insurance on file']);
  assert.equal(judgeCarrier('3', { ...good, safetyRating: 'C' }, authority).level, 'warn');
  assert.equal(judgeCarrier('4', { ...good, safetyRating: 'U' }, authority).level, 'bad');
  assert.match(judgeCarrier('5', { ...good, bipdInsuranceOnFile: '500' }, authority).problems[0], /below the required \$750,000/);
});

test('checkCarrierMc asks FMCSA by MC, then the authority, and caches', async () => {
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    const body = url.includes('/authority') ? { content: [{ carrierAuthority: authority }] } : { content: [{ carrier: good }] };
    return { ok: true, status: 200, json: async () => body };
  };
  const first = await checkCarrierMc('MC 777001', { webKey: 'k', fetchImpl, now: 1 });
  assert.equal(first.status, 200);
  assert.equal(first.body.level, 'ok');
  assert.match(urls[0], /\/carriers\/docket-number\/777001\?webKey=k$/);
  assert.match(urls[1], /\/carriers\/1234567\/authority\?webKey=k$/);
  const again = await checkCarrierMc('777001', { webKey: 'k', fetchImpl, now: 2 });
  assert.equal(again.body.cached, true);
  assert.equal(urls.length, 2);
});

test('missing key or MC, and FMCSA "not found"', async () => {
  assert.equal((await checkCarrierMc('abc', { webKey: 'k' })).status, 400);
  const notFound = await checkCarrierMc('999001', { webKey: 'k', fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.equal(notFound.body.level, 'bad');
  assert.match(describeCarrierCheck({ error: 'no key' }), /^MC check unavailable/);
});

const fixture = name => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'latin1');

test('SAFER snapshot page is read into the carrier fields', () => {
  const snap = parseSaferSnapshot(fixture('safer-snapshot.html'));
  assert.deepEqual(snap, {
    usdotStatus: 'ACTIVE', oosDate: 'None', dot: '1058546',
    authority: 'AUTHORIZED FOR: Motor Carrier of Property (Except Household Goods) For Licensing and Insurance details click here.',
    legalName: 'ART TRANSPORT INC', dbaName: '', powerUnits: '121', place: 'VAN BUREN, AR', rating: 'Satisfactory'
  });
  assert.equal(parseSaferSnapshot(fixture('safer-not-found.html')), null);
  const check = judgeSaferCarrier('441786', snap);
  assert.equal(check.level, 'ok');
  assert.match(describeCarrierCheck(check), /^✅ MC 441786 ART TRANSPORT INC \(DOT 1058546\): safety rating Satisfactory · 121 truck\(s\) · VAN BUREN, AR · insurance not checked \(SAFER\)$/);
});

test('SAFER problems: not found, inactive, out of service, no property authority, ratings', () => {
  const snap = parseSaferSnapshot(fixture('safer-snapshot.html'));
  assert.equal(judgeSaferCarrier('1', null).level, 'bad');
  const bad = judgeSaferCarrier('2', { ...snap, usdotStatus: 'INACTIVE', oosDate: '11/01/2026', authority: 'NOT AUTHORIZED' });
  assert.deepEqual(bad.problems, ['USDOT status INACTIVE', 'out of service since 11/01/2026', 'no active operating authority (NOT AUTHORIZED)']);
  assert.equal(judgeSaferCarrier('3', { ...snap, authority: 'AUTHORIZED FOR: Broker' }).level, 'bad');
  assert.equal(judgeSaferCarrier('4', { ...snap, rating: 'Conditional' }).level, 'warn');
  assert.equal(judgeSaferCarrier('5', { ...snap, rating: 'Unsatisfactory' }).level, 'bad');
  assert.equal(judgeSaferCarrier('6', { ...snap, rating: '' }).level, 'ok', 'most carriers have no rating');
});

test('no FMCSA key: the check uses the SAFER page', async () => {
  const urls = [];
  const fetchImpl = async url => { urls.push(url); return { ok: true, status: 200, text: async () => fixture('safer-snapshot.html') }; };
  const result = await checkCarrierMc('MC-441786', { webKey: '', fetchImpl, now: 10 });
  assert.equal(result.status, 200);
  assert.equal(result.body.level, 'ok');
  assert.equal(result.body.source, 'SAFER');
  assert.match(urls[0], /^https:\/\/safer\.fmcsa\.dot\.gov\/query\.asp\?.*query_param=MC_MX&query_string=441786$/);
  const missing = await checkCarrierMc('99999991', { webKey: '', fetchImpl: async () => ({ ok: true, status: 200, text: async () => fixture('safer-not-found.html') }), now: 10 });
  assert.equal(missing.body.level, 'bad');
});
