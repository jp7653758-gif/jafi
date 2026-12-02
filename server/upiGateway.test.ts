import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createUpiTransactionRecord,
  refreshUpiTransactionExpiry,
  updateUpiTransactionStatus,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './upiGateway.ts';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jalpi-upi-test-'));
}

test('createUpiTransactionRecord generates dynamic URI, handles expiry and idempotent settlement', () => {
  const dir = makeTempDir();
  try {
    const startMs = Date.UTC(2026, 4, 15, 10, 0, 0);
    const txn = createUpiTransactionRecord(dir, {
      ownerUid: 'usr_1',
      amountInr: 14,
      purpose: 'transfer',
      targetId: 'TRF9988',
      payeeUpiId: 'jalpi@okhdfcbank',
      payeeName: 'File Share',
      nowMs: startMs,
    });

    assert.equal(txn.status, 'pending');
    assert.ok(txn.upiUri.startsWith('upi://pay?'));
    assert.ok(txn.upiUri.includes('am=14.00'));
    assert.ok(txn.upiUri.includes(`tr=${txn.txnRef}`));

    // Not expired yet at +5 min
    const active = refreshUpiTransactionExpiry(dir, txn.txnRef, startMs + 5 * 60_000);
    assert.equal(active?.status, 'pending');

    // First settlement succeeds with newlySettled = true
    const first = updateUpiTransactionStatus(dir, txn.txnRef, 'successful', {
      gatewayPaymentId: 'pay_123',
      markSettledApplied: true,
    });
    assert.equal(first.newlySettled, true);
    assert.equal(first.updated?.status, 'successful');

    // Duplicate webhook cannot re-settle or downgrade
    const second = updateUpiTransactionStatus(dir, txn.txnRef, 'failed', {
      failureReason: 'stale failure event',
    });
    assert.equal(second.newlySettled, false);
    assert.equal(second.updated?.status, 'successful');

    // Expiry triggers on untouched pending record
    const txn2 = createUpiTransactionRecord(dir, {
      ownerUid: 'usr_1',
      amountInr: 20,
      purpose: 'invoice',
      targetId: 'inv_1',
      payeeUpiId: 'jalpi@okhdfcbank',
      payeeName: 'File Share',
      nowMs: startMs,
    });
    const expired = refreshUpiTransactionExpiry(dir, txn2.txnRef, startMs + 20 * 60_000);
    assert.equal(expired?.status, 'expired');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HMAC payment signature and webhook verification validate authentic digests only', () => {
  const orderId = 'order_abc123';
  const paymentId = 'pay_xyz789';
  const secret = 'rzp_secret_123456';
  const sig = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');

  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: sig, keySecret: secret }),
    true
  );
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: 'bad_sig', keySecret: secret }),
    false
  );

  const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1' } } } });
  const whSig = crypto.createHmac('sha256', 'wh_secret').update(payload).digest('hex');
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody: payload,
      signatureHeader: whSig,
      webhookSecret: 'wh_secret',
    }),
    true
  );
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody: payload,
      signatureHeader: whSig,
      webhookSecret: 'wrong_secret',
    }),
    false
  );
});
