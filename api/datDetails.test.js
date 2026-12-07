import test from 'node:test';
import assert from 'node:assert/strict';
import { extractRateDetails } from './dat-rate.js';
import { datRateHeading, datRateTitle } from '../src/app/datRateText.js';

// A real DAT Ratecast answer (staging, Chicago -> Dallas van, 2026-12-07), as DAT's rate card shows it.
const answer = {
  rateResponses: [{
    response: {
      rate: {
        mileage: 928, reports: 14, companies: 4, standardDeviation: 0.47, rateStrength: 83, isTodayRate: true,
        rateCalculatedWhen: '2026-12-07T08:15:10.852140689Z',
        perMile: { rateUsd: 2.96, highUsd: 3.19, lowUsd: 2.74 }, averageFuelSurchargePerMileUsd: 0.7,
        perTrip: { rateUsd: 2746.88, highUsd: 2960.32, lowUsd: 2542.72 }, averageFuelSurchargePerTripUsd: 649.6
      },
      escalation: {
        timeframe: '30_DAYS',
        origin: { name: '606xx', type: '3_DIGIT_ZIP', country: 'USA' },
        destination: { name: 'Dallas Mkt', type: 'MARKET_AREA', country: 'USA' }
      }
    }
  }]
};

test("DAT's rate card details are kept: type, area, range, reports, companies, rate strength (Daniel 2026-12-07)", () => {
  const details = extractRateDetails(answer, 'CONTRACT', 'BEST_FIT');
  assert.equal(details.rateType, 'contract');
  assert.equal(details.bestFit, true);
  assert.equal(details.timeframeDays, 30);
  assert.deepEqual(details.origin, { type: '3dz', name: '606xx' });
  assert.deepEqual(details.destination, { type: 'mkt', name: 'Dallas Mkt' });
  assert.deepEqual(details.perTrip, { rate: 2746.88, low: 2542.72, high: 2960.32 });
  assert.equal(details.fuelPerTrip, 649.6);
  assert.equal(details.reports, 14);
  assert.equal(details.companies, 4);
  assert.equal(details.rateStrength, 83);
  assert.equal(datRateHeading(details), '30 Day (3dz - mkt)');
  assert.equal(datRateTitle(details), 'Shipper-Carrier Contract Rates');
  assert.equal(datRateTitle({ ...details, rateType: 'spot' }), 'Broker-Carrier Spot Rates');
  assert.equal(extractRateDetails({ rateResponses: [{ response: {} }] }, 'SPOT', 'BEST_FIT'), null);
});
