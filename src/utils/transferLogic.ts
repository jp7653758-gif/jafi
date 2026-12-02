import type {
  ActivityActionType,
  ActivityLogRecord,
  AdminActivityAction,
  AdminActivityCategory,
  AdminActivityLogRecord,
  BillingRegion,
  CurrencyCode,
  DeliveryMode,
  MonthlyInvoiceRecord,
  PaymentGateway,
  PaymentMethodType,
  SecurityRejectionRecord,
  TransferHistoryRecord,
} from '../types/jalpi';

export const GB_IN_BYTES = 1024 * 1024 * 1024;
export const TB_IN_BYTES = 1024 * GB_IN_BYTES;
export const MAX_P2P_BYTES = 20 * TB_IN_BYTES; // 20 TB
export const MAX_SERVER_UPLOAD_BYTES = 50 * GB_IN_BYTES; // 50 GB
export const MAX_SERVER_FILES = 2000;
export const P2P_EXPIRY_HOURS = 24;
export const SERVER_EXPIRY_DAYS = 7;
export const INVOICE_GRACE_DAYS = 10;
export const MAX_BILLED_GB = 25000;
export const BLUEPRINT_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface CurrencyRateConfig {
  currency: CurrencyCode;
  region: BillingRegion;
  gateway: PaymentGateway;
  symbol: string;
  p2pPerGb: number;
  vaultPerGb: number;
  allowedMethods: PaymentMethodType[];
}

export const CURRENCY_RATES: Record<CurrencyCode, CurrencyRateConfig> = {
  INR: {
    currency: 'INR',
    region: 'IN',
    gateway: 'razorpay',
    symbol: '₹',
    p2pPerGb: 1,
    vaultPerGb: 2,
    allowedMethods: ['upi', 'card', 'netbanking', 'wallet'],
  },
  USD: {
    currency: 'USD',
    region: 'GLOBAL',
    gateway: 'stripe',
    symbol: '$',
    p2pPerGb: 0.02,
    vaultPerGb: 0.04,
    allowedMethods: ['card', 'wallet'],
  },
};

export interface TransferQuote {
  billedGb: number;
  ratePerGb: number;
  creditAppliedGb: number;
  chargeableGb: number;
  subtotalAmount: number;
  discountAmount: number;
  finalAmount: number;
  formattedSubtotal: string;
  formattedFinal: string;
  currency: CurrencyCode;
  region: BillingRegion;
  gateway: PaymentGateway;
}

export function validateEmailFormat(email: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized || normalized.length > 320 || !EMAIL_PATTERN.test(normalized)) {
    return { valid: false, normalized, error: 'Enter a valid email address.' };
  }
  return { valid: true, normalized };
}

export interface PasswordStrengthResult {
  valid: boolean;
  minLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
  error?: string;
}

export function validateStrongPassword(password: string): PasswordStrengthResult {
  const pwd = typeof password === 'string' ? password : '';
  const minLength = pwd.length >= 8;
  const hasUpper = /[A-Z]/.test(pwd);
  const hasLower = /[a-z]/.test(pwd);
  const hasNumber = /[0-9]/.test(pwd);
  const hasSymbol = /[^A-Za-z0-9]/.test(pwd);
  const valid = minLength && hasUpper && hasLower && hasNumber && hasSymbol && pwd.length <= 128;

  let error: string | undefined;
  if (!valid) {
    error =
      'Password must be 8–128 characters and include uppercase, lowercase, a number, and a special character.';
  }
  return {
    valid,
    minLength,
    hasUpper,
    hasLower,
    hasNumber,
    hasSymbol,
    ...(error ? { error } : {}),
  };
}

