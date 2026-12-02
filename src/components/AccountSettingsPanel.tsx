import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  Laptop,
  LogOut,
  Plus,
  Receipt,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AuthAccount,
  CurrencyCode,
  MonthlyInvoiceRecord,
  PaymentMethodRecord,
  PaymentMethodType,
  ReferralRecord,
  TrustedDeviceRecord,
  UpiTransactionRecord,
  UserProfile,
} from '../types/jalpi';
import { UpiQrModal } from './UpiQrModal';
import {
  CURRENCY_RATES,
  formatCurrencyAmount,
  getGatewayLabel,
  getPaymentMethodLabel,
  validateEmailFormat,
  validatePaymentMethodDraft,
  validateStrongPassword,
} from '../utils/transferLogic';

interface AccountSettingsPanelProps {
  userProfile: UserProfile;
  authToken?: string;
  currency: CurrencyCode;
  invoices: MonthlyInvoiceRecord[];
  paymentMethods: PaymentMethodRecord[];
  referrals: ReferralRecord[];
  trustedDevices?: TrustedDeviceRecord[];
  trustedDevicesLoading?: boolean;
  onUpdateAccount: (payload: {
    displayName?: string;
    newEmail?: string;
    currentPassword?: string;
    newPassword?: string;
  }) => Promise<void>;
  onTwoFactorChanged?: (updatedUser: AuthAccount) => void;
  onRevokeDevice?: (deviceId: string) => Promise<void>;
  onRevokeAllDevices?: () => Promise<void>;
  onPayInvoice: (invoiceId: string, method: PaymentMethodType) => Promise<void>;
  onInvoiceSettled?: () => void;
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

export const AccountSettingsPanel: React.FC<AccountSettingsPanelProps> = ({
  userProfile,
  authToken,
  currency,
  invoices,
  paymentMethods,
  referrals,
  trustedDevices = [],
  trustedDevicesLoading = false,
  onUpdateAccount,
  onTwoFactorChanged,
  onRevokeDevice,
  onRevokeAllDevices,
  onPayInvoice,
  onInvoiceSettled,
  onAddPaymentMethod,
  onSetDefaultPaymentMethod,
  onDeletePaymentMethod,
  onClaimReferral,
  onLogout,
}) => {
  const [displayName, setDisplayName] = useState(userProfile.displayName || '');
  const [emailInput, setEmailInput] = useState(userProfile.email || userProfile.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountSuccess, setAccountSuccess] = useState<string | null>(null);

  // Two-Factor Authentication (TOTP) state
  const [tfaSetup, setTfaSetup] = useState<{
    secret: string;
    otpauthUri: string;
  } | null>(null);
  const [tfaCode, setTfaCode] = useState('');
  const [tfaDisableOpen, setTfaDisableOpen] = useState(false);
  const [tfaDisablePassword, setTfaDisablePassword] = useState('');
  const [tfaDisableCode, setTfaDisableCode] = useState('');
  const [tfaBusy, setTfaBusy] = useState(false);
  const [tfaError, setTfaError] = useState<string | null>(null);
  const [tfaMessage, setTfaMessage] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);
  const [invoiceMethodById, setInvoiceMethodById] = useState<Record<string, PaymentMethodType>>({});
  const [invoiceFeedback, setInvoiceFeedback] = useState<string | null>(null);
  const [activeInvoiceUpiId, setActiveInvoiceUpiId] = useState<string | null>(null);
  const [upiModalTxn, setUpiModalTxn] = useState<UpiTransactionRecord | null>(null);
  const [upiRazorpayConfigured, setUpiRazorpayConfigured] = useState(false);

  const [pmLabel, setPmLabel] = useState('');
  const [pmMethod, setPmMethod] = useState<PaymentMethodType>(currency === 'INR' ? 'upi' : 'card');
  const [pmDetail, setPmDetail] = useState('');
  const [pmBusy, setPmBusy] = useState(false);
  const [pmError, setPmError] = useState<string | null>(null);

