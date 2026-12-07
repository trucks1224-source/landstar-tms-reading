// Text on DAT's rate card (src/app/DatRateCard.jsx). Tested in api/datDetails.test.js.

// "30 Day (3dz - mkt)": DAT's time frame and the areas it priced (origin - destination).
export function datRateHeading(details) {
  const days = details?.timeframeDays ? `${details.timeframeDays} Day` : 'DAT';
  const areas = [details?.origin?.type, details?.destination?.type].filter(Boolean).join(' - ');
  return areas ? `${days} (${areas})` : days;
}

export function datRateTitle(details) {
  return details?.rateType === 'spot' ? 'Broker-Carrier Spot Rates' : 'Shipper-Carrier Contract Rates';
}
