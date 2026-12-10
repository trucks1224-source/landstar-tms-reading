// Moves saved lane rates of accounts no longer in the customer list into an archive row
// (app_data 'landstar_laneRatesArchive'; src/app/slimLoads.js splitDeadLaneRates). Once per visit,
// only after the archive is saved; the TMS never reads those rates. Shows nothing.
import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { splitDeadLaneRates } from './slimLoads.js';

export const LANE_RATE_ARCHIVE_KEY = 'landstar_laneRatesArchive';
const MIN_TO_MOVE = 50;

export default function LaneRateTidy({ userId, brokers, laneRates, keyOf, onKeep }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !supabase || !userId || !Array.isArray(brokers) || brokers.length < 2) return;
    const total = Object.keys(laneRates || {}).length;
    if (!total) return;
    done.current = true;
    const { live, dead } = splitDeadLaneRates(laneRates, brokers, keyOf);
    const count = Object.keys(dead).length;
    if (count < MIN_TO_MOVE) return;
    (async () => {
      try {
        const { data, error } = await supabase.from('app_data').select('value').eq('user_id', userId).eq('key', LANE_RATE_ARCHIVE_KEY).maybeSingle();
        if (error) return;
        let archive = {};
        try { archive = typeof data?.value === 'string' ? JSON.parse(data.value) : data?.value || {}; } catch { archive = {}; }
        const { error: saveError } = await supabase.from('app_data').upsert([{
          user_id: userId, key: LANE_RATE_ARCHIVE_KEY, value: JSON.stringify({ ...archive, ...dead }), updated_at: new Date().toISOString()
        }], { onConflict: 'user_id,key' });
        if (saveError) return;
        onKeep(live, count);
      } catch { /* tried again next visit */ }
    })();
  }, [userId, brokers, laneRates, keyOf, onKeep]);
  return null;
}