  const [copiedReferral, setCopiedReferral] = useState(false);
  const [claimingUid, setClaimingUid] = useState<string | null>(null);
  const [deviceBusyId, setDeviceBusyId] = useState<string | null>(null);
  const [deviceFeedback, setDeviceFeedback] = useState<string | null>(null);

  const pwdStrength = useMemo(() => validateStrongPassword(newPassword), [newPassword]);
  const rateConfig = CURRENCY_RATES[currency];

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccountError(null);
    setAccountSuccess(null);

    const currentEmail = (userProfile.email || userProfile.username || '').toLowerCase();
    const emailChanged = emailInput.trim().toLowerCase() !== currentEmail;
    const passwordChanged = newPassword.length > 0;
    const nameChanged = displayName.trim() !== (userProfile.displayName || '');

    if (!emailChanged && !passwordChanged && !nameChanged) {
      setAccountError('No account changes entered.');
      return;
    }

    if (emailChanged) {
      const emailCheck = validateEmailFormat(emailInput);
      if (!emailCheck.valid) {
        setAccountError(emailCheck.error || 'Enter a valid email address.');
        return;
      }
    }

    if (passwordChanged && !pwdStrength.valid) {
      setAccountError(pwdStrength.error || 'Choose a stronger password.');
      return;
    }

    if ((emailChanged || passwordChanged) && !currentPassword) {
      setAccountError('Enter your current password to update email or password.');
      return;
    }

