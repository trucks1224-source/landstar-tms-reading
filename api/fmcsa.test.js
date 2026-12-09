import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMc, judgeCarrier, checkCarrierMc } from './_lib/fmcsa.js';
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
  assert.equal((await checkCarrierMc('123456', { webKey: '' })).status, 503);
  assert.equal((await checkCarrierMc('abc', { webKey: 'k' })).status, 400);
  const notFound = await checkCarrierMc('999001', { webKey: 'k', fetchImpl: async () => ({ ok: false, status: 404 }) });
  assert.equal(notFound.body.level, 'bad');
  assert.match(describeCarrierCheck({ error: 'no key' }), /^MC check unavailable/);
});
