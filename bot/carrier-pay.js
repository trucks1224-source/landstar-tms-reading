// Carrier Amt on every posting is 78% of the total rate (Daniel 2026-12-05: "carriers do not get
// the same rate we get, they get anywhere from 78 to 85%, so always post at 78%"). Whole dollars.
// The TMS export uses the same share (src/app/loadCards.js CARRIER_PAY_LOW).
const CARRIER_PAY_SHARE = 0.78;

function carrierAmountFor(total) {
  const value = Number(total);
  return value > 0 ? Math.round(value * CARRIER_PAY_SHARE) : 0;
}

module.exports = { CARRIER_PAY_SHARE, carrierAmountFor };
