// Pickups that go in MercuryGate under a fixed location (Daniel 12/17, his screenshot of AMERI freight bill CL13448674 and his
// video of CL13449489: magnifier -> Clear -> Location Code 1350002 -> Search -> the one American Colloid row in Colony):
// an AMERI load picking up in Aladdin, WY is American Colloid's plant, which MercuryGate files under Colony, WY,
// Location Code 1350002-SC. The rate confirmation's pickup is swapped for that location before the bot fills the pickup;
// its dates and comments (BOL and reference numbers) stay.
const KNOWN_PICKUPS = [
  {
    customer: /^\s*ameri/i,
    // MercuryGate shows ZIP 82710 as Aladdin; the rate confirmation may say Aladdin or Colony (both 82710).
    city: /^\s*(aladdin|colony)\s*$/i,
    zip: '82710',
    state: 'WY',
    location: { locationCode: '1350002-SC', name: 'American Colloid', address: '692 Us Hwy 212 W', city: 'Colony', state: 'WY', zip: '82710' }
  }
];

// -> the pickup to type (the known location when one applies, otherwise the pickup as read).
function knownPickup(customer, pickup) {
  if (!pickup) return pickup;
  const rule = KNOWN_PICKUPS.find(item => item.customer.test(String(customer || ''))
    && String(pickup.state || '').trim().toUpperCase() === item.state
    && (item.city.test(String(pickup.city || '')) || String(pickup.zip || '').slice(0, 5) === item.zip));
  return rule ? { ...pickup, ...rule.location, readAs: `${pickup.name}, ${pickup.city}, ${pickup.state}` } : pickup;
}

module.exports = { KNOWN_PICKUPS, knownPickup };
