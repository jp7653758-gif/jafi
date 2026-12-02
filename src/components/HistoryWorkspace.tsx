import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FolderDown, QrCode, Search, Send, Trash2 } from 'lucide-react';
import type { TransferHistoryRecord, TransferStatus, UserProfile } from '../types/jalpi';
import {
  formatAdminLogTimestamp,
  formatBytes,
  getGatewayLabel,
  getPaymentMethodLabel,
} from '../utils/transferLogic';
import {
  triggerDirectFileDownloads,
  type DirectDownloadTarget,
} from '../utils/fileDownload';

interface HistoryWorkspaceProps {
  transfers: TransferHistoryRecord[];
  userProfile: UserProfile | null;
  onShareTransfer: (transfer: TransferHistoryRecord) => void;
  onUpdateStatus: (code: string, status: TransferStatus) => Promise<void>;
  onDeleteTransfer: (code: string) => Promise<void>;
  onDeleteTransfers?: (codes: string[]) => Promise<void>;
  onTransfersDelivered?: (codes: string[]) => Promise<void> | void;
  onStartNewSend: () => void;
  onOpenAccount: () => void;
}

export const HistoryWorkspace: React.FC<HistoryWorkspaceProps> = ({
  transfers,
  userProfile,
  onShareTransfer,
  onUpdateStatus,
  onDeleteTransfer,
  onDeleteTransfers,
  onTransfersDelivered,
  onStartNewSend,
  onOpenAccount,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'streaming' | 'delivered'>(
    'all'
  );
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [isDeletingSelected, setIsDeletingSelected] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transfers.filter((item) => {
      if (item.status === 'deleted') return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.headline.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.destination.toLowerCase().includes(q)
      );
    });
  }, [transfers, searchQuery, statusFilter]);

  const activeCodeSet = useMemo(
    () => new Set(transfers.filter((t) => t.status !== 'deleted').map((t) => t.code)),
    [transfers]
  );

  const effectiveSelected = useMemo(
    () => selectedCodes.filter((c) => activeCodeSet.has(c)),
    [selectedCodes, activeCodeSet]
  );

  const selectedSet = useMemo(() => new Set(effectiveSelected), [effectiveSelected]);

  const selectedRecords = useMemo(
    () => transfers.filter((item) => selectedSet.has(item.code) && item.status !== 'deleted'),
    [transfers, selectedSet]
  );

  const selectedDownloadableCodes = useMemo(
    () =>
      selectedRecords
        .filter((item) => item.mode === 'server' && item.paymentStatus !== 'pending_receiver')
        .map((item) => item.code),
    [selectedRecords]
  );

  const selectedBytes = useMemo(
    () => selectedRecords.reduce((sum, item) => sum + Number(item.totalBytes || 0), 0),
    [selectedRecords]
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((item) => selectedSet.has(item.code));
  const someFilteredSelected =
    filtered.some((item) => selectedSet.has(item.code)) && !allFilteredSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleRowSelection = (code: string) => {
    setActionError(null);
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code]
    );
  };

  const toggleSelectAllFiltered = () => {
    setActionError(null);
    if (allFilteredSelected) {
      const visibleCodes = new Set(filtered.map((item) => item.code));
      setSelectedCodes((prev) => prev.filter((code) => !visibleCodes.has(code)));
    } else {
      const merged = new Set(effectiveSelected);
      for (const item of filtered) {
        merged.add(item.code);
      }
      setSelectedCodes(Array.from(merged));
    }
  };

  const handleDownloadAllSelected = async () => {
    setActionError(null);
    if (effectiveSelected.length === 0) {
      setActionError('Select one or more vault transfer records to download.');
      return;
    }
    if (selectedDownloadableCodes.length === 0) {
      setActionError(
        'Selected transfers are either live P2P rooms or awaiting receiver payment. Select settled Server Upload transfers.'
      );
      return;
    }

    setIsDownloadingAll(true);
    try {
      const res = await fetch('/api/transfers/download-manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes: selectedDownloadableCodes }),
      });

      const contentType = res.headers.get('content-type') || '';
      const payload = contentType.includes('application/json')
        ? ((await res.json().catch(() => ({}))) as {
            error?: string;
            includedCodes?: string[];
            files?: DirectDownloadTarget[];
          })
        : {};

      if (!res.ok) {
        throw new Error(
          payload.error || `Could not download selected files (HTTP ${res.status}).`
        );
      }

      const files = Array.isArray(payload.files) ? payload.files : [];
      if (files.length === 0) {
        throw new Error('No paid vault files were found for the selected transfers.');
      }

      await triggerDirectFileDownloads(files);

      const deliveredCodes =
        Array.isArray(payload.includedCodes) && payload.includedCodes.length > 0
          ? payload.includedCodes
          : selectedDownloadableCodes;
      await onTransfersDelivered?.(deliveredCodes);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'File download failed.');
    } finally {
      setIsDownloadingAll(false);
    }
  };

  const handleDeleteSelected = async () => {
    setActionError(null);
    if (effectiveSelected.length === 0) {
      setActionError('Select one or more transfers to delete.');
      return;
    }

    setIsDeletingSelected(true);
    try {
      if (onDeleteTransfers) {
        await onDeleteTransfers(effectiveSelected);
      } else {
        for (const code of effectiveSelected) {
          await onDeleteTransfer(code);
        }
      }
      setSelectedCodes([]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete selected transfers.');
    } finally {
      setIsDeletingSelected(false);
    }
  };

  return (
    <section aria-labelledby="history-heading" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 id="history-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
            Sent Files
          </h1>
          <p className="text-sm text-[#475569]">
            {userProfile
              ? 'All previously sent Direct P2P & Server Upload transfers, expiry windows, and payment statuses.'
              : 'Showing transfers created in this browser session. Sign in to sync across devices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={isDownloadingAll || isDeletingSelected || effectiveSelected.length === 0}
            onClick={() => void handleDownloadAllSelected()}
            className="min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] disabled:opacity-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <FolderDown className="w-4 h-4" />
            <span>
              {isDownloadingAll
                ? 'Downloading…'
                : effectiveSelected.length > 0
                ? `Download All (${effectiveSelected.length})`
                : 'Download All'}
            </span>
          </button>

          <button
            type="button"
            disabled={isDeletingSelected || isDownloadingAll || effectiveSelected.length === 0}
            onClick={() => void handleDeleteSelected()}
            className="min-h-[40px] px-4 rounded-xl border border-[#FECACA] bg-white text-[#B91C1C] text-xs font-semibold hover:bg-[#FEF2F2] disabled:opacity-50 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>
              {isDeletingSelected
                ? 'Deleting…'
                : effectiveSelected.length > 0
                ? `Delete Selected (${effectiveSelected.length})`
                : 'Delete Selected'}
            </span>
          </button>

          {!userProfile && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              Sign in to sync
            </button>
          )}
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by file, code, or destination"
            aria-label="Search sent files"
            className="w-full h-11 pl-10 pr-4 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {effectiveSelected.length > 0 && (
            <div className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1D4ED8]">
              <span className="font-semibold tabular-nums">
                {effectiveSelected.length} selected · {formatBytes(selectedBytes)}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedCodes([]);
                  setActionError(null);
                }}
                className="font-semibold underline hover:no-underline"
              >
                Clear
              </button>
            </div>
          )}

          <div
            role="group"
            aria-label="Filter by transfer status"
            className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E2E8F0] overflow-x-auto"
          >
            {(['all', 'ready', 'streaming', 'delivered'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab
                    ? 'bg-[#0B1220] text-white'
                    : 'text-[#475569] hover:text-[#0B1220]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
        >
          {actionError}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center space-y-4">
          <p className="text-base font-semibold text-[#0B1220]">No transfers match this view</p>
          <p className="text-sm text-[#64748B] max-w-md mx-auto">
            Upload a file to the 7-day vault or open a direct P2P stream to generate a shareable
            code.
          </p>
          <button
            type="button"
            onClick={onStartNewSend}
            className="min-h-[44px] px-5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] inline-flex items-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>Send your first file</span>
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                  <th className="py-3.5 px-4 w-10">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Select all visible transfers"
                      className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                  </th>
                  <th className="py-3.5 px-4">Transfer</th>
                  <th className="py-3.5 px-4">Code</th>
                  <th className="py-3.5 px-4 text-right">Size</th>
                  <th className="py-3.5 px-4">Uploaded</th>
                  <th className="py-3.5 px-4">Expires</th>
                  <th className="py-3.5 px-4">Payment</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filtered.map((item) => {
                  const isSelected = selectedSet.has(item.code);
                  const paymentLabel =
                    item.paymentStatus === 'pending_receiver'
                      ? 'Pending receiver'
                      : item.paymentStatus === 'monthly_billed'
                      ? 'Monthly invoice'
                      : 'Paid';
                  return (
                    <tr
                      key={item.code}
                      className={`transition-colors ${
                        isSelected ? 'bg-[#EFF6FF]/50' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleRowSelection(item.code)}
                          aria-label={`Select transfer ${item.code}`}
                          className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                        />
                      </td>
                      <td className="py-3.5 px-4 max-w-[240px]">
                        <p className="font-semibold text-[#0B1220] truncate">{item.headline}</p>
                        <p className="text-xs text-[#64748B] truncate">
                          {item.mode === 'p2p' ? 'Direct P2P' : 'Server Upload'} · {item.destination}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#0B1220] tabular-nums whitespace-nowrap">
                        {item.code}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs text-[#475569] tabular-nums whitespace-nowrap">
                        {formatBytes(item.totalBytes)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                        {formatAdminLogTimestamp(item.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                        {item.expiresAt
                          ? formatAdminLogTimestamp(item.expiresAt)
                          : item.mode === 'p2p'
                          ? '24h / delivery'
                          : '7 days'}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#0B1220]">
                          {item.priceFormatted}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            item.paymentStatus === 'pending_receiver'
                              ? 'text-[#B45309]'
                              : item.paymentStatus === 'monthly_billed'
                              ? 'text-[#1D4ED8]'
                              : 'text-[#15803D]'
                          }`}
                        >
                          {paymentLabel} · {getGatewayLabel(item.paymentGateway)} (
                          {getPaymentMethodLabel(item.paymentMethod)})
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            item.status === 'delivered'
                              ? 'text-[#15803D]'
                              : item.status === 'streaming'
                              ? 'text-[#1D4ED8]'
                              : 'text-[#0B1220]'
                          }
                        >
                          {item.status === 'ready'
                            ? 'Ready in vault'
                            : item.status === 'streaming'
                            ? 'Live P2P room'
                            : item.status === 'delivered'
                            ? 'Delivered'
                            : item.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onShareTransfer(item)}
                            aria-label={`Share ${item.headline}`}
                            className="min-h-[36px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-medium text-[#0B1220] hover:bg-white inline-flex items-center gap-1"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>Share</span>
                          </button>
                          {item.status !== 'delivered' && (
                            <button
                              type="button"
                              onClick={() => void onUpdateStatus(item.code, 'delivered')}
                              aria-label={`Mark ${item.headline} delivered`}
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#CBD5E1] text-[#15803D] hover:bg-[#F0FDF4]"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteTransfer(item.code)}
                            aria-label={`Delete ${item.headline}`}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-[#CBD5E1] text-[#B91C1C] hover:bg-[#FEF2F2]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
