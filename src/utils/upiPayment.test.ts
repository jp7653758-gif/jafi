import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiDeepLink,
  formatCountdownMmSs,
  formatUpiAmount,
  getUpiRemainingSeconds,
  sanitizeUpiId,
} from './upiPayment';

test('buildUpiDeepLink formats NPCI upi://pay URI with exact INR amount and reference', () => {
  const uri = buildUpiDeepLink({
    upiId: 'studio@okicici',
    payeeName: 'File Share Studio',
    amountInr: 24,
    txnRef: 'JLP900123',
    note: 'Transfer ABC12345',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  const parsed = new URL(uri.replace('upi://pay?', 'https://upi.local/?'));
  assert.equal(parsed.searchParams.get('pa'), 'studio@okicici');
  assert.equal(parsed.searchParams.get('pn'), 'File Share Studio');
  assert.equal(parsed.searchParams.get('am'), '24.00');
  assert.equal(parsed.searchParams.get('cu'), 'INR');
  assert.equal(parsed.searchParams.get('tr'), 'JLP900123');
});

test('sanitizeUpiId and countdown helpers handle edge inputs safely', () => {
  assert.equal(sanitizeUpiId('invalid-vpa'), 'fileshare.merchant@okicici');
  assert.equal(sanitizeUpiId('merchant@okaxis'), 'merchant@okaxis');
  assert.equal(formatUpiAmount(0), '1.00');
  assert.equal(formatUpiAmount(12.5), '12.50');

  const now = new Date('2026-11-26T00:00:00Z').getTime();
  const exp = '2026-11-26T00:05:30Z';
  assert.equal(getUpiRemainingSeconds(exp, now), 330);
  assert.equal(formatCountdownMmSs(330), '05:30');
  assert.equal(getUpiRemainingSeconds(exp, now + 600_000), 0);
});
