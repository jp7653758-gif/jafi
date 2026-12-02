import React, { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  HardDrive,
  LifeBuoy,
  Lock,
  QrCode,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { WorkspaceErrorType } from '../types/jalpi';

export const DocumentationPanel: React.FC = () => {
  const sections = [
    {
      icon: Radio,
      title: 'Direct P2P Transfers (Up to 20 TB)',
      body: 'Browser-to-browser encrypted WebRTC streaming when sender and receiver stay online simultaneously. Files stream straight to disk with zero server storage and expire automatically after 24 hours.',
    },
    {
      icon: HardDrive,
      title: '7-Day Scanned Server Vault (Up to 50 GB)',
      body: 'Upload up to 2,000 files at full original quality. Recipients can download individual files or a multi-file ZIP archive anytime within 7 days.',
    },
    {
      icon: ShieldCheck,
      title: 'Strict Malware & Magic-Byte Inspection',
      body: 'Every queued file is verified by extension, MIME type, magic-byte file signature, ZIP inner entry inspection, Office macro detection, and server antivirus scanning before transfer.',
    },
    {
      icon: QrCode,
      title: 'Per-GB Billing & UPI QR Checkout',
      body: 'Transfers round up to the nearest gigabyte (minimum 1 GB). Pay instantly via Razorpay UPI QR / Card / NetBanking (INR) or Stripe (USD), let the receiver pay before download, or consolidate onto a monthly invoice with a 10-day window.',
    },
    {
      icon: Lock,
      title: '2FA (TOTP) & 30-Day Authorized Devices',
      body: 'Enable Google Authenticator / Authy TOTP protection inside Settings. Checking "Authorize This Device" during login keeps the current browser signed in securely via an HttpOnly session cookie for 30 days.',
    },
  ];

  return (
    <section aria-labelledby="docs-heading" className="space-y-6">
      <div className="space-y-1">
        <h1 id="docs-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
          Documentation
        </h1>
        <p className="text-sm text-[#475569]">
          Reference guide for File Share delivery modes, file security checks, and 2FA.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {sections.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-2.5"
            >
              <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
                <Icon className="w-4 h-4 text-[#1D4ED8]" />
                <h2>{item.title}</h2>
              </div>
              <p className="text-sm text-[#475569] leading-relaxed">{item.body}</p>
            </div>
          );
        })}

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-2.5">
          <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
            <BookOpen className="w-4 h-4 text-[#1D4ED8]" />
            <h2>Calculator Expressions &amp; Shortcuts</h2>
          </div>
          <p className="text-sm text-[#475569] leading-relaxed">
            In Send Files and Billing &amp; Usage, you can type multi-operation arithmetic such as{' '}
            <code className="px-1.5 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-xs">
              12 + 8 * 2 - 4 / 2
            </code>{' '}
            directly into the GB calculator. Recent calculations and your running total remain cached
            locally across refreshes.
          </p>
        </div>
      </div>
    </section>
  );
};

interface SupportPanelProps {
  authToken?: string;
}

export const SupportPanel: React.FC<SupportPanelProps> = ({ authToken }) => {
  const [errorType, setErrorType] = useState<WorkspaceErrorType>('upload_error');
  const [description, setDescription] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setErrorMsg(null);
    if (!description.trim()) {
      setErrorMsg('Provide a short summary of the issue.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/errors/report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          errorType,
          description: description.trim(),
          details: details.trim() || description.trim(),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        errorRecord?: { id?: string };
      };
      if (!res.ok) {
        throw new Error(body.error || 'Could not submit support ticket.');
      }
      setDescription('');
      setDetails('');
      setFeedback(
        `Support issue logged (${body.errorRecord?.id || 'recorded'}). Workspace administrators have been notified.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send support report.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="support-heading" className="space-y-6">
      <div className="space-y-1">
        <h1 id="support-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
          Support
        </h1>
        <p className="text-sm text-[#475569]">
          Report a transfer, billing, or download issue directly to our operational error monitor.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2 text-base font-bold text-[#0B1220]">
          <LifeBuoy className="w-4 h-4 text-[#1D4ED8]" />
          <h2>Submit a Support &amp; Diagnostics Report</h2>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="support-category" className="block text-xs font-semibold text-[#0B1220]">
            Issue category
          </label>
          <select
            id="support-category"
            value={errorType}
            onChange={(e) => setErrorType(e.target.value as WorkspaceErrorType)}
            className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220]"
          >
            <option value="upload_error">Upload / File Transfer Issue</option>
            <option value="download_error">Download / Receive Code Issue</option>
            <option value="payment_failure">UPI QR / Billing / Invoice Issue</option>
            <option value="security_rejection">File Security False-Positive Inquiry</option>
            <option value="server_error">Other Technical Issue</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="support-summary" className="block text-xs font-semibold text-[#0B1220]">
            Summary
          </label>
          <input
            id="support-summary"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief description (e.g. Need help with transfer code X8K9P2)"
            className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="support-details" className="block text-xs font-semibold text-[#0B1220]">
            Details (optional)
          </label>
          <textarea
            id="support-details"
            rows={4}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Include transfer code, payment reference, or steps to reproduce…"
            className="w-full p-3.5 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
          />
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
          >
            {errorMsg}
          </div>
        )}
        {feedback && (
          <div className="p-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-medium text-[#15803D] inline-flex items-center gap-1.5 w-full">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="min-h-[44px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-60 transition-colors"
        >
          {busy ? 'Sending report…' : 'Send support report'}
        </button>
      </form>
    </section>
  );
};
