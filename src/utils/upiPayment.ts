export type UpiTransactionStatus = 'pending' | 'successful' | 'failed' | 'expired';

export type UpiPaymentPurpose = 'transfer' | 'invoice' | 'receive_unlock';

export interface UpiDeepLinkParams {
  upiId?: string;
  payeeUpiId?: string;
  payeeName: string;
  amountInr: number;
  txnRef: string;
  note?: string;
}

export function formatUpiAmount(amountInr: number): string {
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    return '1.00';
  }
  return amountInr.toFixed(2);
}

export function sanitizeUpiId(rawUpiId: string): string {
  const clean = (rawUpiId || '').trim();
  if (clean && /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(clean)) {
    return clean;
  }
  return 'fileshare.merchant@okicici';
}

export function sanitizePayeeName(rawName: string): string {
  const clean = (rawName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  return clean || 'File Share';
}

export function buildUpiDeepLink(params: UpiDeepLinkParams): string {
  const pa = sanitizeUpiId(params.payeeUpiId || params.upiId || '');
  const pn = sanitizePayeeName(params.payeeName);
  const am = formatUpiAmount(params.amountInr);
  const tr = (params.txnRef || 'JLP000001').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 35);
  const tn = (params.note || `File Share Payment ${tr}`).trim().slice(0, 80);

  const query = new URLSearchParams({
    pa,
    pn,
    am,
    cu: 'INR',
    tr,
    tn,
  });
  return `upi://pay?${query.toString()}`;
}

export function getUpiRemainingSeconds(expiresAtIso: string, nowMs = Date.now()): number {
  const expMs = new Date(expiresAtIso).getTime();
  if (!Number.isFinite(expMs)) return 0;
  return Math.max(0, Math.floor((expMs - nowMs) / 1000));
}

export function formatCountdownMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
