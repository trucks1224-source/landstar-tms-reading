import test from 'node:test';
import assert from 'node:assert/strict';
import { fixVoiceWords } from './voiceWords.js';

test('Daniel\'s words come out right (12/09 messages)', () => {
  assert.equal(fixVoiceWords('Why does the VAT quote higher'), 'Why does the DAT quote higher');
  assert.equal(fixVoiceWords('share it with SMB and AHP'), 'share it with SNB and AHP');
  assert.equal(fixVoiceWords('assigning the drivers on landslide'), 'assigning the drivers on Landstar');
  assert.equal(fixVoiceWords('can you post the loan for the 22nd'), 'can you post the load for the 22nd');
  assert.equal(fixVoiceWords('the Kool M loads from rx o'), 'the COOLM loads from RXO');
  assert.equal(fixVoiceWords('the Amery list'), 'the AMERI list');
  assert.equal(fixVoiceWords('Blytheville to Dallas'), 'Blytheville to Dallas', 'ordinary words stay');
  assert.equal(fixVoiceWords('my data is fine'), 'my data is fine', 'not every "da" word');
});

test('a spoken yes or no to the waiting action; anything longer is a new request (12/10)', async () => {
  const { spokenAnswer } = await import('./voiceWords.js');
  for (const text of ['Yes', 'yeah', 'Do it.', 'okay do it', 'go ahead', 'Yes please']) assert.equal(spokenAnswer(text), 'yes', text);
  for (const text of ['No', 'cancel', "don't do it", 'never mind']) assert.equal(spokenAnswer(text), 'no', text);
  for (const text of ['yes and also post the Ocala load for tomorrow', 'post it', 'what is the rate']) assert.equal(spokenAnswer(text), '', text);
});
