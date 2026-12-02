import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MonthlyInvoiceRecord } from '../src/types/jalpi.ts';
import {
  INVOICE_GRACE_DAYS,
  formatCurrencyAmount,
  isInvoicePastGracePeriod,
  shouldPauseMonthlyBilling,
  validateEmailFormat,
  validateStrongPassword,
} from '../src/utils/transferLogic.ts';

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 64;
export const MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 128;
export const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._@-]{2,63}$/;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);

export type RoleType = 'super_admin' | 'admin' | 'user';
export type AccountStatus = 'active' | 'disabled';

export interface AdminPermissions {
  viewUsers: boolean;
  manageUsers: boolean;
  manageBilling: boolean;
  managePayouts: boolean;
  manageVault: boolean;
  viewLogs: boolean;
}

export type AdminPermissionKey = keyof AdminPermissions;

export const DEFAULT_ADMIN_PERMISSIONS: AdminPermissions = {
  viewUsers: true,
  manageUsers: false,
  manageBilling: false,
  managePayouts: false,
  manageVault: true,
  viewLogs: true,
};

export interface PasswordHistoryEntry {
  id: string;
  changedAt: string;
  changedByLabel: string;
  status: 'Updated' | 'Reset by Admin' | 'Registered';
}

export interface StoredAccount {
  uid: string;
  username: string;
  email?: string;
  displayName: string;
  role: RoleType;
  status: AccountStatus;
  monthlyBillingPaused?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorSecret?: string;
  twoFactorPendingSecret?: string;
  twoFactorLastStep?: number;
  passwordHash: string;
  passwordHistory?: PasswordHistoryEntry[];
  permissions?: AdminPermissions;
  adminUniqueId?: string;
  adminSlug?: string;
  adminLoginUrl?: string;
  creditGb: number;
  preferredCurrency: 'INR' | 'USD';
  referralCode: string;
  referredByUid?: string;
  createdAt: string;
  updatedAt: string;
  createdByUid?: string;
}

export interface PublicAccountView {
  uid: string;
  username: string;
  email?: string;
  displayName: string;
  role: RoleType;
  status: AccountStatus;
  monthlyBillingPaused?: boolean;
  twoFactorEnabled?: boolean;
  permissions?: AdminPermissions;
  adminUniqueId?: string;
  adminSlug?: string;
  adminLoginUrl?: string;
  createdByUid?: string;
  creditGb: number;
  preferredCurrency: 'INR' | 'USD';
  referralCode: string;
  createdAt: string;
  updatedAt: string;
}

export interface SanitizeViewOptions {
  viewerRole?: RoleType;
  viewerUid?: string;
}

export interface RbacSessionClaims {
  uid: string;
  username: string;
  role: RoleType;
  adminSlug?: string;
  isEnvSuperAdmin?: boolean;
  iat: number;
  exp: number;
}

export interface VerifiedActor {
  ok: true;
  uid: string;
  username: string;
  displayName: string;
  role: RoleType;
  adminSlug?: string;
  permissions: AdminPermissions | null;
  isEnvSuperAdmin: boolean;
  account: PublicAccountView;
}

export interface SuperAdminAuthStatus {
  configured: boolean;
  needsBootstrap: boolean;
  envConfigured: boolean;
}

