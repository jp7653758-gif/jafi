import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Download, ExternalLink, Mail, MessageCircle, QrCode, Share2, X } from 'lucide-react';
import type { TransferHistoryRecord } from '../types/jalpi';
import { formatBytes } from '../utils/transferLogic';
import {
  triggerDirectFileDownloads,
  type DirectDownloadTarget,
} from '../utils/fileDownload';
import {
  buildQrDownloadFilename,
  generateTransferQrDataUrl,
  resolveTransferShareUrl,
} from '../utils/qrShare';

interface ShareModalProps {
  transfer: TransferHistoryRecord | null;
  onClose: () => void;
  onOpenReceiveCode: (code: string) => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  transfer,
  onClose,
  onOpenReceiveCode,
}) => {
  const [copiedField, setCopiedField] = useState<'link' | 'code' | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [qrDownloading, setQrDownloading] = useState(false);
  const [qrSaved, setQrSaved] = useState(false);
  const [activeTab, setActiveTab] = useState<'link' | 'qr' | 'whatsapp' | 'email'>('link');

  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('Files Shared With You');
  const [sharingEmail, setSharingEmail] = useState(false);
  const [emailStatus, setEmailStatus] = useState<string | null>(null);

  const effectiveShareUrl = transfer ? resolveTransferShareUrl(transfer) : '';

  const defaultShareMessage = `Hello! I have shared some files with you (${transfer?.headline || 'Files'}, ${formatBytes(transfer?.totalBytes || 0)}).

Click the link below to download your files:

${effectiveShareUrl}

Thank you!`;

  const [shareMessage, setShareMessage] = useState(defaultShareMessage);

  useEffect(() => {
    if (transfer) {
      const resolvedUrl = resolveTransferShareUrl(transfer);
      setShareMessage(`Hello! I have shared some files with you (${transfer.headline}, ${formatBytes(transfer.totalBytes)}).

Click the link below to download your files:

${resolvedUrl}

Thank you!`);
      setQrSaved(false);
    }
  }, [transfer]);

  useEffect(() => {
    if (!transfer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [transfer, onClose]);

  if (!transfer) return null;

  const copyValue = async (text: string, field: 'link' | 'code') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.focus();
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const downloadQrCode = async () => {
    if (!effectiveShareUrl || qrDownloading) return;
    setQrDownloading(true);
    try {
      const pngDataUrl = await generateTransferQrDataUrl(effectiveShareUrl, 600);
      const downloadLink = document.createElement('a');
      downloadLink.download = buildQrDownloadFilename(transfer.code);
      downloadLink.href = pngDataUrl;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);
      setQrSaved(true);
      setTimeout(() => setQrSaved(false), 2000);
    } finally {
      setQrDownloading(false);
    }
  };

  const handleShareWhatsApp = async () => {
    try {
      await fetch('/api/share/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: transfer.code, shareLink: effectiveShareUrl }),
      });
    } catch {}

    const cleanPhone = whatsappPhone.replace(/[^0-9+]/g, '');
    const url = cleanPhone
      ? `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(shareMessage)}`
      : `https://wa.me/?text=${encodeURIComponent(shareMessage)}`;
    window.open(url, '_blank');
  };

  const handleShareEmail = async () => {
    if (!emailTo || !emailTo.includes('@')) {
      setEmailStatus('Please enter a valid receiver email address.');
      return;
    }
    setSharingEmail(true);
    setEmailStatus(null);
    try {
      const res = await fetch('/api/share/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: emailTo,
          subject: emailSubject,
          shareLink: effectiveShareUrl,
          code: transfer.code,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Email sharing failed');
      }
      setEmailStatus('Email sent successfully!');
      setTimeout(() => setEmailStatus(null), 3000);
    } catch (err) {
      setEmailStatus(err instanceof Error ? err.message : 'Email sending failed.');
    } finally {
      setSharingEmail(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-white border border-[#E2E8F0] rounded-t-3xl sm:rounded-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="share-modal-title" className="text-lg font-bold text-[#0B1220] truncate">
              {transfer.headline}
            </h2>
            <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
              {formatBytes(transfer.totalBytes)} · {transfer.mode === 'p2p' ? 'Direct P2P' : '7-Day Vault'} · {transfer.priceFormatted}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] hover:bg-[#F1F5F9]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Share Mode Tabs */}
        <div
          role="tablist"
          aria-label="Share delivery methods"
          className="flex items-center p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'link'}
            onClick={() => setActiveTab('link')}
            className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
              activeTab === 'link' ? 'bg-white text-[#0B1220] shadow-sm' : 'text-[#64748B] hover:text-[#0B1220]'
            }`}
          >
            <Share2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
            <span>Link</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'qr'}
            onClick={() => setActiveTab('qr')}
            className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
              activeTab === 'qr' ? 'bg-white text-[#0B1220] shadow-sm' : 'text-[#64748B] hover:text-[#0B1220]'
            }`}
          >
            <QrCode className="w-3.5 h-3.5 text-[#059669]" />
            <span>QR Code</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'whatsapp'}
            onClick={() => setActiveTab('whatsapp')}
            className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
              activeTab === 'whatsapp' ? 'bg-white text-[#0B1220] shadow-sm' : 'text-[#64748B] hover:text-[#0B1220]'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5 text-[#16A34A]" />
            <span>WhatsApp</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'email'}
            onClick={() => setActiveTab('email')}
            className={`flex-1 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
              activeTab === 'email' ? 'bg-white text-[#0B1220] shadow-sm' : 'text-[#64748B] hover:text-[#0B1220]'
            }`}
          >
            <Mail className="w-3.5 h-3.5 text-[#9333EA]" />
            <span>Email</span>
          </button>
        </div>

        {activeTab === 'link' && (
          <div className="space-y-4">
            <div className="flex flex-col items-center justify-center py-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-3">
              <div className="p-2.5 bg-white rounded-xl border border-[#E2E8F0]" data-testid="share-modal-link-qr">
                <QRCodeSVG
                  value={effectiveShareUrl}
                  size={150}
                  level="M"
                  bgColor="#FFFFFF"
                  fgColor="#0B1220"
                  includeMargin
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-[#64748B]">Transfer code</span>
                <span className="font-mono text-base font-semibold tracking-wider text-[#0B1220] tabular-nums">
                  {transfer.code}
                </span>
                <button
                  type="button"
                  onClick={() => void copyValue(transfer.code, 'code')}
                  aria-label="Copy transfer code"
                  className="min-h-[36px] px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#0B1220] hover:bg-[#F1F5F9] inline-flex items-center gap-1"
                >
                  {copiedField === 'code' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === 'code' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="share-link-input" className="block text-xs font-medium text-[#475569]">
                Shareable link
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="share-link-input"
                  type="text"
                  readOnly
                  value={effectiveShareUrl}
                  className="flex-1 min-w-0 h-11 px-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs text-[#0B1220]"
                />
                <button
                  type="button"
                  onClick={() => void copyValue(effectiveShareUrl, 'link')}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copiedField === 'link' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedField === 'link' ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'qr' && (
          <div className="space-y-4 text-center py-2">
            <div className="p-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-2xl flex flex-col items-center space-y-3">
              <div className="p-3 bg-white rounded-xl border border-[#E2E8F0] shadow-sm" data-testid="share-modal-qr-panel">
                <QRCodeSVG
                  value={effectiveShareUrl}
                  size={192}
                  level="H"
                  bgColor="#FFFFFF"
                  fgColor="#0B1220"
                  includeMargin
                />
              </div>
              <div className="space-y-1">
                <p className="font-mono text-xs font-semibold text-[#0B1220] tracking-wider">
                  Code: {transfer.code}
                </p>
                <p className="text-xs text-[#475569] max-w-xs leading-relaxed">
                  Scan with any smartphone camera to open and download files instantly on another device.
                </p>
              </div>
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={qrDownloading}
                  onClick={() => void downloadQrCode()}
                  data-testid="share-modal-download-qr"
                  className="min-h-[40px] px-4 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {qrSaved ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Download className="w-3.5 h-3.5" />}
                  <span>{qrSaved ? 'Saved PNG' : qrDownloading ? 'Generating PNG…' : 'Download QR Image'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void copyValue(effectiveShareUrl, 'link')}
                  className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-1.5"
                >
                  {copiedField === 'link' ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === 'link' ? 'Link Copied' : 'Copy URL'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'whatsapp' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="whatsapp-phone" className="block text-xs font-medium text-[#475569]">
                Receiver phone number (with country code, e.g. +1...)
              </label>
              <input
                id="whatsapp-phone"
                type="text"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                placeholder="e.g. +1234567890"
                className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] text-xs text-[#0B1220]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="whatsapp-message" className="block text-xs font-medium text-[#475569]">
                WhatsApp Message
              </label>
              <textarea
                id="whatsapp-message"
                rows={5}
                value={shareMessage}
                onChange={(e) => setShareMessage(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs text-[#0B1220] focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>

            <button
              type="button"
              onClick={handleShareWhatsApp}
              className="w-full min-h-[46px] rounded-xl bg-[#16A34A] text-white text-sm font-semibold hover:bg-[#15803D] transition-colors inline-flex items-center justify-center gap-2"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Share via WhatsApp (Opens WhatsApp)</span>
            </button>
          </div>
        )}

        {activeTab === 'email' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="email-to" className="block text-xs font-medium text-[#475569]">
                Receiver email address
              </label>
              <input
                id="email-to"
                type="email"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="receiver@example.com"
                className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] text-xs text-[#0B1220]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="email-subject" className="block text-xs font-medium text-[#475569]">
                Email Subject
              </label>
              <input
                id="email-subject"
                type="text"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] text-xs text-[#0B1220]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="email-body" className="block text-xs font-medium text-[#475569]">
                Email Message Body
              </label>
              <textarea
                id="email-body"
                rows={4}
                value={shareMessage}
                onChange={(e) => setShareMessage(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs text-[#0B1220] focus:outline-none focus:ring-2 focus:ring-[#9333EA]"
              />
            </div>

            {emailStatus && (
              <p className={`text-xs font-semibold ${emailStatus.includes('success') ? 'text-[#15803D]' : 'text-[#B91C1C]'}`}>
                {emailStatus}
              </p>
            )}

            <button
              type="button"
              disabled={sharingEmail}
              onClick={handleShareEmail}
              className="w-full min-h-[46px] rounded-xl bg-[#9333EA] text-white text-sm font-semibold hover:bg-[#7E22CE] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
            >
              <Mail className="w-4 h-4" />
              <span>{sharingEmail ? 'Sending Email…' : 'Send Email Automatically'}</span>
            </button>
          </div>
        )}

        <div className="flex items-center gap-3 pt-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenReceiveCode(transfer.code);
            }}
            className="flex-1 min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Open receiver view</span>
          </button>
          {transfer.mode === 'server' && transfer.paymentStatus === 'paid' && (
            <button
              type="button"
              disabled={downloading}
              onClick={async () => {
                setDownloading(true);
                try {
                  const res = await fetch('/api/transfers/download-manifest', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ codes: [transfer.code] }),
                  });
                  if (res.ok) {
                    const data = (await res.json()) as { files?: DirectDownloadTarget[] };
                    if (data.files && data.files.length > 0) {
                      await triggerDirectFileDownloads(data.files);
                      return;
                    }
                  }
                  await triggerDirectFileDownloads([
                    {
                      code: transfer.code,
                      index: 0,
                      name: transfer.headline || 'file',
                      url: `/api/transfers/${encodeURIComponent(transfer.code)}/download?index=0`,
                    },
                  ]);
                } finally {
                  setDownloading(false);
                }
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>{downloading ? 'Downloading…' : 'Download'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
