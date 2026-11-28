// What the phone shows about the bots on Daniel's computer (PhoneBotSwitch.jsx). computer: the
// 'botState' the computer reports every 30 seconds; control: the last switch press ('botControl').
// Tested in phoneBots.test.js.

export const COMPUTER_SILENT_MS = 2 * 60 * 1000;

export function describeComputerState(computer, control, now = Date.now()) {
  const seenAt = Number(computer?.at) || 0;
  if (!seenAt || now - seenAt > COMPUTER_SILENT_MS) {
    return {
      level: 'down', on: Boolean(control?.enabled),
      text: 'Computer not answering',
      detail: 'Your computer has not checked in for over 2 minutes: it may be off, asleep, or the TMS server is closed. The switch takes effect when it is back.'
    };
  }
  if (!computer.enabled) return { level: 'warn', on: false, text: 'Bots off', detail: 'The bots on your computer are paused.' };
  if (!computer.botsUp) return { level: 'warn', on: true, text: 'Bots starting…', detail: 'The bots are on; the watchdog is starting them and they sign in to Landstar by themselves.' };
  return { level: 'ok', on: true, text: 'Bots on', detail: 'The bots on your computer are running.' };
}
