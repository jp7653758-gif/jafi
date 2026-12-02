import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileWarning,
  FolderDown,
  KeyRound,
  Landmark,
  LogOut,
  RefreshCw,
  Save,
  Search,
  Shield,
  Sliders,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ActivityLogRecord,
  AdminActivityLogRecord,
  AdminPayoutConfig,
  AdminReportSummary,
  AdminVaultOverview,
  AuthAccount,
  InrCollectionMode,
  MonthlyInvoiceRecord,
  PayoutSchedule,
  PlatformBillingConfig,
  RoleSession,
  SecurityRejectionRecord,
  TransferHistoryRecord,
  UsdCollectionMode,
  WorkspaceErrorRecord,
} from '../types/jalpi';
import {
  CURRENCY_RATES,
  evaluateArithmeticExpression,
  filterAdminActivityLogs,
  formatAdminLogActionLabel,
  formatAdminLogTimestamp,
  formatBytes,
  getAdminLogCategoryLabel,
  validateEmailFormat,
  validateStrongPassword,
  type AdminLogFilterCategory,
} from '../utils/transferLogic';
import { triggerDirectFileDownloads } from '../utils/fileDownload';
import { ActivityLogger } from '../utils/activityLogger';

function triggerTextDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface AdminDashboardProps {
  session: RoleSession;
  onBillingUpdated?: (cfg: PlatformBillingConfig) => void;
  onLogout: () => void;
}

interface InspectedUserDetails {
  user: AuthAccount;
  transfers: TransferHistoryRecord[];
  invoices: MonthlyInvoiceRecord[];
  activity: ActivityLogRecord[];
  securityRejections: SecurityRejectionRecord[];
  passwordHistory?: Array<{
    id: string;
    changedAt: string;
    changedByLabel: string;
    status: 'Updated' | 'Reset by Admin' | 'Registered';
  }>;
}