export function validateTransferLimits(params: {
  mode: DeliveryMode;
  fileCount: number;
  totalBytes: number;
}): { valid: boolean; error?: string } {
  if (params.fileCount < 1) {
    return { valid: false, error: 'Select at least one file to transfer.' };
  }
  if (params.mode === 'server') {
    if (params.fileCount > MAX_SERVER_FILES) {
      return {
        valid: false,
        error: `Server Upload supports up to ${MAX_SERVER_FILES.toLocaleString()} files per transfer.`,
      };
    }
    if (params.totalBytes > MAX_SERVER_UPLOAD_BYTES) {
      return {
        valid: false,
        error: 'Server Upload maximum transfer size is 50 GB. Switch to Direct P2P (up to 20 TB) for larger payloads.',
      };
    }
  } else {
    if (params.totalBytes > MAX_P2P_BYTES) {
      return {
        valid: false,
        error: 'Direct P2P maximum transfer size is 20 TB.',
      };
    }
  }
  return { valid: true };
}

export function calculateBilledGb(totalBytes: number): number {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) {
    return 1;
  }
  return Math.min(MAX_BILLED_GB, Math.max(1, Math.ceil(totalBytes / GB_IN_BYTES)));
}

export function formatCurrencyAmount(amount: number, currency: CurrencyCode): string {
  const rounded = currency === 'INR' ? Math.round(amount) : Math.round(amount * 100) / 100;
  if (currency === 'INR') {
    return `₹${rounded.toLocaleString('en-IN')}`;
  }
  return `$${rounded.toFixed(2)}`;
}

export type ArithmeticEvalResult =
  | {
      ok: true;
      value: number;
      formatted: string;
      isExpression: boolean;
    }
  | {
      ok: false;
      value: null;
      error: string;
      isExpression: boolean;
    };

type ArithmeticToken =
  | { kind: 'num'; value: number }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' }
  | { kind: 'paren'; value: '(' | ')' };

export function evaluateArithmeticExpression(rawInput: string): ArithmeticEvalResult {
  const trimmed = rawInput.trim();
  const normalized = (trimmed.startsWith('=') ? trimmed.slice(1) : trimmed)
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '')
    .trim();

  if (!normalized) {
    return { ok: false, value: null, error: 'Enter a number or arithmetic expression.', isExpression: false };
  }
  if (normalized.length > 200) {
    return { ok: false, value: null, error: 'Expression is too long (max 200 characters).', isExpression: true };
  }

  const tokens: ArithmeticToken[] = [];
  let i = 0;
  let hasBinaryOp = false;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let end = i;
      let dotCount = 0;
      while (end < normalized.length) {
        const c = normalized[end];
        if (c >= '0' && c <= '9') {
          end++;
        } else if (c === '.') {
          dotCount++;
          if (dotCount > 1) {
            return { ok: false, value: null, error: 'Invalid decimal number.', isExpression: true };
          }
          end++;
        } else {
          break;
        }
      }
      const numStr = normalized.slice(i, end);
      if (numStr === '.') {
        return { ok: false, value: null, error: 'Invalid decimal point.', isExpression: true };
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        return { ok: false, value: null, error: 'Number out of range.', isExpression: true };
      }
      tokens.push({ kind: 'num', value: parsed });
      i = end;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', value: ch });
      hasBinaryOp = true;
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'paren', value: ch });
      hasBinaryOp = true;
      i++;
      continue;
    }
    return {
      ok: false,
      value: null,
      error: `Unsupported character "${ch}". Use numbers and + - * / ( ).`,
      isExpression: true,
    };
  }

  let cursor = 0;

  const parseExpression = (): number => {
    let left = parseTerm();
    while (cursor < tokens.length) {
      const tok = tokens[cursor];
      if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        cursor++;
        const right = parseTerm();
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (cursor < tokens.length) {
      const tok = tokens[cursor];
      if (tok.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        cursor++;
        const right = parseFactor();
        if (tok.value === '/') {
          if (right === 0) {
            throw new Error('Division by zero is not allowed.');
          }
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): number => {
    const tok = tokens[cursor];
    if (!tok) {
      throw new Error('Incomplete arithmetic expression.');
    }
    if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      cursor++;
      const operand = parseFactor();
      return tok.value === '-' ? -operand : operand;
    }
    if (tok.kind === 'paren' && tok.value === '(') {
      cursor++;
      const inner = parseExpression();
      const close = tokens[cursor];
      if (!close || close.kind !== 'paren' || close.value !== ')') {
        throw new Error('Missing closing parenthesis.');
      }
      cursor++;
      return inner;
    }
    if (tok.kind === 'num') {
      cursor++;
      return tok.value;
    }
    throw new Error('Unexpected operator in expression.');
  };

  try {
    const result = parseExpression();
    if (cursor < tokens.length) {
      return { ok: false, value: null, error: 'Unexpected trailing expression.', isExpression: hasBinaryOp };
    }
    if (!Number.isFinite(result)) {
      return { ok: false, value: null, error: 'Result is out of finite bounds.', isExpression: hasBinaryOp };
    }
    const rounded = Math.round(result * 1e6) / 1e6;
    return {
      ok: true,
      value: rounded,
      formatted: Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(4))),
      isExpression: hasBinaryOp,
    };
  } catch (err) {
    return {
      ok: false,
      value: null,
      error: err instanceof Error ? err.message : 'Invalid arithmetic expression.',
      isExpression: hasBinaryOp,
    };
  }
}