export interface UserPaymentMethodServer {
  id: string;
  ownerUid: string;
  label: string;
  region: 'IN' | 'GLOBAL';
  gateway: 'razorpay' | 'stripe';
  method: 'upi' | 'card' | 'netbanking' | 'wallet';
  detail: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserTransferHistoryServer {
  code: string;
  ownerUid: string;
  headline: string;
  fileCount: number;
  totalBytes: number;
  billedGb: number;
  creditAppliedGb: number;
  mode: 'p2p' | 'server';
  destination: string;
  currency: 'INR' | 'USD';
  priceAmount: number;
  priceFormatted: string;
  paymentGateway: 'razorpay' | 'stripe';
  paymentMethod: 'upi' | 'card' | 'netbanking' | 'wallet';
  payerRole: 'sender' | 'receiver' | 'monthly';
  paymentStatus: 'paid' | 'pending_receiver' | 'monthly_billed' | 'pending_upi';
  invoiceId?: string;
  status: 'ready' | 'uploading' | 'streaming' | 'delivered' | 'deleted';
  shareUrl: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserReferralServer {
  referredUid: string;
  referredLabel: string;
  referrerUid: string;
  referralCode: string;
  creditGb: number;
  referrerClaimed: boolean;
  referredClaimed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserWorkspaceStore {
  transfersByUid: Record<string, UserTransferHistoryServer[]>;
  paymentMethodsByUid: Record<string, UserPaymentMethodServer[]>;
  referralsByReferrerUid: Record<string, UserReferralServer[]>;
  invoicesByUid: Record<string, MonthlyInvoiceRecord[]>;
}

function getSessionSecret(overrideSecret?: string | Buffer): Buffer {
  if (overrideSecret) {
    return Buffer.isBuffer(overrideSecret)
      ? overrideSecret
      : Buffer.from(overrideSecret, 'utf8');
  }
  const envSecret =
    process.env.AUTH_SESSION_SECRET?.trim() || process.env.ADMIN_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return Buffer.from(envSecret, 'utf8');
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

export function validateUsernameInput(username: unknown): {
  valid: boolean;
  value: string;
  error?: string;
} {
  if (typeof username !== 'string') {
    return { valid: false, value: '', error: 'Username must be text.' };
  }
  const normalized = username.trim().toLowerCase();
  if (normalized.length < MIN_USERNAME_LENGTH || normalized.length > MAX_USERNAME_LENGTH) {
    return {
      valid: false,
      value: '',
      error: `Username must be ${MIN_USERNAME_LENGTH} to ${MAX_USERNAME_LENGTH} characters.`,
    };
  }
  if (!USERNAME_PATTERN.test(normalized)) {
    return {
      valid: false,
      value: '',
      error: 'Username may only use lowercase letters, numbers, dots, underscores, or hyphens.',
    };
  }
  return { valid: true, value: normalized };
}

export function validatePasswordInput(password: unknown): {
  valid: boolean;
  value: string;
  error?: string;
} {
  if (typeof password !== 'string') {
    return { valid: false, value: '', error: 'Password must be text.' };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      value: '',
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      value: '',
      error: `Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`,
    };
  }
  return { valid: true, value: password };
}

export function validateUserEmailAndStrongPassword(
  email: unknown,
  password: unknown
): { ok: true; email: string; password: string } | { ok: false; status: number; error: string } {
  const emailCheck = validateEmailFormat(String(email || ''));
  if (!emailCheck.valid) {
    return { ok: false, status: 400, error: emailCheck.error || 'Enter a valid email address.' };
  }
  const pwdCheck = validateStrongPassword(String(password || ''));
  if (!pwdCheck.valid) {
    return { ok: false, status: 400, error: pwdCheck.error || 'Password is too weak.' };
  }
  return { ok: true, email: emailCheck.normalized, password: String(password) };
}

export function normalizeAdminPermissions(
  input?: Partial<Record<AdminPermissionKey, unknown>>
): AdminPermissions {
  return {
    viewUsers: Boolean(input?.viewUsers),
    manageUsers: Boolean(input?.manageUsers),
    manageBilling: Boolean(input?.manageBilling),
    managePayouts: Boolean(input?.managePayouts),
    manageVault: Boolean(input?.manageVault),
    viewLogs: Boolean(input?.viewLogs),
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPasswordHash(password: string, storedHash: string): boolean {
  if (!password || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function canViewerSeeAdminUniqueId(
  account: Pick<StoredAccount, 'role' | 'createdByUid'>,
  options?: SanitizeViewOptions
): boolean {
  if (account.role !== 'admin') return false;
  if (options?.viewerRole !== 'super_admin') return false;
  if (!account.createdByUid) return true;
  return (
    account.createdByUid === options.viewerUid || options.viewerUid === 'env_super_admin'
  );
}

export function sanitizeAccountView(
  account: StoredAccount,
  options?: SanitizeViewOptions
): PublicAccountView {
  const showUniqueId = canViewerSeeAdminUniqueId(account, options);
  const showPortalUrl =
    account.role === 'admin' &&
    (options?.viewerRole === 'super_admin' ||
      (options?.viewerRole === 'admin' && options?.viewerUid === account.uid));

  return {
    uid: account.uid,
    username: account.username,
    ...(account.email ? { email: account.email } : {}),
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    ...(account.role === 'user'
      ? {
          monthlyBillingPaused: Boolean(account.monthlyBillingPaused),
          twoFactorEnabled: Boolean(account.twoFactorEnabled),
        }
      : {}),
    ...(account.role === 'admin'
      ? {
          permissions: normalizeAdminPermissions(account.permissions),
          ...(showPortalUrl && account.adminSlug ? { adminSlug: account.adminSlug } : {}),
          ...(showPortalUrl && account.adminLoginUrl ? { adminLoginUrl: account.adminLoginUrl } : {}),
          ...(showUniqueId && account.adminUniqueId ? { adminUniqueId: account.adminUniqueId } : {}),
          ...(showUniqueId && account.createdByUid ? { createdByUid: account.createdByUid } : {}),
        }
      : {}),
    creditGb: account.creditGb,
    preferredCurrency: account.preferredCurrency,
    referralCode: account.referralCode,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

export function generateNextAdminUniqueId(accounts: StoredAccount[]): string {
  let maxNum = 0;
  for (const acc of accounts) {
    if (acc.role === 'admin' && typeof acc.adminUniqueId === 'string') {
      const m = /^ADM(\d+)$/i.exec(acc.adminUniqueId.trim());
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
  }
  return `ADM${String(maxNum + 1).padStart(3, '0')}`;
}

export function generateUniqueAdminSlug(accounts: StoredAccount[], uniqueIdOrUsername: string): string {
  const base = uniqueIdOrUsername
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18) || 'admin';
  const existingSlugs = new Set(
    accounts.map((a) => (a.adminSlug || '').toLowerCase()).filter(Boolean)
  );
  let candidate = `${base}-${crypto.randomBytes(2).toString('hex')}`;
  while (existingSlugs.has(candidate)) {
    candidate = `${base}-${crypto.randomBytes(3).toString('hex')}`;
  }
  return candidate;
}

function generateUid(role: RoleType): string {
  const prefix = role === 'super_admin' ? 'sa' : role === 'admin' ? 'adm' : 'usr';
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function generateServerReferralCode(seed: string): string {
  const prefix = seed.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'JLP';
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix.length >= 2 ? prefix : 'JLP'}${rand}`.slice(0, 12);
}

function getAccountsFilePath(storageDir: string): string {
  return path.join(storageDir, 'accounts.json');
}

function getUserStoreFilePath(storageDir: string): string {
  return path.join(storageDir, 'user-store.json');
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readAccounts(storageDir: string): StoredAccount[] {
  const filePath = getAccountsFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    const accounts = parsed as StoredAccount[];
    let changed = false;
    for (const acc of accounts) {
      if (acc.role === 'admin') {
        if (!acc.adminUniqueId) {
          acc.adminUniqueId = generateNextAdminUniqueId(accounts);
          changed = true;
        }
        if (!acc.adminSlug) {
          acc.adminSlug = generateUniqueAdminSlug(accounts, acc.adminUniqueId);
          changed = true;
        }
        const expectedLoginUrl = `/admin/portal/${acc.adminSlug}/login`;
        if (acc.adminLoginUrl !== expectedLoginUrl) {
          acc.adminLoginUrl = expectedLoginUrl;
          changed = true;
        }
      }
    }
    if (changed) {
      atomicWriteJson(filePath, accounts);
    }
    return accounts;
  } catch {
    return [];
  }
}

export function writeAccounts(storageDir: string, accounts: StoredAccount[]): void {
  atomicWriteJson(getAccountsFilePath(storageDir), accounts);
}

export function readUserStore(storageDir: string): UserWorkspaceStore {
  const filePath = getUserStoreFilePath(storageDir);
  const empty: UserWorkspaceStore = {
    transfersByUid: {},
    paymentMethodsByUid: {},
    referralsByReferrerUid: {},
    invoicesByUid: {},
  };
  if (!fs.existsSync(filePath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<UserWorkspaceStore>;
    return {
      transfersByUid:
        parsed.transfersByUid && typeof parsed.transfersByUid === 'object'
          ? parsed.transfersByUid
          : {},
      paymentMethodsByUid:
        parsed.paymentMethodsByUid && typeof parsed.paymentMethodsByUid === 'object'
          ? parsed.paymentMethodsByUid
          : {},
      referralsByReferrerUid:
        parsed.referralsByReferrerUid && typeof parsed.referralsByReferrerUid === 'object'
          ? parsed.referralsByReferrerUid
          : {},
      invoicesByUid:
        parsed.invoicesByUid && typeof parsed.invoicesByUid === 'object'
          ? parsed.invoicesByUid
          : {},
    };
  } catch {
    return empty;
  }
}

export function writeUserStore(storageDir: string, store: UserWorkspaceStore): void {
  atomicWriteJson(getUserStoreFilePath(storageDir), store);
}

function getEnvSuperAdminConfig(): { username: string; passcode: string } | null {
  const passcode = process.env.SUPER_ADMIN_PASSCODE?.trim() || '';
  if (passcode.length < MIN_PASSWORD_LENGTH) {
    return null;
  }
  const rawUser = process.env.SUPER_ADMIN_USERNAME?.trim().toLowerCase() || 'superadmin';
  const usernameCheck = validateUsernameInput(rawUser);
  return {
    username: usernameCheck.valid ? usernameCheck.value : 'superadmin',
    passcode,
  };
}

export function getSuperAdminAuthStatus(storageDir: string): SuperAdminAuthStatus {
  const accounts = readAccounts(storageDir);
  const hasStoredSuperAdmin = accounts.some(
    (a) => a.role === 'super_admin' && a.status === 'active'
  );
  const envCfg = getEnvSuperAdminConfig();
  const configured = hasStoredSuperAdmin || Boolean(envCfg);
  return {
    configured,
    needsBootstrap: !configured,
    envConfigured: Boolean(envCfg),
  };
}

export function createAccountRecord(
  storageDir: string,
  params: {
    username?: string;
    email?: string;
    password: string;
    role: RoleType;
    displayName?: string;
    permissions?: Partial<Record<AdminPermissionKey, unknown>>;
    creditGb?: number;
    preferredCurrency?: 'INR' | 'USD';
    referredByCode?: string;
    createdByUid?: string;
  }
): { ok: true; account: StoredAccount } | { ok: false; status: number; error: string } {
  const accounts = readAccounts(storageDir);

  if (params.role === 'user') {
    const candidateEmail = String(params.email || params.username || '').trim();
    const check = validateUserEmailAndStrongPassword(candidateEmail, params.password);
    if (!check.ok) {
      return { ok: false, status: check.status, error: check.error };
    }

    if (
      accounts.some(
        (a) =>
          (a.email && a.email.toLowerCase() === check.email) ||
          a.username.toLowerCase() === check.email
      )
    ) {
      return { ok: false, status: 409, error: 'This email address is already registered.' };
    }

    const emailPrefix = check.email.split('@')[0] || 'user';
    const derivedDisplay =
      (params.displayName || emailPrefix).trim().slice(0, 80) || emailPrefix;
    const now = new Date().toISOString();
    let startingCredit = Math.max(0, Math.floor(Number(params.creditGb ?? 0)));
    let referredByUid: string | undefined;

    if (params.referredByCode) {
      const cleanRef = params.referredByCode.trim().toUpperCase();
      const referrer = accounts.find(
        (a) => a.role === 'user' && a.status === 'active' && a.referralCode === cleanRef
      );
      if (referrer) {
        referredByUid = referrer.uid;
        startingCredit += 1;
      }
    }

    const account: StoredAccount = {
      uid: generateUid('user'),
      username: check.email,
      email: check.email,
      displayName: derivedDisplay,
      role: 'user',
      status: 'active',
      monthlyBillingPaused: false,
      passwordHash: hashPassword(check.password),
      passwordHistory: [
        {
          id: `pwd-${Date.now()}`,
          changedAt: now,
          changedByLabel: params.createdByUid ? 'Admin' : 'User (Registration)',
          status: 'Registered',
        },
      ],
      creditGb: startingCredit,
      preferredCurrency: params.preferredCurrency === 'USD' ? 'USD' : 'INR',
      referralCode: generateServerReferralCode(emailPrefix),
      ...(referredByUid ? { referredByUid } : {}),
      createdAt: now,
      updatedAt: now,
      ...(params.createdByUid ? { createdByUid: params.createdByUid } : {}),
    };

    accounts.push(account);
    writeAccounts(storageDir, accounts);

    if (referredByUid) {
      const store = readUserStore(storageDir);
      const list = store.referralsByReferrerUid[referredByUid] || [];
      list.unshift({
        referredUid: account.uid,
        referredLabel: account.displayName,
        referrerUid: referredByUid,
        referralCode: params.referredByCode!.trim().toUpperCase(),
        creditGb: 1,
        referrerClaimed: false,
        referredClaimed: true,
        createdAt: now,
        updatedAt: now,
      });
      store.referralsByReferrerUid[referredByUid] = list;
      writeUserStore(storageDir, store);
    }

    return { ok: true, account };
  }

  const uCheck = validateUsernameInput(params.username);
  if (!uCheck.valid) {
    return { ok: false, status: 400, error: uCheck.error || 'Invalid username.' };
  }
  const pCheck = validatePasswordInput(params.password);
  if (!pCheck.valid) {
    return { ok: false, status: 400, error: pCheck.error || 'Invalid password.' };
  }

  if (accounts.some((a) => a.username === uCheck.value)) {
    return { ok: false, status: 409, error: 'That username is already registered.' };
  }

  const envCfg = getEnvSuperAdminConfig();
  if (envCfg && envCfg.username === uCheck.value) {
    return { ok: false, status: 409, error: 'That username is reserved.' };
  }

  const now = new Date().toISOString();
  const adminUniqueId =
    params.role === 'admin' ? generateNextAdminUniqueId(accounts) : undefined;
  const adminSlug =
    params.role === 'admin' && adminUniqueId
      ? generateUniqueAdminSlug(accounts, adminUniqueId)
      : undefined;
  const adminLoginUrl = adminSlug ? `/admin/portal/${adminSlug}/login` : undefined;

  const account: StoredAccount = {
    uid: generateUid(params.role),
    username: uCheck.value,
    displayName: (params.displayName || uCheck.value).trim().slice(0, 80) || uCheck.value,
    role: params.role,
    status: 'active',
    passwordHash: hashPassword(pCheck.value),
    ...(params.role === 'admin'
      ? {
          permissions: normalizeAdminPermissions(params.permissions ?? DEFAULT_ADMIN_PERMISSIONS),
          adminUniqueId,
          adminSlug,
          adminLoginUrl,
        }
      : {}),
    creditGb: 0,
    preferredCurrency: params.preferredCurrency === 'USD' ? 'USD' : 'INR',
    referralCode: '',
    createdAt: now,
    updatedAt: now,
    ...(params.createdByUid ? { createdByUid: params.createdByUid } : {}),
  };

  accounts.push(account);
  writeAccounts(storageDir, accounts);

  return { ok: true, account };
}

export function authenticateByRole(
  storageDir: string,
  expectedRole: RoleType,
  identifierInput: unknown,
  passwordInput: unknown
):
  | { ok: true; account: StoredAccount; isEnvSuperAdmin: boolean }
  | { ok: false; status: number; error: string } {
  const cleanIdentifier = typeof identifierInput === 'string' ? identifierInput.trim().toLowerCase() : '';
  if (!cleanIdentifier) {
    return {
      ok: false,
      status: 400,
      error: expectedRole === 'user' ? 'Enter a valid email address.' : 'Enter a valid username.',
    };
  }

  if (expectedRole === 'user') {
    const emailCheck = validateEmailFormat(cleanIdentifier);
    if (!emailCheck.valid) {
      return { ok: false, status: 400, error: emailCheck.error || 'Enter a valid email address.' };
    }
  } else {
    const uCheck = validateUsernameInput(cleanIdentifier);
    if (!uCheck.valid) {
      return { ok: false, status: 400, error: uCheck.error || 'Enter a valid username.' };
    }
  }

  const pCheck = validatePasswordInput(passwordInput);
  if (!pCheck.valid) {
    return { ok: false, status: 400, error: pCheck.error || 'Enter a valid password.' };
  }

  if (expectedRole === 'super_admin') {
    const envCfg = getEnvSuperAdminConfig();
    if (envCfg && cleanIdentifier === envCfg.username) {
      const a = Buffer.from(pCheck.value, 'utf8');
      const b = Buffer.from(envCfg.passcode, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const now = new Date().toISOString();
        return {
          ok: true,
          isEnvSuperAdmin: true,
          account: {
            uid: 'env_super_admin',
            username: envCfg.username,
            displayName: 'Platform Super Admin',
            role: 'super_admin',
            status: 'active',
            passwordHash: '',
            creditGb: 0,
            preferredCurrency: 'INR',
            referralCode: '',
            createdAt: now,
            updatedAt: now,
          },
        };
      }
      return { ok: false, status: 401, error: 'Invalid username or password.' };
    }
  }

  const accounts = readAccounts(storageDir);
  const found =
    expectedRole === 'user'
      ? accounts.find(
          (a) =>
            (a.email && a.email.toLowerCase() === cleanIdentifier) ||
            a.username.toLowerCase() === cleanIdentifier
        )
      : accounts.find((a) => a.username === cleanIdentifier);

  if (!found) {
    return {
      ok: false,
      status: 401,
      error: expectedRole === 'user' ? 'Invalid email or password.' : 'Invalid username or password.',
    };
  }

  if (!verifyPasswordHash(pCheck.value, found.passwordHash)) {
    return {
      ok: false,
      status: 401,
      error: expectedRole === 'user' ? 'Invalid email or password.' : 'Invalid username or password.',
    };
  }

  if (found.status !== 'active') {
    return {
      ok: false,
      status: 403,
      error: 'This account has been deactivated. Contact support or an administrator.',
    };
  }

  if (found.role !== expectedRole) {
    return {
      ok: false,
      status: 403,
      error: 'This account is not permitted to sign in through this portal.',
    };
  }

  return { ok: true, account: found, isEnvSuperAdmin: false };
}

export function refreshUserInvoicesAndPauseStatus(
  storageDir: string,
  uid: string,
  nowMs = Date.now()
): { invoices: MonthlyInvoiceRecord[]; monthlyBillingPaused: boolean; newlyPaused: boolean } {
  const store = readUserStore(storageDir);
  const list = store.invoicesByUid[uid] || [];
  let storeChanged = false;

  const updated = list.map((inv) => {
    if (inv.status === 'open' && isInvoicePastGracePeriod(inv, nowMs)) {
      storeChanged = true;
      return {
        ...inv,
        status: 'paused' as const,
        updatedAt: new Date(nowMs).toISOString(),
      };
    }
    return inv;
  });

  if (storeChanged) {
    store.invoicesByUid[uid] = updated;
    writeUserStore(storageDir, store);
  }

  const shouldPause = shouldPauseMonthlyBilling(updated, nowMs);
  const accounts = readAccounts(storageDir);
  const idx = accounts.findIndex((a) => a.uid === uid && a.role === 'user');
  let newlyPaused = false;
  if (idx !== -1 && Boolean(accounts[idx].monthlyBillingPaused) !== shouldPause) {
    newlyPaused = shouldPause && !accounts[idx].monthlyBillingPaused;
    accounts[idx].monthlyBillingPaused = shouldPause;
    accounts[idx].updatedAt = new Date(nowMs).toISOString();
    writeAccounts(storageDir, accounts);
  }

  return { invoices: updated, monthlyBillingPaused: shouldPause, newlyPaused };
}

export function addChargeToMonthlyInvoice(
  storageDir: string,
  params: {
    userId: string;
    currency: 'INR' | 'USD';
    gateway: 'razorpay' | 'stripe';
    chargeableGb: number;
    amountDue: number;
    nowMs?: number;
  }
): MonthlyInvoiceRecord {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const month = nowIso.slice(0, 7); // YYYY-MM

  const store = readUserStore(storageDir);
  const list = store.invoicesByUid[params.userId] || [];
  const existingIdx = list.findIndex(
    (inv) => inv.month === month && inv.currency === params.currency && inv.status === 'open'
  );

  if (existingIdx !== -1) {
    const existing = list[existingIdx];
    const nextAmount =
      params.currency === 'INR'
        ? Math.round(existing.amountDue + params.amountDue)
        : Math.round((existing.amountDue + params.amountDue) * 100) / 100;
    const updated: MonthlyInvoiceRecord = {
      ...existing,
      transferCount: existing.transferCount + 1,
      totalGb: existing.totalGb + Math.max(0, Math.round(params.chargeableGb)),
      amountDue: nextAmount,
      updatedAt: nowIso,
    };
    list[existingIdx] = updated;
    store.invoicesByUid[params.userId] = list;
    writeUserStore(storageDir, store);
    return updated;
  }

  // Monthly invoice due date = end of month + 10-day grace window
  const [yrStr, moStr] = month.split('-');
  const nextMonthStart = new Date(Date.UTC(Number(yrStr), Number(moStr), 1, 0, 0, 0));
  const issuedAt = nowIso;
  const dueAt = new Date(
    nextMonthStart.getTime() + INVOICE_GRACE_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  const invoice: MonthlyInvoiceRecord = {
    id: `inv_${month.replace('-', '')}_${crypto.randomBytes(3).toString('hex')}`,
    userId: params.userId,
    month,
    currency: params.currency,
    gateway: params.gateway,
    transferCount: 1,
    totalGb: Math.max(1, Math.round(params.chargeableGb)),
    amountDue:
      params.currency === 'INR'
        ? Math.round(params.amountDue)
        : Math.round(params.amountDue * 100) / 100,
    status: 'open',
    issuedAt,
    dueAt,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.invoicesByUid[params.userId] = [invoice, ...list];
  writeUserStore(storageDir, store);
  return invoice;
}

export function formatInvoiceAmount(invoice: Pick<MonthlyInvoiceRecord, 'amountDue' | 'currency'>): string {
  return formatCurrencyAmount(invoice.amountDue, invoice.currency);
}

export const ADMIN_SESSION_COOKIE_NAME = 'jalpi_admin_session';

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader || typeof cookieHeader !== 'string') return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      const val = part.slice(eq + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return undefined;
}

export function createRbacSessionToken(
  account: Pick<StoredAccount, 'uid' | 'username' | 'role' | 'adminSlug'>,
  options: { isEnvSuperAdmin?: boolean; ttlMs?: number; secretOverride?: string | Buffer; nowMs?: number } = {}
): { token: string; expiresAt: string; claims: RbacSessionClaims } {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
  const claims: RbacSessionClaims = {
    uid: account.uid,
    username: account.username,
    role: account.role,
    ...(account.role === 'admin' && account.adminSlug ? { adminSlug: account.adminSlug } : {}),
    ...(options.isEnvSuperAdmin ? { isEnvSuperAdmin: true } : {}),
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor((nowMs + Math.max(60_000, ttlMs)) / 1000),
  };

  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret(options.secretOverride))
    .update(`rbac1.${payloadB64}`)
    .digest('base64url');

  return {
    token: `rbac1.${payloadB64}.${sig}`,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    claims,
  };
}

export function createTwoFactorChallengeToken(
  uid: string,
  email: string,
  options: {
    authorizeDevice?: boolean;
    ttlMs?: number;
    secretOverride?: string | Buffer;
    nowMs?: number;
  } = {}
): string {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? 5 * 60_000;
  const payload = {
    uid,
    email,
    authorizeDevice: Boolean(options.authorizeDevice),
    purpose: 'user_2fa_login',
    exp: Math.floor((nowMs + ttlMs) / 1000),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret(options.secretOverride))
    .update(`tfa1.${payloadB64}`)
    .digest('base64url');
  return `tfa1.${payloadB64}.${sig}`;
}

export function verifyTwoFactorChallengeToken(
  token: string,
  secretOverride?: string | Buffer,
  nowMs = Date.now()
): { ok: true; uid: string; email: string; authorizeDevice: boolean } | { ok: false; error: string } {
  if (!token || typeof token !== 'string' || !token.startsWith('tfa1.')) {
    return { ok: false, error: '2FA challenge token is missing or invalid.' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'tfa1') {
    return { ok: false, error: 'Malformed 2FA challenge token.' };
  }
  const [, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(`tfa1.${payloadB64}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false, error: 'Invalid 2FA challenge signature.' };
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      authorizeDevice?: boolean;
      purpose?: string;
      exp?: number;
    };
    const nowSec = Math.floor(nowMs / 1000);
    if (
      parsed.purpose !== 'user_2fa_login' ||
      !parsed.uid ||
      !parsed.email ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return { ok: false, error: '2FA challenge expired. Sign in again with email and password.' };
    }
    return {
      ok: true,
      uid: parsed.uid,
      email: parsed.email,
      authorizeDevice: Boolean(parsed.authorizeDevice),
    };
  } catch {
    return { ok: false, error: 'Corrupt 2FA challenge token.' };
  }
}

export function verifyRbacSessionToken(
  token: string,
  secretOverride?: string | Buffer,
  nowMs = Date.now()
): { ok: true; claims: RbacSessionClaims } | { ok: false; error: string } {
  if (!token || typeof token !== 'string' || !token.startsWith('rbac1.')) {
    return { ok: false, error: 'Authentication token is missing or malformed.' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'rbac1') {
    return { ok: false, error: 'Malformed session token.' };
  }

  const [, payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(`rbac1.${payloadB64}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false, error: 'Invalid session signature.' };
  }

  let claims: RbacSessionClaims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as RbacSessionClaims;
  } catch {
    return { ok: false, error: 'Corrupt session token payload.' };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (
    !claims.uid ||
    !claims.username ||
    !['super_admin', 'admin', 'user'].includes(claims.role) ||
    typeof claims.exp !== 'number' ||
    claims.exp <= nowSec
  ) {
    return { ok: false, error: 'Session expired. Please sign in again.' };
  }

  return { ok: true, claims };
}

export function verifyRoleRequest(
  authHeader: string | undefined,
  storageDir: string,
  allowedRoles: RoleType[],
  requiredPermission?: AdminPermissionKey,
  secretOverride?: string | Buffer,
  options?: { cookieHeader?: string; expectedAdminSlug?: string }
): VerifiedActor | { ok: false; status: number; error: string } {
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else if (allowedRoles.includes('admin') && options?.cookieHeader) {
    token = parseCookieHeader(options.cookieHeader, ADMIN_SESSION_COOKIE_NAME) || '';
  }

  if (!token) {
    return { ok: false, status: 401, error: 'Sign-in required.' };
  }

  const verified = verifyRbacSessionToken(token, secretOverride);
  if (!verified.ok) {
    return { ok: false, status: 401, error: verified.error };
  }

  const { claims } = verified;
  if (!allowedRoles.includes(claims.role)) {
    return { ok: false, status: 403, error: 'Access denied for your role.' };
  }

  if (claims.isEnvSuperAdmin && claims.role === 'super_admin') {
    const envCfg = getEnvSuperAdminConfig();
    if (!envCfg || envCfg.username !== claims.username) {
      return { ok: false, status: 401, error: 'Super Admin session is no longer valid.' };
    }
    const now = new Date().toISOString();
    const account: PublicAccountView = {
      uid: 'env_super_admin',
      username: envCfg.username,
      displayName: 'Platform Super Admin',
      role: 'super_admin',
      status: 'active',
      creditGb: 0,
      preferredCurrency: 'INR',
      referralCode: '',
      createdAt: now,
      updatedAt: now,
    };
    return {
      ok: true,
      uid: account.uid,
      username: account.username,
      displayName: account.displayName,
      role: 'super_admin',
      permissions: null,
      isEnvSuperAdmin: true,
      account,
    };
  }

  const accounts = readAccounts(storageDir);
  const found = accounts.find((a) => a.uid === claims.uid);
  if (!found || found.status !== 'active') {
    return { ok: false, status: 401, error: 'Account is missing or disabled.' };
  }

  if (!allowedRoles.includes(found.role) || found.role !== claims.role) {
    return { ok: false, status: 403, error: 'Access denied for your role.' };
  }

  if (found.role === 'admin' && options?.expectedAdminSlug) {
    const cleanExpected = options.expectedAdminSlug.trim().toLowerCase();
    if (cleanExpected && found.adminSlug && found.adminSlug.toLowerCase() !== cleanExpected) {
      return {
        ok: false,
        status: 403,
        error: 'Access denied: this portal belongs to a different administrator.',
      };
    }
  }

  const permissions =
    found.role === 'admin' ? normalizeAdminPermissions(found.permissions) : null;

  if (requiredPermission && found.role === 'admin' && !permissions?.[requiredPermission]) {
    return {
      ok: false,
      status: 403,
      error: `Missing required permission: ${requiredPermission}.`,
    };
  }

  return {
    ok: true,
    uid: found.uid,
    username: found.username,
    displayName: found.displayName,
    role: found.role,
    ...(found.adminSlug ? { adminSlug: found.adminSlug } : {}),
    permissions,
    isEnvSuperAdmin: false,
    account: sanitizeAccountView(found, { viewerRole: found.role, viewerUid: found.uid }),
  };
}

const loginFailures = new Map<string, { count: number; resetAt: number }>();
const MAX_LOGIN_FAILURES = 6;
const LOCKOUT_WINDOW_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(keyInput: string, nowMs = Date.now()): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const key = (keyInput || 'unknown').trim();
  const entry = loginFailures.get(key);
  if (!entry) return { allowed: true, retryAfterSeconds: 0 };
  if (nowMs >= entry.resetAt) {
    loginFailures.delete(key);
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (entry.count >= MAX_LOGIN_FAILURES) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000)),
    };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordLoginFailure(keyInput: string, nowMs = Date.now()): void {
  const key = (keyInput || 'unknown').trim();
  const entry = loginFailures.get(key);
  if (!entry || nowMs >= entry.resetAt) {
    loginFailures.set(key, { count: 1, resetAt: nowMs + LOCKOUT_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

export function clearLoginFailures(keyInput: string): void {
  const key = (keyInput || 'unknown').trim();
  loginFailures.delete(key);
}
