// Pickups that go in MercuryGate under a fixed location (Daniel 12/17, his screenshot of AMERI freight bill CL13448674):
// an AMERI load picking up in Aladdin, WY is American Colloid's plant, which MercuryGate files under Colony, WY,
// Location Code 1350002-SC. The rate confirmation's pickup is swapped for that location before the bot fills the pickup;
// its dates and comments (BOL and reference numbers) stay.
const KNOWN_PICKUPS = [
  {
    customer: /^\s*ameri/i,
    city: /^\s*aladdin\s*$/i,
    state: 'WY',
    location: { locationCode: '1350002-SC', name: 'American Colloid', address: '692 Us Hwy 212 W', city: 'Colony', state: 'WY', zip: '82710' }
  }
];

// -> the pickup to type (the known location when one applies, otherwise the pickup as read).
function knownPickup(customer, pickup) {
  if (!pickup) return pickup;
  const rule = KNOWN_PICKUPS.find(item => item.customer.test(String(customer || ''))
    && item.city.test(String(pickup.city || '')) && String(pickup.state || '').trim().toUpperCase() === item.state);
  return rule ? { ...pickup, ...rule.location, readAs: `${pickup.name}, ${pickup.city}, ${pickup.state}` } : pickup;
}

module.exports = { KNOWN_PICKUPS, knownPickup };