export function calculateTransferQuote(params: {
  totalBytes: number;
  mode: DeliveryMode;
  currency: CurrencyCode;
  availableCreditGb?: number;
  applyCredit?: boolean;
  overrideGb?: number;
  rateOverrides?: { p2pPerGb?: number; vaultPerGb?: number };
}): TransferQuote {
  const cfg = CURRENCY_RATES[params.currency];
  const billedGb =
    params.overrideGb !== undefined && Number.isFinite(params.overrideGb) && params.overrideGb > 0
      ? Math.min(MAX_BILLED_GB, Math.max(1, Math.ceil(params.overrideGb)))
      : calculateBilledGb(params.totalBytes);
  const ratePerGb =
    params.mode === 'p2p'
      ? params.rateOverrides?.p2pPerGb ?? cfg.p2pPerGb
      : params.rateOverrides?.vaultPerGb ?? cfg.vaultPerGb;

  const usableCredits =
    params.applyCredit && params.availableCreditGb && params.availableCreditGb > 0
      ? Math.min(billedGb, Math.floor(params.availableCreditGb))
      : 0;

  const chargeableGb = Math.max(0, billedGb - usableCredits);
  const rawSubtotal = billedGb * ratePerGb;
  const rawFinal = chargeableGb * ratePerGb;
  const rawDiscount = rawSubtotal - rawFinal;

  const roundValue = (val: number) =>
    params.currency === 'INR' ? Math.round(val) : Math.round(val * 100) / 100;

  const subtotalAmount = roundValue(rawSubtotal);
  const finalAmount = roundValue(rawFinal);
  const discountAmount = roundValue(rawDiscount);

  return {
    billedGb,
    ratePerGb,
    creditAppliedGb: usableCredits,
    chargeableGb,
    subtotalAmount,
    discountAmount,
    finalAmount,
    formattedSubtotal: formatCurrencyAmount(subtotalAmount, params.currency),
    formattedFinal: formatCurrencyAmount(finalAmount, params.currency),
    currency: cfg.currency,
    region: cfg.region,
    gateway: cfg.gateway,
  };
}

export function isInvoicePastGracePeriod(invoice: Pick<MonthlyInvoiceRecord, 'status' | 'dueAt' | 'amountDue'>, nowMs = Date.now()): boolean {
  if (invoice.status === 'paid' || invoice.amountDue <= 0) return false;
  if (invoice.status === 'overdue' || invoice.status === 'paused') return true;
  const dueMs = new Date(invoice.dueAt).getTime();
  return Number.isFinite(dueMs) && nowMs > dueMs;
}

export function shouldPauseMonthlyBilling(invoices: MonthlyInvoiceRecord[], nowMs = Date.now()): boolean {
  return invoices.some((inv) => isInvoicePastGracePeriod(inv, nowMs));
}