    setSavingAccount(true);
    try {
      await onUpdateAccount({
        ...(nameChanged ? { displayName: displayName.trim() } : {}),
        ...(emailChanged ? { newEmail: emailInput.trim().toLowerCase() } : {}),
        ...(passwordChanged ? { newPassword } : {}),
        ...(emailChanged || passwordChanged ? { currentPassword } : {}),
      });
      setCurrentPassword('');
      setNewPassword('');
      setAccountSuccess('Account settings updated securely.');
    } catch (err) {
      setAccountError(err instanceof Error ? err.message : 'Could not update account settings.');
    } finally {
      setSavingAccount(false);
    }
  };

  const startTwoFactorSetup = async () => {
    if (!authToken) return;
    setTfaError(null);
    setTfaMessage(null);
    setTfaBusy(true);
    try {
      const res = await fetch('/api/user/2fa/setup', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        secret?: string;
        otpauthUri?: string;
      };
      if (!res.ok || !body.secret || !body.otpauthUri) {
        throw new Error(body.error || 'Could not initialize Two-Factor setup.');
      }
      setTfaSetup({ secret: body.secret, otpauthUri: body.otpauthUri });
      setTfaCode('');
    } catch (err) {
      setTfaError(err instanceof Error ? err.message : 'Unable to start 2FA setup.');
    } finally {
      setTfaBusy(false);
    }
  };

  const handleEnableTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setTfaError(null);
    setTfaMessage(null);
    if (!/^\d{6}$/.test(tfaCode.trim())) {
      setTfaError('Enter the 6-digit verification code from your authenticator app.');
      return;
    }
    setTfaBusy(true);
    try {
      const res = await fetch('/api/user/2fa/enable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ code: tfaCode.trim() }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: AuthAccount;
      };
      if (!res.ok || !body.user) {
        throw new Error(body.error || 'Could not verify TOTP code.');
      }
      setTfaSetup(null);
      setTfaCode('');
      setTfaMessage('Two-Factor Authentication (TOTP) enabled for your account.');
      onTwoFactorChanged?.(body.user);
    } catch (err) {
      setTfaError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setTfaBusy(false);
    }
  };

  const handleDisableTwoFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    setTfaError(null);
    setTfaMessage(null);
    if (!tfaDisablePassword && !tfaDisableCode.trim()) {
      setTfaError('Enter your current password or a 6-digit authenticator code to disable 2FA.');
      return;
    }
    setTfaBusy(true);
    try {
      const res = await fetch('/api/user/2fa/disable', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ...(tfaDisablePassword ? { currentPassword: tfaDisablePassword } : {}),
          ...(tfaDisableCode.trim() ? { code: tfaDisableCode.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: AuthAccount;
      };
      if (!res.ok || !body.user) {
        throw new Error(body.error || 'Could not disable 2FA.');
      }
      setTfaDisableOpen(false);
      setTfaDisablePassword('');
      setTfaDisableCode('');
      setTfaMessage('Two-Factor Authentication has been disabled.');
      onTwoFactorChanged?.(body.user);
    } catch (err) {
      setTfaError(err instanceof Error ? err.message : 'Could not disable 2FA.');
    } finally {
      setTfaBusy(false);
    }
  };

  const openInvoiceUpiQr = async (invoiceId: string) => {
    if (!authToken) {
      throw new Error('Sign in required for UPI invoice checkout.');
    }
    const upiRes = await fetch('/api/payments/upi/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ purpose: 'invoice', targetId: invoiceId }),
    });
    const upiBody = (await upiRes.json().catch(() => ({}))) as {
      error?: string;
      transaction?: UpiTransactionRecord;
      razorpayConfigured?: boolean;
    };
    if (!upiRes.ok || !upiBody.transaction) {
      throw new Error(upiBody.error || 'Could not generate UPI QR code for invoice.');
    }
    setActiveInvoiceUpiId(invoiceId);
    setUpiRazorpayConfigured(Boolean(upiBody.razorpayConfigured));
    setUpiModalTxn(upiBody.transaction);
  };

  const handleInvoicePay = async (inv: MonthlyInvoiceRecord) => {
    setPayingInvoiceId(inv.id);
    setInvoiceFeedback(null);
    const chosenMethod =
      invoiceMethodById[inv.id] || (inv.currency === 'INR' ? 'upi' : 'card');
    try {
      if (chosenMethod === 'upi' && inv.currency === 'INR') {
        await openInvoiceUpiQr(inv.id);
        return;
      }
      await onPayInvoice(inv.id, chosenMethod);
      setInvoiceFeedback(`Monthly invoice ${inv.month} paid via ${getGatewayLabel(inv.gateway)}.`);
    } catch (err) {
      setInvoiceFeedback(err instanceof Error ? err.message : 'Invoice payment failed.');
    } finally {
      setPayingInvoiceId(null);
    }
  };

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

  return (
    <section aria-labelledby="settings-heading" className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 id="settings-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
            Account Settings &amp; Billing
          </h1>
          <p className="text-sm text-[#475569]">
            Update your registered email and password securely, manage Razorpay / Stripe payment
            methods, and pay monthly invoices within the 10-day billing period.
          </p>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-2 self-start sm:self-auto"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign out</span>
        </button>
      </div>

      {userProfile.monthlyBillingPaused && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#991B1B]">
              Monthly billing paused — invoice unpaid past 10-day grace period
            </p>
            <p className="text-xs text-[#7F1D1D]">
              Pay your overdue monthly invoice below via Razorpay or Stripe to resume monthly billing.
              Instant checkout remains available anytime.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Email & Password Security Update */}
        <form
          onSubmit={(e) => void handleSaveAccount(e)}
          className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2 text-base font-bold text-[#0B1220]">
            <KeyRound className="w-4 h-4 text-[#1D4ED8]" />
            <h2>Email &amp; Password Security</h2>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-display-name" className="block text-xs font-semibold text-[#0B1220]">
              Display name
            </label>
            <input
              id="set-display-name"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-email" className="block text-xs font-semibold text-[#0B1220]">
              Registered email address
            </label>
            <input
              id="set-email"
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-current-password" className="block text-xs font-semibold text-[#0B1220]">
              Current password (required to change email or password)
            </label>
            <div className="relative">
              <input
                id="set-current-password"
                type={showCurrentPwd ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPwd((prev) => !prev)}
                aria-label={showCurrentPwd ? 'Hide current password' : 'Show current password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0B1220] p-1"
              >
                {showCurrentPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="set-new-password" className="block text-xs font-semibold text-[#0B1220]">
              New password (leave blank to keep existing)
            </label>
            <div className="relative">
              <input
                id="set-new-password"
                type={showNewPwd ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 chars, upper, lower, number & symbol"
                className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((prev) => !prev)}
                aria-label={showNewPwd ? 'Hide new password' : 'Show new password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0B1220] p-1"
              >
                {showNewPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {newPassword.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                <span className={pwdStrength.minLength ? 'text-[#15803D]' : 'text-[#64748B]'}>
                  {pwdStrength.minLength ? '✓' : '○'} 8+ characters
                </span>
                <span className={pwdStrength.hasUpper ? 'text-[#15803D]' : 'text-[#64748B]'}>
                  {pwdStrength.hasUpper ? '✓' : '○'} Uppercase letter
                </span>
                <span className={pwdStrength.hasLower ? 'text-[#15803D]' : 'text-[#64748B]'}>
                  {pwdStrength.hasLower ? '✓' : '○'} Lowercase letter
                </span>
                <span className={pwdStrength.hasNumber ? 'text-[#15803D]' : 'text-[#64748B]'}>
                  {pwdStrength.hasNumber ? '✓' : '○'} Number
                </span>
                <span className={pwdStrength.hasSymbol ? 'text-[#15803D]' : 'text-[#64748B]'}>
                  {pwdStrength.hasSymbol ? '✓' : '○'} Special symbol
                </span>
              </div>
            )}
          </div>

          {accountError && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
            >
              {accountError}
            </div>
          )}
          {accountSuccess && (
            <div className="p-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-medium text-[#15803D] inline-flex items-center gap-1.5 w-full">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{accountSuccess}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={savingAccount}
            className="w-full min-h-[44px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-60 transition-colors"
          >
            {savingAccount ? 'Updating securely…' : 'Save email & password settings'}
          </button>
        </form>

        {/* Wallet, Referral & Saved Payment Methods */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-[#64748B]">Wallet balance</p>
                <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums">
                  {userProfile.creditGb} GB
                </p>
              </div>
              <Gift className="w-6 h-6 text-[#1D4ED8]" />
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                aria-label="Referral code"
                value={userProfile.referralCode}
                className="flex-1 h-10 px-3 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs font-semibold"
              />
              <button
                type="button"
                onClick={() => void copyReferral()}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0B1220] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {copiedReferral ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedReferral ? 'Copied' : 'Copy referral'}</span>
              </button>
            </div>

            {referrals.length > 0 && (
              <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl text-xs">
                {referrals.map((r) => (
                  <li key={r.referredUid} className="flex items-center justify-between px-3 py-2.5">
                    <span>{r.referredLabel}</span>
                    {r.referrerClaimed ? (
                      <span className="font-semibold text-[#15803D]">Claimed</span>
                    ) : (
                      <button
                        type="button"
                        disabled={claimingUid === r.referredUid}
                        onClick={async () => {
                          setClaimingUid(r.referredUid);
                          try {
                            await onClaimReferral(r.referredUid);
                          } finally {
                            setClaimingUid(null);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#1D4ED8] text-white font-semibold"
                      >
                        Claim +{r.creditGb} GB
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>


        </div>
        {/* Two-Factor Authentication (TOTP) Card */}
        <div className="lg:col-span-12 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
                <h2 className="text-base font-bold text-[#0B1220]">
                  Two-Factor Authentication (TOTP 2FA)
                </h2>
                <span
                  data-testid="tfa-status-badge"
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                    userProfile.twoFactorEnabled
                      ? 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                      : 'bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]'
                  }`}
                >
                  {userProfile.twoFactorEnabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>
              <p className="text-xs text-[#475569]">
                Protect your sign-ins with a time-based 6-digit authenticator code (Google
                Authenticator, Authy, or 1Password).
              </p>
            </div>

            <div className="shrink-0">
              {userProfile.twoFactorEnabled ? (
                <button
                  type="button"
                  disabled={tfaBusy}
                  onClick={() => {
                    setTfaDisableOpen((prev) => !prev);
                    setTfaError(null);
                    setTfaMessage(null);
                  }}
                  className="min-h-[40px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]"
                >
                  {tfaDisableOpen ? 'Cancel disable' : 'Disable 2FA'}
                </button>
              ) : (
                !tfaSetup && (
                  <button
                    type="button"
                    disabled={tfaBusy || !authToken}
                    onClick={() => void startTwoFactorSetup()}
                    className="min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] disabled:opacity-60"
                  >
                    {tfaBusy ? 'Preparing QR…' : 'Enable 2FA'}
                  </button>
                )
              )}
            </div>
          </div>

          {tfaError && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
            >
              {tfaError}
            </div>
          )}
          {tfaMessage && (
            <div className="p-3 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-medium text-[#15803D] inline-flex items-center gap-1.5 w-full">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{tfaMessage}</span>
            </div>
          )}

          {tfaSetup && !userProfile.twoFactorEnabled && (
            <form
              onSubmit={(e) => void handleEnableTwoFactor(e)}
              className="p-5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-1 md:grid-cols-12 gap-5 items-center"
            >
              <div className="md:col-span-4 flex flex-col items-center justify-center p-4 bg-white border border-[#E2E8F0] rounded-xl space-y-2">
                <QRCodeSVG value={tfaSetup.otpauthUri} size={148} level="M" />
                <span className="text-[11px] text-[#64748B]">Scan QR in Authenticator app</span>
              </div>
              <div className="md:col-span-8 space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#0B1220]">Manual setup key (Base32)</p>
                  <div className="flex items-center gap-2">
                    <code
                      data-testid="tfa-manual-secret"
                      className="flex-1 px-3 py-2 rounded-lg bg-white border border-[#CBD5E1] font-mono text-xs text-[#0B1220] tracking-wider"
                    >
                      {tfaSetup.secret}
                    </code>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(tfaSetup.secret.replace(/\s+/g, ''));
                          setCopiedSecret(true);
                          window.setTimeout(() => setCopiedSecret(false), 1600);
                        } catch {
                          // Ignore clipboard error
                        }
                      }}
                      className="min-h-[36px] px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] inline-flex items-center gap-1"
                    >
                      {copiedSecret ? <Check className="w-3.5 h-3.5 text-[#15803D]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSecret ? 'Copied' : 'Copy key'}</span>
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="tfa-confirm-code" className="block text-xs font-semibold text-[#0B1220]">
                    Enter 6-digit verification code to activate 2FA
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      id="tfa-confirm-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={tfaCode}
                      onChange={(e) => setTfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-40 h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white font-mono text-sm tracking-widest text-[#0B1220]"
                    />
                    <button
                      type="submit"
                      disabled={tfaBusy}
                      className="min-h-[40px] px-4 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-60"
                    >
                      {tfaBusy ? 'Verifying…' : 'Verify & Enable 2FA'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTfaSetup(null);
                        setTfaCode('');
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#475569]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </form>
          )}

          {tfaDisableOpen && userProfile.twoFactorEnabled && (
            <form
              onSubmit={(e) => void handleDisableTwoFactor(e)}
              className="p-4 rounded-xl bg-[#FEF2F2]/60 border border-[#FECACA] flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
            >
              <div className="flex-1 space-y-1">
                <label htmlFor="tfa-disable-pwd" className="block text-xs font-semibold text-[#0B1220]">
                  Current password
                </label>
                <input
                  id="tfa-disable-pwd"
                  type="password"
                  value={tfaDisablePassword}
                  onChange={(e) => setTfaDisablePassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs"
                />
              </div>
              <div className="w-full sm:w-44 space-y-1">
                <label htmlFor="tfa-disable-code" className="block text-xs font-semibold text-[#0B1220]">
                  Or 6-digit 2FA code
                </label>
                <input
                  id="tfa-disable-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={tfaDisableCode}
                  onChange={(e) => setTfaDisableCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white font-mono text-xs tracking-widest"
                />
              </div>
              <button
                type="submit"
                disabled={tfaBusy}
                className="min-h-[40px] px-4 rounded-xl bg-[#B91C1C] text-white text-xs font-semibold hover:bg-[#991B1B]"
              >
                {tfaBusy ? 'Disabling…' : 'Confirm Disable 2FA'}
              </button>
            </form>
          )}
        </div>

        {/* Authorized Devices (30-Day Trusted Sessions) */}
        <div className="lg:col-span-12 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Laptop className="w-4 h-4 text-[#1D4ED8]" />
                <h2 className="text-base font-bold text-[#0B1220]">
                  Authorized Devices (30-Day Trusted Sessions · {trustedDevices.length})
                </h2>
              </div>
              <p className="text-xs text-[#475569]">
                Devices authorized during login remain signed in automatically for 30 days. Revoke
                any browser session below at any time.
              </p>
            </div>

            {trustedDevices.length > 0 && onRevokeAllDevices && (
              <button
                type="button"
                disabled={deviceBusyId === 'all'}
                onClick={async () => {
                  setDeviceBusyId('all');
                  setDeviceFeedback(null);
                  try {
                    await onRevokeAllDevices();
                    setDeviceFeedback('All authorized devices have been revoked.');
                  } catch (err) {
                    setDeviceFeedback(
                      err instanceof Error ? err.message : 'Could not revoke authorized devices.'
                    );
                  } finally {
                    setDeviceBusyId(null);
                  }
                }}
                className="min-h-[38px] px-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-60 self-start sm:self-auto"
              >
                {deviceBusyId === 'all' ? 'Revoking…' : 'Revoke all devices'}
              </button>
            )}
          </div>

          {deviceFeedback && (
            <p className="text-xs font-medium text-[#15803D]">{deviceFeedback}</p>
          )}

          {trustedDevicesLoading ? (
            <p className="text-xs text-[#64748B]">Loading authorized devices…</p>
          ) : trustedDevices.length === 0 ? (
            <p className="text-xs text-[#64748B]">
              No 30-day authorized devices active on this account. Check &ldquo;Authorize This
              Device&rdquo; when signing in to stay logged in for 30 days.
            </p>
          ) : (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Browser &amp; Device</th>
                    <th className="py-3 px-4 font-semibold">IP Address</th>
                    <th className="py-3 px-4 font-semibold">Last Verified</th>
                    <th className="py-3 px-4 font-semibold">Expires</th>
                    <th className="py-3 px-4 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {trustedDevices.map((dev) => (
                    <tr key={dev.deviceId} className="bg-white">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#0B1220]">{dev.deviceLabel}</span>
                          {dev.isCurrent && (
                            <span className="px-2 py-0.5 rounded-md bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-[10px] font-bold">
                              This device
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#475569]">
                        {dev.ipAddress || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#475569]">
                        {new Date(dev.lastActiveAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#475569]">
                        {new Date(dev.expiresAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {onRevokeDevice && (
                          <button
                            type="button"
                            disabled={deviceBusyId === dev.deviceId}
                            onClick={async () => {
                              setDeviceBusyId(dev.deviceId);
                              setDeviceFeedback(null);
                              try {
                                await onRevokeDevice(dev.deviceId);
                                setDeviceFeedback(`Revoked device "${dev.deviceLabel}".`);
                              } catch (err) {
                                setDeviceFeedback(
                                  err instanceof Error ? err.message : 'Could not revoke device.'
                                );
                              } finally {
                                setDeviceBusyId(null);
                              }
                            }}
                            className="min-h-[32px] px-3 rounded-lg border border-[#FECACA] bg-white text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"
                          >
                            {deviceBusyId === dev.deviceId ? 'Revoking…' : 'Revoke'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

    </section>
  );
};
