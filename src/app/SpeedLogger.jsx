// Starts the TMS's own speed record (src/app/speedLog.js). Shows nothing.
import { useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { startSpeedLog, speedOpened, speedInfo } from './speedLog.js';

export default function SpeedLogger({ userId = null, loadCount = 0 }) {
  useEffect(() => startSpeedLog({ supabase, userId }), [userId]);
  const opened = useRef(false);
  useEffect(() => {
    if (!loadCount) return;
    // The first time the loads are on screen: how long the TMS took to open.
    if (!opened.current) {
      opened.current = true;
      speedOpened(performance.now());
    }
    speedInfo({ loads: loadCount });
  }, [loadCount]);
  return null;
}
