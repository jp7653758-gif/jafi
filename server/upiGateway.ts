import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UpiTransactionPurpose, UpiTransactionRecord, UpiTransactionStatus } from '../src/types/jalpi.ts';
import { buildUpiDeepLink } from '../src/utils/upiPayment.ts';

const UPI_TXN_FILENAME = 'upi-transactions.json';
const MAX_UPI_RECORDS = 1000;
export const DEFAULT_UPI_EXPIRY_MS = 15 * 60 * 1000;

function getUpiFilePath(storageDir: string): string {
  return path.join(storageDir, UPI_TXN_FILENAME);
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readUpiTransactions(storageDir: string): UpiTransactionRecord[] {
  const filePath = getUpiFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as UpiTransactionRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeUpiTransactions(storageDir: string, records: UpiTransactionRecord[]): void {
  atomicWriteJson(getUpiFilePath(storageDir), records.slice(0, MAX_UPI_RECORDS));
}

export function generateUpiTxnRef(nowMs = Date.now()): string {
  return `JLP${nowMs.toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function generateFallbackOrderId(): string {
  return `order_${crypto.randomBytes(6).toString('hex')}`;
}

export function createUpiTransactionRecord(
  storageDir: string,
  params: {
    ownerUid: string;
    amountInr: number;
    purpose: UpiTransactionPurpose;
    targetId: string;
    payeeUpiId: string;
    payeeName: string;
    note?: string;
    orderId?: string;
    expiryMs?: number;
    nowMs?: number;
  }
): UpiTransactionRecord {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + Math.max(60_000, params.expiryMs ?? DEFAULT_UPI_EXPIRY_MS)).toISOString();
  const txnRef = generateUpiTxnRef(nowMs);
  const orderId = params.orderId || generateFallbackOrderId();
  const amountInr = Math.max(1, Math.round(params.amountInr * 100) / 100);

  const upiUri = buildUpiDeepLink({
    payeeUpiId: params.payeeUpiId,
    payeeName: params.payeeName,
    amountInr,
    txnRef,
    note: params.note || `File Share ${params.targetId}`,
  });

  const record: UpiTransactionRecord = {
    txnRef,
    orderId,
    ownerUid: params.ownerUid,
    amountInr,
    currency: 'INR',
    purpose: params.purpose,
    targetId: params.targetId,
    payeeUpiId: params.payeeUpiId,
    payeeName: params.payeeName,
    upiUri,
    status: 'pending',
    settledApplied: false,
    expiresAt,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const existing = readUpiTransactions(storageDir);
  writeUpiTransactions(storageDir, [record, ...existing]);
  return record;
}

export function refreshUpiTransactionExpiry(
  storageDir: string,
  txnRef: string,
  nowMs = Date.now()
): UpiTransactionRecord | null {
  const records = readUpiTransactions(storageDir);
  const idx = records.findIndex((r) => r.txnRef === txnRef);
  if (idx === -1) return null;

  const rec = records[idx];
  if (rec.status === 'pending' && nowMs > new Date(rec.expiresAt).getTime()) {
    records[idx] = {
      ...rec,
      status: 'expired',
      updatedAt: new Date(nowMs).toISOString(),
    };
    writeUpiTransactions(storageDir, records);
  }
  return records[idx];
}

export function findUpiTransactionByOrderOrRef(
  storageDir: string,
  query: { txnRef?: string; orderId?: string }
): UpiTransactionRecord | null {
  const records = readUpiTransactions(storageDir);
  return (
    records.find(
      (r) =>
        (query.txnRef && r.txnRef === query.txnRef) ||
        (query.orderId && r.orderId === query.orderId)
    ) || null
  );
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!params.orderId || !params.paymentId || !params.signature || !params.keySecret) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signature.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string | Buffer;
  signatureHeader: string | undefined;
  webhookSecret: string;
}): boolean {
  if (!params.signatureHeader || !params.webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(params.rawBody)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signatureHeader.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function updateUpiTransactionStatus(
  storageDir: string,
  txnRef: string,
  status: UpiTransactionStatus,
  options: {
    gatewayPaymentId?: string;
    failureReason?: string;
    markSettledApplied?: boolean;
    nowMs?: number;
  } = {}
): { updated: UpiTransactionRecord | null; newlySettled: boolean } {
  const records = readUpiTransactions(storageDir);
  const idx = records.findIndex((r) => r.txnRef === txnRef);
  if (idx === -1) return { updated: null, newlySettled: false };

  const current = records[idx];
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();

  // Enforce idempotency: never downgrade a successful transaction
  if (current.status === 'successful') {
    if (options.markSettledApplied && !current.settledApplied) {
      records[idx] = { ...current, settledApplied: true, updatedAt: nowIso };
      writeUpiTransactions(storageDir, records);
      return { updated: records[idx], newlySettled: true };
    }
    return { updated: current, newlySettled: false };
  }

  const nextSettled = status === 'successful' ? Boolean(options.markSettledApplied) : false;
  const newlySettled = status === 'successful' && !current.settledApplied;

  records[idx] = {
    ...current,
    status,
    ...(options.gatewayPaymentId ? { gatewayPaymentId: options.gatewayPaymentId } : {}),
    ...(options.failureReason ? { failureReason: options.failureReason } : {}),
    ...(status === 'successful' ? { verifiedAt: nowIso, settledApplied: nextSettled } : {}),
    updatedAt: nowIso,
  };
  writeUpiTransactions(storageDir, records);
  return { updated: records[idx], newlySettled };
}

export async function createRazorpayOrderIfConfigured(params: {
  amountInr: number;
  txnRef: string;
  targetId: string;
}): Promise<{ orderId?: string; keyId?: string; error?: string }> {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return {};
  }

  try {
    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(params.amountInr * 100),
        currency: 'INR',
        receipt: params.txnRef.slice(0, 40),
        notes: { txnRef: params.txnRef, targetId: params.targetId },
      }),
    });
    if (!resp.ok) {
      return { error: `Razorpay order creation returned HTTP ${resp.status}` };
    }
    const body = (await resp.json()) as { id?: string };
    return { orderId: body.id, keyId };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Razorpay network failure' };
  }
}

export async function verifyRazorpayPaymentViaApi(params: {
  paymentId: string;
  expectedOrderId: string;
  expectedAmountInr: number;
}): Promise<{ ok: boolean; status?: string; error?: string }> {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) {
    return {
      ok: false,
      error:
        'Live gateway credentials (RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET) are not configured on this server. Settlement completes via verified Razorpay webhook.',
    };
  }

  try {
    const basicAuth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}`,
      {
        headers: { Authorization: `Basic ${basicAuth}` },
      }
    );
    if (!resp.ok) {
      return { ok: false, error: `Gateway lookup failed (HTTP ${resp.status}).` };
    }
    const data = (await resp.json()) as {
      id?: string;
      status?: string;
      amount?: number;
      currency?: string;
      order_id?: string;
    };
    const expectedPaise = Math.round(params.expectedAmountInr * 100);
    if (data.currency !== 'INR' || Number(data.amount) !== expectedPaise) {
      return { ok: false, error: 'Payment amount mismatch on gateway record.' };
    }
    if (data.order_id && data.order_id !== params.expectedOrderId) {
      return { ok: false, error: 'Payment does not match the issued Order ID.' };
    }
    if (data.status === 'captured' || data.status === 'authorized') {
      return { ok: true, status: data.status };
    }
    return {
      ok: false,
      status: data.status,
      error: `Payment status on gateway is "${data.status || 'unknown'}".`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Gateway lookup error.' };
  }
}
