import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  HardDrive,
  Lock,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { PlatformBillingConfig, UserProfile } from '../types/jalpi';
import { CURRENCY_RATES } from '../utils/transferLogic';

interface PublicHomePageProps {
  userProfile: UserProfile | null;
  billingConfig?: PlatformBillingConfig | null;
  onOpenLogin: () => void;
  onOpenDashboard: () => void;
  onOpenReceiveCode: (code: string) => void;
  onLogout?: () => void;
}

export const PublicHomePage: React.FC<PublicHomePageProps> = ({
  userProfile,
  billingConfig,
  onOpenLogin,
  onOpenDashboard,
  onOpenReceiveCode,
  onLogout,
}) => {
  const [receiveCode, setReceiveCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);

  const p2pInr = billingConfig?.p2pInrPerGb ?? CURRENCY_RATES.INR.p2pPerGb;
  const vaultInr = billingConfig?.vaultInrPerGb ?? CURRENCY_RATES.INR.vaultPerGb;
  const p2pUsd = billingConfig?.p2pUsdPerGb ?? CURRENCY_RATES.USD.p2pPerGb;
  const vaultUsd = billingConfig?.vaultUsdPerGb ?? CURRENCY_RATES.USD.vaultPerGb;

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = receiveCode.trim().toUpperCase();
    if (!cleaned || cleaned.length < 4) {
      setCodeError('Enter your 6 to 8-character transfer code.');
      return;
    }
    setCodeError(null);
    onOpenReceiveCode(cleaned);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] text-[#0B1220]">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-[#F4F6FA]/90 backdrop-blur-md border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0B1220] text-white flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" />
            </div>
            <span className="font-display text-lg font-extrabold tracking-tight text-[#0B1220] truncate">
              File Share
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {userProfile ? (
              <>
                <button
                  type="button"
                  onClick={onOpenDashboard}
                  className="min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap"
                >
                  Open Dashboard
                </button>
                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-xs sm:text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
                  >
                    Log Out
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                data-testid="home-login-btn"
                className="min-h-[40px] px-5 rounded-xl bg-[#0B1220] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E293B] transition-colors whitespace-nowrap"
              >
                Login
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16 space-y-14">
        {/* Hero */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-[#E2E8F0] text-xs font-semibold text-[#1D4ED8]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Original-quality P2P &amp; 7-Day Scanned Vault</span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[#0B1220] leading-[1.12]">
              Send massive files cleanly across devices.
            </h1>

            <p className="text-base sm:text-lg text-[#475569] leading-relaxed max-w-2xl">
              Stream up to 20 TB directly between browsers over WebRTC P2P, or upload up to 50 GB
              into a 7-day antivirus-scanned secure vault.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={userProfile ? onOpenDashboard : onOpenLogin}
                className="min-h-[48px] px-6 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors inline-flex items-center gap-2"
              >
                <span>{userProfile ? 'Go to Dashboard' : 'Login & Start Sending'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <a
                href="#pricing-modes"
                className="min-h-[48px] px-5 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] transition-colors inline-flex items-center"
              >
                View Per-GB Rates
              </a>
            </div>
          </div>

          {/* Receive by Transfer Code Card */}
          <div className="lg:col-span-5">
            <form
              onSubmit={handleLookupSubmit}
              className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-7 space-y-4 shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#0B1220]">Receive Files by Code</h2>
                  <p className="text-xs text-[#64748B]">
                    Open a shared link or enter an 8-character transfer code.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="home-receive-code" className="block text-xs font-semibold text-[#0B1220]">
                  Transfer Code
                </label>
                <div className="flex gap-2">
                  <input
                    id="home-receive-code"
                    type="text"
                    value={receiveCode}
                    onChange={(e) => setReceiveCode(e.target.value.toUpperCase())}
                    placeholder="e.g. X8K9P2M4"
                    className="flex-1 h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-sm uppercase text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] px-5 rounded-xl bg-[#0B1220] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E293B] transition-colors whitespace-nowrap"
                  >
                    Open
                  </button>
                </div>
                {codeError && <p className="text-xs font-medium text-[#B91C1C]">{codeError}</p>}
              </div>

              <div className="pt-2 border-t border-[#E2E8F0] grid grid-cols-2 gap-3 text-xs text-[#475569]">
                <div className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                  <span>Magic-byte + AV scanned</span>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
                  <span>30-day device trust</span>
                </div>
              </div>
            </form>
          </div>
        </section>

        {/* Modes & Transparent Rates */}
        <section id="pricing-modes" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <Radio className="w-4 h-4 text-[#1D4ED8]" />
              <span>Direct P2P Stream</span>
            </div>
            <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums">
              ₹{p2pInr}/GB <span className="text-xs font-normal text-[#64748B]">(${p2pUsd}/GB)</span>
            </p>
            <p className="text-sm text-[#475569] leading-relaxed">
              Up to 20 TB computer-to-computer streaming when both devices are online. Zero server
              disk footprint.
            </p>
          </div>

          <div className="bg-white border-2 border-[#1D4ED8] rounded-2xl p-6 space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <HardDrive className="w-4 h-4 text-[#1D4ED8]" />
              <span>7-Day Scanned Vault</span>
            </div>
            <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums">
              ₹{vaultInr}/GB{' '}
              <span className="text-xs font-normal text-[#64748B]">(${vaultUsd}/GB)</span>
            </p>
            <p className="text-sm text-[#475569] leading-relaxed">
              Upload up to 50 GB (up to 2,000 files). Deep server scan, instant UPI QR checkout,
              and receiver-pays support.
            </p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
              <span>Enterprise Security &amp; TOTP</span>
            </div>
            <p className="font-mono text-2xl font-bold text-[#0B1220]">Zero Malware</p>
            <p className="text-sm text-[#475569] leading-relaxed">
              Inspects file signatures, ZIP contents, scripts, and Office macros automatically.
              Supports 2FA and 30-day device sessions.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2E8F0] bg-white/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#64748B]">
          <span>File Share · file.jalpi.com · Direct P2P &amp; 7-Day Scanned Vault</span>
          <button
            type="button"
            onClick={userProfile ? onOpenDashboard : onOpenLogin}
            className="font-semibold text-[#1D4ED8] hover:underline"
          >
            {userProfile ? 'Open Dashboard' : 'Login to Account'}
          </button>
        </div>
      </footer>
    </div>
  );
};
