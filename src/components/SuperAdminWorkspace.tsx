import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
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
  TrendingUp,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ActivityLogRecord,
  AdminActivityLogRecord,
  AdminAuditActionType,
  AdminAuditLogRecord,
  AdminPayoutConfig,
  AdminPermissions,
  AdminReportSummary,
  AdminVaultOverview,
  AuthAccount,
  InrCollectionMode,
  PayoutSchedule,
  PlatformBillingConfig,
  RoleSession,
  SecurityRejectionRecord,
  SuperAdminAnalyticsResponse,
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

function triggerDownloadText(filename: string, content: string, mimeType: string) {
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

const ADMIN_AUDIT_ACTION_OPTIONS: Array<{ value: AdminAuditActionType | 'all'; label: string }> = [
  { value: 'all', label: 'All Activities' },
  { value: 'admin_login', label: 'Admin Login' },
  { value: 'logout', label: 'Logout' },
  { value: 'dashboard_access', label: 'Dashboard Access' },
  { value: 'user_creation', label: 'User Creation' },
  { value: 'user_deletion', label: 'User Deletion' },
  { value: 'user_detail_editing', label: 'User Detail Editing' },
  { value: 'username_email_change', label: 'Username / Email Change' },
  { value: 'password_reset', label: 'Password Reset' },
  { value: 'file_upload_transfer', label: 'File Upload / Transfer' },
  { value: 'file_deletion', label: 'File Deletion' },
  { value: 'billing_payment_update', label: 'Billing / Payment Update' },
  { value: 'account_activation', label: 'Account Activation / Deactivation' },
  { value: 'permission_role_change', label: 'Permission / Role Change' },
];

interface SuperAdminWorkspaceProps {
  session: RoleSession;
  billingConfig: PlatformBillingConfig | null;
  onBillingUpdated?: (cfg: PlatformBillingConfig) => void;
  onLogout: () => void;
}

const PERMISSION_LABELS: Array<{ key: keyof AdminPermissions; label: string }> = [
  { key: 'viewUsers', label: 'View Users' },
  { key: 'manageUsers', label: 'Manage Users' },
  { key: 'manageBilling', label: 'Billing Rates' },
  { key: 'managePayouts', label: 'Payout Setup' },
  { key: 'manageVault', label: 'Vault Control' },
  { key: 'viewLogs', label: 'Activity Logs' },
];

const DEFAULT_NEW_PERMISSIONS: AdminPermissions = {
  viewUsers: true,
  manageUsers: false,
  manageBilling: false,
  managePayouts: false,
  manageVault: true,
  viewLogs: true,
};

const EMPTY_ANALYTICS: SuperAdminAnalyticsResponse = {
  ok: true,
  kpis: {
    totalUsers: 0,
    totalAdmins: 0,
    totalTransfers: 0,
    successfulTransfers: 0,
    rejectedFiles: 0,
    totalRevenueInr: 0,
    totalRevenueUsd: 0,
  },
  dailyActiveUsers: [],
  dailyTransfers: [],
};

export const SuperAdminWorkspace: React.FC<SuperAdminWorkspaceProps> = ({
  session,
  billingConfig,
  onBillingUpdated,
  onLogout,
}) => {
  const authHeaders = useMemo(
    () => ({ Authorization: `Bearer ${session.token}` }),
    [session.token]
  );

  const [admins, setAdmins] = useState<AuthAccount[]>([]);
  const [users, setUsers] = useState<AuthAccount[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [vaultOverview, setVaultOverview] = useState<AdminVaultOverview | null>(null);
  const [logs, setLogs] = useState<AdminActivityLogRecord[]>([]);
  const [activityRecords, setActivityRecords] = useState<ActivityLogRecord[]>([]);
  const [securityRejections, setSecurityRejections] = useState<SecurityRejectionRecord[]>([]);
  const [analytics, setAnalytics] = useState<SuperAdminAnalyticsResponse>(EMPTY_ANALYTICS);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // Create Admin form
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminDisplayName, setNewAdminDisplayName] = useState('');
  const [newAdminPerms, setNewAdminPerms] = useState<AdminPermissions>(DEFAULT_NEW_PERMISSIONS);
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [editingAdminPassUid, setEditingAdminPassUid] = useState<string | null>(null);
  const [adminResetPassword, setAdminResetPassword] = useState('');

  // User credits & status + detailed user editor
  const [creditExprByUid, setCreditExprByUid] = useState<Record<string, string>>({});
  const [userBusyUid, setUserBusyUid] = useState<string | null>(null);
  const [userFeedback, setUserFeedback] = useState<string | null>(null);
  const [editingUser, setEditingUser] = useState<AuthAccount | null>(null);
  const [editUserDisplayName, setEditUserDisplayName] = useState('');
  const [editUserEmail, setEditUserEmail] = useState('');
  const [editUserStatus, setEditUserStatus] = useState<'active' | 'disabled'>('active');
  const [editUserBillingPaused, setEditUserBillingPaused] = useState(false);
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserError, setEditUserError] = useState<string | null>(null);
  const [savingUserDrawer, setSavingUserDrawer] = useState(false);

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

  // Super admin password update
  const [ownNewPassword, setOwnNewPassword] = useState('');
  const [ownConfirmPassword, setOwnConfirmPassword] = useState('');
  const [ownPassBusy, setOwnPassBusy] = useState(false);
  const [ownPassFeedback, setOwnPassFeedback] = useState<string | null>(null);
  const [ownPassError, setOwnPassError] = useState<string | null>(null);

  // Vault & logs UI
  const [loadingVault, setLoadingVault] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [logViewTab, setLogViewTab] = useState<'activity' | 'admin'>('activity');
  const [logFilter, setLogFilter] = useState<AdminLogFilterCategory>('all');
  const [logSearch, setLogSearch] = useState('');
  const [copiedAdminUrlUid, setCopiedAdminUrlUid] = useState<string | null>(null);

  // Admin Activity Logs (Super Admin oversight)
  const [adminAuditLogs, setAdminAuditLogs] = useState<AdminAuditLogRecord[]>([]);
  const [auditAdminUid, setAuditAdminUid] = useState<string>('all');
  const [auditActivityFilter, setAuditActivityFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFromDate, setAuditFromDate] = useState('');
  const [auditToDate, setAuditToDate] = useState('');

  // Platform Reports & Error Monitoring
  const [reportSummary, setReportSummary] = useState<AdminReportSummary | null>(null);
  const [workspaceErrors, setWorkspaceErrors] = useState<WorkspaceErrorRecord[]>([]);
  const [errorStatusFilter, setErrorStatusFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [errorBusyId, setErrorBusyId] = useState<string | null>(null);

  const editUserPwdStrength = useMemo(
    () => validateStrongPassword(editUserPassword),
    [editUserPassword]
  );

  useEffect(() => {
    if (!billingConfig) return;
    setP2pInrPerGb(String(billingConfig.p2pInrPerGb));
    setVaultInrPerGb(String(billingConfig.vaultInrPerGb));
    setP2pUsdPerGb(String(billingConfig.p2pUsdPerGb));
    setVaultUsdPerGb(String(billingConfig.vaultUsdPerGb));
    setFreeWelcomeGb(String(billingConfig.freeWelcomeGb));
  }, [billingConfig]);

  const loadAnalytics = useCallback(async () => {
    setLoadingAnalytics(true);
    try {
      const res = await fetch('/api/super-admin/analytics', {
        headers: authHeaders,
        cache: 'no-store',
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      if (!res.ok) return;
      const body = (await res.json()) as SuperAdminAnalyticsResponse;
      if (body && body.ok && body.kpis) {
        setAnalytics(body);
      }
    } finally {
      setLoadingAnalytics(false);
    }
  }, [authHeaders, onLogout]);

  const loadAdmins = useCallback(async () => {
    const res = await fetch('/api/super-admin/admins', { headers: authHeaders, cache: 'no-store' });
    if (res.status === 401) {
      onLogout();
      return;
    }
    if (!res.ok) return;
    const body = (await res.json()) as { admins?: AuthAccount[] };
    if (Array.isArray(body.admins)) setAdmins(body.admins);
  }, [authHeaders, onLogout]);

  const loadUsers = useCallback(async () => {
    const res = await fetch('/api/super-admin/users', { headers: authHeaders, cache: 'no-store' });
    if (!res.ok) return;
    const body = (await res.json()) as { users?: AuthAccount[] };
    if (Array.isArray(body.users)) setUsers(body.users);
  }, [authHeaders]);

  const loadSettings = useCallback(async () => {
    const res = await fetch('/api/super-admin/settings', { headers: authHeaders, cache: 'no-store' });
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
  }, [authHeaders]);

  const loadVault = useCallback(async () => {
    setLoadingVault(true);
    setVaultError(null);
    try {
      const res = await fetch('/api/super-admin/transfers', {
        headers: authHeaders,
        cache: 'no-store',
      });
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
  }, [authHeaders]);

  const loadLogs = useCallback(async () => {
    const [logsRes, activityRes, rejRes] = await Promise.all([
      fetch('/api/super-admin/logs', { headers: authHeaders, cache: 'no-store' }),
      fetch('/api/super-admin/activity', { headers: authHeaders, cache: 'no-store' }),
      fetch('/api/super-admin/security-rejections', { headers: authHeaders, cache: 'no-store' }),
    ]);
    if (logsRes.ok) {
      const body = (await logsRes.json()) as { logs?: AdminActivityLogRecord[] };
      if (Array.isArray(body.logs)) setLogs(body.logs);
    }
    if (activityRes.ok) {
      const body = (await activityRes.json()) as { activity?: ActivityLogRecord[] };
      if (Array.isArray(body.activity)) setActivityRecords(body.activity);
    }
    if (rejRes.ok) {
      const body = (await rejRes.json()) as { rejections?: SecurityRejectionRecord[] };
      if (Array.isArray(body.rejections)) setSecurityRejections(body.rejections);
    }
  }, [authHeaders]);

  const loadAdminAuditLogs = useCallback(async () => {
    const params = new URLSearchParams();
    if (auditAdminUid !== 'all') params.set('adminUid', auditAdminUid);
    if (auditActivityFilter !== 'all') params.set('activity', auditActivityFilter);
    if (auditSearch.trim()) params.set('search', auditSearch.trim());
    if (auditFromDate) params.set('fromDate', auditFromDate);
    if (auditToDate) params.set('toDate', auditToDate);
    const res = await fetch(`/api/super-admin/admin-activity?${params.toString()}`, {
      headers: authHeaders,
      cache: 'no-store',
    });
    if (res.ok) {
      const body = (await res.json()) as { logs?: AdminAuditLogRecord[] };
      if (Array.isArray(body.logs)) setAdminAuditLogs(body.logs);
    }
  }, [authHeaders, auditAdminUid, auditActivityFilter, auditSearch, auditFromDate, auditToDate]);

  const loadReportsAndErrors = useCallback(async () => {
    const [repRes, errRes] = await Promise.all([
      fetch('/api/super-admin/reports', { headers: authHeaders, cache: 'no-store' }),
      fetch('/api/super-admin/errors', { headers: authHeaders, cache: 'no-store' }),
    ]);
    if (repRes.ok) {
      const body = (await repRes.json()) as AdminReportSummary;
      if (body && body.ok) setReportSummary(body);
    }
    if (errRes.ok) {
      const body = (await errRes.json()) as { errors?: WorkspaceErrorRecord[] };
      if (Array.isArray(body.errors)) setWorkspaceErrors(body.errors);
    }
  }, [authHeaders]);

  const refreshAll = useCallback(() => {
    void loadAnalytics();
    void loadAdmins();
    void loadUsers();
    void loadVault();
    void loadLogs();
    void loadAdminAuditLogs();
    void loadReportsAndErrors();
  }, [loadAnalytics, loadAdmins, loadUsers, loadVault, loadLogs, loadAdminAuditLogs, loadReportsAndErrors]);

  useEffect(() => {
    void loadAnalytics();
    void loadAdmins();
    void loadUsers();
    void loadSettings();
    void loadVault();
    void loadLogs();
    void loadReportsAndErrors();
  }, [loadAnalytics, loadAdmins, loadUsers, loadSettings, loadVault, loadLogs, loadReportsAndErrors]);

  useEffect(() => {
    void loadAdminAuditLogs();
  }, [loadAdminAuditLogs]);

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminFeedback(null);
    if (!newAdminUsername.trim() || !newAdminPassword) {
      setAdminError('Enter both username and password for the new admin.');
      return;
    }
    setCreatingAdmin(true);
    try {
      const res = await fetch('/api/super-admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          username: newAdminUsername.trim(),
          password: newAdminPassword,
          displayName: newAdminDisplayName.trim() || newAdminUsername.trim(),
          permissions: newAdminPerms,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; admin?: AuthAccount };
      if (!res.ok) throw new Error(body.error || 'Failed to create admin account.');
      if (body.admin) {
        await ActivityLogger.record(
          {
            userId: body.admin.uid,
            actorId: session.user.uid,
            actorRole: 'super_admin',
            actorLabel: session.user.username,
            actionType: 'role_changed',
            targetRecordId: body.admin.uid,
            details: `Super Admin created admin @${body.admin.username}`,
          },
          { token: session.token, skipServer: true }
        );
      }
      setNewAdminUsername('');
      setNewAdminPassword('');
      setNewAdminDisplayName('');
      setNewAdminPerms(DEFAULT_NEW_PERMISSIONS);
      setAdminFeedback(`Created admin account @${body.admin?.username}.`);
      refreshAll();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not create admin account.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const handlePatchAdmin = async (
    uid: string,
    patch: {
      status?: 'active' | 'disabled';
      permissions?: AdminPermissions;
      password?: string;
    }
  ) => {
    setAdminError(null);
    setAdminFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/admins/${encodeURIComponent(uid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(patch),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; admin?: AuthAccount };
      if (!res.ok) throw new Error(body.error || 'Could not update admin.');
      await ActivityLogger.record(
        {
          userId: uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: patch.password ? 'password_reset' : 'role_changed',
          targetRecordId: uid,
          details: `Updated admin @${body.admin?.username || uid}`,
        },
        { token: session.token, skipServer: true }
      );
      setAdminFeedback(`Updated admin @${body.admin?.username}.`);
      setEditingAdminPassUid(null);
      setAdminResetPassword('');
      refreshAll();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleDeleteAdmin = async (adm: AuthAccount) => {
    setAdminError(null);
    setAdminFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/admins/${encodeURIComponent(adm.uid)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!res.ok) throw new Error('Could not delete admin.');
      await ActivityLogger.record(
        {
          userId: adm.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: 'role_changed',
          targetRecordId: adm.uid,
          details: `Deleted admin @${adm.username}`,
        },
        { token: session.token, skipServer: true }
      );
      setAdminFeedback(`Deleted admin @${adm.username}.`);
      refreshAll();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleUpdateUser = async (
    user: AuthAccount,
    patch: { creditGb?: number; status?: 'active' | 'disabled' }
  ) => {
    setUserBusyUid(user.uid);
    setUserFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/users/${encodeURIComponent(user.uid)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(patch),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not update user.');
      await ActivityLogger.record(
        {
          userId: user.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType:
            patch.status !== undefined ? 'account_status_changed' : 'billing_updated',
          targetRecordId: user.uid,
          details:
            patch.status !== undefined
              ? `Super Admin set status=${patch.status} for ${user.email || user.username}`
              : `Super Admin updated credit=${patch.creditGb} GB for ${user.email || user.username}`,
        },
        { token: session.token, skipServer: true }
      );
      setUserFeedback(`Updated user ${user.email || user.username}.`);
      refreshAll();
    } catch (err) {
      setUserFeedback(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setUserBusyUid(null);
    }
  };

  const openUserDrawer = (u: AuthAccount) => {
    setEditingUser(u);
    setEditUserDisplayName(u.displayName);
    setEditUserEmail(u.email || u.username);
    setEditUserStatus(u.status);
    setEditUserBillingPaused(Boolean(u.monthlyBillingPaused));
    setEditUserPassword('');
    setEditUserError(null);
  };

  const handleSaveUserDrawer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditUserError(null);
    const emailCheck = validateEmailFormat(editUserEmail);
    if (!emailCheck.valid) {
      setEditUserError(emailCheck.error || 'Enter a valid email address.');
      return;
    }
    if (editUserPassword.length > 0 && !editUserPwdStrength.valid) {
      setEditUserError(
        editUserPwdStrength.error ||
          'New password must be 8+ chars with upper, lower, number, and symbol.'
      );
      return;
    }

    setSavingUserDrawer(true);
    try {
      const payload: Record<string, unknown> = {
        displayName: editUserDisplayName.trim() || editingUser.displayName,
        email: emailCheck.normalized,
        status: editUserStatus,
        monthlyBillingPaused: editUserBillingPaused,
      };
      if (editUserPassword.length > 0) {
        payload.newPassword = editUserPassword;
      }

      const res = await fetch(
        `/api/super-admin/users/${encodeURIComponent(editingUser.uid)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(payload),
        }
      );
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not update user account.');

      await ActivityLogger.record(
        {
          userId: editingUser.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: editUserPassword.length > 0 ? 'password_reset' : 'user_details_updated',
          targetRecordId: editingUser.uid,
          previousValue: editingUser.email || editingUser.username,
          updatedValue: emailCheck.normalized,
          details:
            editUserPassword.length > 0
              ? `Super Admin edited profile/email and reset password for ${emailCheck.normalized}`
              : `Super Admin updated details for ${emailCheck.normalized}`,
        },
        { token: session.token, skipServer: true }
      );

      setUserFeedback(`Saved account changes for ${emailCheck.normalized}.`);
      setEditingUser(null);
      setEditUserPassword('');
      refreshAll();
    } catch (err) {
      setEditUserError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSavingUserDrawer(false);
    }
  };

  const handleDeleteUser = async (user: AuthAccount) => {
    setUserBusyUid(user.uid);
    setUserFeedback(null);
    try {
      const res = await fetch(`/api/super-admin/users/${encodeURIComponent(user.uid)}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (!res.ok) throw new Error('Could not delete user.');
      await ActivityLogger.record(
        {
          userId: user.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: 'user_deleted',
          targetRecordId: user.uid,
          details: `Super Admin deleted user ${user.email || user.username}`,
        },
        { token: session.token, skipServer: true }
      );
      if (editingUser?.uid === user.uid) setEditingUser(null);
      setUserFeedback(`Deleted user ${user.email || user.username}.`);
      refreshAll();
    } catch (err) {
      setUserFeedback(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setUserBusyUid(null);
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
      const res = await fetch('/api/super-admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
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
      if (!res.ok) throw new Error('Could not save payout settings.');
      setPayoutFeedback('Client payment receiving account saved.');
      await ActivityLogger.record(
        {
          userId: session.user.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: 'payout_updated',
          targetRecordId: 'payoutConfig',
          details: `Super Admin updated payout config (${beneficiaryName.trim()})`,
        },
        { token: session.token, skipServer: true }
      );
      await loadLogs();
    } catch (err) {
      setPayoutFeedback(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSavingPayout(false);
    }
  };

  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBilling(true);
    setBillingFeedback(null);
    try {
      const res = await fetch('/api/super-admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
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
      const body = (await res.json().catch(() => ({}))) as { billing?: PlatformBillingConfig };
      if (!res.ok) throw new Error('Could not update billing rates.');
      if (body.billing) onBillingUpdated?.(body.billing);
      setBillingFeedback('Platform per-GB rates updated live.');
      await ActivityLogger.record(
        {
          userId: session.user.uid,
          actorId: session.user.uid,
          actorRole: 'super_admin',
          actorLabel: session.user.username,
          actionType: 'billing_updated',
          targetRecordId: 'billing',
          details: `Super Admin set P2P ₹${p2pInrPerGb}/GB & Server ₹${vaultInrPerGb}/GB`,
        },
        { token: session.token, skipServer: true }
      );
      await loadLogs();
    } catch (err) {
      setBillingFeedback(err instanceof Error ? err.message : 'Save failed.');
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
        const res = await fetch(`/api/super-admin/transfers/${encodeURIComponent(code)}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        if (!res.ok) throw new Error('Could not delete vault transfer.');
      } else {
        const res = await fetch(`/api/super-admin/transfers/${encodeURIComponent(code)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(
            action === 'mark_paid' ? { paymentStatus: 'paid' } : { status: 'delivered' }
          ),
        });
        if (!res.ok) throw new Error('Could not update transfer status.');
      }
      refreshAll();
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Vault action failed.');
    }
  };

  const handleOwnPasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setOwnPassError(null);
    setOwnPassFeedback(null);
    if (ownNewPassword.length < 6) {
      setOwnPassError('Password must be at least 6 characters.');
      return;
    }
    if (ownNewPassword !== ownConfirmPassword) {
      setOwnPassError('Passwords do not match.');
      return;
    }
    setOwnPassBusy(true);
    try {
      const res = await fetch('/api/super-admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ newPassword: ownNewPassword }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not update password.');
      setOwnNewPassword('');
      setOwnConfirmPassword('');
      setOwnPassFeedback('Super Admin password updated.');
      await loadLogs();
    } catch (err) {
      setOwnPassError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setOwnPassBusy(false);
    }
  };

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

  const filteredActivityRecords = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return activityRecords;
    return activityRecords.filter(
      (r) =>
        r.actorLabel.toLowerCase().includes(q) ||
        r.actionType.toLowerCase().includes(q) ||
        r.targetRecordId.toLowerCase().includes(q) ||
        r.details.toLowerCase().includes(q)
    );
  }, [activityRecords, logSearch]);

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] text-[#0B1220]">
      <header className="sticky top-0 z-30 bg-[#0B1220] text-white border-b border-[#1E293B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Shield className="w-5 h-5 text-[#60A5FA] shrink-0" />
            <span className="font-display text-base sm:text-lg font-extrabold tracking-tight truncate">
              File Share · Super Admin Dashboard
            </span>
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
        {/* Title & Refresh */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wide">
              Platform Governance · Super Admin
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
              Complete Platform Control
            </h1>
            <p className="text-xs text-[#475569]">
              Real-time analytics, 30-day activity &amp; transfer charts, admin RBAC permissions,
              user management, billing, and security audit logs.
            </p>
          </div>

          <button
            type="button"
            disabled={loadingVault || loadingAnalytics}
            onClick={refreshAll}
            className="min-h-[40px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <RefreshCw
              className={`w-4 h-4 ${loadingVault || loadingAnalytics ? 'animate-spin' : ''}`}
            />
            <span>Refresh platform data</span>
          </button>
        </div>

        {/* 6 Real KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Registered users</p>
            <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums mt-1">
              {analytics.kpis.totalUsers || users.length}
            </p>
            <p className="text-[11px] text-[#64748B] mt-0.5">Email-verified accounts</p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Total admins</p>
            <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums mt-1">
              {analytics.kpis.totalAdmins || admins.length}
            </p>
            <p className="text-[11px] text-[#64748B] mt-0.5">Delegated RBAC roles</p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Total transfers</p>
            <p className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums mt-1">
              {analytics.kpis.totalTransfers}
            </p>
            <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
              {formatBytes(vaultOverview?.summary.totalBytes ?? 0)}
            </p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Successful transfers</p>
            <p className="font-mono text-2xl font-bold text-[#15803D] tabular-nums mt-1">
              {analytics.kpis.successfulTransfers}
            </p>
            <p className="text-[11px] text-[#64748B] mt-0.5">Ready &amp; delivered</p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Rejected files</p>
            <p className="font-mono text-2xl font-bold text-[#B91C1C] tabular-nums mt-1">
              {analytics.kpis.rejectedFiles}
            </p>
            <p className="text-[11px] text-[#64748B] mt-0.5">Security blocks</p>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-4">
            <p className="text-xs text-[#64748B]">Total revenue</p>
            <p className="font-mono text-2xl font-bold text-[#1D4ED8] tabular-nums mt-1">
              ₹{analytics.kpis.totalRevenueInr.toLocaleString('en-IN')}
            </p>
            <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
              +${analytics.kpis.totalRevenueUsd.toFixed(2)} USD
            </p>
          </div>
        </div>

        {/* 30-Day Recharts Analytics Section */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Daily Active Users (Last 30 Days)</span>
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Unique active users recorded daily from activity logs.
                </p>
              </div>
              <span className="text-[11px] font-mono text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] px-2 py-1 rounded-lg">
                30d Line
              </span>
            </div>

            <div className="h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={analytics.dailyActiveUsers}
                  margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    minTickGap={18}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    width={32}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      borderColor: '#CBD5E1',
                      fontSize: 12,
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="activeUsers"
                    name="Active users"
                    stroke="#1D4ED8"
                    strokeWidth={2.5}
                    dot={false}
                    activeDot={{ r: 4, fill: '#1D4ED8' }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#0B1220]" />
                  <span>Total File Transfers (Last 30 Days)</span>
                </h2>
                <p className="text-xs text-[#475569] mt-0.5">
                  Daily transfer volume across Direct P2P &amp; Server Upload modes.
                </p>
              </div>
              <span className="text-[11px] font-mono text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] px-2 py-1 rounded-lg">
                30d Bar
              </span>
            </div>

            <div className="h-72 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.dailyTransfers}
                  margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    minTickGap={18}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    width={32}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      borderColor: '#CBD5E1',
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="transfers"
                    name="Transfers"
                    fill="#0B1220"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Admin Accounts & Permissions Manager */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#1D4ED8]" />
              <span>Admin Accounts &amp; Permissions ({admins.length})</span>
            </h2>
            <p className="text-xs text-[#475569]">
              Create, edit, enable/disable, or delete administrator accounts and assign granular
              dashboard permissions.
            </p>
          </div>

          <form
            onSubmit={(e) => void handleCreateAdmin(e)}
            className="space-y-4 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={newAdminUsername}
                onChange={(e) => setNewAdminUsername(e.target.value)}
                placeholder="Admin username (e.g. ops_admin)"
                aria-label="New admin username"
                className="h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0B1220]"
              />
              <input
                type="password"
                value={newAdminPassword}
                onChange={(e) => setNewAdminPassword(e.target.value)}
                placeholder="Admin password (min 6 chars)"
                aria-label="New admin password"
                className="h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0B1220]"
              />
              <input
                type="text"
                value={newAdminDisplayName}
                onChange={(e) => setNewAdminDisplayName(e.target.value)}
                placeholder="Display name (optional)"
                aria-label="New admin display name"
                className="h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#0B1220]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                {PERMISSION_LABELS.map((perm) => (
                  <label
                    key={perm.key}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0B1220] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={newAdminPerms[perm.key]}
                      onChange={(e) =>
                        setNewAdminPerms((prev) => ({ ...prev, [perm.key]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
                    />
                    <span>{perm.label}</span>
                  </label>
                ))}
              </div>
              <button
                type="submit"
                disabled={creatingAdmin}
                className="min-h-[42px] px-5 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-60 whitespace-nowrap"
              >
                {creatingAdmin ? 'Creating…' : 'Create Admin Account'}
              </button>
            </div>
          </form>

          {adminError && (
            <p role="alert" className="text-xs font-medium text-[#B91C1C]">
              {adminError}
            </p>
          )}
          {adminFeedback && (
            <p className="text-xs font-medium text-[#15803D]">{adminFeedback}</p>
          )}

          {admins.length === 0 ? (
            <p className="text-sm text-[#64748B]">
              No delegated admin accounts created yet. Create one above to enable /admin/login.
            </p>
          ) : (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Admin &amp; Unique ID</th>
                    <th className="py-3 px-4 font-semibold">Assigned Login URL</th>
                    <th className="py-3 px-4 font-semibold">Assigned Permissions</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {admins.map((adm) => {
                    const perms = adm.permissions || DEFAULT_NEW_PERMISSIONS;
                    const fullLoginUrl =
                      adm.adminLoginUrl && typeof window !== 'undefined'
                        ? `${window.location.origin}${adm.adminLoginUrl}`
                        : adm.adminLoginUrl || '/admin/login';
                    return (
                      <tr key={adm.uid} className="bg-white align-top">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-[#0B1220]">{adm.displayName}</span>
                            {adm.adminUniqueId && (
                              <span
                                data-testid={`admin-unique-id-${adm.username}`}
                                className="px-2 py-0.5 rounded-md bg-[#EFF6FF] border border-[#BFDBFE] font-mono text-[11px] font-bold text-[#1D4ED8]"
                              >
                                {adm.adminUniqueId}
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B]">@{adm.username}</div>
                        </td>
                        <td className="py-3 px-4">
                          {adm.adminLoginUrl ? (
                            <div className="space-y-1.5 max-w-[260px]">
                              <code className="block truncate px-2 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#0B1220]">
                                {adm.adminLoginUrl}
                              </code>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await navigator.clipboard.writeText(fullLoginUrl);
                                      setCopiedAdminUrlUid(adm.uid);
                                      window.setTimeout(() => setCopiedAdminUrlUid(null), 1600);
                                    } catch {
                                      // ignore
                                    }
                                  }}
                                  className="text-[11px] font-semibold text-[#1D4ED8] hover:underline inline-flex items-center gap-1"
                                >
                                  {copiedAdminUrlUid === adm.uid ? (
                                    <Check className="w-3 h-3" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{copiedAdminUrlUid === adm.uid ? 'Copied' : 'Copy URL'}</span>
                                </button>
                                <a
                                  href={adm.adminLoginUrl}
                                  className="text-[11px] font-semibold text-[#475569] hover:text-[#0B1220] inline-flex items-center gap-1"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Open</span>
                                </a>
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#64748B]">/admin/login</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-2.5">
                            {PERMISSION_LABELS.map((perm) => (
                              <label
                                key={perm.key}
                                className="inline-flex items-center gap-1 text-[11px] text-[#0B1220] cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(perms[perm.key])}
                                  onChange={(e) =>
                                    void handlePatchAdmin(adm.uid, {
                                      permissions: {
                                        ...perms,
                                        [perm.key]: e.target.checked,
                                      },
                                    })
                                  }
                                  className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#1D4ED8]"
                                />
                                <span>{perm.label}</span>
                              </label>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          <span
                            className={
                              adm.status === 'active' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                            }
                          >
                            {adm.status === 'active' ? 'Active' : 'Disabled'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            {editingAdminPassUid === adm.uid ? (
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="password"
                                  value={adminResetPassword}
                                  onChange={(e) => setAdminResetPassword(e.target.value)}
                                  placeholder="New password"
                                  className="h-8 w-32 px-2 rounded-lg border border-[#CBD5E1] text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePatchAdmin(adm.uid, {
                                      password: adminResetPassword,
                                    })
                                  }
                                  className="h-8 px-2.5 rounded-lg bg-[#0B1220] text-white text-xs font-semibold"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAdminPassUid(null);
                                    setAdminResetPassword('');
                                  }}
                                  className="h-8 px-2 rounded-lg border border-[#CBD5E1] text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAdminPassUid(adm.uid);
                                  setAdminResetPassword('');
                                }}
                                className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC]"
                              >
                                Reset Password
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void handlePatchAdmin(adm.uid, {
                                  status: adm.status === 'active' ? 'disabled' : 'active',
                                })
                              }
                              className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC]"
                            >
                              {adm.status === 'active' ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete admin ${adm.username}`}
                              onClick={() => void handleDeleteAdmin(adm)}
                              className="min-h-[32px] min-w-[32px] rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* All Registered Users & Credit / Account Manager */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <Users className="w-4 h-4 text-[#1D4ED8]" />
                <span>All Registered Users ({users.length})</span>
              </h2>
              <p className="text-xs text-[#475569] mt-0.5">
                Edit user details/email, reset passwords securely, adjust GB credits, pause billing,
                or remove accounts.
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

          {userFeedback && <p className="text-xs font-medium text-[#15803D]">{userFeedback}</p>}

          {filteredUsers.length === 0 ? (
            <p className="text-sm text-[#64748B]">No registered users found yet.</p>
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
                    <th className="py-3 px-4 font-semibold">Manage Account</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredUsers.map((u) => {
                    const exprVal = creditExprByUid[u.uid] ?? String(u.creditGb);
                    const evalRes = evaluateArithmeticExpression(exprVal);
                    return (
                      <tr key={u.uid} className="bg-white">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0B1220]">{u.displayName}</div>
                          <div className="font-mono text-[11px] text-[#475569]">
                            {u.email || u.username}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[#0B1220]">{u.referralCode}</td>
                        <td className="py-3 px-4 font-mono text-right tabular-nums text-[#475569]">
                          {u.transferCount ?? 0} · {formatBytes(u.totalTransferBytes ?? 0)}
                        </td>
                        <td className="py-3 px-4 font-mono text-right font-bold text-[#1D4ED8] tabular-nums">
                          {u.creditGb} GB
                        </td>
                        <td className="py-3 px-4 font-semibold">
                          <div>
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
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 min-w-[360px]">
                            <input
                              type="text"
                              aria-label={`Credit GB expression for ${u.email || u.username}`}
                              value={exprVal}
                              onChange={(e) =>
                                setCreditExprByUid((prev) => ({
                                  ...prev,
                                  [u.uid]: e.target.value,
                                }))
                              }
                              className="flex-1 h-9 px-2.5 rounded-lg border border-[#CBD5E1] font-mono text-xs"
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
                              onClick={() => openUserDrawer(u)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC] inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <UserCog className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={userBusyUid === u.uid}
                              onClick={() =>
                                void handleUpdateUser(u, {
                                  status: u.status === 'active' ? 'disabled' : 'active',
                                })
                              }
                              className="min-h-[34px] px-2.5 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC]"
                            >
                              {u.status === 'active' ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              disabled={userBusyUid === u.uid}
                              aria-label={`Delete user ${u.email || u.username}`}
                              onClick={() => void handleDeleteUser(u)}
                              className="min-h-[34px] min-w-[34px] rounded-lg border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Inline User Editor Drawer */}
          {editingUser && (
            <form
              onSubmit={(e) => void handleSaveUserDrawer(e)}
              className="border border-[#BFDBFE] bg-[#F8FAFC] rounded-2xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1220]">
                    Edit User Account · {editingUser.email || editingUser.username}
                  </h3>
                  <p className="text-[11px] text-[#475569]">
                    Update details, email, billing pause state, or set a new strong password (never
                    readable).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="min-h-[32px] px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label htmlFor="sa-edit-user-name" className="block text-xs font-semibold">
                    Display name
                  </label>
                  <input
                    id="sa-edit-user-name"
                    type="text"
                    value={editUserDisplayName}
                    onChange={(e) => setEditUserDisplayName(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-edit-user-email" className="block text-xs font-semibold">
                    Email address
                  </label>
                  <input
                    id="sa-edit-user-email"
                    type="email"
                    value={editUserEmail}
                    onChange={(e) => setEditUserEmail(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-edit-user-status" className="block text-xs font-semibold">
                    Status
                  </label>
                  <select
                    id="sa-edit-user-status"
                    value={editUserStatus}
                    onChange={(e) => setEditUserStatus(e.target.value as 'active' | 'disabled')}
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Deactivated</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-edit-user-billing" className="block text-xs font-semibold">
                    Monthly billing
                  </label>
                  <select
                    id="sa-edit-user-billing"
                    value={editUserBillingPaused ? 'paused' : 'active'}
                    onChange={(e) => setEditUserBillingPaused(e.target.value === 'paused')}
                    className="w-full h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                  >
                    <option value="active">Active</option>
                    <option value="paused">Paused</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sa-edit-user-pwd" className="block text-xs font-semibold">
                  Reset password (optional, write-only)
                </label>
                <input
                  id="sa-edit-user-pwd"
                  type="password"
                  value={editUserPassword}
                  onChange={(e) => setEditUserPassword(e.target.value)}
                  placeholder="Leave blank to keep existing password"
                  className="w-full sm:max-w-md h-10 px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                />
                {editUserPassword.length > 0 && (
                  <p
                    className={`text-[11px] font-medium ${
                      editUserPwdStrength.valid ? 'text-[#15803D]' : 'text-[#B45309]'
                    }`}
                  >
                    {editUserPwdStrength.valid
                      ? 'Strong password requirement met.'
                      : editUserPwdStrength.error}
                  </p>
                )}
              </div>

              {editUserError && (
                <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                  {editUserError}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingUserDrawer}
                  className="min-h-[38px] px-4 rounded-xl bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingUserDrawer ? 'Saving…' : 'Save user changes'}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Security Rejections Log */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
              <FileWarning className="w-4 h-4 text-[#B91C1C]" />
              <span>Security-Rejected File Attempts ({securityRejections.length})</span>
            </h2>
            <p className="text-xs text-[#475569]">
              Files blocked by browser + server magic-byte, archive, macro, script, and malware
              inspection.
            </p>
          </div>

          {securityRejections.length === 0 ? (
            <p className="text-sm text-[#64748B]">No malicious or blocked file attempts logged.</p>
          ) : (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FEF2F2] text-[#991B1B] border-b border-[#FECACA]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Filename</th>
                    <th className="py-3 px-4 font-semibold">Actor</th>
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

        {/* Payout Setup & Billing Rates */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={(e) => void handleSavePayout(e)}
            className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5"
          >
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
                <Landmark className="w-4 h-4 text-[#1D4ED8]" />
                <h2>Client payment receiving account</h2>
              </div>
              <p className="text-xs text-[#475569]">
                Configure where INR (Razorpay) and USD (Stripe) collections settle.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'upi_vpa', label: 'UPI VPA' },
                  { id: 'bank_account', label: 'Bank Account' },
                  { id: 'razorpay_merchant', label: 'Razorpay Merchant' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setInrCollectionMode(opt.id)}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    inrCollectionMode === opt.id
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E2E8F0] bg-white text-[#475569]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="sa-beneficiary" className="block text-xs font-semibold">
                  Beneficiary / Business name
                </label>
                <input
                  id="sa-beneficiary"
                  type="text"
                  value={beneficiaryName}
                  onChange={(e) => setBeneficiaryName(e.target.value)}
                  placeholder="e.g. Jalpi Digital Pvt Ltd"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sa-inr-label" className="block text-xs font-semibold">
                  Account label
                </label>
                <input
                  id="sa-inr-label"
                  type="text"
                  value={inrAccountLabel}
                  onChange={(e) => setInrAccountLabel(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sa-inr-dest" className="block text-xs font-semibold">
                  INR Receiving UPI / Account
                </label>
                <input
                  id="sa-inr-dest"
                  type="text"
                  value={inrUpiOrAccount}
                  onChange={(e) => setInrUpiOrAccount(e.target.value)}
                  placeholder="jalpi@okhdfcbank"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sa-inr-ifsc" className="block text-xs font-semibold">
                  IFSC (optional)
                </label>
                <input
                  id="sa-inr-ifsc"
                  type="text"
                  value={inrIfsc}
                  onChange={(e) => setInrIfsc(e.target.value.toUpperCase())}
                  placeholder="HDFC0000240"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] font-mono text-sm uppercase"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sa-usd-mode" className="block text-xs font-semibold">
                  USD channel
                </label>
                <select
                  id="sa-usd-mode"
                  value={usdCollectionMode}
                  onChange={(e) => setUsdCollectionMode(e.target.value as UsdCollectionMode)}
                  className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm"
                >
                  <option value="stripe_express">Stripe Connected Account</option>
                  <option value="bank_wire">USD Bank Wire / ACH</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="sa-usd-dest" className="block text-xs font-semibold">
                  USD destination / Stripe ID
                </label>
                <input
                  id="sa-usd-dest"
                  type="text"
                  value={usdDestination}
                  onChange={(e) => setUsdDestination(e.target.value)}
                  placeholder="acct_1QxJalpiUSD"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <label htmlFor="sa-schedule" className="text-xs font-semibold text-[#475569]">
                  Settlement:
                </label>
                <select
                  id="sa-schedule"
                  value={payoutSchedule}
                  onChange={(e) => setPayoutSchedule(e.target.value as PayoutSchedule)}
                  className="h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold"
                >
                  <option value="instant">Instant settlement</option>
                  <option value="daily_t1">Daily (T+1)</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={savingPayout}
                className="min-h-[44px] px-5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] inline-flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4" />
                <span>{savingPayout ? 'Saving…' : 'Save receiving setup'}</span>
              </button>
            </div>

            {payoutFeedback && (
              <div className="p-3 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-xs font-medium text-[#15803D] inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{payoutFeedback}</span>
              </div>
            )}
          </form>

          <form
            onSubmit={(e) => void handleSaveBilling(e)}
            className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5 flex flex-col justify-between"
          >
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
                  <Sliders className="w-4 h-4 text-[#1D4ED8]" />
                  <h2>Per-GB billing rates</h2>
                </div>
                <p className="text-xs text-[#475569]">
                  Live rates used across user Send &amp; Pricing tabs.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="sa-p2p-inr" className="block text-xs font-semibold">
                    P2P INR / GB
                  </label>
                  <input
                    id="sa-p2p-inr"
                    type="number"
                    value={p2pInrPerGb}
                    onChange={(e) => setP2pInrPerGb(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-vault-inr" className="block text-xs font-semibold">
                    Server INR / GB
                  </label>
                  <input
                    id="sa-vault-inr"
                    type="number"
                    value={vaultInrPerGb}
                    onChange={(e) => setVaultInrPerGb(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-p2p-usd" className="block text-xs font-semibold">
                    P2P USD / GB
                  </label>
                  <input
                    id="sa-p2p-usd"
                    type="number"
                    step="0.01"
                    value={p2pUsdPerGb}
                    onChange={(e) => setP2pUsdPerGb(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="sa-vault-usd" className="block text-xs font-semibold">
                    Server USD / GB
                  </label>
                  <input
                    id="sa-vault-usd"
                    type="number"
                    step="0.01"
                    value={vaultUsdPerGb}
                    onChange={(e) => setVaultUsdPerGb(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="sa-welcome-gb" className="block text-xs font-semibold">
                  Welcome &amp; referral credit (GB)
                </label>
                <input
                  id="sa-welcome-gb"
                  type="number"
                  value={freeWelcomeGb}
                  onChange={(e) => setFreeWelcomeGb(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-[#CBD5E1] font-mono text-sm"
                />
              </div>
            </div>

            <div className="space-y-3 pt-2">
              {billingFeedback && (
                <p className="text-xs font-medium text-[#15803D]">{billingFeedback}</p>
              )}
              <button
                type="submit"
                disabled={savingBilling}
                className="w-full min-h-[44px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] inline-flex items-center justify-center gap-2"
              >
                <Save className="w-4 h-4" />
                <span>{savingBilling ? 'Updating rates…' : 'Update live billing rates'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Vault Transfers Monitor */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#0B1220]">All vault &amp; relay transfers</h2>
              <p className="text-xs text-[#475569]">
                Live server registry for 7-day vault files and WebRTC relay rooms.
              </p>
            </div>
            <button
              type="button"
              disabled={loadingVault}
              onClick={() => void loadVault()}
              className="min-h-[36px] px-3 rounded-lg border border-[#CBD5E1] text-xs font-semibold hover:bg-[#F8FAFC] inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingVault ? 'animate-spin' : ''}`} />
              <span>Reload registry</span>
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
                    <th className="py-3 px-4 font-semibold">Files</th>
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
                        {t.fileCount} · {formatBytes(t.totalBytes)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold">{t.priceFormatted}</div>
                        <div
                          className={`text-[11px] font-semibold ${
                            t.paymentStatus === 'paid' ? 'text-[#15803D]' : 'text-[#B45309]'
                          }`}
                        >
                          {t.paymentStatus === 'paid' ? 'Paid' : t.paymentStatus.replace(/_/g, ' ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 capitalize text-[#475569]">{t.status}</td>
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
            <p className="text-sm text-[#64748B]">No active vault transfers on disk right now.</p>
          )}
        </div>

        {/* Super Admin Own Password Rotation */}
        <form
          onSubmit={(e) => void handleOwnPasswordUpdate(e)}
          className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4"
        >
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#1D4ED8]" />
              <span>Super Admin Credential Security</span>
            </h2>
            <p className="text-xs text-[#475569]">
              Rotate your Super Admin password (hashed with scrypt on the server).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="password"
              value={ownNewPassword}
              onChange={(e) => setOwnNewPassword(e.target.value)}
              placeholder="New Super Admin password"
              aria-label="New Super Admin password"
              className="h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm"
            />
            <input
              type="password"
              value={ownConfirmPassword}
              onChange={(e) => setOwnConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              aria-label="Confirm Super Admin password"
              className="h-11 px-3.5 rounded-xl border border-[#CBD5E1] text-sm"
            />
            <button
              type="submit"
              disabled={ownPassBusy}
              className="min-h-[44px] px-5 rounded-xl bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B]"
            >
              {ownPassBusy ? 'Saving…' : 'Update Super Admin Password'}
            </button>
          </div>
          {ownPassError && <p className="text-xs font-medium text-[#B91C1C]">{ownPassError}</p>}
          {ownPassFeedback && (
            <p className="text-xs font-medium text-[#15803D]">{ownPassFeedback}</p>
          )}
        </form>

        {/* Full Audit Activity Log */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#1D4ED8]" />
                <span>
                  Platform Activity Log (
                  {logViewTab === 'activity' ? activityRecords.length : logs.length})
                </span>
              </h2>
              <p className="text-xs text-[#475569]">
                Immutable audit trail across user events, security rejections, Admin changes, and
                Super Admin governance.
              </p>
            </div>
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search actor, target, or change…"
                aria-label="Search platform activity log"
                className="w-full h-10 pl-8 pr-3 rounded-xl border border-[#CBD5E1] text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex gap-2">
              <button
                type="button"
                onClick={() => setLogViewTab('activity')}
                className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold ${
                  logViewTab === 'activity'
                    ? 'border-[#0B1220] bg-[#0B1220] text-white'
                    : 'border-[#E2E8F0] bg-white text-[#475569]'
                }`}
              >
                Unified ActivityLogger ({filteredActivityRecords.length})
              </button>
              <button
                type="button"
                onClick={() => setLogViewTab('admin')}
                className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold ${
                  logViewTab === 'admin'
                    ? 'border-[#0B1220] bg-[#0B1220] text-white'
                    : 'border-[#E2E8F0] bg-white text-[#475569]'
                }`}
              >
                Admin Governance Log ({filteredLogs.length})
              </button>
            </div>

            {logViewTab === 'admin' && (
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'all', label: 'All events' },
                    { id: 'roles', label: 'Roles' },
                    { id: 'billing_credits', label: 'Billing & Credits' },
                    { id: 'payouts', label: 'Payouts' },
                    { id: 'vault', label: 'Vault' },
                    { id: 'security', label: 'Security' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLogFilter(tab.id)}
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold ${
                      logFilter === tab.id
                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#E2E8F0] bg-white text-[#475569]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {logViewTab === 'activity' ? (
            filteredActivityRecords.length === 0 ? (
              <p className="text-sm text-[#64748B]">No activity records logged yet.</p>
            ) : (
              <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Action Type</th>
                      <th className="py-3 px-4 font-semibold">Actor</th>
                      <th className="py-3 px-4 font-semibold">Details</th>
                      <th className="py-3 px-4 font-semibold">Before / After</th>
                      <th className="py-3 px-4 font-semibold text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {filteredActivityRecords.map((rec) => (
                      <tr key={rec.id} className="bg-white">
                        <td className="py-3 px-4 font-semibold whitespace-nowrap">
                          {rec.actionType.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                          {rec.actorLabel} ({rec.actorRole})
                        </td>
                        <td className="py-3 px-4 text-[#475569] max-w-[340px]">{rec.details}</td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#64748B]">
                          {rec.previousValue || rec.updatedValue
                            ? `${rec.previousValue ?? '—'} → ${rec.updatedValue ?? '—'}`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                          {formatAdminLogTimestamp(rec.timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredLogs.length === 0 ? (
            <p className="text-sm text-[#64748B]">No activity entries match this filter.</p>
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
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">
                        {getAdminLogCategoryLabel(entry.category)} ·{' '}
                        {formatAdminLogActionLabel(entry.action)}
                      </td>
                      <td className="py-3 px-4 font-medium max-w-[220px] truncate">
                        {entry.targetLabel}
                      </td>
                      <td className="py-3 px-4 text-[#475569] max-w-[340px]">{entry.details}</td>
                      <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                        {entry.actorEmail}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#64748B] text-right whitespace-nowrap">
                        {formatAdminLogTimestamp(entry.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Super Admin – Admin Activity Logs */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#1D4ED8]" />
                <span>Admin Activity Logs ({adminAuditLogs.length})</span>
              </h2>
              <p className="text-xs text-[#475569]">
                Per-admin audit trail scoped to Admins you created (login, user CRUD, detail
                edits, password resets, billing updates, and portal access).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <select
              aria-label="Filter by Admin"
              value={auditAdminUid}
              onChange={(e) => setAuditAdminUid(e.target.value)}
              className="h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs"
            >
              <option value="all">All Admins</option>
              {admins.map((adm) => (
                <option key={adm.uid} value={adm.uid}>
                  {adm.displayName} ({adm.adminUniqueId || adm.username})
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by Admin Activity"
              value={auditActivityFilter}
              onChange={(e) => setAuditActivityFilter(e.target.value)}
              className="h-10 px-3 rounded-xl border border-[#CBD5E1] bg-white text-xs"
            >
              {ADMIN_AUDIT_ACTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Search name, ID, or detail…"
              aria-label="Search admin activity logs"
              className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-xs"
            />
            <input
              type="date"
              aria-label="From date"
              value={auditFromDate}
              onChange={(e) => setAuditFromDate(e.target.value)}
              className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-xs"
            />
            <input
              type="date"
              aria-label="To date"
              value={auditToDate}
              onChange={(e) => setAuditToDate(e.target.value)}
              className="h-10 px-3 rounded-xl border border-[#CBD5E1] text-xs"
            />
          </div>

          {adminAuditLogs.length === 0 ? (
            <p className="text-sm text-[#64748B]">No admin activity entries match these filters.</p>
          ) : (
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Admin Name</th>
                    <th className="py-3 px-4 font-semibold">Admin Unique ID</th>
                    <th className="py-3 px-4 font-semibold">Activity</th>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold">Time</th>
                    <th className="py-3 px-4 font-semibold">Status</th>
                    <th className="py-3 px-4 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {adminAuditLogs.map((entry) => (
                    <tr key={entry.id} className="bg-white">
                      <td className="py-3 px-4 font-semibold text-[#0B1220] whitespace-nowrap">
                        {entry.adminName}
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-[#1D4ED8] whitespace-nowrap">
                        {entry.adminUniqueId}
                      </td>
                      <td className="py-3 px-4 capitalize whitespace-nowrap">
                        {entry.activity.replace(/_/g, ' ')}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                        {entry.date}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                        {entry.time}
                      </td>
                      <td className="py-3 px-4 font-semibold whitespace-nowrap">
                        <span
                          className={
                            entry.status === 'Success' ? 'text-[#15803D]' : 'text-[#B91C1C]'
                          }
                        >
                          {entry.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#475569]">{entry.details}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Platform Reports & Exports */}
        {reportSummary && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Platform Reports &amp; Exports</span>
                </h2>
                <p className="text-xs text-[#475569]">
                  Download complete platform usage, transfer volume, and billing revenue summaries.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const stamp = new Date().toISOString().slice(0, 10);
                    const rows = [
                      ['Metric', 'Value'],
                      ['Total Users', String(reportSummary.users.total)],
                      ['Active Users', String(reportSummary.users.active)],
                      ['Total Transfers', String(reportSummary.transfers.totalSentAndReceived)],
                      ['Successful Transfers', String(reportSummary.transfers.successful)],
                      ['Blocked Files', String(reportSummary.transfers.failedOrBlocked)],
                      ['Paid INR', String(reportSummary.revenue.paidInr)],
                      ['Paid USD', String(reportSummary.revenue.paidUsd)],
                    ];
                    const csv = rows
                      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
                      .join('\n');
                    triggerDownloadText(
                      `jalpi-platform-report-${stamp}.csv`,
                      csv,
                      'text/csv;charset=utf-8'
                    );
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#F8FAFC] inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const stamp = new Date().toISOString().slice(0, 10);
                    triggerDownloadText(
                      `jalpi-platform-report-${stamp}.json`,
                      JSON.stringify(reportSummary, null, 2),
                      'application/json'
                    );
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#0B1220] text-white text-xs font-semibold hover:bg-[#1E293B] inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              {(
                [
                  { label: 'Daily Window (24h)', data: reportSummary.periods.daily },
                  { label: 'Weekly Window (7d)', data: reportSummary.periods.weekly },
                  { label: 'Monthly Window (30d)', data: reportSummary.periods.monthly },
                ] as const
              ).map((w) => (
                <div key={w.label} className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <p className="font-semibold text-[#0B1220] mb-1">{w.label}</p>
                  <p className="font-mono text-[#475569] tabular-nums">
                    Logins: {w.data.logins} · Transfers: {w.data.transfers} · Errors:{' '}
                    {w.data.errors} · Blocks: {w.data.rejections}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Platform Error Monitoring */}
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#0B1220] inline-flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#B91C1C]" />
                <span>Platform Error Monitoring ({workspaceErrors.length})</span>
              </h2>
              <p className="text-xs text-[#475569]">
                System-wide errors, failed authentications, permission violations, and support
                incidents.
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

          {workspaceErrors.filter((e) => errorStatusFilter === 'all' || e.status === errorStatusFilter)
            .length === 0 ? (
            <p className="text-sm text-[#64748B]">No matching platform errors recorded.</p>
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
                  {workspaceErrors
                    .filter((e) => errorStatusFilter === 'all' || e.status === errorStatusFilter)
                    .map((errItem) => (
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
                                  disabled={errorBusyId === errItem.id}
                                  onClick={async () => {
                                    setErrorBusyId(errItem.id);
                                    try {
                                      const res = await fetch(
                                        `/api/super-admin/errors/${encodeURIComponent(errItem.id)}/resolve`,
                                        { method: 'POST', headers: authHeaders }
                                      );
                                      if (res.ok) await loadReportsAndErrors();
                                    } finally {
                                      setErrorBusyId(null);
                                    }
                                  }}
                                  className="min-h-[30px] px-2.5 rounded-lg bg-[#15803D] text-white text-xs font-semibold hover:bg-[#166534] disabled:opacity-50"
                                >
                                  {errorBusyId === errItem.id ? 'Resolving…' : 'Resolve'}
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
      </main>
    </div>
  );
};
