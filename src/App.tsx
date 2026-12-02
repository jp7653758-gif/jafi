import { useCallback, useEffect, useMemo, useState } from 'react';
import { AccountModal } from './components/AccountModal';
import { AccountSettingsPanel } from './components/AccountSettingsPanel';
import { AdminDashboard } from './components/AdminDashboard';
import { DashboardOverview } from './components/DashboardOverview';
import { DocumentationPanel, SupportPanel } from './components/DocsAndSupportPanels';
import { ErrorBoundary } from './components/ErrorBoundary';
import type { ActiveTab } from './components/Header';
import { HistoryWorkspace } from './components/HistoryWorkspace';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PricingSection } from './components/PricingSection';
import { PublicHomePage } from './components/PublicHomePage';
import { ReceiveWorkspace } from './components/ReceiveWorkspace';
import { RoleLoginPage } from './components/RoleLoginPage';
import { SendWorkspace } from './components/SendWorkspace';
import { ShareModal } from './components/ShareModal';
import { SuperAdminWorkspace } from './components/SuperAdminWorkspace';
import { UserDashboardLayout } from './components/UserDashboardLayout';
import {
  syncFirebaseAccountCredentials,
  syncFirebaseInvoice,
  syncFirebaseTransferRecord,
  syncFirebaseUserLogout,
} from './lib/firebaseSync';
import type {
  AuthAccount,
  CurrencyCode,
  MonthlyInvoiceRecord,
  PaymentMethodRecord,
  PaymentMethodType,
  PlatformBillingConfig,
  ReferralRecord,
  RoleSession,
  TransferHistoryRecord,
  TransferStatus,
  TrustedDeviceRecord,
  UserProfile,
} from './types/jalpi';
import { ActivityLogger } from './utils/activityLogger';
import {
  getDashboardPathForRole,
  getLoginPathForRole,
  resolveAppRoute,
  type ResolvedAppRoute,
} from './utils/transferLogic';

function getCurrentRoute(): ResolvedAppRoute {
  if (typeof window === 'undefined') {
    return { roleScope: 'public_home', view: 'home', userTab: 'overview', code: '' };
  }
  return resolveAppRoute(window.location);
}