type InspectorTab = 'profile' | 'passwords' | 'transfers' | 'activity' | 'billing' | 'rejections';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  session,
  onBillingUpdated,
  onLogout,
}) => {
  const perms = session.user.permissions || {
    viewUsers: false,
    manageUsers: false,
    manageBilling: false,
    managePayouts: false,
    manageVault: false,
    viewLogs: false,
  };

  const canViewUsers = perms.viewUsers || perms.manageUsers;
  const canViewRejections = perms.viewLogs || perms.manageVault || canViewUsers;
  const canViewInvoices = perms.manageBilling || canViewUsers;

  const [users, setUsers] = useState<AuthAccount[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [creditExprByUid, setCreditExprByUid] = useState<Record<string, string>>({});
  const [userBusyUid, setUserBusyUid] = useState<string | null>(null);
  const [userFeedback, setUserFeedback] = useState<string | null>(null);

  // User inspector drawer/panel state
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [inspectedDetails, setInspectedDetails] = useState<InspectedUserDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('profile');

  // Edit user details / email / write-only password reset state
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'disabled'>('active');
  const [editBillingPaused, setEditBillingPaused] = useState(false);
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [savingUserEdit, setSavingUserEdit] = useState(false);
  const [editUserFeedback, setEditUserFeedback] = useState<string | null>(null);
  const [editUserError, setEditUserError] = useState<string | null>(null);

  // Security rejections & monthly invoices
  const [securityRejections, setSecurityRejections] = useState<SecurityRejectionRecord[]>([]);
  const [invoices, setInvoices] = useState<MonthlyInvoiceRecord[]>([]);
  const [invoiceBusyId, setInvoiceBusyId] = useState<string | null>(null);
  const [invoiceFeedback, setInvoiceFeedback] = useState<string | null>(null);

  // Payout form state
  const [inrCollectionMode, setInrCollectionMode] = useState<InrCollectionMode>('upi_vpa');
  const [inrAccountLabel, setInrAccountLabel] = useState('Primary Business Collection');
  const [inrUpiOrAccount, setInrUpiOrAccount] = useState('');
  const [inrIfsc, setInrIfsc] = useState('');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [usdCollectionMode, setUsdCollectionMode] = useState<UsdCollectionMode>('stripe_express');
  const [usdDestination, setUsdDestination] = useState('');
  const [payoutSchedule, setPayoutSchedule] = useState<PayoutSchedule>('daily_t1');
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutFeedback, setPayoutFeedback] = useState<string | null>(null);

  // Billing form state
  const [p2pInrPerGb, setP2pInrPerGb] = useState(String(CURRENCY_RATES.INR.p2pPerGb));
  const [vaultInrPerGb, setVaultInrPerGb] = useState(String(CURRENCY_RATES.INR.vaultPerGb));
  const [p2pUsdPerGb, setP2pUsdPerGb] = useState(String(CURRENCY_RATES.USD.p2pPerGb));
  const [vaultUsdPerGb, setVaultUsdPerGb] = useState(String(CURRENCY_RATES.USD.vaultPerGb));
  const [freeWelcomeGb, setFreeWelcomeGb] = useState('1');
  const [savingBilling, setSavingBilling] = useState(false);
  const [billingFeedback, setBillingFeedback] = useState<string | null>(null);

  // Vault monitor
  const [vaultOverview, setVaultOverview] = useState<AdminVaultOverview | null>(null);
  const [loadingVault, setLoadingVault] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);

  // Logs, User Activity, Reports & Errors
  const [logs, setLogs] = useState<AdminActivityLogRecord[]>([]);
  const [workspaceActivity, setWorkspaceActivity] = useState<ActivityLogRecord[]>([]);
  const [logViewTab, setLogViewTab] = useState<'operational' | 'user_activity'>('operational');
  const [logFilter, setLogFilter] = useState<AdminLogFilterCategory>('all');
  const [logSearch, setLogSearch] = useState('');

  // Create User inline state
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserDisplayName, setNewUserDisplayName] = useState('');
  const [newUserCreditGb, setNewUserCreditGb] = useState('1');
  const [creatingUser, setCreatingUser] = useState(false);

  // Reports & Error Monitoring
  const [reportSummary, setReportSummary] = useState<AdminReportSummary | null>(null);
  const [workspaceErrors, setWorkspaceErrors] = useState<WorkspaceErrorRecord[]>([]);
  const [errorStatusFilter, setErrorStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [errorActionBusyId, setErrorActionBusyId] = useState<string | null>(null);

  const authHeaders = useMemo(
    () => ({
      Authorization: `Bearer ${session.token}`,
      ...(session.user.adminSlug ? { 'x-admin-slug': session.user.adminSlug } : {}),
    }),
    [session.token, session.user.adminSlug]
  );

  const resetPwdCheck = useMemo(
    () => validateStrongPassword(resetNewPassword),
    [resetNewPassword]
  );

  const loadUsers = useCallback(async () => {
    if (!canViewUsers) return;
    const res = await fetch('/api/admin/users', {
      headers: authHeaders,
      credentials: 'include',
      cache: 'no-store',
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (!res.ok) return;
    const body = (await res.json()) as { users?: AuthAccount[] };
    if (Array.isArray(body.users)) {
      setUsers(body.users);
    }
  }, [canViewUsers, authHeaders, onLogout]);

  const loadUserDetails = useCallback(
    async (uid: string) => {
      if (!canViewUsers) return;
      setSelectedUid(uid);
      setLoadingDetails(true);
      setDetailsError(null);
      setEditUserFeedback(null);
      setEditUserError(null);
      try {
        const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}/details`, {
          headers: authHeaders,
          credentials: 'include',
          cache: 'no-store',
        });
        if (res.status === 401) {
          onLogout();
          return;
        }
        const body = (await res.json().catch(() => ({}))) as Partial<InspectedUserDetails> & {
          error?: string;
        };
        if (!res.ok || !body.user) {
          throw new Error(body.error || 'Could not load user details.');
        }
        const full: InspectedUserDetails = {
          user: body.user,
          transfers: Array.isArray(body.transfers) ? body.transfers : [],
          invoices: Array.isArray(body.invoices) ? body.invoices : [],
          activity: Array.isArray(body.activity) ? body.activity : [],
          securityRejections: Array.isArray(body.securityRejections)
            ? body.securityRejections
            : [],
        };
        setInspectedDetails(full);
        setEditDisplayName(full.user.displayName);
        setEditEmail(full.user.email || full.user.username);
        setEditStatus(full.user.status);
        setEditBillingPaused(Boolean(full.user.monthlyBillingPaused));
        setResetNewPassword('');
      } catch (err) {
        setDetailsError(err instanceof Error ? err.message : 'Unable to load user details.');
      } finally {
        setLoadingDetails(false);
      }
    },
    [canViewUsers, authHeaders, onLogout]
  );

  const loadRejections = useCallback(async () => {
    if (!canViewRejections) return;
    const res = await fetch('/api/admin/security-rejections', {
      headers: authHeaders,
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return;
    const body = (await res.json()) as { rejections?: SecurityRejectionRecord[] };
    if (Array.isArray(body.rejections)) {
      setSecurityRejections(body.rejections);
    }
  }, [canViewRejections, authHeaders]);

  const loadInvoices = useCallback(async () => {
    if (!canViewInvoices) return;
    const res = await fetch('/api/admin/invoices', {
      headers: authHeaders,
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return;
    const body = (await res.json()) as { invoices?: MonthlyInvoiceRecord[] };
    if (Array.isArray(body.invoices)) {
      setInvoices(body.invoices);
    }
  }, [canViewInvoices, authHeaders]);

  const loadSettings = useCallback(async () => {
    if (!perms.manageBilling && !perms.managePayouts) return;
    const res = await fetch('/api/admin/settings', {
      headers: authHeaders,
      credentials: 'include',
      cache: 'no-store',
    });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (!res.ok) return;
    const data = (await res.json()) as {
      payoutConfig?: AdminPayoutConfig;
      billing?: PlatformBillingConfig;
    };
    if (data.payoutConfig) {
      const cfg = data.payoutConfig;
      setInrCollectionMode(cfg.inrCollectionMode);
      setInrAccountLabel(cfg.inrAccountLabel);
      setInrUpiOrAccount(cfg.inrUpiOrAccount);
      setInrIfsc(cfg.inrIfsc || '');
      setBeneficiaryName(cfg.beneficiaryName);
      setUsdCollectionMode(cfg.usdCollectionMode);
      setUsdDestination(cfg.usdDestination);
      setPayoutSchedule(cfg.payoutSchedule);
    }
    if (data.billing) {
      setP2pInrPerGb(String(data.billing.p2pInrPerGb));
      setVaultInrPerGb(String(data.billing.vaultInrPerGb));
      setP2pUsdPerGb(String(data.billing.p2pUsdPerGb));
      setVaultUsdPerGb(String(data.billing.vaultUsdPerGb));
      setFreeWelcomeGb(String(data.billing.freeWelcomeGb));
    }
  }, [perms.manageBilling, perms.managePayouts, authHeaders, onLogout]);

  const loadVault = useCallback(async () => {
    if (!perms.manageVault) return;
    setLoadingVault(true);
    setVaultError(null);
    try {
      const res = await fetch('/api/admin/transfers', {
        headers: authHeaders,
        credentials: 'include',
        cache: 'no-store',
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const body = (await res.json().catch(() => ({}))) as Partial<AdminVaultOverview> & {
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || 'Could not load vault transfers.');
      setVaultOverview(body as AdminVaultOverview);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Unable to load vault transfers.');
    } finally {
      setLoadingVault(false);
    }
  }, [perms.manageVault, authHeaders, onLogout]);

  const loadLogs = useCallback(async () => {
    if (!perms.viewLogs) return;
    const [logsRes, actRes] = await Promise.all([
      fetch('/api/admin/logs', { headers: authHeaders, credentials: 'include', cache: 'no-store' }),
      fetch('/api/admin/activity', { headers: authHeaders, credentials: 'include', cache: 'no-store' }),
    ]);
    if (logsRes.ok) {
      const body = (await logsRes.json()) as { logs?: AdminActivityLogRecord[] };
      if (Array.isArray(body.logs)) setLogs(body.logs);
    }
    if (actRes.ok) {
      const body = (await actRes.json()) as { activity?: ActivityLogRecord[] };
      if (Array.isArray(body.activity)) setWorkspaceActivity(body.activity);
    }
  }, [perms.viewLogs, authHeaders]);

  const canViewReports = canViewUsers || perms.manageBilling || perms.manageVault || perms.viewLogs;

  const loadReportsAndErrors = useCallback(async () => {
    if (canViewReports) {
      const rRes = await fetch('/api/admin/reports', {
        headers: authHeaders,
        credentials: 'include',
        cache: 'no-store',
      });
      if (rRes.ok) {
        const body = (await rRes.json()) as AdminReportSummary;
        if (body && body.ok) setReportSummary(body);
      }
    }
    if (canViewRejections) {
      const eRes = await fetch('/api/admin/errors', {
        headers: authHeaders,
        credentials: 'include',
        cache: 'no-store',
      });
      if (eRes.ok) {
        const body = (await eRes.json()) as { errors?: WorkspaceErrorRecord[] };
        if (Array.isArray(body.errors)) setWorkspaceErrors(body.errors);
      }
    }
  }, [canViewReports, canViewRejections, authHeaders]);

  useEffect(() => {
    void loadUsers();
    void loadSettings();
    void loadVault();
    void loadLogs();
    void loadRejections();
    void loadInvoices();
    void loadReportsAndErrors();
  }, [loadUsers, loadSettings, loadVault, loadLogs, loadRejections, loadInvoices, loadReportsAndErrors]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.email || '').toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.referralCode.toLowerCase().includes(q)
    );
  }, [users, userSearch]);

  const filteredLogs = useMemo(
    () => filterAdminActivityLogs(logs, logFilter, logSearch),
    [logs, logFilter, logSearch]
  );

  const filteredWorkspaceActivity = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return workspaceActivity;
    return workspaceActivity.filter(
      (rec) =>
        rec.actorLabel.toLowerCase().includes(q) ||
        rec.actionType.toLowerCase().includes(q) ||
        rec.targetRecordId.toLowerCase().includes(q) ||
        rec.details.toLowerCase().includes(q)
    );
  }, [workspaceActivity, logSearch]);

  const filteredErrors = useMemo(() => {
    return workspaceErrors.filter(
      (err) => errorStatusFilter === 'all' || err.status === errorStatusFilter
    );
  }, [workspaceErrors, errorStatusFilter]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFeedback(null);
    const emailCheck = validateEmailFormat(newUserEmail);
    if (!emailCheck.valid) {
      setUserFeedback(emailCheck.error || 'Enter a valid email address.');
      return;
    }
    const pwdCheck = validateStrongPassword(newUserPassword);
    if (!pwdCheck.valid) {
      setUserFeedback(
        pwdCheck.error ||
          'Password must be 8+ chars with uppercase, lowercase, number, and symbol.'
      );
      return;
    }
    setCreatingUser(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        credentials: 'include',
        body: JSON.stringify({
          email: emailCheck.normalized,
          password: newUserPassword,
          displayName: newUserDisplayName.trim() || undefined,
          creditGb: Math.max(0, Math.round(Number(newUserCreditGb || 1))),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; user?: AuthAccount };
      if (!res.ok) throw new Error(body.error || 'Could not create user.');
      setNewUserEmail('');
      setNewUserPassword('');
      setNewUserDisplayName('');
      setNewUserCreditGb('1');
      setUserFeedback(`Created user account ${body.user?.email || emailCheck.normalized}.`);
      await loadUsers();
      await loadLogs();
      await loadReportsAndErrors();
    } catch (err) {
      setUserFeedback(err instanceof Error ? err.message : 'User creation failed.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleDeleteUser = async (user: AuthAccount) => {
    setUserBusyUid(user.uid);
    setUserFeedback(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.uid)}`, {
        method: 'DELETE',
        headers: authHeaders,
        credentials: 'include',
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not delete user.');
      if (selectedUid === user.uid) {
        setSelectedUid(null);
        setInspectedDetails(null);
      }
      setUserFeedback(`Deleted user ${user.email || user.username}.`);
      await loadUsers();
      await loadLogs();
      await loadReportsAndErrors();
    } catch (err) {
      setUserFeedback(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setUserBusyUid(null);
    }
  };

  const handleResolveError = async (id: string) => {
    setErrorActionBusyId(id);
    try {
      const res = await fetch(`/api/admin/errors/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: authHeaders,
        credentials: 'include',
      });
      if (res.ok) {
        await loadReportsAndErrors();
      }
    } finally {
      setErrorActionBusyId(null);
    }
  };

  const handleExportReport = (format: 'json' | 'csv') => {
    if (!reportSummary) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      triggerTextDownload(
        `jalpi-admin-report-${stamp}.json`,
        JSON.stringify(reportSummary, null, 2),
        'application/json'
      );
      return;
    }
    const rows = [
      ['Metric', 'Value'],
      ['Total Users', String(reportSummary.users.total)],
      ['Active Users', String(reportSummary.users.active)],
      ['Total Transfers', String(reportSummary.transfers.totalSentAndReceived)],
      ['Successful Transfers', String(reportSummary.transfers.successful)],
      ['Blocked / Rejected Files', String(reportSummary.transfers.failedOrBlocked)],
      ['Paid INR', String(reportSummary.revenue.paidInr)],
      ['Paid USD', String(reportSummary.revenue.paidUsd)],
      ['Pending INR', String(reportSummary.revenue.pendingInr)],
      ['Pending USD', String(reportSummary.revenue.pendingUsd)],
      [],
      ['User Email', 'Display Name', 'Status', 'Transfers', 'Total Bytes', 'Credit GB'],
      ...reportSummary.userActivitySummary.map((u) => [
        u.email,
        u.displayName,
        u.status,
        String(u.transferCount),
        String(u.totalBytes),
        String(u.creditGb),
      ]),
    ];
    const csv = rows
      .map((cols) => cols.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerTextDownload(`jalpi-admin-report-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleUpdateUser = async (
    user: AuthAccount,
    patch: { creditGb?: number; status?: 'active' | 'disabled' }
  ) => {
    setUserBusyUid(user.uid);
    setUserFeedback(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(user.uid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        credentials: 'include',
        body: JSON.stringify(patch),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; user?: AuthAccount };
      if (!res.ok) throw new Error(body.error || 'Failed to update user.');
      setUserFeedback(`Updated ${user.email || user.username}.`);
      await ActivityLogger.record(
        {
          userId: user.uid,
          actorId: session.user.uid,
          actorRole: 'admin',
          actorLabel: session.user.username,
          actionType:
            patch.status !== undefined ? 'account_status_changed' : 'billing_updated',
          targetRecordId: user.uid,
          details:
            patch.status !== undefined
              ? `Admin set status to ${patch.status} for ${user.email || user.username}`
              : `Admin updated wallet credit to ${patch.creditGb} GB for ${user.email || user.username}`,
        },
        { token: session.token, skipServer: true }
      );
      await loadUsers();
      if (selectedUid === user.uid) await loadUserDetails(user.uid);
      await loadLogs();
    } catch (err) {
      setUserFeedback(err instanceof Error ? err.message : 'Could not update user.');
    } finally {
      setUserBusyUid(null);
    }
  };

  const handleSaveInspectedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedDetails) return;
    setEditUserFeedback(null);
    setEditUserError(null);

    const emailCheck = validateEmailFormat(editEmail);
    if (!emailCheck.valid) {
      setEditUserError(emailCheck.error || 'Enter a valid email address.');
      return;
    }

    if (resetNewPassword.length > 0 && !resetPwdCheck.valid) {
      setEditUserError(
        resetPwdCheck.error ||
          'New password must be 8+ characters with uppercase, lowercase, number, and symbol.'
      );
      return;
    }

    setSavingUserEdit(true);
    try {
      const payload: Record<string, unknown> = {
        displayName: editDisplayName.trim() || inspectedDetails.user.displayName,
        email: emailCheck.normalized,
        status: editStatus,
        monthlyBillingPaused: editBillingPaused,
      };
      if (resetNewPassword.length > 0) {
        payload.newPassword = resetNewPassword;
      }

      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(inspectedDetails.user.uid)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'include',
          body: JSON.stringify(payload),
        }
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string; user?: AuthAccount };
      if (!res.ok) throw new Error(body.error || 'Failed to save user changes.');

      await ActivityLogger.record(
        {
          userId: inspectedDetails.user.uid,
          actorId: session.user.uid,
          actorRole: 'admin',
          actorLabel: session.user.username,
          actionType: resetNewPassword.length > 0 ? 'password_reset' : 'user_details_updated',
          targetRecordId: inspectedDetails.user.uid,
          previousValue: inspectedDetails.user.email || inspectedDetails.user.username,
          updatedValue: emailCheck.normalized,
          details:
            resetNewPassword.length > 0
              ? `Admin updated profile/email and securely reset password for ${emailCheck.normalized}`
              : `Admin updated account details for ${emailCheck.normalized}`,
        },
        { token: session.token, skipServer: true }
      );

      setResetNewPassword('');
      setEditUserFeedback('User account updated securely.');
      await loadUsers();
      await loadUserDetails(inspectedDetails.user.uid);
      await loadLogs();
    } catch (err) {
      setEditUserError(err instanceof Error ? err.message : 'Unable to save user details.');
    } finally {
      setSavingUserEdit(false);
    }
  };

  const handleMarkInvoicePaid = async (inv: MonthlyInvoiceRecord) => {
    setInvoiceBusyId(inv.id);
    setInvoiceFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/invoices/${encodeURIComponent(inv.userId)}/${encodeURIComponent(inv.id)}/mark-paid`,
        {
          method: 'POST',
          headers: authHeaders,
          credentials: 'include',
        }
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not mark invoice as paid.');
      setInvoiceFeedback(`Verified payment for invoice ${inv.month} (${inv.userEmail || inv.userId}).`);
      await ActivityLogger.record(
        {
          userId: inv.userId,
          actorId: session.user.uid,
          actorRole: 'admin',
          actorLabel: session.user.username,
          actionType: 'invoice_paid',
          targetRecordId: inv.id,
          details: `Admin verified payment for ${inv.month} invoice`,
        },
        { token: session.token, skipServer: true }
      );
      await loadInvoices();
      await loadUsers();
      if (selectedUid === inv.userId) await loadUserDetails(inv.userId);
      await loadLogs();
    } catch (err) {
      setInvoiceFeedback(err instanceof Error ? err.message : 'Invoice update failed.');
    } finally {
      setInvoiceBusyId(null);
    }
  };

  const handleSavePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inrUpiOrAccount.trim() || !beneficiaryName.trim() || !usdDestination.trim()) {
      setPayoutFeedback('Fill in beneficiary name, INR receiving ID, and USD destination.');
      return;
    }
    setSavingPayout(true);
    setPayoutFeedback(null);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        credentials: 'include',
        body: JSON.stringify({
          payoutConfig: {
            inrCollectionMode,
            inrAccountLabel: inrAccountLabel.trim() || 'Primary Business Collection',
            inrUpiOrAccount: inrUpiOrAccount.trim(),
            inrIfsc: inrIfsc.trim(),
            beneficiaryName: beneficiaryName.trim(),
            usdCollectionMode,
            usdDestination: usdDestination.trim(),
            payoutSchedule,
          },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Failed to save payout settings.');
      setPayoutFeedback('Payment receiving configuration saved.');
      await ActivityLogger.record(
        {
          userId: session.user.uid,
          actorId: session.user.uid,
          actorRole: 'admin',
          actorLabel: session.user.username,
          actionType: 'payout_updated',
          targetRecordId: 'payoutConfig',
          details: `Admin updated receiving setup (${beneficiaryName.trim()})`,
        },
        { token: session.token, skipServer: true }
      );
      await loadLogs();
    } catch (err) {
      setPayoutFeedback(err instanceof Error ? err.message : 'Unable to save payout settings.');
    } finally {
      setSavingPayout(false);
    }
  };

  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBilling(true);
    setBillingFeedback(null);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        credentials: 'include',
        body: JSON.stringify({
          billing: {
            p2pInrPerGb: Number(p2pInrPerGb) || CURRENCY_RATES.INR.p2pPerGb,
            vaultInrPerGb: Number(vaultInrPerGb) || CURRENCY_RATES.INR.vaultPerGb,
            p2pUsdPerGb: Number(p2pUsdPerGb) || CURRENCY_RATES.USD.p2pPerGb,
            vaultUsdPerGb: Number(vaultUsdPerGb) || CURRENCY_RATES.USD.vaultPerGb,
            freeWelcomeGb: Number(freeWelcomeGb) || 0,
          },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        billing?: PlatformBillingConfig;
      };
      if (!res.ok) throw new Error(body.error || 'Failed to update billing rates.');
      if (body.billing) onBillingUpdated?.(body.billing);
      setBillingFeedback('Billing rates updated.');
      await ActivityLogger.record(
        {
          userId: session.user.uid,
          actorId: session.user.uid,
          actorRole: 'admin',
          actorLabel: session.user.username,
          actionType: 'billing_updated',
          targetRecordId: 'billing',
          details: `Admin updated per-GB rates: P2P ₹${p2pInrPerGb}/GB, Server ₹${vaultInrPerGb}/GB`,
        },
        { token: session.token, skipServer: true }
      );
      await loadLogs();
    } catch (err) {
      setBillingFeedback(err instanceof Error ? err.message : 'Unable to save billing rates.');
    } finally {
      setSavingBilling(false);
    }
  };

  const handleVaultAction = async (
    code: string,
    action: 'mark_paid' | 'mark_delivered' | 'delete'
  ) => {
    setVaultError(null);
    try {
      if (action === 'delete') {
        const res = await fetch(`/api/admin/transfers/${encodeURIComponent(code)}`, {
          method: 'DELETE',
          headers: authHeaders,
          credentials: 'include',
        });
        if (!res.ok) throw new Error('Could not delete vault transfer.');
      } else {
        const res = await fetch(`/api/admin/transfers/${encodeURIComponent(code)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          credentials: 'include',
          body: JSON.stringify(
            action === 'mark_paid' ? { paymentStatus: 'paid' } : { status: 'delivered' }
          ),
        });
        if (!res.ok) throw new Error('Could not update transfer.');
      }
      await loadVault();
      await loadLogs();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const hasAnyPermission =
    canViewUsers || perms.manageBilling || perms.managePayouts || perms.manageVault || perms.viewLogs;

  const activePermissionLabels = [
    perms.viewUsers && 'View Users',
    perms.manageUsers && 'Manage Users',
    perms.manageBilling && 'Billing Rates',
    perms.managePayouts && 'Payout Setup',
    perms.manageVault && 'Vault Control',
    perms.viewLogs && 'Activity Logs',
  ].filter(Boolean) as string[];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] text-[#0B1220]">
      <header className="sticky top-0 z-30 bg-[#0F172A] text-white border-b border-[#1E293B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Shield className="w-5 h-5 text-[#60A5FA] shrink-0" />
            <div className="min-w-0">
              <span className="font-display text-base sm:text-lg font-extrabold tracking-tight block truncate">
                File Share · Admin Dashboard
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline font-mono text-xs text-slate-300">
              @{session.user.username}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[38px] px-3.5 rounded-xl border border-white/20 bg-white/10 text-xs font-semibold text-white hover:bg-white/15 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wide">
              Administrator Workspace
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
              Welcome, {session.user.displayName}
            </h1>
            <p className="text-xs text-[#475569]">
              Active permissions:{' '}
              <span className="font-semibold text-[#0B1220]">
                {activePermissionLabels.length > 0
                  ? activePermissionLabels.join(' · ')
                  : 'None assigned'}
              </span>
            </p>
          </div>

          <button
            type="button"
            disabled={loadingVault}
            onClick={() => {
              void loadUsers();
              void loadVault();
              void loadLogs();
              void loadRejections();
              void loadInvoices();
              void loadReportsAndErrors();
            }}
            className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <RefreshCw className={`w-4 h-4 ${loadingVault ? 'animate-spin' : ''}`} />
            <span>Refresh workspace</span>
          </button>
        </div>

        {!hasAnyPermission && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center space-y-2">
            <h2 className="text-base font-bold text-[#0B1220]">No permissions assigned yet</h2>
            <p className="text-sm text-[#475569] max-w-md mx-auto">
              Your administrator account is active, but no feature modules have been enabled for your
              role yet.
            </p>
          </div>
        )}

        {/* Registered Users Directory (Scoped strictly to regular users) */}
        {canViewUsers && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Registered Users ({users.length})</span>
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  {perms.manageUsers
                    ? 'Inspect user activity, edit email/profile details, securely reset passwords, or toggle account status.'
                    : 'Inspect registered users, transfer history, activity logs, and billing details.'}
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search email, name, or referral…"
                  aria-label="Search registered users"
                  className="w-full h-10 pl-8 pr-3 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0B1220]"
                />
              </div>
            </div>

            {perms.manageUsers && (
              <form
                onSubmit={(e) => void handleCreateUser(e)}
                className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-end"
              >
                <div className="sm:col-span-2 space-y-1">
                  <label htmlFor="adm-new-user-email" className="block text-[11px] font-semibold">
                    Create user email
                  </label>
                  <input
                    id="adm-new-user-email"
                    type="email"
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    placeholder="user@company.com"
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="adm-new-user-pwd" className="block text-[11px] font-semibold">
                    Strong password
                  </label>
                  <input
                    id="adm-new-user-pwd"
                    type="password"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="Min 8 chars + symbol"
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="adm-new-user-gb" className="block text-[11px] font-semibold">
                    Name / Credit GB
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="adm-new-user-gb"
                      type="text"
                      value={newUserDisplayName}
                      onChange={(e) => setNewUserDisplayName(e.target.value)}
                      placeholder="Name"
                      className="w-full h-10 px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      aria-label="Initial credit GB"
                      value={newUserCreditGb}
                      onChange={(e) => setNewUserCreditGb(e.target.value)}
                      className="w-16 h-10 px-2 rounded-lg border border-[#CBD5E1] bg-white font-mono text-xs"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="min-h-[40px] px-4 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{creatingUser ? 'Adding…' : 'Create User'}</span>
                </button>
              </form>
            )}

            {userFeedback && (
              <p className="text-xs font-medium text-[#15803D]">{userFeedback}</p>
            )}

            {filteredUsers.length === 0 ? (
              <p className="text-sm text-[#64748B]">No registered users found.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">User &amp; Email</th>
                      <th className="py-3 px-4 font-semibold">Referral Code</th>
                      <th className="py-3 px-4 font-semibold text-right">Transfers</th>
                      <th className="py-3 px-4 font-semibold text-right">Credit GB</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      {perms.manageUsers && (
                        <th className="py-3 px-4 font-semibold">Adjust Credit &amp; Status</th>
                      )}
                      <th className="py-3 px-4 font-semibold text-right">Inspect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredUsers.map((u) => {
                      const exprVal = creditExprByUid[u.uid] ?? String(u.creditGb);
                      const evalRes = evaluateArithmeticExpression(exprVal);
                      const isSelected = selectedUid === u.uid;
                      return (
                        <tr
                          key={u.uid}
                          className={isSelected ? 'bg-[#EFF6FF]/60' : 'bg-white'}
                        >
                          <td className="py-3 px-4">
                            <div className="font-semibold text-[#0B1220]">{u.displayName}</div>
                            <div className="font-mono text-[11px] text-[#475569]">
                              {u.email || u.username}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-[#0B1220]">{u.referralCode}</td>
                          <td className="py-3 px-4 font-mono text-right tabular-nums text-[#475569]">
                            {u.transferCount ?? 0}
                          </td>
                          <td className="py-3 px-4 font-mono text-right font-bold text-[#1D4ED8] tabular-nums">
                            {u.creditGb} GB
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold">
                              <span
                                className={
                                  u.status === 'active' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }
                              >
                                {u.status === 'active' ? 'Active' : 'Disabled'}
                              </span>
                            </div>
                            {u.monthlyBillingPaused && (
                              <span className="inline-block mt-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA]">
                                Billing paused
                              </span>
                            )}
                          </td>
                          {perms.manageUsers && (
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2 min-w-[250px]">
                                <input
                                  type="text"
                                  aria-label={`Credit GB for ${u.email || u.username}`}
                                  value={exprVal}
                                  onChange={(e) =>
                                    setCreditExprByUid((prev) => ({
                                      ...prev,
                                      [u.uid]: e.target.value,
                                    }))
                                  }
                                  className="flex-1 h-9 px-2.5 rounded-lg border border-[#CBD5E1] font-mono text-xs text-[#0B1220]"
                                />
                                <button
                                  type="button"
                                  disabled={userBusyUid === u.uid || !evalRes.ok}
                                  onClick={() =>
                                    evalRes.ok &&
                                    void handleUpdateUser(u, {
                                      creditGb: Math.max(0, Math.round(evalRes.value)),
                                    })
                                  }
                                  className="min-h-[34px] px-3 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                                >
                                  Save GB
                                </button>
                                <button
                                  type="button"
                                  disabled={userBusyUid === u.uid}
                                  onClick={() =>
                                    void handleUpdateUser(u, {
                                      status: u.status === 'active' ? 'disabled' : 'active',
                                    })
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] whitespace-nowrap"
                                >
                                  {u.status === 'active' ? 'Disable' : 'Enable'}
                                </button>
                              </div>
                            </td>
                          )}
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isSelected) {
                                    setSelectedUid(null);
                                    setInspectedDetails(null);
                                  } else {
                                    setInspectorTab('profile');
                                    void loadUserDetails(u.uid);
                                  }
                                }}
                                className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                                  isSelected
                                    ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white'
                                    : 'border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#F8FAFC]'
                                }`}
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{isSelected ? 'Close' : 'Inspect'}</span>
                              </button>
                              {perms.manageUsers && (
                                <button
                                  type="button"
                                  disabled={userBusyUid === u.uid}
                                  aria-label={`Delete user ${u.email || u.username}`}
                                  onClick={() => void handleDeleteUser(u)}
                                  className="min-h-[34px] min-w-[34px] rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center justify-center"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* User 360-degree Inspector Panel */}
            {selectedUid && (
              <div className="border border-[#BFDBFE] bg-[#F8FAFC] rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <UserCog className="w-5 h-5 text-[#1D4ED8]" />
                    <div>
                      <h3 className="text-sm font-bold text-[#0B1220]">
                        {inspectedDetails
                          ? `${inspectedDetails.user.displayName} (${
                              inspectedDetails.user.email || inspectedDetails.user.username
                            })`
                          : 'Loading user details…'}
                      </h3>
                      <p className="text-[11px] text-[#475569]">
                        Complete account view · passwords and password hashes are strictly hidden
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid(null);
                      setInspectedDetails(null);
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#475569] hover:text-[#0B1220] inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Close inspector</span>
                  </button>
                </div>

                {detailsError && (
                  <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                    {detailsError}
                  </p>
                )}

                {loadingDetails || !inspectedDetails ? (
                  <p className="text-xs text-[#475569]">Loading transfers, activity, and invoices…</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-3">
                      {(
                        [
                          { id: 'profile', label: 'Details & Password Reset' },
                          {
                            id: 'transfers',
                            label: `Sent Transfers (${inspectedDetails.transfers.length})`,
                          },
                          {
                            id: 'activity',
                            label: `User Activity (${inspectedDetails.activity.length})`,
                          },
                          {
                            id: 'billing',
                            label: `Billing & Invoices (${inspectedDetails.invoices.length})`,
                          },
                          {
                            id: 'rejections',
                            label: `Blocked Files (${inspectedDetails.securityRejections.length})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setInspectorTab(tab.id)}
                          className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold ${
                            inspectorTab === tab.id
                              ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                              : 'border-[#E2E8F0] bg-white text-[#475569]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {inspectorTab === 'profile' && (
                      <form
                        onSubmit={(e) => void handleSaveInspectedUser(e)}
                        className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-4"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div className="space-y-1">
                            <label htmlFor="adm-edit-name" className="block text-xs font-semibold">
                              Display name
                            </label>
                            <input
                              id="adm-edit-name"
                              type="text"
                              disabled={!perms.manageUsers}
                              value={editDisplayName}
                              onChange={(e) => setEditDisplayName(e.target.value)}
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] text-xs disabled:bg-[#F8FAFC]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="adm-edit-email" className="block text-xs font-semibold">
                              Email address
                            </label>
                            <input
                              id="adm-edit-email"
                              type="email"
                              disabled={!perms.manageUsers}
                              value={editEmail}
                              onChange={(e) => setEditEmail(e.target.value)}
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] text-xs disabled:bg-[#F8FAFC]"
                            />
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="adm-edit-status" className="block text-xs font-semibold">
                              Account status
                            </label>
                            <select
                              id="adm-edit-status"
                              disabled={!perms.manageUsers}
                              value={editStatus}
                              onChange={(e) =>
                                setEditStatus(e.target.value as 'active' | 'disabled')
                              }
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs disabled:bg-[#F8FAFC]"
                            >
                              <option value="active">Active</option>
                              <option value="disabled">Deactivated</option>
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label htmlFor="adm-edit-billing" className="block text-xs font-semibold">
                              Monthly billing access
                            </label>
                            <select
                              id="adm-edit-billing"
                              disabled={!perms.manageUsers}
                              value={editBillingPaused ? 'paused' : 'enabled'}
                              onChange={(e) => setEditBillingPaused(e.target.value === 'paused')}
                              className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs disabled:bg-[#F8FAFC]"
                            >
                              <option value="enabled">Monthly billing active</option>
                              <option value="paused">Monthly billing paused</option>
                            </select>
                          </div>
                        </div>

                        {perms.manageUsers && (
                          <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                            <label
                              htmlFor="adm-reset-pwd"
                              className="block text-xs font-semibold text-[#0B1220] inline-flex items-center gap-1.5"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-[#1D4ED8]" />
                              <span>Set new password (leave blank to keep current password)</span>
                            </label>
                            <input
                              id="adm-reset-pwd"
                              type="password"
                              value={resetNewPassword}
                              onChange={(e) => setResetNewPassword(e.target.value)}
                              placeholder="Write-only strong password (never readable)"
                              className="w-full sm:max-w-md h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                            />
                            {resetNewPassword.length > 0 && (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] pt-1">
                                <span
                                  className={
                                    resetPwdCheck.minLength ? 'text-[#15803D]' : 'text-[#64748B]'
                                  }
                                >
                                  8+ characters
                                </span>
                                <span
                                  className={
                                    resetPwdCheck.hasUpper && resetPwdCheck.hasLower
                                      ? 'text-[#15803D]'
                                      : 'text-[#64748B]'
                                  }
                                >
                                  Upper &amp; lowercase
                                </span>
                                <span
                                  className={
                                    resetPwdCheck.hasNumber ? 'text-[#15803D]' : 'text-[#64748B]'
                                  }
                                >
                                  Number
                                </span>
                                <span
                                  className={
                                    resetPwdCheck.hasSymbol ? 'text-[#15803D]' : 'text-[#64748B]'
                                  }
                                >
                                  Symbol
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {editUserError && (
                          <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                            {editUserError}
                          </p>
                        )}
                        {editUserFeedback && (
                          <p className="text-xs font-medium text-[#15803D]">{editUserFeedback}</p>
                        )}

                        {perms.manageUsers && (
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={savingUserEdit}
                              className="min-h-[38px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center gap-1.5"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>{savingUserEdit ? 'Saving…' : 'Save user changes'}</span>
                            </button>
                          </div>
                        )}
                      </form>
                    )}

                    {inspectorTab === 'passwords' && (
                      <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <h4 className="text-xs font-bold text-[#0B1220]">
                              Password Change History
                            </h4>
                            <p className="text-[11px] text-[#64748B]">
                              Tracks password change dates and reset events securely. Passwords remain hashed and inaccessible.
                            </p>
                          </div>
                        </div>
                        {(!inspectedDetails.user.passwordHistory ||
                          inspectedDetails.user.passwordHistory.length === 0) ? (
                          <p className="text-xs text-[#64748B] py-3">
                            No password change history recorded for this user yet.
                          </p>
                        ) : (
                          <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                                <tr>
                                  <th className="py-2.5 px-3 font-semibold">Change Date &amp; Time</th>
                                  <th className="py-2.5 px-3 font-semibold">Initiated By</th>
                                  <th className="py-2.5 px-3 font-semibold">Event Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E2E8F0]">
                                {inspectedDetails.user.passwordHistory.map((item) => (
                                  <tr key={item.id}>
                                    <td className="py-2.5 px-3 font-mono text-[#0B1220]">
                                      {formatAdminLogTimestamp(item.changedAt)}
                                    </td>
                                    <td className="py-2.5 px-3 text-[#475569]">
                                      {item.changedByLabel}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <span
                                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                          item.status === 'Reset by Admin'
                                            ? 'bg-[#FEF3C7] text-[#92400E]'
                                            : 'bg-[#DCFCE7] text-[#166534]'
                                        }`}
                                      >
                                        {item.status}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'transfers' && (
                      <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-xl">
                        {inspectedDetails.transfers.length === 0 ? (
                          <p className="p-4 text-xs text-[#64748B]">
                            No transfers recorded for this user yet.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                              <tr>
                                <th className="py-2.5 px-3 font-semibold">Code</th>
                                <th className="py-2.5 px-3 font-semibold">Mode</th>
                                <th className="py-2.5 px-3 font-semibold">Size</th>
                                <th className="py-2.5 px-3 font-semibold">Uploaded</th>
                                <th className="py-2.5 px-3 font-semibold">Expires</th>
                                <th className="py-2.5 px-3 font-semibold">Payment</th>
                                <th className="py-2.5 px-3 font-semibold">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {inspectedDetails.transfers.map((t) => (
                                <tr key={t.code}>
                                  <td className="py-2.5 px-3 font-mono font-bold">
                                    {t.code}
                                    <div className="font-sans font-normal text-[11px] text-[#64748B] truncate max-w-[180px]">
                                      {t.headline}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3">
                                    {t.mode === 'p2p' ? 'Direct P2P' : 'Server Upload'}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono">
                                    {formatBytes(t.totalBytes)}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#475569]">
                                    {formatAdminLogTimestamp(t.createdAt)}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#475569]">
                                    {t.expiresAt ? formatAdminLogTimestamp(t.expiresAt) : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono">
                                    {t.priceFormatted} ({t.paymentStatus})
                                  </td>
                                  <td className="py-2.5 px-3 capitalize">{t.status}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'activity' && (
                      <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-xl">
                        {inspectedDetails.activity.length === 0 ? (
                          <p className="p-4 text-xs text-[#64748B]">
                            No activity events recorded for this user yet.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                              <tr>
                                <th className="py-2.5 px-3 font-semibold">Action</th>
                                <th className="py-2.5 px-3 font-semibold">Details</th>
                                <th className="py-2.5 px-3 font-semibold">Actor</th>
                                <th className="py-2.5 px-3 font-semibold text-right">Time</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {inspectedDetails.activity.map((act) => (
                                <tr key={act.id}>
                                  <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                    {act.actionType.replace(/_/g, ' ')}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#475569]">{act.details}</td>
                                  <td className="py-2.5 px-3 font-mono text-[11px]">
                                    {act.actorLabel} ({act.actorRole})
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                                    {formatAdminLogTimestamp(act.timestamp)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'billing' && (
                      <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-xl">
                        {inspectedDetails.invoices.length === 0 ? (
                          <p className="p-4 text-xs text-[#64748B]">
                            No monthly billing invoices generated for this user yet.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                              <tr>
                                <th className="py-2.5 px-3 font-semibold">Month</th>
                                <th className="py-2.5 px-3 font-semibold">Usage</th>
                                <th className="py-2.5 px-3 font-semibold">Amount</th>
                                <th className="py-2.5 px-3 font-semibold">Due Date</th>
                                <th className="py-2.5 px-3 font-semibold">Status</th>
                                {perms.manageBilling && (
                                  <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {inspectedDetails.invoices.map((inv) => (
                                <tr key={inv.id}>
                                  <td className="py-2.5 px-3 font-mono font-bold">{inv.month}</td>
                                  <td className="py-2.5 px-3">
                                    {inv.transferCount} transfers · {inv.totalGb} GB
                                  </td>
                                  <td className="py-2.5 px-3 font-mono font-semibold">
                                    {inv.currency === 'INR' ? '₹' : '$'}
                                    {inv.amountDue} ({inv.gateway})
                                  </td>
                                  <td className="py-2.5 px-3 text-[#475569]">
                                    {formatAdminLogTimestamp(inv.dueAt)}
                                  </td>
                                  <td className="py-2.5 px-3 capitalize font-semibold">
                                    <span
                                      className={
                                        inv.status === 'paid'
                                          ? 'text-[#15803D]'
                                          : inv.status === 'paused' || inv.status === 'overdue'
                                          ? 'text-[#B91C1C]'
                                          : 'text-[#B45309]'
                                      }
                                    >
                                      {inv.status}
                                    </span>
                                  </td>
                                  {perms.manageBilling && (
                                    <td className="py-2.5 px-3 text-right">
                                      {inv.status !== 'paid' && (
                                        <button
                                          type="button"
                                          disabled={invoiceBusyId === inv.id}
                                          onClick={() => void handleMarkInvoicePaid(inv)}
                                          className="min-h-[30px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC]"
                                        >
                                          Mark paid
                                        </button>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                    {inspectorTab === 'rejections' && (
                      <div className="overflow-x-auto bg-white border border-[#E2E8F0] rounded-xl">
                        {inspectedDetails.securityRejections.length === 0 ? (
                          <p className="p-4 text-xs text-[#64748B]">
                            No blocked/unsafe files recorded for this user.
                          </p>
                        ) : (
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                              <tr>
                                <th className="py-2.5 px-3 font-semibold">Filename</th>
                                <th className="py-2.5 px-3 font-semibold">Category</th>
                                <th className="py-2.5 px-3 font-semibold">Mode</th>
                                <th className="py-2.5 px-3 font-semibold">Reason</th>
                                <th className="py-2.5 px-3 font-semibold text-right">Time</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {inspectedDetails.securityRejections.map((rej) => (
                                <tr key={rej.id}>
                                  <td className="py-2.5 px-3 font-mono font-semibold text-[#B91C1C]">
                                    {rej.filename}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    {rej.category.replace(/_/g, ' ')}
                                  </td>
                                  <td className="py-2.5 px-3 uppercase">{rej.mode}</td>
                                  <td className="py-2.5 px-3 text-[#475569]">{rej.reason}</td>
                                  <td className="py-2.5 px-3 font-mono text-[11px] text-right whitespace-nowrap">
                                    {formatAdminLogTimestamp(rej.createdAt)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Monthly Billing & Invoices Monitor */}
        {canViewInvoices && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Monthly Billing &amp; Invoices ({invoices.length})</span>
                </h2>
                <p className="text-xs text-[#475569]">
                  10-day grace window · unpaid invoices pause monthly billing automatically.
                </p>
              </div>
              {invoiceFeedback && (
                <span className="text-xs font-medium text-[#15803D]">{invoiceFeedback}</span>
              )}
            </div>

            {invoices.length === 0 ? (
              <p className="text-sm text-[#64748B]">No monthly invoices generated yet.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">User</th>
                      <th className="py-3 px-4 font-semibold">Month</th>
                      <th className="py-3 px-4 font-semibold">Usage</th>
                      <th className="py-3 px-4 font-semibold">Amount</th>
                      <th className="py-3 px-4 font-semibold">Due Date</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      {perms.manageBilling && (
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {invoices.map((inv) => (
                      <tr key={inv.id} className="bg-white">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0B1220]">
                            {inv.userDisplayName || inv.userId}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B]">
                            {inv.userEmail}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono font-bold">{inv.month}</td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          {inv.transferCount} transfers · {inv.totalGb} GB
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold">
                          {inv.currency === 'INR' ? '₹' : '$'}
                          {inv.amountDue} ({inv.gateway})
                        </td>
                        <td className="py-3 px-4 text-[#475569]">
                          {formatAdminLogTimestamp(inv.dueAt)}
                        </td>
                        <td className="py-3 px-4 font-semibold capitalize">
                          <span
                            className={
                              inv.status === 'paid'
                                ? 'text-[#15803D]'
                                : inv.status === 'paused' || inv.status === 'overdue'
                                ? 'text-[#B91C1C]'
                                : 'text-[#B45309]'
                            }
                          >
                            {inv.status}
                          </span>
                        </td>
                        {perms.manageBilling && (
                          <td className="py-3 px-4 text-right">
                            {inv.status !== 'paid' ? (
                              <button
                                type="button"
                                disabled={invoiceBusyId === inv.id}
                                onClick={() => void handleMarkInvoicePaid(inv)}
                                className="min-h-[32px] px-3 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC]"
                              >
                                Mark paid
                              </button>
                            ) : (
                              <span className="text-[11px] text-[#15803D] font-semibold">
                                Settled
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Security Rejected File Attempts */}
        {canViewRejections && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-[#B91C1C]" />
                <span>Security-Rejected File Attempts ({securityRejections.length})</span>
              </h2>
              <p className="text-xs text-[#475569]">
                Audit trail of blocked executables, double extensions, macros, scripts, and malware
                signatures intercepted before transfer.
              </p>
            </div>

            {securityRejections.length === 0 ? (
              <p className="text-sm text-[#64748B]">No blocked transfer attempts recorded yet.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FEF2F2] text-[#991B1B] border-b border-[#FECACA]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Rejected Filename</th>
                      <th className="py-3 px-4 font-semibold">User</th>
                      <th className="py-3 px-4 font-semibold">Category</th>
                      <th className="py-3 px-4 font-semibold">Reason</th>
                      <th className="py-3 px-4 font-semibold text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {securityRejections.map((rej) => (
                      <tr key={rej.id} className="bg-white">
                        <td className="py-3 px-4 font-mono font-semibold text-[#B91C1C]">
                          <span className="inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{rej.filename}</span>
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">{rej.actorLabel}</td>
                        <td className="py-3 px-4 capitalize">
                          {rej.category.replace(/_/g, ' ')} ({rej.mode.toUpperCase()})
                        </td>
                        <td className="py-3 px-4 text-[#475569]">{rej.reason}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                          {formatAdminLogTimestamp(rej.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Payout & Billing Settings (Shown strictly according to permissions) */}
        {(perms.managePayouts || perms.manageBilling) && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {perms.managePayouts && (
              <form
                onSubmit={(e) => void handleSavePayout(e)}
                className={`${
                  perms.manageBilling ? 'lg:col-span-7' : 'lg:col-span-12'
                } bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5`}
              >
                <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
                  <Landmark className="w-4 h-4 text-[#1D4ED8]" />
                  <h2>Client payment receiving account</h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adm-beneficiary"
                      className="block text-xs font-semibold text-[#0B1220]"
                    >
                      Beneficiary / Business name
                    </label>
                    <input
                      id="adm-beneficiary"
                      type="text"
                      value={beneficiaryName}
                      onChange={(e) => setBeneficiaryName(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm text-[#0B1220]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adm-inr-dest"
                      className="block text-xs font-semibold text-[#0B1220]"
                    >
                      INR UPI / Account ID
                    </label>
                    <input
                      id="adm-inr-dest"
                      type="text"
                      value={inrUpiOrAccount}
                      onChange={(e) => setInrUpiOrAccount(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] font-mono text-sm text-[#0B1220]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adm-usd-dest"
                      className="block text-xs font-semibold text-[#0B1220]"
                    >
                      USD destination / Stripe ID
                    </label>
                    <input
                      id="adm-usd-dest"
                      type="text"
                      value={usdDestination}
                      onChange={(e) => setUsdDestination(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] font-mono text-sm text-[#0B1220]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adm-payout-schedule"
                      className="block text-xs font-semibold text-[#0B1220]"
                    >
                      Settlement schedule
                    </label>
                    <select
                      id="adm-payout-schedule"
                      value={payoutSchedule}
                      onChange={(e) => setPayoutSchedule(e.target.value as PayoutSchedule)}
                      className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220]"
                    >
                      <option value="instant">Instant settlement</option>
                      <option value="daily_t1">Daily (T+1)</option>
                      <option value="weekly">Weekly</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  {payoutFeedback ? (
                    <span className="text-xs font-medium text-[#15803D] inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{payoutFeedback}</span>
                    </span>
                  ) : (
                    <span />
                  )}
                  <button
                    type="submit"
                    disabled={savingPayout}
                    className="min-h-[42px] px-5 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingPayout ? 'Saving…' : 'Save payout setup'}</span>
                  </button>
                </div>
              </form>
            )}

            {perms.manageBilling && (
              <form
                onSubmit={(e) => void handleSaveBilling(e)}
                className={`${
                  perms.managePayouts ? 'lg:col-span-5' : 'lg:col-span-12'
                } bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4`}
              >
                <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
                  <Sliders className="w-4 h-4 text-[#1D4ED8]" />
                  <h2>Per-GB billing rates</h2>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="adm-p2p-inr" className="block text-xs font-semibold">
                      P2P INR / GB
                    </label>
                    <input
                      id="adm-p2p-inr"
                      type="number"
                      value={p2pInrPerGb}
                      onChange={(e) => setP2pInrPerGb(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="adm-vault-inr" className="block text-xs font-semibold">
                      Server INR / GB
                    </label>
                    <input
                      id="adm-vault-inr"
                      type="number"
                      value={vaultInrPerGb}
                      onChange={(e) => setVaultInrPerGb(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="adm-p2p-usd" className="block text-xs font-semibold">
                      P2P USD / GB
                    </label>
                    <input
                      id="adm-p2p-usd"
                      type="number"
                      step="0.01"
                      value={p2pUsdPerGb}
                      onChange={(e) => setP2pUsdPerGb(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="adm-vault-usd" className="block text-xs font-semibold">
                      Server USD / GB
                    </label>
                    <input
                      id="adm-vault-usd"
                      type="number"
                      step="0.01"
                      value={vaultUsdPerGb}
                      onChange={(e) => setVaultUsdPerGb(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                    />
                  </div>
                </div>
                {billingFeedback && (
                  <p className="text-xs font-medium text-[#15803D]">{billingFeedback}</p>
                )}
                <button
                  type="submit"
                  disabled={savingBilling}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B]"
                >
                  {savingBilling ? 'Updating…' : 'Update billing rates'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Vault Transfers Monitor */}
        {perms.manageVault && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220]">Vault &amp; relay transfers</h2>
                <p className="text-xs text-[#475569]">
                  {vaultOverview
                    ? `${vaultOverview.summary.totalTransfers} total · ${formatBytes(
                        vaultOverview.summary.totalBytes
                      )}`
                    : 'Manage uploaded vault transfers.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadVault()}
                className="min-h-[36px] px-3 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC]"
              >
                Reload
              </button>
            </div>

            {vaultError && (
              <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                {vaultError}
              </p>
            )}

            {vaultOverview && vaultOverview.transfers.length > 0 ? (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Code</th>
                      <th className="py-3 px-4 font-semibold">Size</th>
                      <th className="py-3 px-4 font-semibold">Billing</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {vaultOverview.transfers.map((t) => (
                      <tr key={t.code} className="bg-white">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-[#0B1220]">{t.code}</div>
                          <div className="text-[11px] text-[#64748B] truncate max-w-[200px]">
                            {t.headline}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums">
                          {formatBytes(t.totalBytes)}
                        </td>
                        <td className="py-3 px-4 font-mono">{t.priceFormatted}</td>
                        <td className="py-3 px-4 capitalize">{t.status}</td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            {t.paymentStatus !== 'paid' && (
                              <button
                                type="button"
                                onClick={() => void handleVaultAction(t.code, 'mark_paid')}
                                className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold"
                              >
                                Mark paid
                              </button>
                            )}
                            {t.mode === 'server' && t.paymentStatus === 'paid' && t.files.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void triggerDirectFileDownloads(
                                    t.files.map((f) => ({
                                      code: t.code,
                                      index: f.index,
                                      name: f.name,
                                      url: `/api/transfers/${encodeURIComponent(
                                        t.code
                                      )}/download?index=${f.index}`,
                                    }))
                                  )
                                }
                                className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#1D4ED8] inline-flex items-center gap-1"
                              >
                                <FolderDown className="w-3.5 h-3.5" />
                                <span>Download</span>
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Delete transfer ${t.code}`}
                              onClick={() => void handleVaultAction(t.code, 'delete')}
                              className="min-h-[32px] min-w-[32px] rounded-lg border border-[#FECACA] text-[#B91C1C] inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[#64748B]">No active vault transfers found.</p>
            )}
          </div>
        )}

        {/* Activity Logs (Operational + Workspace User Activity) */}
        {perms.viewLogs && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#1D4ED8]" />
                  <span>
                    Workspace Activity Logs (
                    {logViewTab === 'operational'
                      ? filteredLogs.length
                      : filteredWorkspaceActivity.length}
                    )
                  </span>
                </h2>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setLogViewTab('operational')}
                    className={`min-h-[30px] px-3 rounded-lg border text-xs font-semibold ${
                      logViewTab === 'operational'
                        ? 'border-[#0B1220] bg-[#0B1220] text-white'
                        : 'border-[#E2E8F0] bg-white text-[#475569]'
                    }`}
                  >
                    Operational Log ({filteredLogs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setLogViewTab('user_activity')}
                    className={`min-h-[30px] px-3 rounded-lg border text-xs font-semibold ${
                      logViewTab === 'user_activity'
                        ? 'border-[#0B1220] bg-[#0B1220] text-white'
                        : 'border-[#E2E8F0] bg-white text-[#475569]'
                    }`}
                  >
                    User &amp; Transfer Activity ({filteredWorkspaceActivity.length})
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {logViewTab === 'operational' &&
                  (['all', 'billing_credits', 'payouts', 'vault', 'security'] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setLogFilter(cat)}
                      className={`min-h-[32px] px-3 rounded-lg border text-xs font-semibold ${
                        logFilter === cat
                          ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#475569]'
                      }`}
                    >
                      {cat === 'all'
                        ? 'All'
                        : cat === 'billing_credits'
                        ? 'Billing & Credits'
                        : cat === 'payouts'
                        ? 'Payouts'
                        : cat === 'security'
                        ? 'Security'
                        : 'Vault'}
                    </button>
                  ))}
                <input
                  type="search"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Filter logs…"
                  aria-label="Filter operational activity log"
                  className="h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs"
                />
              </div>
            </div>

            {logViewTab === 'operational' ? (
              filteredLogs.length === 0 ? (
                <p className="text-sm text-[#64748B]">No activity log entries recorded yet.</p>
              ) : (
                <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Action</th>
                        <th className="py-3 px-4 font-semibold">Target</th>
                        <th className="py-3 px-4 font-semibold">Details</th>
                        <th className="py-3 px-4 font-semibold">Actor</th>
                        <th className="py-3 px-4 font-semibold text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {filteredLogs.map((entry) => (
                        <tr key={entry.id} className="bg-white">
                          <td className="py-3 px-4 font-semibold text-[#0B1220] whitespace-nowrap">
                            {getAdminLogCategoryLabel(entry.category)} ·{' '}
                            {formatAdminLogActionLabel(entry.action)}
                          </td>
                          <td className="py-3 px-4 font-medium">{entry.targetLabel}</td>
                          <td className="py-3 px-4 text-[#475569]">{entry.details}</td>
                          <td className="py-3 px-4 font-mono text-[11px]">{entry.actorEmail}</td>
                          <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                            {formatAdminLogTimestamp(entry.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : filteredWorkspaceActivity.length === 0 ? (
              <p className="text-sm text-[#64748B]">No workspace user activity recorded yet.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Action</th>
                      <th className="py-3 px-4 font-semibold">User / Actor</th>
                      <th className="py-3 px-4 font-semibold">Target</th>
                      <th className="py-3 px-4 font-semibold">Details</th>
                      <th className="py-3 px-4 font-semibold text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredWorkspaceActivity.map((act) => (
                      <tr key={act.id} className="bg-white">
                        <td className="py-3 px-4 font-semibold text-[#0B1220] whitespace-nowrap">
                          {act.actionType.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {act.actorLabel} ({act.actorRole})
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#475569]">
                          {act.targetRecordId}
                        </td>
                        <td className="py-3 px-4 text-[#475569]">{act.details}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                          {formatAdminLogTimestamp(act.timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Workspace Reports & Exports */}
        {canViewReports && reportSummary && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Workspace Reports &amp; Exports</span>
                </h2>
                <p className="text-xs text-[#475569]">
                  Daily, weekly, and monthly transfer metrics, storage usage, and billing totals.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportReport('csv')}
                  className="min-h-[36px] px-3.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportReport('json')}
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <p className="text-[11px] text-[#64748B]">Active / Total Users</p>
                <p className="font-mono text-lg font-bold text-[#0B1220] mt-0.5 tabular-nums">
                  {reportSummary.users.active} / {reportSummary.users.total}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <p className="text-[11px] text-[#64748B]">Successful / Blocked Transfers</p>
                <p className="font-mono text-lg font-bold text-[#0B1220] mt-0.5 tabular-nums">
                  {reportSummary.transfers.successful} / {reportSummary.transfers.failedOrBlocked}
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <p className="text-[11px] text-[#64748B]">Active Storage / Billed GB</p>
                <p className="font-mono text-lg font-bold text-[#0B1220] mt-0.5 tabular-nums">
                  {formatBytes(reportSummary.storage.totalActiveBytes)} ({reportSummary.storage.totalBillableGb} GB)
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                <p className="text-[11px] text-[#64748B]">Collected Revenue</p>
                <p className="font-mono text-lg font-bold text-[#15803D] mt-0.5 tabular-nums">
                  ₹{reportSummary.revenue.paidInr.toLocaleString('en-IN')} · $
                  {reportSummary.revenue.paidUsd.toFixed(2)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {(
                [
                  { label: 'Last 24 Hours (Daily)', data: reportSummary.periods.daily },
                  { label: 'Last 7 Days (Weekly)', data: reportSummary.periods.weekly },
                  { label: 'Last 30 Days (Monthly)', data: reportSummary.periods.monthly },
                ] as const
              ).map((win) => (
                <div key={win.label} className="p-3.5 rounded-xl border border-[#E2E8F0] bg-white">
                  <p className="font-semibold text-[#0B1220] mb-1">{win.label}</p>
                  <p className="font-mono text-[#475569] tabular-nums">
                    Logins: {win.data.logins} · Transfers: {win.data.transfers} · Errors:{' '}
                    {win.data.errors} · Blocks: {win.data.rejections}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Error Monitoring */}
        {canViewRejections && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#B91C1C]" />
                  <span>Error Monitoring ({filteredErrors.length})</span>
                </h2>
                <p className="text-xs text-[#475569]">
                  Operational errors, login failures, permission blocks, and support diagnostics.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(['all', 'open', 'resolved'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setErrorStatusFilter(st)}
                    className={`min-h-[32px] px-3 rounded-lg border text-xs font-semibold capitalize ${
                      errorStatusFilter === st
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-white text-[#475569]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {filteredErrors.length === 0 ? (
              <p className="text-sm text-[#64748B]">No operational errors recorded.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Error ID</th>
                      <th className="py-3 px-4 font-semibold">Type</th>
                      <th className="py-3 px-4 font-semibold">Affected User</th>
                      <th className="py-3 px-4 font-semibold">Description</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredErrors.map((errItem) => (
                      <React.Fragment key={errItem.id}>
                        <tr className="bg-white">
                          <td className="py-3 px-4 font-mono font-bold text-[#0B1220] whitespace-nowrap">
                            {errItem.id}
                          </td>
                          <td className="py-3 px-4 capitalize whitespace-nowrap">
                            {errItem.errorType.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px]">{errItem.affectedUser}</td>
                          <td className="py-3 px-4 text-[#475569]">{errItem.description}</td>
                          <td className="py-3 px-4 font-semibold capitalize">
                            <span
                              className={
                                errItem.status === 'resolved' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                              }
                            >
                              {errItem.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedErrorId((prev) =>
                                    prev === errItem.id ? null : errItem.id
                                  )
                                }
                                className="min-h-[30px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC]"
                              >
                                {expandedErrorId === errItem.id ? 'Hide details' : 'View details'}
                              </button>
                              {errItem.status === 'open' && (
                                <button
                                  type="button"
                                  disabled={errorActionBusyId === errItem.id}
                                  onClick={() => void handleResolveError(errItem.id)}
                                  className="min-h-[30px] px-2.5 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50"
                                >
                                  {errorActionBusyId === errItem.id ? 'Resolving…' : 'Resolve'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {expandedErrorId === errItem.id && (
                          <tr className="bg-[#F8FAFC]">
                            <td colSpan={6} className="px-4 py-3 text-xs text-[#475569]">
                              <div className="flex flex-wrap justify-between gap-2">
                                <span>
                                  <strong>Details:</strong> {errItem.details || errItem.description}
                                </span>
                                <span className="font-mono text-[11px] text-[#64748B]">
                                  Logged {formatAdminLogTimestamp(errItem.createdAt)}
                                  {errItem.resolvedBy
                                    ? ` · Resolved by ${errItem.resolvedBy}`
                                    : ''}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
