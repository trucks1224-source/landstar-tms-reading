// Truck and driver from Landstar Clarity (Daniel 2026-11-30: a load booked on the Landstar website
// instead of the TMS gets its truck and driver filled in). The bot sends Clarity's freight list
// (bot/clarity-freight.js, GET /status clarityFreight: { bills: { freightBill: { truck, driver } } }).
// A booked load with that Landstar freight bill and an empty truck or driver gets them; anything
// already typed is kept. Tested in clarityFill.test.js.
const clean = value => String(value ?? '').trim();
const digits = value => clean(value).replace(/\D/g, '');

export function fillFromClarity(customerOrdersMap, clarity, { skip = () => false } = {}) {
  const bills = clarity?.bills && typeof clarity.bills === 'object' ? clarity.bills : null;
  if (!bills) return { orders: customerOrdersMap, filled: [] };
  const filled = [];
  let changed = false;
  const orders = {};
  for (const [customer, loads] of Object.entries(customerOrdersMap || {})) {
    if (skip(customer)) { orders[customer] = loads; continue; }
    let customerChanged = false;
    orders[customer] = (loads || []).map(load => {
      const bill = digits(load?.landstarFreightBill);
      const info = bill && bills[bill];
      if (!info || String(load.status || '').toUpperCase() !== 'BOOKED') return load;
      const patch = {};
      if (!clean(load.truck) && clean(info.truck)) patch.truck = clean(info.truck);
      if (!clean(load.driver) && clean(info.driver)) patch.driver = clean(info.driver);
      if (!clean(load.trailer) && clean(info.trailer)) patch.trailer = clean(info.trailer);
      if (!Object.keys(patch).length) return load;
      customerChanged = true;
      filled.push({ customer, id: String(load.id), freightBill: bill, ...patch });
      return { ...load, ...patch, notes: [load.notes, `Truck ${patch.truck || load.truck || ''}${patch.driver ? ` / ${patch.driver}` : ''} from Landstar Clarity (FB ${bill}).`].filter(Boolean).join('\n') };
    });
    if (customerChanged) changed = true;
  }
  return { orders: changed ? orders : customerOrdersMap, filled };
}
