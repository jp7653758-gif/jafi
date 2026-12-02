import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Lock, Shield, UserCheck } from 'lucide-react';
import { syncFirebaseUserLogin, syncFirebaseUserRegister } from '../lib/firebaseSync';
import type { RoleSession, RoleType, SuperAdminAuthStatus } from '../types/jalpi';
import { validateEmailFormat, validateStrongPassword } from '../utils/transferLogic';

interface RoleLoginPageProps {
  role: RoleType;
  adminSlug?: string;
  accessNotice?: string | null;
  onSuccess: (session: RoleSession) => void;
}

export const RoleLoginPage: React.FC<RoleLoginPageProps> = ({
  role,
  adminSlug,
  accessNotice,
  onSuccess,
}) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [userAuthMode, setUserAuthMode] = useState<'login' | 'register'>('login');
  const [authorizeDevice, setAuthorizeDevice] = useState(false);
  const [pending2fa, setPending2fa] = useState<{
    challengeToken: string;
    email: string;
    authorizeDevice: boolean;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [superAdminStatus, setSuperAdminStatus] = useState<SuperAdminAuthStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIdentifier('');
    setPassword('');
    setAuthorizeDevice(false);
    setPending2fa(null);
    setTotpCode('');
    setError(null);
    setUserAuthMode('login');
    if (role !== 'super_admin') {
      setSuperAdminStatus(null);
      return;
    }

    let cancelled = false;
    void fetch('/api/super-admin/auth/status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<SuperAdminAuthStatus> | null) => {
        if (!cancelled && data && typeof data.configured === 'boolean') {
          setSuperAdminStatus({
            configured: data.configured,
            needsBootstrap: Boolean(data.needsBootstrap),
            envConfigured: Boolean(data.envConfigured),
          });
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [role, adminSlug]);

  const isUserRole = role === 'user';
  const isUserRegister = isUserRole && userAuthMode === 'register';
  const isSuperAdminBootstrap =
    role === 'super_admin' && Boolean(superAdminStatus?.needsBootstrap);

  const passwordStrength = useMemo(() => validateStrongPassword(password), [password]);

  const heading =
    role === 'super_admin'
      ? isSuperAdminBootstrap
        ? 'Initialize Super Admin'
        : 'Super Admin Sign In'
      : role === 'admin'
      ? 'Admin Sign In'
      : pending2fa
      ? 'Two-Factor Verification'
      : isUserRegister
      ? 'Create Account'
      : 'Welcome Back';

  const subtitle =
    role === 'super_admin'
      ? isSuperAdminBootstrap
        ? 'Set the primary Super Admin username and password once to secure the platform.'
        : 'Full platform governance, admin account permissions, analytics, and user directory.'
      : role === 'admin'
      ? adminSlug
        ? `Sign in directly through your assigned portal (/admin/portal/${adminSlug}). Your session stays remembered in this browser.`
        : 'Sign in with the username and password assigned to your administrator account.'
      : pending2fa
      ? `Enter the 6-digit authenticator code for ${pending2fa.email}.`
      : isUserRegister
      ? 'Register with your email address and a strong password to send and receive files.'
      : 'Sign in to your File Share account.';

  const portalLabel =
    role === 'super_admin'
      ? 'File Share · Super Admin'
      : role === 'admin'
      ? adminSlug
        ? `File Share · Admin Portal (${adminSlug})`
        : 'File Share · Admin Portal'
      : 'File Share';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isUserRole && pending2fa) {
      if (!/^\d{6}$/.test(totpCode.trim())) {
        setError('Enter the 6-digit authenticator code.');
        return;
      }
      setBusy(true);
      try {
        const res = await fetch('/api/user/auth/verify-2fa', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            challengeToken: pending2fa.challengeToken,
            code: totpCode.trim(),
            authorizeDevice: pending2fa.authorizeDevice,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as Partial<RoleSession> & {
          error?: string;
        };
        if (!res.ok || !body.token || !body.user) {
          throw new Error(body.error || 'Invalid 2FA verification code.');
        }
        const emailNormalized = (body.user.email || pending2fa.email).toLowerCase();
        void syncFirebaseUserLogin(emailNormalized, password, body.user);
        setPassword('');
        setPending2fa(null);
        setTotpCode('');
        onSuccess({
          token: body.token,
          expiresAt: body.expiresAt || '',
          user: body.user,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to verify 2FA code.');
      } finally {
        setBusy(false);
      }
      return;
    }

    const cleanIdentifier = identifier.trim();
    if (isUserRole) {
      const emailCheck = validateEmailFormat(cleanIdentifier);
      if (!emailCheck.valid) {
        setError(emailCheck.error || 'Enter a valid email address.');
        return;
      }
      if (!password) {
        setError('Enter your password.');
        return;
      }
      if (isUserRegister && !passwordStrength.valid) {
        setError(
          passwordStrength.error ||
            'Password must be at least 8 characters with upper, lower, number, and symbol.'
        );
        return;
      }
    } else {
      if (!cleanIdentifier) {
        setError('Enter your username.');
        return;
      }
      if (!password) {
        setError('Enter your password.');
        return;
      }
    }

    const endpoint =
      role === 'super_admin'
        ? isSuperAdminBootstrap
          ? '/api/super-admin/auth/setup'
          : '/api/super-admin/auth/login'
        : role === 'admin'
        ? '/api/admin/auth/login'
        : isUserRegister
        ? '/api/user/auth/register'
        : '/api/user/auth/login';

    const requestBody = isUserRole
      ? {
          email: cleanIdentifier.toLowerCase(),
          password,
          ...(!isUserRegister ? { authorizeDevice } : {}),
        }
      : {
          username: cleanIdentifier,
          password,
          ...(role === 'admin' && adminSlug ? { portalSlug: adminSlug } : {}),
        };

    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(role === 'admin' || role === 'user' ? { credentials: 'include' as const } : {}),
        body: JSON.stringify(requestBody),
      });

      const body = (await res.json().catch(() => ({}))) as Partial<RoleSession> & {
        error?: string;
        requires2fa?: boolean;
        challengeToken?: string;
        email?: string;
      };

      if (res.ok && body.requires2fa && body.challengeToken) {
        setPending2fa({
          challengeToken: body.challengeToken,
          email: body.email || cleanIdentifier.toLowerCase(),
          authorizeDevice,
        });
        setTotpCode('');
        return;
      }

      if (!res.ok || !body.token || !body.user) {
        throw new Error(body.error || 'Authentication failed.');
      }

      if (isUserRole) {
        const emailNormalized = (body.user.email || cleanIdentifier).toLowerCase();
        if (isUserRegister) {
          void syncFirebaseUserRegister(emailNormalized, password, body.user);
        } else {
          void syncFirebaseUserLogin(emailNormalized, password, body.user);
        }
      }

      setPassword('');
      onSuccess({
        token: body.token,
        expiresAt: body.expiresAt || '',
        user: body.user,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-[#0B1220] flex flex-col justify-center px-4 py-10">
      <div className="w-full max-w-md mx-auto space-y-5">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#1D4ED8] uppercase">
            {role === 'super_admin' ? (
              <Shield className="w-4 h-4" />
            ) : role === 'admin' ? (
              <Lock className="w-4 h-4" />
            ) : (
              <UserCheck className="w-4 h-4" />
            )}
            <span>{portalLabel}</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0B1220]">
            {heading}
          </h1>
          <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">{subtitle}</p>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 sm:p-8 space-y-5">
          {accessNotice && (
            <div
              role="status"
              className="p-3.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] text-xs font-medium text-[#92400E]"
            >
              {accessNotice}
            </div>
          )}

          {isUserRole && !pending2fa && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => {
                  setUserAuthMode('login');
                  setError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  userAuthMode === 'login' ? 'bg-white text-[#0B1220]' : 'text-[#475569]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setUserAuthMode('register');
                  setError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                  userAuthMode === 'register' ? 'bg-white text-[#0B1220]' : 'text-[#475569]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
            {isUserRole && pending2fa ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label htmlFor="login-totp-code" className="block text-xs font-semibold text-[#0B1220]">
                    6-Digit Authenticator Code
                  </label>
                  <input
                    id="login-totp-code"
                    name="totpCode"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white font-mono text-base tracking-widest text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPending2fa(null);
                    setTotpCode('');
                    setError(null);
                  }}
                  className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                >
                  ← Back to login
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor={isUserRole ? 'login-email' : 'login-username'}
                    className="block text-xs font-semibold text-[#0B1220]"
                  >
                    {isUserRole ? 'Email Address' : 'Username'}
                  </label>
                  <input
                    id={isUserRole ? 'login-email' : 'login-username'}
                    name={isUserRole ? 'email' : 'username'}
                    type={isUserRole ? 'email' : 'text'}
                    autoComplete={isUserRole ? 'email' : 'username'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={
                      isUserRole
                        ? 'Enter your email address'
                        : role === 'super_admin'
                        ? 'Enter super admin username'
                        : 'Enter admin username'
                    }
                    className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-[#0B1220]"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={
                        isSuperAdminBootstrap || isUserRegister ? 'new-password' : 'current-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        isUserRegister
                          ? 'Min 8 chars, upper, lower, number & symbol'
                          : 'Enter your password'
                      }
                      className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0B1220] p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {isUserRole && !isUserRegister && (
                  <label
                    htmlFor="authorize-this-device"
                    className="flex items-start gap-3 p-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] cursor-pointer hover:border-[#CBD5E1] transition-colors"
                  >
                    <input
                      id="authorize-this-device"
                      type="checkbox"
                      checked={authorizeDevice}
                      onChange={(e) => setAuthorizeDevice(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                    />
                    <span className="space-y-0.5">
                      <span className="block text-xs font-bold text-[#0B1220]">
                        Authorize This Device
                      </span>
                      <span className="block text-[11px] text-[#475569]">
                        Keep me logged in on this device for 30 days.
                      </span>
                    </span>
                  </label>
                )}

                {isUserRegister && (
                  <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-1.5 text-[11px]">
                    <span className={passwordStrength.minLength ? 'text-[#15803D] font-medium' : 'text-[#64748B]'}>
                      {passwordStrength.minLength ? '✓' : '○'} 8+ characters
                    </span>
                    <span className={passwordStrength.hasUpper ? 'text-[#15803D] font-medium' : 'text-[#64748B]'}>
                      {passwordStrength.hasUpper ? '✓' : '○'} Uppercase (A–Z)
                    </span>
                    <span className={passwordStrength.hasLower ? 'text-[#15803D] font-medium' : 'text-[#64748B]'}>
                      {passwordStrength.hasLower ? '✓' : '○'} Lowercase (a–z)
                    </span>
                    <span className={passwordStrength.hasNumber ? 'text-[#15803D] font-medium' : 'text-[#64748B]'}>
                      {passwordStrength.hasNumber ? '✓' : '○'} Number (0–9)
                    </span>
                    <span className={passwordStrength.hasSymbol ? 'text-[#15803D] font-medium' : 'text-[#64748B]'}>
                      {passwordStrength.hasSymbol ? '✓' : '○'} Special symbol
                    </span>
                  </div>
                )}
              </>
            )}

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[46px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-60 transition-colors"
            >
              {busy
                ? 'Verifying…'
                : pending2fa
                ? 'Verify & Login'
                : isSuperAdminBootstrap
                ? 'Create Super Admin & Sign In'
                : isUserRegister
                ? 'Create Account'
                : isUserRole
                ? 'Login'
                : 'Sign In'}
            </button>

            {isUserRole && !isUserRegister && !pending2fa && (
              <p className="text-center text-[11px] font-medium text-[#64748B]">
                Secure login · 30-day device authorization
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
