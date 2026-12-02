import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  Gift,
  LogOut,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  PaymentMethodRecord,
  PaymentMethodType,
  ReferralRecord,
  UserProfile,
} from '../types/jalpi';
import {
  CURRENCY_RATES,
  getGatewayLabel,
  getPaymentMethodLabel,
  validatePaymentMethodDraft,
} from '../utils/transferLogic';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile | null;
  currency: CurrencyCode;
  paymentMethods: PaymentMethodRecord[];
  referrals: ReferralRecord[];
  onAddPaymentMethod: (draft: {
    label: string;
    region: 'IN' | 'GLOBAL';
    gateway: 'razorpay' | 'stripe';
    method: PaymentMethodType;
    detail: string;
    isDefault: boolean;
  }) => Promise<void>;
  onSetDefaultPaymentMethod: (id: string) => Promise<void>;
  onDeletePaymentMethod: (id: string) => Promise<void>;
  onClaimReferral: (referredUid: string) => Promise<void>;
  onLogout: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  userProfile,
  currency,
  paymentMethods,
  referrals,
  onAddPaymentMethod,
  onSetDefaultPaymentMethod,
  onDeletePaymentMethod,
  onClaimReferral,
  onLogout,
}) => {
  const [activeSheetTab, setActiveSheetTab] = useState<'wallet' | 'methods'>('wallet');
  const [copiedReferral, setCopiedReferral] = useState(false);
  const [claimingUid, setClaimingUid] = useState<string | null>(null);

  const [pmLabel, setPmLabel] = useState('');
  const [pmMethod, setPmMethod] = useState<PaymentMethodType>(currency === 'INR' ? 'upi' : 'card');
  const [pmDetail, setPmDetail] = useState('');
  const [pmBusy, setPmBusy] = useState(false);
  const [pmError, setPmError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !userProfile) return null;

  const rateConfig = CURRENCY_RATES[currency];

  const handleAddMethodSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validatePaymentMethodDraft({
      label: pmLabel,
      method: pmMethod,
      detail: pmDetail,
    });
    if (!validation.valid) {
      setPmError(validation.error || 'Check payment details.');
      return;
    }

    setPmBusy(true);
    setPmError(null);
    try {
      await onAddPaymentMethod({
        label: pmLabel.trim(),
        region: rateConfig.region,
        gateway: rateConfig.gateway,
        method: pmMethod,
        detail: pmDetail.trim(),
        isDefault: paymentMethods.length === 0,
      });
      setPmLabel('');
      setPmDetail('');
    } catch (err) {
      setPmError(err instanceof Error ? err.message : 'Could not save payment method.');
    } finally {
      setPmBusy(false);
    }
  };

  const copyReferral = async () => {
    try {
      await navigator.clipboard.writeText(userProfile.referralCode);
      setCopiedReferral(true);
      setTimeout(() => setCopiedReferral(false), 1800);
    } catch {
      // Clipboard ignored
    }
  };

  const handleClaim = async (referredUid: string) => {
    setClaimingUid(referredUid);
    try {
      await onClaimReferral(referredUid);
    } finally {
      setClaimingUid(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-sm p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-white border border-[#E2E8F0] rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
          <h2 id="account-modal-title" className="text-lg font-bold text-[#0B1220]">
            Account & Wallet
          </h2>
          <div className="flex items-center gap-2">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#475569] hover:bg-[#F1F5F9]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
            <div className="min-w-0">
              <p className="text-base font-bold text-[#0B1220] truncate">
                {userProfile.displayName}
              </p>
              <p className="font-mono text-xs text-[#64748B] truncate">
                {userProfile.email || userProfile.username || userProfile.uid}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="min-h-[38px] px-3 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#475569] hover:text-[#0B1220] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setActiveSheetTab('wallet')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold ${
                activeSheetTab === 'wallet' ? 'bg-white text-[#0B1220]' : 'text-[#475569]'
              }`}
            >
              Wallet & Referrals
            </button>
            <button
              type="button"
              onClick={() => setActiveSheetTab('methods')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold ${
                activeSheetTab === 'methods' ? 'bg-white text-[#0B1220]' : 'text-[#475569]'
              }`}
            >
              Payment Methods ({paymentMethods.length})
            </button>
          </div>

          {activeSheetTab === 'wallet' ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between">
                <div>
                  <p className="text-xs text-[#64748B]">Available transfer credit</p>
                  <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums mt-0.5">
                    {userProfile.creditGb} GB
                  </p>
                </div>
                <Gift className="w-6 h-6 text-[#1D4ED8]" />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#0B1220]">
                  Your shareable referral code
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    aria-label="Your referral code"
                    value={userProfile.referralCode}
                    className="flex-1 h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-sm font-semibold text-[#0B1220]"
                  />
                  <button
                    type="button"
                    onClick={() => void copyReferral()}
                    className="min-h-[44px] px-4 rounded-xl bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {copiedReferral ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedReferral ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#0B1220]">
                  Referred friends ({referrals.length})
                </span>
                {referrals.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    Share your referral code with friends. When they sign up, you can claim +1 GB
                    here.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl">
                    {referrals.map((r) => (
                      <li
                        key={r.referredUid}
                        className="flex items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0B1220] truncate">
                            {r.referredLabel}
                          </p>
                          <p className="text-xs text-[#64748B]">+{r.creditGb} GB reward</p>
                        </div>
                        {r.referrerClaimed ? (
                          <span className="text-xs font-semibold text-[#15803D]">Claimed</span>
                        ) : (
                          <button
                            type="button"
                            disabled={claimingUid === r.referredUid}
                            onClick={() => void handleClaim(r.referredUid)}
                            className="min-h-[36px] px-3 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF]"
                          >
                            {claimingUid === r.referredUid ? 'Claiming…' : 'Claim +1 GB'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <form onSubmit={(e) => void handleAddMethodSubmit(e)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    maxLength={60}
                    value={pmLabel}
                    onChange={(e) => setPmLabel(e.target.value)}
                    placeholder="Label (e.g. GPay Personal)"
                    aria-label="Payment method label"
                    className="h-11 px-3 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
                  />
                  <select
                    value={pmMethod}
                    onChange={(e) => setPmMethod(e.target.value as PaymentMethodType)}
                    aria-label="Payment method type"
                    className="h-11 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220]"
                  >
                    {rateConfig.allowedMethods.map((m) => (
                      <option key={m} value={m}>
                        {getPaymentMethodLabel(m)} ({getGatewayLabel(rateConfig.gateway)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={120}
                    value={pmDetail}
                    onChange={(e) => setPmDetail(e.target.value)}
                    placeholder={
                      pmMethod === 'upi' ? 'name@okaxis' : 'Visa •••• 4242 or NetBanking bank'
                    }
                    aria-label="Payment method detail"
                    className="flex-1 h-11 px-3 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
                  />
                  <button
                    type="submit"
                    disabled={pmBusy}
                    className="min-h-[44px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{pmBusy ? 'Saving…' : 'Add'}</span>
                  </button>
                </div>
                {pmError && <p className="text-xs font-medium text-[#B91C1C]">{pmError}</p>}
              </form>

              {paymentMethods.length === 0 ? (
                <p className="text-xs text-[#64748B]">
                  No saved payment methods yet. Add a UPI ID or card for quick checkout.
                </p>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl">
                  {paymentMethods.map((pm) => (
                    <li
                      key={pm.id}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CreditCard className="w-4 h-4 text-[#475569] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#0B1220] truncate">
                            {pm.label}
                          </p>
                          <p className="text-xs text-[#64748B] truncate">
                            {getGatewayLabel(pm.gateway)} · {getPaymentMethodLabel(pm.method)} ·{' '}
                            {pm.detail}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {pm.isDefault ? (
                          <span className="text-xs font-semibold text-[#15803D]">Default</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onSetDefaultPaymentMethod(pm.id)}
                            className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                          >
                            Set default
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onDeletePaymentMethod(pm.id)}
                          aria-label={`Delete ${pm.label}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
