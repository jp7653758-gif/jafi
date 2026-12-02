import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { UpiTransactionRecord, UpiTransactionStatus } from '../types/jalpi';
import {
  formatCountdownMmSs,
  formatUpiAmount,
  getUpiRemainingSeconds,
} from '../utils/upiPayment';

interface UpiQrModalProps {
  transaction: UpiTransactionRecord | null;
  razorpayConfigured?: boolean;
  onClose: () => void;
  onPaid: (transaction: UpiTransactionRecord) => void;
  onTransactionUpdated?: (transaction: UpiTransactionRecord) => void;
  onRegenerate?: () => Promise<void> | void;
}

function getStatusBadge(status: UpiTransactionStatus): {
  label: string;
  classes: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case 'successful':
      return {
        label: 'Successful',
        classes: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
      };
    case 'failed':
      return {
        label: 'Failed',
        classes: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
        icon: <XCircle className="w-3.5 h-3.5" />,
      };
    case 'expired':
      return {
        label: 'Expired',
        classes: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
        icon: <AlertCircle className="w-3.5 h-3.5" />,
      };
    case 'pending':
    default:
      return {
        label: 'Pending',
        classes: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
        icon: <Clock className="w-3.5 h-3.5" />,
      };
  }
}

export const UpiQrModal: React.FC<UpiQrModalProps> = ({
  transaction,
  razorpayConfigured = false,
  onClose,
  onPaid,
  onTransactionUpdated,
  onRegenerate,
}) => {
  const [liveTxn, setLiveTxn] = useState<UpiTransactionRecord | null>(transaction);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    transaction ? getUpiRemainingSeconds(transaction.expiresAt) : 0
  );
  const [copiedField, setCopiedField] = useState<'order' | 'ref' | 'upi' | null>(null);
  const [showGatewayVerify, setShowGatewayVerify] = useState(false);
  const [razorpayPaymentId, setRazorpayPaymentId] = useState('');
  const [razorpaySignature, setRazorpaySignature] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const paidFiredRef = useRef<string | null>(null);

  useEffect(() => {
    setLiveTxn(transaction);
    setVerifyError(null);
    setRazorpayPaymentId('');
    setRazorpaySignature('');
    if (transaction) {
      setRemainingSeconds(getUpiRemainingSeconds(transaction.expiresAt));
    } else {
      setRemainingSeconds(0);
    }
  }, [transaction]);

  // Trigger onPaid callback once per settled transaction
  useEffect(() => {
    if (
      liveTxn &&
      liveTxn.status === 'successful' &&
      paidFiredRef.current !== liveTxn.txnRef
    ) {
      paidFiredRef.current = liveTxn.txnRef;
      onPaid(liveTxn);
    }
  }, [liveTxn, onPaid]);

  // Countdown tick every second while pending
  useEffect(() => {
    if (!liveTxn || liveTxn.status !== 'pending') return;
    const updateTick = () => {
      const rem = getUpiRemainingSeconds(liveTxn.expiresAt);
      setRemainingSeconds(rem);
      if (rem <= 0) {
        setLiveTxn((prev) => (prev && prev.status === 'pending' ? { ...prev, status: 'expired' } : prev));
      }
    };
    updateTick();
    const timer = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(timer);
  }, [liveTxn?.txnRef, liveTxn?.expiresAt, liveTxn?.status]);

  // Poll server gateway status every 3s while pending
  useEffect(() => {
    if (!liveTxn || liveTxn.status !== 'pending') return;
    let cancelled = false;

    const pollStatus = async () => {
      try {
        const res = await fetch(`/api/payments/upi/${encodeURIComponent(liveTxn.txnRef)}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const body = (await res.json()) as { transaction?: UpiTransactionRecord };
        if (!cancelled && body.transaction) {
          setLiveTxn(body.transaction);
          onTransactionUpdated?.(body.transaction);
        }
      } catch {
        // Ignore transient poll errors
      }
    };

    const interval = window.setInterval(() => void pollStatus(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [liveTxn?.txnRef, liveTxn?.status, onTransactionUpdated]);

  if (!liveTxn) return null;

  const badge = getStatusBadge(liveTxn.status);

  const copyValue = async (value: string, field: 'order' | 'ref' | 'upi') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // Clipboard ignored
    }
  };

  const handleManualPoll = async () => {
    setVerifyError(null);
    setVerifying(true);
    try {
      const res = await fetch(`/api/payments/upi/${encodeURIComponent(liveTxn.txnRef)}`, {
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        transaction?: UpiTransactionRecord;
      };
      if (!res.ok || !body.transaction) {
        throw new Error(body.error || 'Could not check payment status.');
      }
      setLiveTxn(body.transaction);
      onTransactionUpdated?.(body.transaction);
      if (body.transaction.status === 'pending') {
        setVerifyError('Waiting for Razorpay webhook confirmation.');
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Status check failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleVerifyGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError(null);
    if (!razorpayPaymentId.trim()) {
      setVerifyError('Enter the Razorpay payment ID returned after UPI authorization.');
      return;
    }
    setVerifying(true);
    try {
      const res = await fetch('/api/payments/upi/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          txnRef: liveTxn.txnRef,
          razorpayOrderId: liveTxn.orderId,
          razorpayPaymentId: razorpayPaymentId.trim(),
          ...(razorpaySignature.trim() ? { razorpaySignature: razorpaySignature.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        transaction?: UpiTransactionRecord;
      };
      if (body.transaction) {
        setLiveTxn(body.transaction);
        onTransactionUpdated?.(body.transaction);
      }
      if (!res.ok || !body.ok) {
        throw new Error(body.error || 'Razorpay could not verify this payment ID.');
      }
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleRegenerateQr = async () => {
    if (!onRegenerate) return;
    setRegenerating(true);
    setVerifyError(null);
    try {
      await onRegenerate();
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Could not regenerate QR session.');
    } finally {
      setRegenerating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upi-qr-modal-title"
      className="fixed inset-0 z-50 bg-[#0B1220]/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl shadow-xl overflow-hidden my-auto">
        <div className="px-6 py-4 bg-[#0B1220] text-white flex items-center justify-between gap-3">
          <div>
            <h2 id="upi-qr-modal-title" className="text-base font-bold">
              Scan &amp; Pay with UPI
            </h2>
            <p className="text-[11px] text-slate-300">
              {liveTxn.payeeName} · {liveTxn.payeeUpiId}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close UPI payment modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Amount & Live Status */}
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-[#64748B]">Exact payable amount</p>
              <p className="font-mono text-3xl font-extrabold text-[#0B1220] tabular-nums">
                ₹{formatUpiAmount(liveTxn.amountInr)}
              </p>
            </div>
            <div className="text-right space-y-1">
              <span
                data-testid="upi-status-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${badge.classes}`}
              >
                {badge.icon}
                <span>{badge.label}</span>
              </span>
              {liveTxn.status === 'pending' && (
                <p
                  data-testid="upi-countdown"
                  className="font-mono text-xs text-[#475569] tabular-nums"
                >
                  Expires in {formatCountdownMmSs(remainingSeconds)}
                </p>
              )}
            </div>
          </div>

          {/* QR Code Surface */}
          <div className="flex flex-col items-center justify-center p-5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
            <div
              className={`p-3 bg-white rounded-xl border border-[#CBD5E1] ${
                liveTxn.status === 'expired' ? 'opacity-40 grayscale' : ''
              }`}
            >
              <QRCodeSVG value={liveTxn.upiUri} size={188} level="M" />
            </div>
            <div className="text-center space-y-0.5">
              <p className="text-xs font-bold text-[#0B1220]">Scan using any supported UPI app</p>
              <p className="text-[11px] font-medium text-[#475569]">
                Google Pay · PhonePe · Paytm
              </p>
            </div>
            {liveTxn.status === 'pending' && (
              <button
                type="button"
                onClick={() => void copyValue(liveTxn.upiUri, 'upi')}
                className="min-h-[32px] px-3 rounded-lg border border-[#CBD5E1] bg-white text-[11px] font-semibold text-[#0B1220] hover:bg-[#F1F5F9] inline-flex items-center gap-1.5"
              >
                {copiedField === 'upi' ? (
                  <Check className="w-3.5 h-3.5 text-[#15803D]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedField === 'upi' ? 'UPI link copied' : 'Copy UPI payment URI'}</span>
              </button>
            )}
          </div>

          {/* Order ID & Reference Metadata */}
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Order ID</span>
              <button
                type="button"
                onClick={() => void copyValue(liveTxn.orderId, 'order')}
                className="font-mono font-semibold text-[#0B1220] inline-flex items-center gap-1.5 hover:text-[#1D4ED8]"
              >
                <span>{liveTxn.orderId}</span>
                {copiedField === 'order' ? (
                  <Check className="w-3 h-3 text-[#15803D]" />
                ) : (
                  <Copy className="w-3 h-3 text-[#64748B]" />
                )}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748B]">Txn Ref</span>
              <button
                type="button"
                onClick={() => void copyValue(liveTxn.txnRef, 'ref')}
                className="font-mono font-semibold text-[#0B1220] inline-flex items-center gap-1.5 hover:text-[#1D4ED8]"
              >
                <span>{liveTxn.txnRef}</span>
                {copiedField === 'ref' ? (
                  <Check className="w-3 h-3 text-[#15803D]" />
                ) : (
                  <Copy className="w-3 h-3 text-[#64748B]" />
                )}
              </button>
            </div>
            {liveTxn.gatewayPaymentId && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Gateway Payment ID</span>
                <span className="font-mono font-semibold text-[#15803D]">
                  {liveTxn.gatewayPaymentId}
                </span>
              </div>
            )}
          </div>

          {liveTxn.status === 'successful' && (
            <div className="p-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-medium text-[#15803D] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Payment verified by gateway. Access unlocked.</span>
            </div>
          )}

          {liveTxn.status === 'expired' && (
            <div className="space-y-2.5">
              <p className="text-xs text-[#B91C1C] font-medium">
                This QR session expired. Generate a fresh QR code to pay.
              </p>
              {onRegenerate && (
                <button
                  type="button"
                  disabled={regenerating}
                  onClick={() => void handleRegenerateQr()}
                  className="w-full min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                  <span>{regenerating ? 'Generating new QR…' : 'Generate new UPI QR'}</span>
                </button>
              )}
            </div>
          )}

          {verifyError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C]"
            >
              {verifyError}
            </div>
          )}

          {liveTxn.status === 'pending' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleManualPoll()}
                  className="flex-1 min-h-[40px] px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
                  <span>Check gateway status</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGatewayVerify((prev) => !prev)}
                  className="min-h-[40px] px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] inline-flex items-center gap-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Verify ID</span>
                  {showGatewayVerify ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showGatewayVerify && (
                <form
                  onSubmit={(e) => void handleVerifyGateway(e)}
                  className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
                >
                  <p className="text-[11px] text-[#475569]">
                    {razorpayConfigured
                      ? 'Confirm a settled Razorpay UPI payment using your Payment ID and signature:'
                      : 'Gateway verification requires a valid Razorpay Payment ID & server credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).'}
                  </p>
                  <input
                    type="text"
                    value={razorpayPaymentId}
                    onChange={(e) => setRazorpayPaymentId(e.target.value)}
                    placeholder="Razorpay Payment ID (e.g. pay_...)"
                    aria-label="Razorpay Payment ID"
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white font-mono text-xs text-[#0B1220]"
                  />
                  <input
                    type="text"
                    value={razorpaySignature}
                    onChange={(e) => setRazorpaySignature(e.target.value)}
                    placeholder="Razorpay HMAC Signature (optional if API key set)"
                    aria-label="Razorpay Signature"
                    className="w-full h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white font-mono text-xs text-[#0B1220]"
                  />
                  <button
                    type="submit"
                    disabled={verifying}
                    className="w-full min-h-[38px] px-4 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-60"
                  >
                    {verifying ? 'Verifying with Razorpay…' : 'Verify & confirm payment'}
                  </button>
                </form>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B]"
            >
              {liveTxn.status === 'successful' ? 'Done' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
