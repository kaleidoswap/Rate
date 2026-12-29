import { receivePrepareErrorMessage } from './receive-error';

test('a Spark invoice failure is not described as an RGB cancel', () => {
  expect(receivePrepareErrorMessage('Create Spark Lightning invoice was cancelled', { rgb: false, advanced: false, onDevice: false }))
    .toBe('The receive request stopped before the wallet answered. Try again.');
});

test('an RGB receive still uses the RGB wording', () => {
  expect(receivePrepareErrorMessage('InsufficientAllocationSlots', { rgb: true, advanced: false, onDevice: true }))
    .toMatch(/free bitcoin output|receive slot/);
});
