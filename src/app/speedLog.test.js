import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dayKey, emptyDay, addStep, addSlowClick, addFreeze, addOpen, addWorst, mergeDay, mergeLog, describeTarget,
  speedStep, speedTimer, speedOpened, speedInfo, sessionDays, startSpeedLog,
  SLOW_CLICK_MS, FREEZE_MS, SLOW_STEP_MS, KEEP_DAYS, WORST_KEPT
} from './speedLog.js';

// Daniel 2026-12-10: "How can you make my TMS faster" - the TMS records what was slow.
test('a day records the TMS\'s own steps: how many, how long, the longest, how many slow', () => {
  const day = emptyDay('2026-12-10');
  addStep(day, 'save', 26.4);
  addStep(day, 'save', 130);
  addStep(day, 'save', SLOW_STEP_MS);
  addStep(day, 'switch customer', 80);
  assert.deepEqual(day.steps.save, { n: 3, total: 26 + 130 + SLOW_STEP_MS, max: SLOW_STEP_MS, slow: 1 });
  assert.deepEqual(day.steps['switch customer'], { n: 1, total: 80, max: 80, slow: 0 });
});

test('only slow clicks and real freezes are kept, the slowest first', () => {
  const day = emptyDay('2026-12-10');
  addSlowClick(day, { at: 1, ms: SLOW_CLICK_MS - 1, what: 'click button: Export' });
  assert.equal(day.slowClicks.n, 0, 'a quick click is not recorded');
  addSlowClick(day, { at: 2, ms: 450, what: 'click button: Book Load' });
  addSlowClick(day, { at: 3, ms: 1200.6, what: 'click button: R X O 2429200 - REEFER' });
  assert.equal(day.slowClicks.n, 2);
  assert.deepEqual(day.slowClicks.worst.map(item => [item.ms, item.what]), [[1201, 'click button: R X O 2429200 - REEFER'], [450, 'click button: Book Load']]);
  addFreeze(day, { at: 4, ms: FREEZE_MS - 1 });
  addFreeze(day, { at: 5, ms: 800, during: 'save' });
  addFreeze(day, { at: 6, ms: 350 });
  assert.deepEqual([day.freezes.n, day.freezes.total, day.freezes.max], [2, 1150, 800]);
  assert.deepEqual(day.freezes.worst[0], { at: 5, ms: 800, during: 'save' });
  // Only the slowest are kept, however many there were.
  for (let i = 0; i < WORST_KEPT + 30; i += 1) addSlowClick(day, { at: 10 + i, ms: 300 + i, what: 'click' });
  assert.equal(day.slowClicks.worst.length, WORST_KEPT);
  assert.equal(day.slowClicks.n, 2 + WORST_KEPT + 30);
  assert.equal(day.slowClicks.worst[0].ms, 1201);
  assert.deepEqual(addWorst([{ ms: 5 }, { ms: 9 }], { ms: 7 }, 2), [{ ms: 9 }, { ms: 7 }]);
});

test('what was saved before and this visit become one record; a week is kept', () => {
  const saved = emptyDay('2026-12-10');
  addStep(saved, 'save', 100);
  addSlowClick(saved, { at: 1, ms: 900, what: 'click button: Export' });
  addOpen(saved, { at: 1, ms: 4200 });
  const mine = emptyDay('2026-12-10');
  addStep(mine, 'save', 300);
  addStep(mine, 'switch customer', 50);
  addSlowClick(mine, { at: 2, ms: 400, what: 'click button: Book Load' });
  addFreeze(mine, { at: 3, ms: 600, during: 'save' });
  addOpen(mine, { at: 2, ms: 3900 });
  mine.info = { loads: 5218 };
  const both = mergeDay(saved, mine);
  assert.deepEqual(both.steps.save, { n: 2, total: 400, max: 300, slow: 1 });
  assert.equal(both.steps['switch customer'].n, 1);
  assert.deepEqual(both.slowClicks.worst.map(item => item.ms), [900, 400]);
  assert.equal(both.slowClicks.n, 2);
  assert.deepEqual([both.freezes.n, both.freezes.max], [1, 600]);
  assert.deepEqual(both.opens.map(open => open.ms), [4200, 3900]);
  assert.equal(both.info.loads, 5218);
  assert.equal(mergeDay(null, mine), mine);
  // Eight earlier days saved, plus today: the oldest drop off.
  const old = Array.from({ length: KEEP_DAYS + 1 }, (_, i) => emptyDay(`2026-12-0${i + 1}`));
  const log = mergeLog({ v: 1, days: old }, [mine]);
  assert.equal(log.days.length, KEEP_DAYS);
  assert.equal(log.days.at(-1).day, '2026-12-10');
  assert.equal(log.days[0].day, '2026-12-03');
  assert.deepEqual(mergeLog(null, []).days, []);
  assert.ok(JSON.stringify(mergeLog({ days: [saved] }, [mine])).length < 2000, 'the record stays small');
});

test('a click is named by its button, never by what is typed', () => {
  const element = (tagName, attributes = {}, text = '') => ({
    tagName, innerText: text, getAttribute: name => attributes[name] ?? null, closest() { return this; }
  });
  assert.equal(describeTarget(element('BUTTON', {}, '📦 Book Load')), 'button: 📦 Book Load');
  assert.equal(describeTarget(element('BUTTON', { title: 'Export the open loads to Landstar' }, 'Export')), 'button: Export the open loads to Landstar');
  // A box: its label or placeholder, never its value.
  const box = { ...element('INPUT', { placeholder: 'Rate', 'aria-label': '' }), value: '2350' };
  assert.equal(describeTarget(box), 'input: Rate');
  assert.equal(describeTarget(null), '');
  assert.equal(describeTarget({}), '');
  const inner = { tagName: 'SPAN', closest: () => element('BUTTON', {}, 'R X O 2429200 - REEFER') };
  assert.equal(describeTarget(inner), 'button: R X O 2429200 - REEFER');
});

test('this visit: steps, opening time and facts are collected, and nothing breaks without a browser', () => {
  assert.equal(dayKey(new Date(2026, 11, 10, 23, 59).getTime()), '2026-12-10');
  speedStep('save', 42);
  const done = speedTimer('switch customer');
  done();
  speedOpened(3500);
  speedInfo({ loads: 5218 });
  const day = sessionDays().find(item => item.day === dayKey(Date.now()));
  assert.equal(day.steps.save.n, 1);
  assert.equal(day.steps['switch customer'].n, 1);
  assert.equal(day.opens.at(-1).ms, 3500);
  assert.equal(day.info.loads, 5218);
  // In a test (no browser window) starting the log does nothing and gives back a stop function.
  const stop = startSpeedLog({ supabase: null, userId: 'x' });
  assert.equal(typeof stop, 'function');
  stop();
});