function JalpiShareApp() {
  const [route, setRoute] = useState<ResolvedAppRoute>(() => getCurrentRoute());
  const [session, setSession] = useState<RoleSession | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [homePinned, setHomePinned] = useState(false);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [billingConfig, setBillingConfig] = useState<PlatformBillingConfig | null>(null);

  const [userTransfers, setUserTransfers] = useState<TransferHistoryRecord[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodRecord[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [userInvoices, setUserInvoices] = useState<MonthlyInvoiceRecord[]>([]);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDeviceRecord[]>([]);
  const [trustedDevicesLoading, setTrustedDevicesLoading] = useState(false);

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [shareModalTransfer, setShareModalTransfer] = useState<TransferHistoryRecord | null>(null);

  const navigateTo = useCallback((path: string, replace = false) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const [nextPath, nextSearch = ''] = path.split('?');
    url.pathname = nextPath || '/';
    url.search = nextSearch ? `?${nextSearch}` : '';
    url.hash = '';
    if (replace) {
      window.history.replaceState({}, '', url.toString());
    } else {
      window.history.pushState({}, '', url.toString());
    }
    setRoute(resolveAppRoute(url));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Load public platform billing rates
  useEffect(() => {
    void fetch('/api/platform-config', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { billing?: PlatformBillingConfig | null } | null) => {
        if (data?.billing) {
          setBillingConfig(data.billing);
        }
      })
      .catch(() => undefined);
  }, []);

  // Sync browser back/forward navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setRoute(resolveAppRoute(window.location));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Hydrate remembered 30-day User Device session or Admin portal cookie session on initial load
  useEffect(() => {
    let cancelled = false;

    const hydrateSession = async () => {
      const initialRoute = getCurrentRoute();

      if (initialRoute.roleScope === 'admin') {
        try {
          const slugQuery = initialRoute.adminSlug
            ? `?slug=${encodeURIComponent(initialRoute.adminSlug)}`
            : '';
          const res = await fetch(`/api/admin/auth/session${slugQuery}`, {
            credentials: 'include',
            cache: 'no-store',
          });
          const body = (await res.json().catch(() => ({}))) as Partial<RoleSession> & {
            authenticated?: boolean;
            error?: string;
          };
          if (!cancelled) {
            if (res.ok && body.authenticated && body.token && body.user) {
              setSession({
                token: body.token,
                expiresAt: body.expiresAt || '',
                user: body.user,
              });
              setAccessNotice(null);
            } else if (res.status === 403 && body.error) {
              setAccessNotice(body.error);
            }
          }
        } catch {
          // ignore network errors during session restore
        } finally {
          if (!cancelled) setAuthChecked(true);
        }
        return;
      }

      if (
        initialRoute.roleScope === 'public_home' ||
        initialRoute.roleScope === 'user' ||
        initialRoute.roleScope === 'public_receive'
      ) {
        try {
          const res = await fetch('/api/user/auth/session', {
            credentials: 'include',
            cache: 'no-store',
          });
          const body = (await res.json().catch(() => ({}))) as Partial<RoleSession> & {
            authenticated?: boolean;
          };
          if (!cancelled && res.ok && body.authenticated && body.token && body.user) {
            setSession({
              token: body.token,
              expiresAt: body.expiresAt || '',
              user: body.user,
            });
            setCurrency(body.user.preferredCurrency || 'INR');
          }
        } catch {
          // ignore network errors during session restore
        } finally {
          if (!cancelled) setAuthChecked(true);
        }
        return;
      }

      if (!cancelled) setAuthChecked(true);
    };

    void hydrateSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Enforce strict role-route URL guards & 30-day automatic dashboard redirect
  useEffect(() => {
    if (!authChecked) return;
    if (route.roleScope === 'public_receive') return;

    if (route.roleScope === 'public_home') {
      if (session?.user.role === 'user' && !homePinned) {
        setAccessNotice(null);
        navigateTo('/user/dashboard', true);
      }
      return;
    }

    if (route.roleScope === 'admin') {
      const adminSlugMismatch =
        Boolean(route.adminSlug) &&
        Boolean(session?.user.adminSlug) &&
        session!.user.adminSlug!.toLowerCase() !== route.adminSlug!.toLowerCase();

      if (route.view === 'dashboard') {
        if (!session || session.user.role !== 'admin' || adminSlugMismatch) {
          if (adminSlugMismatch) {
            setSession(null);
            setAccessNotice(
              'Access denied: you are signed in to a different administrator portal.'
            );
          } else if (session && session.user.role !== 'admin') {
            setAccessNotice('Admin authentication is required to open this dashboard.');
          }
          navigateTo(getLoginPathForRole('admin', route.adminSlug), true);
        }
        return;
      }

      if (route.view === 'login' && session?.user.role === 'admin' && !adminSlugMismatch) {
        setAccessNotice(null);
        navigateTo(
          getDashboardPathForRole('admin', undefined, route.adminSlug || session.user.adminSlug),
          true
        );
      }
      return;
    }

    if (route.view === 'dashboard') {
      if (!session || session.user.role !== route.roleScope) {
        const targetRole = route.roleScope;
        if (session && session.user.role !== targetRole) {
          setAccessNotice(
            targetRole === 'super_admin'
              ? 'Super Admin authentication is required to open this dashboard.'
              : 'User account authentication is required to open the User Dashboard.'
          );
        } else {
          setAccessNotice(null);
        }
        navigateTo(getLoginPathForRole(targetRole), true);
      }
      return;
    }

    if (route.view === 'login' && session && session.user.role === route.roleScope) {
      setAccessNotice(null);
      navigateTo(getDashboardPathForRole(route.roleScope), true);
    }
  }, [authChecked, route, session, homePinned, navigateTo]);

  const loadTrustedDevices = useCallback(async (userSession: RoleSession) => {
    setTrustedDevicesLoading(true);
    try {
      const res = await fetch('/api/user/trusted-devices', {
        headers: { Authorization: `Bearer ${userSession.token}` },
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const body = (await res.json()) as { devices?: TrustedDeviceRecord[] };
      if (Array.isArray(body.devices)) {
        setTrustedDevices(body.devices);
      }
    } catch {
      // ignore transient device list failure
    } finally {
      setTrustedDevicesLoading(false);
    }
  }, []);

  const loadUserWorkspace = useCallback(
    async (userSession: RoleSession) => {
      try {
        const res = await fetch('/api/user/me', {
          headers: { Authorization: `Bearer ${userSession.token}` },
          cache: 'no-store',
        });
        if (res.status === 401) {
          setSession(null);
          return;
        }
        if (!res.ok) return;
        const body = (await res.json()) as {
          user?: RoleSession['user'];
          transfers?: TransferHistoryRecord[];
          paymentMethods?: PaymentMethodRecord[];
          referrals?: ReferralRecord[];
          invoices?: MonthlyInvoiceRecord[];
        };
        if (body.user) {
          setSession((prev) =>
            prev && prev.token === userSession.token ? { ...prev, user: body.user! } : prev
          );
          setCurrency(body.user.preferredCurrency || 'INR');
        }
        if (Array.isArray(body.transfers)) setUserTransfers(body.transfers);
        if (Array.isArray(body.paymentMethods)) setPaymentMethods(body.paymentMethods);
        if (Array.isArray(body.referrals)) setReferrals(body.referrals);
        if (Array.isArray(body.invoices)) setUserInvoices(body.invoices);
        void loadTrustedDevices(userSession);
      } catch {
        // Transient network error ignored
      }
    },
    [loadTrustedDevices]
  );

  useEffect(() => {
    if (session?.user.role === 'user') {
      void loadUserWorkspace(session);
    } else {
      setUserTransfers([]);
      setPaymentMethods([]);
      setReferrals([]);
      setUserInvoices([]);
      setTrustedDevices([]);
    }
  }, [session?.token, session?.user.role, loadUserWorkspace]);

  const userProfile: UserProfile | null = useMemo(() => {
    if (!session || session.user.role !== 'user') return null;
    return {
      uid: session.user.uid,
      username: session.user.username,
      email: session.user.email || session.user.username,
      displayName: session.user.displayName,
      preferredCurrency: session.user.preferredCurrency,
      referralCode: session.user.referralCode,
      creditGb: session.user.creditGb,
      status: session.user.status,
      monthlyBillingPaused: session.user.monthlyBillingPaused,
      twoFactorEnabled: Boolean(session.user.twoFactorEnabled),
      createdAt: session.user.createdAt,
      updatedAt: session.user.updatedAt,
    };
  }, [session]);

  const handleSelectUserTab = useCallback(
    (tab: ActiveTab) => {
      setHomePinned(false);
      navigateTo(getDashboardPathForRole('user', tab));
    },
    [navigateTo]
  );

  const handleOpenReceiveCode = useCallback(
    (code: string) => {
      const clean = code.trim().toUpperCase();
      navigateTo(`/?code=${encodeURIComponent(clean)}`);
    },
    [navigateTo]
  );

  const handleChangeCurrency = useCallback(
    (next: CurrencyCode) => {
      setCurrency(next);
      if (session?.user.role === 'user') {
        void fetch('/api/user/me', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({ preferredCurrency: next }),
        }).catch(() => undefined);
      }
    },
    [session]
  );

  const handleTransferCreated = useCallback(
    async (record: TransferHistoryRecord) => {
      if (!session || session.user.role !== 'user') return;
      const res = await fetch('/api/user/transfers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify(record),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          transfer?: TransferHistoryRecord;
          user?: RoleSession['user'];
        };
        if (body.transfer) {
          setUserTransfers((prev) => [
            body.transfer!,
            ...prev.filter((t) => t.code !== body.transfer!.code),
          ]);
          void syncFirebaseTransferRecord(body.transfer);
        }
        if (body.user) {
          setSession((prev) => (prev ? { ...prev, user: body.user! } : prev));
        }
        void loadUserWorkspace(session);
      }
    },
    [session, loadUserWorkspace]
  );

  const handleUpdateStatus = useCallback(
    async (code: string, status: TransferStatus) => {
      setUserTransfers((prev) =>
        prev.map((item) => (item.code === code ? { ...item, status } : item))
      );
      if (session?.user.role === 'user') {
        await fetch(`/api/user/transfers/${encodeURIComponent(code)}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.token}`,
          },
          body: JSON.stringify({ status }),
        }).catch(() => undefined);
      }
    },
    [session]
  );

  const handleDeleteTransfersBatch = useCallback(
    async (codes: string[]) => {
      const uniqueCodes = Array.from(new Set(codes.map((c) => c.trim()).filter(Boolean)));
      if (!uniqueCodes.length || session?.user.role !== 'user') return;

      const res = await fetch('/api/user/transfers/batch-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ codes: uniqueCodes }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Could not delete selected transfers.');
      }

      const codeSet = new Set(uniqueCodes.map((c) => c.toUpperCase()));
      setUserTransfers((prev) => prev.filter((item) => !codeSet.has(item.code.toUpperCase())));
    },
    [session]
  );

  const handleDeleteTransfer = useCallback(
    async (code: string) => {
      await handleDeleteTransfersBatch([code]);
    },
    [handleDeleteTransfersBatch]
  );

  const handleBulkTransfersDelivered = useCallback(
    async (codes: string[]) => {
      if (!codes.length) return;
      const codeSet = new Set(codes.map((c) => c.toUpperCase()));
      setUserTransfers((prev) =>
        prev.map((item) =>
          codeSet.has(item.code.toUpperCase()) ? { ...item, status: 'delivered' } : item
        )
      );
      if (session?.user.role === 'user') {
        await Promise.all(
          codes.map((code) =>
            fetch(`/api/user/transfers/${encodeURIComponent(code)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.token}`,
              },
              body: JSON.stringify({ status: 'delivered' }),
            }).catch(() => undefined)
          )
        );
        void ActivityLogger.record(
          {
            userId: session.user.uid,
            actorId: session.user.uid,
            actorRole: 'user',
            actorLabel: session.user.email || session.user.username,
            actionType: 'file_downloaded',
            targetRecordId: codes.join(','),
            details: `Downloaded original files for ${codes.join(', ')}`,
          },
          { token: session.token }
        );
      }
    },
    [session]
  );

  const handleUpdateAccount = useCallback(
    async (payload: {
      displayName?: string;
      newEmail?: string;
      currentPassword?: string;
      newPassword?: string;
    }) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch('/api/user/account', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<RoleSession> & {
        error?: string;
      };
      if (!res.ok || !body.user || !body.token) {
        throw new Error(body.error || 'Could not update account settings.');
      }

      const nextSession: RoleSession = {
        token: body.token,
        expiresAt: body.expiresAt || session.expiresAt,
        user: body.user,
      };
      setSession(nextSession);
      void syncFirebaseAccountCredentials({
        newEmail: payload.newEmail,
        newPassword: payload.newPassword,
        displayName: payload.displayName,
      });
    },
    [session]
  );

  const handleTwoFactorChanged = useCallback((updatedUser: AuthAccount) => {
    setSession((prev) => (prev ? { ...prev, user: updatedUser } : prev));
  }, []);

  const handleRevokeDevice = useCallback(
    async (deviceId: string) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch(`/api/user/trusted-devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.token}` },
        credentials: 'include',
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        devices?: TrustedDeviceRecord[];
      };
      if (!res.ok) {
        throw new Error(body.error || 'Could not revoke authorized device.');
      }
      if (Array.isArray(body.devices)) {
        setTrustedDevices(body.devices);
      } else {
        await loadTrustedDevices(session);
      }
    },
    [session, loadTrustedDevices]
  );

  const handleRevokeAllDevices = useCallback(async () => {
    if (session?.user.role !== 'user') return;
    const res = await fetch('/api/user/trusted-devices/revoke-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}` },
      credentials: 'include',
    });
    if (!res.ok) {
      throw new Error('Could not revoke all authorized devices.');
    }
    setTrustedDevices([]);
  }, [session]);

  const handlePayInvoice = useCallback(
    async (invoiceId: string, method: PaymentMethodType) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch(`/api/user/invoices/${encodeURIComponent(invoiceId)}/pay`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ method }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        invoice?: MonthlyInvoiceRecord;
        invoices?: MonthlyInvoiceRecord[];
        user?: RoleSession['user'];
      };
      if (!res.ok) {
        throw new Error(body.error || 'Could not process invoice payment.');
      }
      if (Array.isArray(body.invoices)) {
        setUserInvoices(body.invoices);
      }
      if (body.user) {
        setSession((prev) => (prev ? { ...prev, user: body.user! } : prev));
      }
      if (body.invoice) {
        void syncFirebaseInvoice(body.invoice);
      }
    },
    [session]
  );

  const handleAddPaymentMethod = useCallback(
    async (draft: {
      label: string;
      region: 'IN' | 'GLOBAL';
      gateway: 'razorpay' | 'stripe';
      method: PaymentMethodType;
      detail: string;
      isDefault: boolean;
    }) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch('/api/user/payment-methods', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify(draft),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        paymentMethods?: PaymentMethodRecord[];
      };
      if (!res.ok) throw new Error(body.error || 'Could not save payment method.');
      if (Array.isArray(body.paymentMethods)) {
        setPaymentMethods(body.paymentMethods);
      }
    },
    [session]
  );

  const handleSetDefaultPaymentMethod = useCallback(
    async (id: string) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch(`/api/user/payment-methods/${encodeURIComponent(id)}/default`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (res.ok) {
        const body = (await res.json()) as { paymentMethods?: PaymentMethodRecord[] };
        if (Array.isArray(body.paymentMethods)) setPaymentMethods(body.paymentMethods);
      }
    },
    [session]
  );

  const handleDeletePaymentMethod = useCallback(
    async (id: string) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch(`/api/user/payment-methods/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (res.ok) {
        const body = (await res.json()) as { paymentMethods?: PaymentMethodRecord[] };
        if (Array.isArray(body.paymentMethods)) setPaymentMethods(body.paymentMethods);
      }
    },
    [session]
  );

  const handleClaimReferral = useCallback(
    async (referredUid: string) => {
      if (session?.user.role !== 'user') return;
      const res = await fetch('/api/user/referrals/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ referredUid }),
      });
      if (res.ok) {
        const body = (await res.json()) as {
          user?: RoleSession['user'];
          referrals?: ReferralRecord[];
        };
        if (body.user) {
          setSession((prev) => (prev ? { ...prev, user: body.user! } : prev));
        }
        if (Array.isArray(body.referrals)) {
          setReferrals(body.referrals);
        }
      }
    },
    [session]
  );

  const handleLogout = useCallback(
    (role: 'super_admin' | 'admin' | 'user') => {
      const activeSlug = route.adminSlug || session?.user.adminSlug;
      if (role === 'user') {
        void fetch('/api/user/auth/logout', {
          method: 'POST',
          headers: session?.token ? { Authorization: `Bearer ${session.token}` } : undefined,
          credentials: 'include',
        }).catch(() => undefined);
        void syncFirebaseUserLogout();
        setHomePinned(false);
      } else if (role === 'admin') {
        void fetch('/api/admin/auth/logout', {
          method: 'POST',
          headers: session?.token ? { Authorization: `Bearer ${session.token}` } : undefined,
          credentials: 'include',
        }).catch(() => undefined);
      }
      setSession(null);
      setAccountModalOpen(false);
      setAccessNotice(null);
      navigateTo(getLoginPathForRole(role, role === 'admin' ? activeSlug : undefined));
    },
    [navigateTo, route.adminSlug, session?.token, session?.user.adminSlug]
  );

  // Brief session check state before rendering public landing vs remembered dashboard
  if (!authChecked && (route.roleScope === 'public_home' || route.roleScope === 'admin')) {
    return (
      <div className="min-h-screen bg-[#F4F6FA] text-[#475569] flex items-center justify-center text-sm font-medium">
        Verifying session…
      </div>
    );
  }

  // 1. Public Receiver Share Link (/?code=XXXX)
  if (route.roleScope === 'public_receive') {
    return (
      <div className="min-h-screen flex flex-col bg-[#F4F6FA] text-[#0B1220]">
        <header className="sticky top-0 z-30 bg-[#F4F6FA]/90 backdrop-blur-md border-b border-[#E2E8F0]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                setHomePinned(true);
                navigateTo('/');
              }}
              className="font-display text-lg font-extrabold tracking-tight text-[#0B1220]"
            >
              File Share
            </button>
            <button
              type="button"
              onClick={() => {
                setHomePinned(false);
                navigateTo(session?.user.role === 'user' ? '/user/dashboard' : '/user/login');
              }}
              className="min-h-[40px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E40AF]"
            >
              {session?.user.role === 'user' ? 'Open Dashboard' : 'Login'}
            </button>
          </div>
        </header>
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <ReceiveWorkspace initialCode={route.code} authToken={session?.token} />
        </main>
        <OfflineIndicator />
      </div>
    );
  }

  // 2. Public Homepage (/)
  if (route.roleScope === 'public_home') {
    return (
      <>
        <PublicHomePage
          userProfile={userProfile}
          billingConfig={billingConfig}
          onOpenLogin={() => {
            setHomePinned(false);
            navigateTo('/user/login');
          }}
          onOpenDashboard={() => {
            setHomePinned(false);
            navigateTo('/user/dashboard');
          }}
          onOpenReceiveCode={handleOpenReceiveCode}
          onLogout={userProfile ? () => handleLogout('user') : undefined}
        />
        <OfflineIndicator />
      </>
    );
  }

  // 3. Super Admin Login (/super-admin/login) & Dashboard (/super-admin/dashboard)
  if (route.roleScope === 'super_admin') {
    if (route.view === 'dashboard' && session?.user.role === 'super_admin') {
      return (
        <>
          <SuperAdminWorkspace
            session={session}
            billingConfig={billingConfig}
            onBillingUpdated={setBillingConfig}
            onLogout={() => handleLogout('super_admin')}
          />
          <OfflineIndicator />
        </>
      );
    }

    return (
      <>
        <RoleLoginPage
          role="super_admin"
          accessNotice={accessNotice}
          onSuccess={(newSession) => {
            setAccessNotice(null);
            setSession(newSession);
            navigateTo('/super-admin/dashboard');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  // 4. Admin Login (/admin/portal/<slug>/login or /admin/login) & Dashboard
  if (route.roleScope === 'admin') {
    if (route.view === 'dashboard' && session?.user.role === 'admin') {
      return (
        <>
          <AdminDashboard
            session={session}
            onBillingUpdated={setBillingConfig}
            onLogout={() => handleLogout('admin')}
          />
          <OfflineIndicator />
        </>
      );
    }

    return (
      <>
        <RoleLoginPage
          role="admin"
          adminSlug={route.adminSlug}
          accessNotice={accessNotice}
          onSuccess={(newSession) => {
            setAccessNotice(null);
            setSession(newSession);
            navigateTo(
              getDashboardPathForRole(
                'admin',
                undefined,
                route.adminSlug || newSession.user.adminSlug
              )
            );
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  // 5. User Login (/user/login) & Isolated User Dashboard (/user/dashboard)
  if (route.view === 'login' || !session || session.user.role !== 'user' || !userProfile) {
    return (
      <>
        <RoleLoginPage
          role="user"
          accessNotice={accessNotice}
          onSuccess={(newSession) => {
            setAccessNotice(null);
            setHomePinned(false);
            setSession(newSession);
            navigateTo('/user/dashboard');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <>
      <UserDashboardLayout
        activeTab={route.userTab}
        onSelectTab={handleSelectUserTab}
        userProfile={userProfile}
        onOpenAccount={() => setAccountModalOpen(true)}
        onGoHome={() => {
          setHomePinned(true);
          navigateTo('/');
        }}
        onLogout={() => handleLogout('user')}
      >
        {route.userTab === 'overview' && (
          <DashboardOverview
            userProfile={userProfile}
            transfers={userTransfers}
            onNewTransfer={() => handleSelectUserTab('send')}
            onViewAllTransfers={() => handleSelectUserTab('history')}
          />
        )}

        {route.userTab === 'send' && (
          <SendWorkspace
            currency={currency}
            onChangeCurrency={handleChangeCurrency}
            userProfile={userProfile}
            authToken={session.token}
            paymentMethods={paymentMethods}
            onTransferCreated={handleTransferCreated}
            onOpenAccount={() => handleSelectUserTab('settings')}
            onOpenReceiveCode={handleOpenReceiveCode}
            onTransferSettled={() => void loadUserWorkspace(session)}
            billingConfig={billingConfig}
          />
        )}

        {route.userTab === 'receive' && (
          <ReceiveWorkspace
            initialCode={route.code}
            authToken={session.token}
            onTransferDownloaded={() => void loadUserWorkspace(session)}
          />
        )}

        {route.userTab === 'history' && (
          <HistoryWorkspace
            transfers={userTransfers}
            userProfile={userProfile}
            onShareTransfer={(transfer) => setShareModalTransfer(transfer)}
            onUpdateStatus={handleUpdateStatus}
            onDeleteTransfer={handleDeleteTransfer}
            onDeleteTransfers={handleDeleteTransfersBatch}
            onTransfersDelivered={handleBulkTransfersDelivered}
            onStartNewSend={() => handleSelectUserTab('send')}
            onOpenAccount={() => handleSelectUserTab('settings')}
          />
        )}

        {route.userTab === 'settings' && (
          <AccountSettingsPanel
            userProfile={userProfile}
            authToken={session.token}
            currency={currency}
            invoices={userInvoices}
            paymentMethods={paymentMethods}
            referrals={referrals}
            trustedDevices={trustedDevices}
            trustedDevicesLoading={trustedDevicesLoading}
            onUpdateAccount={handleUpdateAccount}
            onTwoFactorChanged={handleTwoFactorChanged}
            onRevokeDevice={handleRevokeDevice}
            onRevokeAllDevices={handleRevokeAllDevices}
            onPayInvoice={handlePayInvoice}
            onInvoiceSettled={() => void loadUserWorkspace(session)}
            onAddPaymentMethod={handleAddPaymentMethod}
            onSetDefaultPaymentMethod={handleSetDefaultPaymentMethod}
            onDeletePaymentMethod={handleDeletePaymentMethod}
            onClaimReferral={handleClaimReferral}
            onLogout={() => handleLogout('user')}
          />
        )}

        {route.userTab === 'pricing' && (
          <PricingSection
            currency={currency}
            onChangeCurrency={handleChangeCurrency}
            onStartSend={() => handleSelectUserTab('send')}
            onOpenAccount={() => handleSelectUserTab('settings')}
            billingConfig={billingConfig}
          />
        )}

        {route.userTab === 'docs' && <DocumentationPanel />}

        {route.userTab === 'support' && <SupportPanel authToken={session.token} />}
      </UserDashboardLayout>

      <AccountModal
        isOpen={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        userProfile={userProfile}
        currency={currency}
        paymentMethods={paymentMethods}
        referrals={referrals}
        onAddPaymentMethod={handleAddPaymentMethod}
        onSetDefaultPaymentMethod={handleSetDefaultPaymentMethod}
        onDeletePaymentMethod={handleDeletePaymentMethod}
        onClaimReferral={handleClaimReferral}
        onLogout={() => handleLogout('user')}
      />

      <ShareModal
        transfer={shareModalTransfer}
        onClose={() => setShareModalTransfer(null)}
        onOpenReceiveCode={handleOpenReceiveCode}
      />

      <OfflineIndicator />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <JalpiShareApp />
    </ErrorBoundary>
  );
}
