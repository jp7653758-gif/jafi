import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderDown,
  Lock,
  Radio,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  PaymentMethodType,
  SecurityRejectionCategory,
  ServerTransferMetadata,
  UpiTransactionRecord,
} from '../types/jalpi';
import { ActivityLogger } from '../utils/activityLogger';
import {
  formatAdminLogTimestamp,
  formatBytes,
  getGatewayLabel,
  getPaymentMethodLabel,
} from '../utils/transferLogic';
import { triggerDirectFileDownloads } from '../utils/fileDownload';
import { requestNotificationPermission, showBrowserNotification } from '../utils/browserNotifications';
import { startP2PReceiverSession, type P2PProgress } from '../lib/webrtcP2P';
import { UpiQrModal } from './UpiQrModal';

interface ReceiveWorkspaceProps {
  initialCode?: string;
  authToken?: string;
  onTransferSettled?: (code: string) => void;
  onTransferDownloaded?: (code: string) => void;
}

export const ReceiveWorkspace: React.FC<ReceiveWorkspaceProps> = ({
  initialCode = '',
  authToken,
  onTransferSettled,
  onTransferDownloaded,
}) => {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedFile, setBlockedFile] = useState<{ filename: string; reason: string } | null>(null);
  const [transfer, setTransfer] = useState<ServerTransferMetadata | null>(null);
  const [selectedPayMethod, setSelectedPayMethod] = useState<PaymentMethodType>('upi');
  const [settling, setSettling] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [p2pProgress, setP2PProgress] = useState<P2PProgress | null>(null);
  const [upiModalTxn, setUpiModalTxn] = useState<UpiTransactionRecord | null>(null);
  const [upiRazorpayConfigured, setUpiRazorpayConfigured] = useState(false);
  const p2pStopRef = useRef<(() => void) | null>(null);

  const lookupCode = useCallback(async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) {
      setError('Enter an 8-character transfer code.');
      return;
    }
    setLoading(true);
    setError(null);
    setBlockedFile(null);
    setTransfer(null);
    if (p2pStopRef.current) {
      p2pStopRef.current();
      p2pStopRef.current = null;
    }

    try {
      const res = await fetch(`/api/transfers/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Transfer code not found or expired.');
      }
      const data = (await res.json()) as ServerTransferMetadata;
      setTransfer(data);
      setSelectedPayMethod(data.currency === 'INR' ? 'upi' : 'card');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to locate transfer.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode) {
      setCodeInput(initialCode);
      void lookupCode(initialCode);
    }
  }, [initialCode, lookupCode]);

  useEffect(() => {
    requestNotificationPermission();
  }, []);

  useEffect(() => {
    return () => {
      if (p2pStopRef.current) {
        p2pStopRef.current();
      }
    };
  }, []);

  const openReceiveUpiQr = async (code: string) => {
    const upiRes = await fetch('/api/payments/upi/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ purpose: 'receive_unlock', targetId: code }),
    });
    const upiBody = (await upiRes.json().catch(() => ({}))) as {
      error?: string;
      transaction?: UpiTransactionRecord;
      razorpayConfigured?: boolean;
    };
    if (!upiRes.ok || !upiBody.transaction) {
     ;
    }
    setUpiRazorpayConfigured(Boolean(upiBody.razorpayConfigured));
    setUpiModalTxn(upiBody.transaction || null);
  };

  const handleReceiverPay = async () => {
    if (!transfer) return;
    setSettling(true);
    setError(null);
    try {
      if (selectedPayMethod === 'upi' && transfer.currency === 'INR') {
        await openReceiveUpiQr(transfer.code);
        return;
      }

      const res = await fetch(`/api/transfers/${encodeURIComponent(transfer.code)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: selectedPayMethod }),
      });
      if (!res.ok) {
        throw new Error('Could not complete payment.');
      }
      const updated = (await res.json()) as ServerTransferMetadata;
      setTransfer(updated);
      onTransferSettled?.(updated.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      setSettling(false);
    }
  };

  const handleConnectP2P = () => {
    if (!transfer) return;
    setBlockedFile(null);
    if (p2pStopRef.current) p2pStopRef.current();
    p2pStopRef.current = startP2PReceiverSession(
      transfer.code,
      (progress) => setP2PProgress(progress),
      (blob, fileName) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        // Direct P2P links expire after delivery as well as 24h TTL
        void fetch(`/api/transfers/${encodeURIComponent(transfer.code)}/p2p-complete`, {
          method: 'POST',
        }).catch(() => undefined);
        onTransferDownloaded?.(transfer.code);
      },
      (filename, reason, category) => {
        setBlockedFile({ filename, reason });
        void ActivityLogger.recordSecurityRejection(
          {
            userId: 'receiver',
            actorLabel: 'P2P Receiver',
            filename,
            fileSize: transfer.totalBytes,
            declaredType: 'application/octet-stream',
            mode: 'p2p',
            category: category as SecurityRejectionCategory,
            reason,
          },
          { token: authToken }
        );
      }
    );
  };

  const handleDownloadAllDirect = async () => {
    if (!transfer || transfer.files.length === 0) return;
    setDownloadingAll(true);
    try {
      await triggerDirectFileDownloads(
        transfer.files.map((f) => ({
          code: transfer.code,
          index: f.index,
          name: f.name,
          url: `/api/transfers/${encodeURIComponent(transfer.code)}/download?index=${f.index}`,
        }))
      );
      onTransferDownloaded?.(transfer.code);
      showBrowserNotification('Download Complete!', {
        body: `Files for transfer ${transfer.code} have finished downloading.`,
      });
    } finally {
      setDownloadingAll(false);
    }
  };

  const isUnlocked =
    transfer &&
    transfer.paymentStatus !== 'pending_receiver' &&
    transfer.paymentStatus !== 'pending_upi';

  return (
    <section aria-labelledby="receive-heading" className="max-w-3xl mx-auto space-y-6">
      <div className="space-y-2">
        <h1 id="receive-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
          Receive original-quality files
        </h1>
        <p className="text-sm text-[#475569]">
          Enter the transfer code shared by your sender to download unmodified files from the server
          vault or pair via security-scanned Direct P2P.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void lookupCode(codeInput);
        }}
        className="bg-white border border-[#E2E8F0] rounded-2xl p-5 flex flex-col sm:flex-row gap-3"
      >
        <div className="flex-1">
          <label htmlFor="receive-code-input" className="sr-only">
            Transfer code
          </label>
          <input
            id="receive-code-input"
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
            placeholder="Enter transfer code (e.g. JLP8X2K9)"
            className="w-full h-12 px-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-sm tracking-wider text-[#0B1220] uppercase focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="min-h-[48px] px-6 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <Search className="w-4 h-4" />
          <span>{loading ? 'Looking up…' : 'Find transfer'}</span>
        </button>
      </form>

      {blockedFile && (
        <div
          role="alert"
          className="p-4 rounded-2xl border-2 border-[#EF4444] bg-[#FEF2F2] flex items-start gap-3"
        >
          <ShieldAlert className="w-6 h-6 text-[#DC2626] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-extrabold text-[#991B1B]">
                File blocked – Security check failed
              </p>
              <span className="px-2 py-0.5 rounded-md bg-[#DC2626] text-white text-[11px] font-bold uppercase">
                Transfer blocked
              </span>
            </div>
            <p className="font-mono text-xs font-bold text-[#7F1D1D]">{blockedFile.filename}</p>
            <p className="text-xs text-[#991B1B]">{blockedFile.reason}</p>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {transfer && (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-[#E2E8F0]">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-mono text-[#64748B] tabular-nums">
                Code {transfer.code} · {transfer.mode === 'p2p' ? 'Direct P2P' : 'Server Upload'} ·{' '}
                {formatBytes(transfer.totalBytes)}
              </p>
              <h2 className="text-xl font-bold text-[#0B1220] break-words">{transfer.headline}</h2>
              <p className="text-xs text-[#475569]">
                Destination: {transfer.destination} · Uploaded{' '}
                {formatAdminLogTimestamp(transfer.createdAt)} · Expires{' '}
                {formatAdminLogTimestamp(transfer.expiresAt)}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0 space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
                <CheckCircle2 className="w-4 h-4" />
                <span>Free &amp; unlocked</span>
              </span>
              <p className="text-[11px] text-[#15803D] inline-flex items-center gap-1 sm:justify-end w-full">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Original quality · zero compression</span>
              </p>
            </div>
          </div>

           {transfer.mode === 'server' ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-[#0B1220]">
                    Transfer Package ({transfer.files.length} {transfer.files.length === 1 ? 'file' : 'files'})
                  </h3>
                  <p className="text-xs text-[#475569]">
                    Click below to download original-quality files. Single files download directly; multiple files are packaged into a ZIP archive automatically.
                  </p>
                </div>
                {transfer.files.length > 0 && (
                  <button
                    type="button"
                    disabled={downloadingAll}
                    onClick={() => void handleDownloadAllDirect()}
                    className="min-h-[46px] px-6 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 shadow-sm"
                  >
                    <FolderDown className="w-5 h-5" />
                    <span>{downloadingAll ? 'Preparing Download…' : transfer.files.length === 1 ? 'Download File' : 'Download All Files'}</span>
                  </button>
                )}
              </div>
              <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl overflow-hidden">
                {transfer.files.map((f) => (
                  <li
                    key={f.index}
                    className="flex items-center justify-between gap-4 px-4 py-3 bg-white"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#0B1220] truncate">{f.name}</p>
                      <p className="text-xs font-mono text-[#64748B] tabular-nums">
                        {formatBytes(f.size)}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#15803D] bg-[#F0FDF4] px-2.5 py-1 rounded-lg border border-[#BBF7D0]">
                      Ready
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-4">
              {p2pProgress && (
                <div
                  className={`p-4 rounded-xl border space-y-2 ${
                    p2pProgress.phase === 'error'
                      ? 'bg-[#FEF2F2] border-[#FECACA]'
                      : 'bg-[#EFF6FF] border-[#BFDBFE]'
                  }`}
                >
                  <p
                    className={`text-xs font-semibold ${
                      p2pProgress.phase === 'error' ? 'text-[#B91C1C]' : 'text-[#1D4ED8]'
                    }`}
                  >
                    {p2pProgress.message}
                  </p>
                  {p2pProgress.totalBytes > 0 && (
                    <p className="font-mono text-xs text-[#475569] tabular-nums">
                      {formatBytes(p2pProgress.bytesTransferred)} /{' '}
                      {formatBytes(p2pProgress.totalBytes)}
                    </p>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={handleConnectP2P}
                className="w-full min-h-[48px] px-5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] inline-flex items-center justify-center gap-2"
              >
                <Radio className="w-4 h-4" />
                <span>Connect to sender &amp; receive directly</span>
              </button>
            </div>
          )}
        </div>
      )}
      <UpiQrModal
        transaction={upiModalTxn}
        razorpayConfigured={upiRazorpayConfigured}
        onClose={() => setUpiModalTxn(null)}
        onPaid={() => {
          if (transfer) {
            void lookupCode(transfer.code);
            onTransferSettled?.(transfer.code);
          }
        }}
        onRegenerate={transfer ? () => openReceiveUpiQr(transfer.code) : undefined}
      />
    </section>
  );
};