export function aggregate30DayAnalytics(params: {
  activityLogs: ActivityLogRecord[];
  transfers: Array<Pick<TransferHistoryRecord, 'createdAt' | 'status'>>;
  securityRejections: SecurityRejectionRecord[];
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const days: Array<{ date: string; label: string; activeUsers: number; transfers: number }> = [];
  const activeMap = new Map<string, Set<string>>();
  const transferMap = new Map<string, number>();

  for (let offset = 29; offset >= 0; offset--) {
    const d = new Date(nowMs - offset * 24 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    activeMap.set(iso, new Set());
    transferMap.set(iso, 0);
    days.push({ date: iso, label, activeUsers: 0, transfers: 0 });
  }

  for (const log of params.activityLogs) {
    const dayKey = String(log.timestamp || '').slice(0, 10);
    const bucket = activeMap.get(dayKey);
    if (bucket && log.userId && log.userId !== 'guest') {
      bucket.add(log.userId);
    }
  }

  for (const tr of params.transfers) {
    if (tr.status === 'deleted') continue;
    const rawDate = typeof tr.createdAt === 'string' ? tr.createdAt : '';
    const dayKey = rawDate.slice(0, 10);
    if (transferMap.has(dayKey)) {
      transferMap.set(dayKey, (transferMap.get(dayKey) || 0) + 1);
    }
  }

  const dailyActiveUsers = days.map((d) => ({
    date: d.date,
    label: d.label,
    activeUsers: activeMap.get(d.date)?.size ?? 0,
  }));

  const dailyTransfers = days.map((d) => ({
    date: d.date,
    label: d.label,
    transfers: transferMap.get(d.date) ?? 0,
  }));

  return {
    dailyActiveUsers,
    dailyTransfers,
    rejectedFilesCount: params.securityRejections.length,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, exponent);
  const decimals = exponent >= 3 ? 2 : exponent >= 1 ? 1 : 0;
  return `${value.toFixed(decimals)} ${units[exponent]}`;
}

export function validateBlueprintId(value: string, minLength = 1, maxLength = 128): boolean {
  if (typeof value !== 'string') return false;
  if (value.length < minLength || value.length > maxLength) return false;
  return BLUEPRINT_ID_PATTERN.test(value);
}

export function generateShortCode(length = 8): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }
  return result;
}

export function generateReferralCode(displayName?: string): string {
  const cleanPrefix = (displayName || 'JALPI')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  const prefix = cleanPrefix.length >= 2 ? cleanPrefix : 'JLP';
  const suffix = generateShortCode(5);
  return `${prefix}${suffix}`.slice(0, 12);
}

export function sanitizeHeadline(files: Array<{ name: string }>): string {
  if (!files.length) return 'Untitled_Transfer';
  const first = (files[0].name || 'File').trim() || 'File';
  const summary =
    files.length === 1 ? first : `${first} + ${files.length - 1} more`;
  return summary.slice(0, 180);
}

export function sanitizeDestination(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback.slice(0, 180);
  return trimmed.slice(0, 180);
}

export function buildShareUrl(origin: string, code: string): string {
  const safeOrigin = origin.replace(/\/+$/, '');
  const candidate = `${safeOrigin}/?code=${encodeURIComponent(code)}`;
  return candidate.slice(0, 240);
}

export function validateReferralCodeInput(code: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  if (normalized.length < 6 || normalized.length > 32) {
    return { valid: false, normalized, error: 'Referral code must be 6 to 32 characters.' };
  }
  if (!BLUEPRINT_ID_PATTERN.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'Referral code can only contain letters, numbers, hyphens, and underscores.',
    };
  }
  return { valid: true, normalized };
}

export function validatePaymentMethodDraft(input: {
  label: string;
  method: PaymentMethodType;
  detail: string;
}): { valid: boolean; error?: string } {
  const label = input.label.trim();
  const detail = input.detail.trim();

  if (label.length < 1 || label.length > 60) {
    return { valid: false, error: 'Label must be between 1 and 60 characters.' };
  }
  if (detail.length < 2 || detail.length > 120) {
    return { valid: false, error: 'Payment detail must be between 2 and 120 characters.' };
  }
  if (input.method === 'upi' && !detail.includes('@')) {
    return { valid: false, error: 'Enter a valid UPI ID (for example name@okaxis).' };
  }
  return { valid: true };
}

