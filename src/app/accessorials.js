// Accessorial charges on a load (Daniel 2026-12-17, two videos: "I need a drop down with these same exact names so
// that way I can add accessories onto the load before we book it"). The names are MercuryGate's own "Select Charge to
// Add" list in Edit Customer Rate (route list -> the load's Financials amount -> Customer Load -> pencil), in its order,
// after Linehaul and Fuel Surcharge. On the load: accessorials = [{ name, amount }]. Once the load is booked and has a
// freight bill, the MercuryGate bot adds each charge there (bot/mercurygate.js addAccessorials).

export const ACCESSORIAL_NAMES = [
  '53Ft', 'After Business Hours', 'After Hours Delivery', 'Air Ride Equipment', 'Blocking', 'Border Crossing',
  'Bucket Truck', 'California Compliance Srchrg', 'Canadian Surcharge', 'Chains & Binders', 'Chassis Single or Tri Axle',
  'Chassis Split', 'Constant Surveillance', 'Container Drop Fee', 'Crane Charge', 'Cross Docking', 'Customs/In-Bond Charge',
  'Daily Shuttle Fee', 'Deadhead', 'Debris Removal', 'Detention', 'Detention at Destination', 'Detention at Origin',
  'Double Drop', 'Drop-Deck Equipment', 'Dual Driver', 'Dual Driver Protective Service', 'Dunnage Shoring Bar',
  'Electronics Van', 'Equipment cleanup', 'Escort charges', 'Excess Weight', 'Exclusive Use', 'Expedited Services',
  'Factory Expedite', 'Ferry', 'Forklift Charge', 'Hazardous Cargo Charge', 'Hazmat Explosives',
  'High Value-Excess Value Charge', 'Job-Site Delivery', 'Just In Time', 'Layover', 'Liftgate Charge', 'Loading',
  'Logistics Van', 'Lumper Charge', 'New York Arbitrary', 'Out Of Route Miles', 'Over Dimension', 'Overweight Ticket',
  'Permits', 'Pier Charges', 'Pre-Pull', 'Protective Security Service', 'Reconsignment', 'Redelivery Charge/Split Return',
  'Repositioning', 'Rerouting Surcharge/Term Congestion', 'Return Empty Container', 'Returned Load',
  'Rmvbl Goose Neck Trailr', 'Route Survey', 'Same Time Delivery', 'Sat/Sun/Holiday PU or DLVR',
  'Satellite Motor Surveillance', 'Scale Ticket', 'Service Incentive', 'Signature & Tally', 'Special Equipment Charge',
  'Step Deck', 'Stop Off', 'Storage Charges', 'Tall', 'Tanker Endorsement Charge', 'Tarp Charges', 'Temperature Control',
  'Toll Charges', 'Traffic Mitigation Fee', 'Trailer Company Rental Charge', 'Trailer Repairs', 'Truck ordered not used',
  'Unloading', 'Wide', 'Yard Pull'
];

const known = new Set(ACCESSORIAL_NAMES);
const cleanAmount = value => String(value ?? '').replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 9);

// The load's charges, cleaned: known names only, one row per name, amounts as typed digits.
export function readAccessorials(load) {
  const seen = new Set();
  return (Array.isArray(load?.accessorials) ? load.accessorials : []).flatMap(item => {
    const name = String(item?.name || '');
    if (!known.has(name) || seen.has(name)) return [];
    seen.add(name);
    return [{ name, amount: cleanAmount(item?.amount) }];
  });
}

// Adds a charge (its amount blank until typed); a charge already on the load stays as it is.
export function addAccessorial(load, name) {
  const list = readAccessorials(load);
  if (!known.has(name) || list.some(item => item.name === name)) return { ...load, accessorials: list };
  return { ...load, accessorials: [...list, { name, amount: '' }] };
}

export function setAccessorialAmount(load, name, amount) {
  return { ...load, accessorials: readAccessorials(load).map(item => (item.name === name ? { ...item, amount: cleanAmount(amount) } : item)) };
}

export function removeAccessorial(load, name) {
  return { ...load, accessorials: readAccessorials(load).filter(item => item.name !== name) };
}

// Charges ready for MercuryGate: an amount over $0.
export const readyAccessorials = load => readAccessorials(load).filter(item => Number(item.amount) > 0)
  .map(item => ({ name: item.name, amount: Number(Number(item.amount).toFixed(2)) }));

export const accessorialsTotal = load => readyAccessorials(load).reduce((sum, item) => sum + item.amount, 0);

// The MercuryGate job due for a booked load: { key, charges } or null. key changes when the charges change, so a charge
// added or changed after the first job gets its own job (the bot leaves charges already on the rate as they are).
// The load must be booked and have its freight bill (freightBill: getMercuryGateSearchNumber's answer).
export function getDueAccessorials(load, freightBill) {
  if (!load || String(load.status || '').toUpperCase() !== 'BOOKED' || !String(freightBill || '').trim()) return null;
  const charges = readyAccessorials(load);
  if (!charges.length) return null;
  const key = 'accessorials:' + charges.map(item => `${item.name}=${item.amount}`).join(';');
  if (load.mercurygate?.[key]) return null;
  return { key, charges };
}