export function getPaymentMethodLabel(method: PaymentMethodType): string {
  switch (method) {
    case 'upi':
      return 'UPI';
    case 'card':
      return 'Card';
    case 'netbanking':
      return 'NetBanking';
    case 'wallet':
      return 'Wallet';
  }
}

export function getGatewayLabel(gateway: PaymentGateway): string {
  return gateway === 'razorpay' ? 'Razorpay' : 'Stripe';
}

export type UserTab =
  | 'overview'
  | 'send'
  | 'receive'
  | 'history'
  | 'settings'
  | 'pricing'
  | 'docs'
  | 'support';
export type RoleRouteScope = 'super_admin' | 'admin' | 'user' | 'public_receive' | 'public_home';
export type PortalAuthView = 'login' | 'dashboard' | 'receive' | 'home';

export interface ResolvedAppRoute {
  roleScope: RoleRouteScope;
  view: PortalAuthView;
  userTab: UserTab;
  code: string;
  adminSlug?: string;
}

const VALID_USER_TABS: ReadonlySet<UserTab> = new Set([
  'overview',
  'send',
  'receive',
  'history',
  'settings',
  'pricing',
  'docs',
  'support',
]);

export function resolveAppRoute(loc: {
  pathname?: string;
  search?: string;
  hash?: string;
}): ResolvedAppRoute {
  const params = new URLSearchParams(loc.search || '');
  const rawCode = params.get('code');
  const cleanCode = rawCode ? rawCode.trim().toUpperCase() : '';
  if (cleanCode) {
    return {
      roleScope: 'public_receive',
      view: 'receive',
      userTab: 'receive',
      code: cleanCode,
    };
  }

  const rawSegments = (loc.pathname || '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);

  const first = (rawSegments[0] || '').toLowerCase();
  const second = (rawSegments[1] || '').toLowerCase();
  const third = (rawSegments[2] || '').toLowerCase();
  const fourth = (rawSegments[3] || '').toLowerCase();

  if (first === 'super-admin') {
    return {
      roleScope: 'super_admin',
      view: second === 'login' ? 'login' : 'dashboard',
      userTab: 'overview',
      code: '',
    };
  }

  if (first === 'admin') {
    if (second === 'portal' && third) {
      const cleanSlug = third.replace(/[^a-z0-9_-]/g, '');
      return {
        roleScope: 'admin',
        view: fourth === 'login' ? 'login' : 'dashboard',
        userTab: 'overview',
        code: '',
        ...(cleanSlug ? { adminSlug: cleanSlug } : {}),
      };
    }
    return {
      roleScope: 'admin',
      view: second === 'login' ? 'login' : 'dashboard',
      userTab: 'overview',
      code: '',
    };
  }

  if (first === 'user') {
    if (second === 'login') {
      return {
        roleScope: 'user',
        view: 'login',
        userTab: 'overview',
        code: '',
      };
    }
    const maybeTab = second === 'dashboard' || !second ? 'overview' : (second as UserTab);
    return {
      roleScope: 'user',
      view: 'dashboard',
      userTab: VALID_USER_TABS.has(maybeTab) ? maybeTab : 'overview',
      code: '',
    };
  }

  const queryTab = (params.get('tab') || '').trim().toLowerCase() as UserTab;
  if (VALID_USER_TABS.has(queryTab)) {
    return {
      roleScope: 'user',
      view: 'dashboard',
      userTab: queryTab,
      code: '',
    };
  }

  if (VALID_USER_TABS.has(first as UserTab)) {
    return {
      roleScope: 'user',
      view: 'dashboard',
      userTab: first as UserTab,
      code: '',
    };
  }

  // Main public homepage (/) displays the Share by Jalpi landing page with Login CTA
  return {
    roleScope: 'public_home',
    view: 'home',
    userTab: 'overview',
    code: '',
  };
}

export function getAdminPortalLoginPath(adminSlug: string): string {
  return `/admin/portal/${encodeURIComponent(adminSlug)}/login`;
}

export function getAdminPortalDashboardPath(adminSlug: string): string {
  return `/admin/portal/${encodeURIComponent(adminSlug)}/dashboard`;
}

export function getLoginPathForRole(
  role: 'super_admin' | 'admin' | 'user',
  adminSlug?: string
): string {
  switch (role) {
    case 'super_admin':
      return '/super-admin/login';
    case 'admin':
      return adminSlug ? getAdminPortalLoginPath(adminSlug) : '/admin/login';
    case 'user':
      return '/user/login';
  }
}

export function getDashboardPathForRole(
  role: 'super_admin' | 'admin' | 'user',
  userTab?: UserTab,
  adminSlug?: string
): string {
  switch (role) {
    case 'super_admin':
      return '/super-admin/dashboard';
    case 'admin':
      return adminSlug ? getAdminPortalDashboardPath(adminSlug) : '/admin/dashboard';
    case 'user':
      return userTab && userTab !== 'overview' ? `/user/${userTab}` : '/user/dashboard';
  }
}

export interface UserOverviewStats {
  transfersSent: number;
  totalBytes: number;
  deliveredCount: number;
  thisMonthCount: number;
  thisMonthBytes: number;
  dailyDataSeries: Array<{ date: string; label: string; mbSent: number; count: number }>;
  howYouSend: Array<{ name: string; key: 'server' | 'p2p'; value: number }>;
}

export function computeUserOverviewStats(
  transfers: Array<{
    totalBytes: number;
    mode: DeliveryMode;
    status: string;
    createdAt?: unknown;
  }>,
  nowMs = Date.now()
): UserOverviewStats {
  const active = transfers.filter((t) => t.status !== 'deleted');
  const currentMonth = new Date(nowMs).toISOString().slice(0, 7);

  let totalBytes = 0;
  let deliveredCount = 0;
  let thisMonthCount = 0;
  let thisMonthBytes = 0;
  let serverCount = 0;
  let p2pCount = 0;

  const dayMap = new Map<string, { label: string; bytes: number; count: number }>();
  for (let offset = 13; offset >= 0; offset--) {
    const d = new Date(nowMs - offset * 24 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    dayMap.set(iso, { label, bytes: 0, count: 0 });
  }

  for (const t of active) {
    const bytes = Math.max(0, Number(t.totalBytes || 0));
    totalBytes += bytes;
    if (t.status === 'delivered') deliveredCount += 1;
    if (t.mode === 'p2p') p2pCount += 1;
    else serverCount += 1;

    const createdIso = typeof t.createdAt === 'string' ? t.createdAt : '';
    if (createdIso.startsWith(currentMonth)) {
      thisMonthCount += 1;
      thisMonthBytes += bytes;
    }
    const dayKey = createdIso.slice(0, 10);
    const bucket = dayMap.get(dayKey);
    if (bucket) {
      bucket.bytes += bytes;
      bucket.count += 1;
    }
  }

  const dailyDataSeries = Array.from(dayMap.entries()).map(([date, info]) => ({
    date,
    label: info.label,
    mbSent: Math.round((info.bytes / (1024 * 1024)) * 100) / 100,
    count: info.count,
  }));

  return {
    transfersSent: active.length,
    totalBytes,
    deliveredCount,
    thisMonthCount,
    thisMonthBytes,
    dailyDataSeries,
    howYouSend: [
      { name: 'Server Vault', key: 'server', value: serverCount },
      { name: 'Direct P2P', key: 'p2p', value: p2pCount },
    ],
  };
}

export type AdminLogFilterCategory =
  | 'all'
  | 'roles'
  | 'billing_credits'
  | 'payouts'
  | 'vault'
  | 'security';

export function formatAdminLogActionLabel(action: AdminActivityAction): string {
  switch (action) {
    case 'role_granted':
      return 'Role granted';
    case 'role_updated':
      return 'Role updated';
    case 'role_revoked':
      return 'Role revoked';
    case 'admin_password_updated':
      return 'Admin password updated';
    case 'billing_rates_updated':
      return 'Billing rates updated';
    case 'user_credit_adjusted':
      return 'User credit adjusted';
    case 'payout_config_updated':
      return 'Payout setup saved';
    case 'vault_marked_paid':
      return 'Vault marked paid';
    case 'vault_marked_delivered':
      return 'Vault marked delivered';
    case 'vault_deleted':
      return 'Vault transfer deleted';
    case 'file_security_rejection':
      return 'File security block';
  }
}

export function getAdminLogCategoryLabel(category: AdminActivityCategory): string {
  switch (category) {
    case 'roles':
      return 'Roles';
    case 'billing':
      return 'Billing';
    case 'credits':
      return 'Credits';
    case 'payouts':
      return 'Payouts';
    case 'vault':
      return 'Vault';
    case 'security':
      return 'Security';
  }
}

export function formatActivityActionLabel(actionType: ActivityActionType): string {
  switch (actionType) {
    case 'user_login':
      return 'Signed in';
    case 'user_registered':
      return 'Registered';
    case 'user_created':
      return 'User created';
    case 'user_deleted':
      return 'User deleted';
    case 'user_details_updated':
      return 'Account details updated';
    case 'user_email_updated':
      return 'Email updated';
    case 'account_status_changed':
      return 'Account status changed';
    case 'password_reset':
      return 'Password changed';
    case 'role_changed':
      return 'Role changed';
    case 'billing_updated':
      return 'Billing updated';
    case 'invoice_paid':
      return 'Invoice paid';
    case 'billing_paused':
      return 'Monthly billing paused';
    case 'file_uploaded':
      return 'File uploaded';
    case 'file_downloaded':
      return 'File downloaded';
    case 'transfer_deleted':
      return 'Transfer deleted';
    case 'file_security_rejection':
      return 'File blocked by security';
    case 'payout_updated':
      return 'Payout updated';
    case 'vault_updated':
      return 'Vault updated';
  }
}

export function sanitizeAdminLogDraft(input: {
  actorEmail: string;
  targetLabel: string;
  details: string;
}): { actorEmail: string; targetLabel: string; details: string } {
  const actorEmail = (input.actorEmail || 'admin@jalpi.local').trim().slice(0, 320);
  const targetLabel = (input.targetLabel || 'Admin Console').trim().slice(0, 160);
  const details = (input.details || 'Configuration updated').trim().slice(0, 400);
  return {
    actorEmail: actorEmail.length >= 3 ? actorEmail : 'admin@jalpi.local',
    targetLabel: targetLabel.length >= 1 ? targetLabel : 'Admin Console',
    details: details.length >= 1 ? details : 'Configuration updated',
  };
}

export function filterAdminActivityLogs(
  logs: AdminActivityLogRecord[],
  filter: AdminLogFilterCategory,
  searchQuery = ''
): AdminActivityLogRecord[] {
  const q = searchQuery.trim().toLowerCase();
  return logs.filter((entry) => {
    if (filter === 'roles' && entry.category !== 'roles') return false;
    if (filter === 'billing_credits' && entry.category !== 'billing' && entry.category !== 'credits') {
      return false;
    }
    if (filter === 'payouts' && entry.category !== 'payouts') return false;
    if (filter === 'vault' && entry.category !== 'vault') return false;
    if (filter === 'security' && entry.category !== 'security') return false;

    if (!q) return true;
    const actionLabel = formatAdminLogActionLabel(entry.action).toLowerCase();
    return (
      entry.actorEmail.toLowerCase().includes(q) ||
      entry.targetLabel.toLowerCase().includes(q) ||
      entry.details.toLowerCase().includes(q) ||
      actionLabel.includes(q)
    );
  });
}

export function formatAdminLogTimestamp(value: unknown): string {
  if (!value) return 'Just now';
  if (typeof value === 'object') {
    const maybeTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      return maybeTs.toDate().toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    if (typeof maybeTs.seconds === 'number') {
      return new Date(maybeTs.seconds * 1000).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
  return 'Just now';
}
