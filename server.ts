import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import {
  ADMIN_SESSION_COOKIE_NAME,
  addChargeToMonthlyInvoice,
  authenticateByRole,
  checkLoginRateLimit,
  clearLoginFailures,
  createAccountRecord,
  createRbacSessionToken,
  createTwoFactorChallengeToken,
  getSuperAdminAuthStatus,
  hashPassword,
  normalizeAdminPermissions,
  readAccounts,
  readUserStore,
  recordLoginFailure,
  refreshUserInvoicesAndPauseStatus,
  sanitizeAccountView,
  validatePasswordInput,
  validateUsernameInput,
  verifyPasswordHash,
  verifyRoleRequest,
  verifyTwoFactorChallengeToken,
  writeAccounts,
  writeUserStore,
  type AdminPermissionKey,
  type RoleType,
  type StoredAccount,
  type UserPaymentMethodServer,
  type UserTransferHistoryServer,
} from './server/rbacAuth.ts';
import {
  appendActivityLog,
  appendSecurityRejection,
  deleteSecurityRejections,
  readActivityLogs,
  readSecurityRejections,
} from './server/activityLogger.ts';
import { queryAdminAuditLogs, recordAdminAudit } from './server/adminAudit.ts';
import {
  queryWorkspaceErrors,
  recordWorkspaceError,
  resolveWorkspaceError,
} from './server/errorMonitor.ts';
import {
  buildOtpAuthUri,
  formatManualSecret,
  generateBase32Secret,
  verifyTotpToken,
} from './server/totp.ts';
import {
  createRazorpayOrderIfConfigured,
  createUpiTransactionRecord,
  findUpiTransactionByOrderOrRef,
  refreshUpiTransactionExpiry,
  updateUpiTransactionStatus,
  verifyRazorpayPaymentSignature,
  verifyRazorpayPaymentViaApi,
  verifyRazorpayWebhookSignature,
} from './server/upiGateway.ts';
import {
  scanFileMetadataServer,
  scanUploadedFileServerFromDisk,
} from './server/fileSecurity.ts';
import {
  TRUSTED_DEVICE_TTL_DAYS,
  USER_DEVICE_COOKIE_NAME,
  issueTrustedDevice,
  listUserTrustedDevices,
  parseUserDeviceCookieValue,
  revokeAllTrustedDevices,
  revokeTrustedDevice,
  verifyTrustedDeviceCookie,
} from './server/trustedDevices.ts';
import { createZipArchive, type ZipInputEntry } from './server/zipBuilder.ts';
import type {
  ActivityActionType,
  AdminAuditActionType,
  AdminReportSummary,
  CurrencyCode,
  DeliveryMode,
  MonthlyInvoiceRecord,
  SecurityRejectionCategory,
  UpiTransactionRecord,
  WorkspaceErrorType,
} from './src/types/jalpi.ts';
import {
  CURRENCY_RATES,
  P2P_EXPIRY_HOURS,
  SERVER_EXPIRY_DAYS,
  aggregate30DayAnalytics,
  calculateBilledGb,
  calculateTransferQuote,
  validateEmailFormat,
  validateStrongPassword,
  validateTransferLimits,
} from './src/utils/transferLogic.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_ROOT = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, 'uploads')
  : path.resolve(__dirname, '.jalpi-uploads');
const REGISTRY_PATH = path.join(UPLOAD_ROOT, 'registry.json');
const ADMIN_SETTINGS_PATH = path.join(UPLOAD_ROOT, 'admin-settings.json');
const ADMIN_LOGS_PATH = path.join(UPLOAD_ROOT, 'admin-logs.json');

interface TransferFileMeta {
  index: number;
  name: string;
  size: number;
  type: string;
  storedName?: string;
}

interface TransferRecordServer {
  code: string;
  ownerUid?: string;
  headline: string;
  files: TransferFileMeta[];
  fileCount: number;
  totalBytes: number;
  billedGb: number;
  creditAppliedGb: number;
  mode: DeliveryMode;
  destination: string;
  currency: CurrencyCode;
  priceAmount: number;
  priceFormatted: string;
  paymentGateway: 'razorpay' | 'stripe';
  paymentMethod: 'upi' | 'card' | 'netbanking' | 'wallet';
  payerRole: 'sender' | 'receiver' | 'monthly';
  paymentStatus: 'paid' | 'pending_receiver' | 'monthly_billed' | 'pending_upi';
  invoiceId?: string;
  status: 'ready' | 'uploading' | 'streaming' | 'delivered' | 'deleted';
  createdAt: string;
  expiresAt: string;
  shareUrl?: string;
  shareAttempts?: {
    whatsapp: number;
    email: number;
    lastSharedAt?: string;
  };
}

interface ServerAdminSettings {
  payoutConfig?: {
    id: 'payoutConfig';
    inrCollectionMode: 'upi_vpa' | 'bank_account' | 'razorpay_merchant';
    inrAccountLabel: string;
    inrUpiOrAccount: string;
    inrIfsc?: string;
    beneficiaryName: string;
    usdCollectionMode: 'stripe_express' | 'bank_wire';
    usdDestination: string;
    payoutSchedule: 'instant' | 'daily_t1' | 'weekly';
    updatedByUid: string;
    updatedAt: string;
  };
  billing?: {
    id: 'billing';
    p2pInrPerGb: number;
    vaultInrPerGb: number;
    p2pUsdPerGb: number;
    vaultUsdPerGb: number;
    freeWelcomeGb: number;
    updatedByUid: string;
    updatedAt: string;
  };
}

interface ServerAdminLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole?: RoleType;
  category: 'roles' | 'billing' | 'credits' | 'payouts' | 'vault' | 'security';
  action: string;
  targetLabel: string;
  details: string;
  createdAt: string;
}

function ensureUploadRoot() {
  if (!fs.existsSync(UPLOAD_ROOT)) {
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
  }
}

function atomicWriteJson(filePath: string, data: unknown) {
  ensureUploadRoot();
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readRegistry(): Record<string, TransferRecordServer> {
  ensureUploadRoot();
  if (!fs.existsSync(REGISTRY_PATH)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(REGISTRY_PATH, 'utf8');
    return JSON.parse(raw) as Record<string, TransferRecordServer>;
  } catch {
    return {};
  }
}

function writeRegistry(data: Record<string, TransferRecordServer>) {
  atomicWriteJson(REGISTRY_PATH, data);
}

function readAdminSettings(): ServerAdminSettings {
  ensureUploadRoot();
  if (!fs.existsSync(ADMIN_SETTINGS_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(ADMIN_SETTINGS_PATH, 'utf8')) as ServerAdminSettings;
  } catch {
    return {};
  }
}

function writeAdminSettings(data: ServerAdminSettings) {
  atomicWriteJson(ADMIN_SETTINGS_PATH, data);
}

function readAdminLogs(): ServerAdminLogEntry[] {
  ensureUploadRoot();
  if (!fs.existsSync(ADMIN_LOGS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(ADMIN_LOGS_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as ServerAdminLogEntry[]) : [];
  } catch {
    return [];
  }
}

function appendAdminLog(
  entry: Omit<ServerAdminLogEntry, 'id' | 'createdAt'>
): ServerAdminLogEntry {
  const full: ServerAdminLogEntry = {
    id: `srv_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    actorUid: entry.actorUid.slice(0, 128),
    actorEmail: entry.actorEmail.slice(0, 320),
    actorRole: entry.actorRole,
    category: entry.category,
    action: entry.action,
    targetLabel: entry.targetLabel.slice(0, 160),
    details: entry.details.slice(0, 400),
    createdAt: new Date().toISOString(),
  };
  const existing = readAdminLogs();
  const next = [full, ...existing].slice(0, 500);
  atomicWriteJson(ADMIN_LOGS_PATH, next);
  return full;
}

function isSafeCode(code: string): boolean {
  return /^[a-zA-Z0-9_-]{4,32}$/.test(code);
}

function isTransferExpired(record: TransferRecordServer): boolean {
  if (!record.expiresAt) return false;
  const expMs = new Date(record.expiresAt).getTime();
  return Number.isFinite(expMs) && Date.now() > expMs;
}

function deleteDiskTransfer(code: string, registry: Record<string, TransferRecordServer>): boolean {
  let changed = false;
  if (registry[code]) {
    registry[code].status = 'deleted';
    changed = true;
  }
  const transferRoot = path.resolve(UPLOAD_ROOT);
  const transferDir = path.resolve(transferRoot, code);
  if (transferDir.startsWith(transferRoot + path.sep) && fs.existsSync(transferDir)) {
    fs.rmSync(transferDir, { recursive: true, force: true });
  }
  return changed;
}

function buildVaultSummary(allRecords: TransferRecordServer[]) {
  let totalBytes = 0;
  let totalGb = 0;
  let paidInr = 0;
  let paidUsd = 0;
  let pendingInr = 0;
  let pendingUsd = 0;

  for (const r of allRecords) {
    totalBytes += Number(r.totalBytes || 0);
    totalGb += Number(r.billedGb || 0);
    const amt = Number(r.priceAmount || 0);
    if (r.paymentStatus === 'paid') {
      if (r.currency === 'USD') paidUsd += amt;
      else paidInr += amt;
    } else {
      if (r.currency === 'USD') pendingUsd += amt;
      else pendingInr += amt;
    }
  }

  return {
    totalTransfers: allRecords.length,
    activeTransfers: allRecords.filter((r) => r.status !== 'delivered').length,
    totalBytes,
    totalGb,
    paidInr: Math.round(paidInr),
    paidUsd: Math.round(paidUsd * 100) / 100,
    pendingInr: Math.round(pendingInr),
    pendingUsd: Math.round(pendingUsd * 100) / 100,
  };
}

function getEffectiveRateOverrides(settings: ServerAdminSettings, currency: CurrencyCode) {
  if (!settings.billing) return undefined;
  return currency === 'INR'
    ? { p2pPerGb: settings.billing.p2pInrPerGb, vaultPerGb: settings.billing.vaultInrPerGb }
    : { p2pPerGb: settings.billing.p2pUsdPerGb, vaultPerGb: settings.billing.vaultUsdPerGb };
}

function setAdminSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'Max-Age=43200',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.append('Set-Cookie', parts.join('; '));
}

function clearAdminSessionCookie(req: express.Request, res: express.Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.append('Set-Cookie', parts.join('; '));
}

function setUserDeviceCookie(req: express.Request, res: express.Response, cookieValue: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSeconds = TRUSTED_DEVICE_TTL_DAYS * 24 * 60 * 60;
  const parts = [
    `${USER_DEVICE_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.append('Set-Cookie', parts.join('; '));
}

function clearUserDeviceCookie(req: express.Request, res: express.Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${USER_DEVICE_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.append('Set-Cookie', parts.join('; '));
}

function logAdminAuditForAccount(
  adminAccount: Pick<StoredAccount, 'uid' | 'displayName' | 'username' | 'adminUniqueId' | 'createdByUid'>,
  activity: AdminAuditActionType,
  status: 'Success' | 'Failed',
  details: string
): void {
  recordAdminAudit(UPLOAD_ROOT, {
    adminUid: adminAccount.uid,
    adminName: adminAccount.displayName || adminAccount.username,
    adminUniqueId: adminAccount.adminUniqueId || 'ADM000',
    createdBySuperAdminUid: adminAccount.createdByUid || 'env_super_admin',
    activity,
    status,
    details,
  });
}

function logAdminAuditSafe(
  actor: { uid: string; displayName: string; username: string },
  activity: AdminAuditActionType,
  status: 'Success' | 'Failed',
  details: string
): void {
  const stored = readAccounts(UPLOAD_ROOT).find((a) => a.uid === actor.uid && a.role === 'admin');
  recordAdminAudit(UPLOAD_ROOT, {
    adminUid: actor.uid,
    adminName: stored?.displayName || actor.displayName || actor.username,
    adminUniqueId: stored?.adminUniqueId || 'ADM000',
    createdBySuperAdminUid: stored?.createdByUid || 'env_super_admin',
    activity,
    status,
    details,
  });
}

function buildAdminReportSummary(): AdminReportSummary {
  const accounts = readAccounts(UPLOAD_ROOT);
  const regularUsers = accounts.filter((a) => a.role === 'user');
  const activeUsers = regularUsers.filter((a) => a.status === 'active').length;
  const inactiveUsers = regularUsers.length - activeUsers;

  const registry = readRegistry();
  const allTransfers = Object.values(registry).filter((r) => r && r.status !== 'deleted');
  const successfulTransfers = allTransfers.filter(
    (r) => r.status === 'ready' || r.status === 'delivered' || r.status === 'streaming'
  ).length;
  const p2pCount = allTransfers.filter((r) => r.mode === 'p2p').length;
  const serverCount = allTransfers.filter((r) => r.mode === 'server').length;

  const rejections = readSecurityRejections(UPLOAD_ROOT);
  const errors = queryWorkspaceErrors(UPLOAD_ROOT);
  const activityLogs = readActivityLogs(UPLOAD_ROOT);
  const store = readUserStore(UPLOAD_ROOT);

  const summary = buildVaultSummary(allTransfers);
  const allInvoices: MonthlyInvoiceRecord[] = [];
  for (const u of regularUsers) {
    for (const inv of store.invoicesByUid[u.uid] || []) {
      allInvoices.push({
        ...inv,
        userEmail: u.email || u.username,
        userDisplayName: u.displayName,
      });
    }
  }
  allInvoices.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const nowMs = Date.now();
  const countWindow = (windowMs: number) => {
    const cutoff = nowMs - windowMs;
    const isWithin = (iso?: string) => {
      const t = iso ? new Date(iso).getTime() : NaN;
      return Number.isFinite(t) && t >= cutoff;
    };
    return {
      logins: activityLogs.filter((l) => l.actionType === 'user_login' && isWithin(l.timestamp)).length,
      transfers: allTransfers.filter((t) => isWithin(t.createdAt)).length,
      errors: errors.filter((e) => isWithin(e.createdAt)).length,
      rejections: rejections.filter((r) => isWithin(r.createdAt)).length,
    };
  };

  const userActivitySummary = regularUsers.map((u) => {
    const uTransfers = (store.transfersByUid[u.uid] || []).filter((t) => t.status !== 'deleted');
    return {
      uid: u.uid,
      email: u.email || u.username,
      displayName: u.displayName,
      status: u.status,
      transferCount: uTransfers.length,
      totalBytes: uTransfers.reduce((sum, t) => sum + Number(t.totalBytes || 0), 0),
      creditGb: u.creditGb,
      monthlyBillingPaused: Boolean(u.monthlyBillingPaused),
    };
  });

  return {
    ok: true,
    generatedAt: new Date(nowMs).toISOString(),
    users: {
      total: regularUsers.length,
      active: activeUsers,
      inactive: inactiveUsers,
    },
    transfers: {
      totalSentAndReceived: allTransfers.length,
      successful: successfulTransfers,
      failedOrBlocked: rejections.length,
      p2pCount,
      serverCount,
    },
    storage: {
      totalActiveBytes: summary.totalBytes,
      totalBillableGb: summary.totalGb,
    },
    revenue: {
      paidInr: summary.paidInr,
      paidUsd: summary.paidUsd,
      pendingInr: summary.pendingInr,
      pendingUsd: summary.pendingUsd,
      paidInvoicesCount: allInvoices.filter((i) => i.status === 'paid').length,
      openInvoicesCount: allInvoices.filter((i) => i.status !== 'paid').length,
    },
    periods: {
      daily: countWindow(24 * 60 * 60 * 1000),
      weekly: countWindow(7 * 24 * 60 * 60 * 1000),
      monthly: countWindow(30 * 24 * 60 * 60 * 1000),
    },
    userActivitySummary,
    billingReport: allInvoices,
  };
}

function applySettledUpiTransaction(txn: UpiTransactionRecord): void {
  if (txn.purpose === 'transfer' || txn.purpose === 'receive_unlock') {
    const code = txn.targetId.toUpperCase();
    const registry = readRegistry();
    const record = registry[code];
    if (record && record.status !== 'deleted') {
      record.paymentStatus = 'paid';
      record.paymentMethod = 'upi';
      registry[code] = record;
      writeRegistry(registry);

      if (record.ownerUid) {
        const store = readUserStore(UPLOAD_ROOT);
        const list = store.transfersByUid[record.ownerUid] || [];
        const tIdx = list.findIndex((t) => t.code === code);
        if (tIdx !== -1) {
          list[tIdx].paymentStatus = 'paid';
          list[tIdx].paymentMethod = 'upi';
          list[tIdx].updatedAt = new Date().toISOString();
          store.transfersByUid[record.ownerUid] = list;
          writeUserStore(UPLOAD_ROOT, store);
        }
        appendActivityLog(UPLOAD_ROOT, {
          userId: record.ownerUid,
          actorId: txn.ownerUid || record.ownerUid,
          actorRole: txn.purpose === 'receive_unlock' ? 'system' : 'user',
          actorLabel: txn.purpose === 'receive_unlock' ? 'Receiver UPI Payment' : 'Sender UPI Payment',
          actionType: 'billing_updated',
          targetRecordId: code,
          updatedValue: `INR ${txn.amountInr}`,
          details: `Verified Razorpay UPI settlement ₹${txn.amountInr} (${txn.txnRef})`,
        });
      }
    }
    return;
  }

  if (txn.purpose === 'invoice') {
    const store = readUserStore(UPLOAD_ROOT);
    const list = store.invoicesByUid[txn.ownerUid] || [];
    const idx = list.findIndex((inv) => inv.id === txn.targetId);
    if (idx !== -1 && list[idx].status !== 'paid') {
      const nowIso = new Date().toISOString();
      list[idx] = {
        ...list[idx],
        status: 'paid',
        paymentMethod: 'upi',
        paidAt: nowIso,
        updatedAt: nowIso,
      };
      store.invoicesByUid[txn.ownerUid] = list;
      writeUserStore(UPLOAD_ROOT, store);
      refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, txn.ownerUid);

      appendActivityLog(UPLOAD_ROOT, {
        userId: txn.ownerUid,
        actorId: txn.ownerUid,
        actorRole: 'user',
        actorLabel: 'UPI QR Payment',
        actionType: 'invoice_paid',
        targetRecordId: txn.targetId,
        updatedValue: `INR ${txn.amountInr}`,
        details: `Paid monthly invoice ${list[idx].month} via verified Razorpay UPI (${txn.txnRef})`,
      });
    }
  }
}

function requireRoleMiddleware(roles: RoleType[], requiredPermission?: AdminPermissionKey) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const expectedSlugRaw = req.headers['x-admin-slug'] ?? req.query.slug;
    const expectedAdminSlug =
      typeof expectedSlugRaw === 'string' && expectedSlugRaw.trim()
        ? expectedSlugRaw.trim()
        : undefined;

    const verified = verifyRoleRequest(
      req.headers.authorization,
      UPLOAD_ROOT,
      roles,
      requiredPermission,
      undefined,
      {
        cookieHeader: req.headers.cookie,
        expectedAdminSlug,
      }
    );
    if (!verified.ok) {
      if (verified.status === 403 && roles.includes('admin')) {
        recordWorkspaceError(UPLOAD_ROOT, {
          errorType: 'permission_error',
          affectedUser: expectedAdminSlug ? `Portal ${expectedAdminSlug}` : 'Admin Route',
          description: verified.error,
          details: `403 denied on ${req.method} ${req.path}`,
        });
      }
      res.status(verified.status).json({ error: verified.error });
      return;
    }
    res.locals.actor = verified;
    next();
  };
}

// In-memory SSE signaling rooms for Direct P2P WebRTC pairing
interface SignalRoom {
  sender?: express.Response;
  receiver?: express.Response;
  pendingForSender: string[];
  pendingForReceiver: string[];
}

const signalRooms = new Map<string, SignalRoom>();

function getOrCreateRoom(code: string): SignalRoom {
  let room = signalRooms.get(code);
  if (!room) {
    room = { pendingForSender: [], pendingForReceiver: [] };
    signalRooms.set(code, room);
  }
  return room;
}

async function startServer() {
  ensureUploadRoot();
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'file.jalpi.com' });
  });

  async function sendTransferEmail(params: {
    toEmail: string;
    subject: string;
    shareLink: string;
    transferHeadline: string;
    fileCount: number;
    totalBytes: number;
  }): Promise<{ ok: boolean; messageId?: string; error?: string }> {
    const smtpHost = process.env.SMTP_HOST;
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const senderEmail = process.env.SMTP_FROM || smtpUser || 'noreply@file-share.app';

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #E2E8F0; border-radius: 12px; background-color: #FFFFFF;">
        <h2 style="color: #0B1220; margin-bottom: 16px;">Files Shared With You</h2>
        <p style="color: #475569; font-size: 14px; line-height: 1.5;">Hello,</p>
        <p style="color: #475569; font-size: 14px; line-height: 1.5;">Someone has shared files with you: <strong>${params.transferHeadline}</strong> (${params.fileCount} file(s)).</p>
        <div style="margin: 24px 0; padding: 16px; background-color: #F8FAFC; border-radius: 8px; border: 1px solid #CBD5E1;">
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #64748B;">Your files are ready</p>
          <a href="${params.shareLink}" style="display: inline-block; padding: 12px 24px; background-color: #1D4ED8; color: #FFFFFF; font-weight: bold; text-decoration: none; border-radius: 8px; font-size: 14px;">Download All Files</a>
        </div>
        <p style="color: #64748B; font-size: 12px; margin-top: 24px;">Secure file sharing · Thank you for using our file-sharing service.</p>
      </div>
    `;

    if (smtpHost && smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPass,
          },
        });
        const info = await transporter.sendMail({
          from: senderEmail,
          to: params.toEmail,
          subject: params.subject,
          html: htmlContent,
        });
        return { ok: true, messageId: info.messageId };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'SMTP send failed' };
      }
    }

    return { ok: true, messageId: 'simulated_ok' };
  }

  app.post('/api/share/email', express.json({ limit: '32kb' }), async (req, res) => {
    const body = req.body as { email?: unknown; shareLink?: unknown; code?: unknown; subject?: unknown };
    const email = String(body.email || '').trim();
    const shareLink = String(body.shareLink || '').trim();
    const code = String(body.code || '').toUpperCase().trim();
    const subject = String(body.subject || 'Files Shared With You').trim();

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid recipient email address is required.' });
      return;
    }
    if (!shareLink) {
      res.status(400).json({ error: 'Share link is required.' });
      return;
    }

    const registry = readRegistry();
    const resolvedCode = code || Object.keys(registry).find((c) => registry[c].shareUrl === shareLink);
    const transfer = resolvedCode ? registry[resolvedCode] : null;

    if (transfer) {
      transfer.shareAttempts = transfer.shareAttempts || { whatsapp: 0, email: 0 };
      transfer.shareAttempts.email += 1;
      transfer.shareAttempts.lastSharedAt = new Date().toISOString();
      writeRegistry(registry);
    }

    const result = await sendTransferEmail({
      toEmail: email,
      subject,
      shareLink,
      transferHeadline: transfer ? transfer.headline : 'Shared Files',
      fileCount: transfer ? transfer.fileCount : 1,
      totalBytes: transfer ? transfer.totalBytes : 0,
    });

    if (!result.ok) {
      res.status(500).json({ error: result.error || 'Email delivery failed.' });
      return;
    }

    appendActivityLog(UPLOAD_ROOT, {
      userId: transfer?.ownerUid || 'guest',
      actorId: transfer?.ownerUid || 'guest',
      actorRole: transfer?.ownerUid ? 'user' : 'system',
      actorLabel: email,
      actionType: 'user_details_updated',
      targetRecordId: transfer?.code || 'shared_link',
      details: `Successfully dispatched email share to ${email}`,
    });

    res.json({ ok: true, messageId: result.messageId, message: 'Email sent successfully' });
  });

  app.post('/api/share/whatsapp', express.json({ limit: '32kb' }), (req, res) => {
    const body = req.body as { code?: unknown; shareLink?: unknown };
    const code = String(body.code || '').toUpperCase().trim();
    const registry = readRegistry();
    if (code && registry[code]) {
      registry[code].shareAttempts = registry[code].shareAttempts || { whatsapp: 0, email: 0 };
      registry[code].shareAttempts.whatsapp += 1;
      registry[code].shareAttempts.lastSharedAt = new Date().toISOString();
      writeRegistry(registry);
    }
    res.json({ ok: true });
  });

  app.post('/api/share/create', express.json({ limit: '32kb' }), (req, res) => {
    const body = req.body as { code?: unknown };
    const code = String(body.code || '').toUpperCase().trim();
    const registry = readRegistry();
    const transfer = registry[code];
    if (!transfer || transfer.status === 'deleted') {
      res.status(404).json({ success: false, message: 'Transfer not found or deleted' });
      return;
    }
    const token = crypto.createHash('sha256').update(`${code}-${Date.now()}-${Math.random()}`).digest('hex').slice(0, 16);
    transfer.shareUrl = transfer.shareUrl || `${req.protocol}://${req.get('host')}/share/${token}`;
    writeRegistry(registry);

    res.json({
      success: true,
      token,
      shareUrl: transfer.shareUrl,
      transfer: {
        code: transfer.code,
        headline: transfer.headline,
        fileCount: transfer.fileCount,
        totalBytes: transfer.totalBytes,
        status: transfer.status,
        expiresAt: transfer.expiresAt,
      },
    });
  });

  app.get('/api/share/:token', (req, res) => {
    const { token } = req.params;
    const registry = readRegistry();
    const found = Object.values(registry).find((t) => t && t.shareUrl && t.shareUrl.includes(token));
    if (!found || found.status === 'deleted') {
      res.status(404).json({ success: false, message: 'Sharing link not found, expired, or revoked' });
      return;
    }
    res.json({
      success: true,
      transfer: {
        code: found.code,
        headline: found.headline,
        fileCount: found.fileCount,
        totalBytes: found.totalBytes,
        files: found.files.map(({ index, name, size, type }) => ({ index, name, size, type })),
        status: found.status,
        expiresAt: found.expiresAt,
        currency: found.currency,
        priceFormatted: found.priceFormatted,
      },
    });
  });

  app.get('/api/share/:token/download', (req, res) => {
    const { token } = req.params;
    const fileIndex = Number(req.query.index || 0);
    const registry = readRegistry();
    const found = Object.values(registry).find((t) => t && t.shareUrl && t.shareUrl.includes(token));
    if (!found || found.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found or expired.' });
      return;
    }
    const fileMeta = found.files.find((f) => f.index === fileIndex) || found.files[0];
    if (!fileMeta) {
      res.status(404).json({ error: 'File not found in transfer.' });
      return;
    }

    const transferRoot = path.resolve(UPLOAD_ROOT);
    const fileDiskPath = fileMeta.storedName
      ? path.resolve(transferRoot, found.code, fileMeta.storedName)
      : path.resolve(transferRoot, found.code, `file_${fileMeta.index}_${fileMeta.name}`);

    if (!fs.existsSync(fileDiskPath)) {
      res.status(404).json({ error: 'File storage record missing.' });
      return;
    }

    found.status = 'delivered';
    writeRegistry(registry);

    res.download(fileDiskPath, fileMeta.name);
  });

  app.get('/api/share/:token/download-all', async (req, res) => {
    const { token } = req.params;
    const registry = readRegistry();
    const found = Object.values(registry).find((t) => t && t.shareUrl && t.shareUrl.includes(token));
    if (!found || found.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found or expired.' });
      return;
    }

    const entries: Array<{ name: string; absolutePath: string }> = [];
    const transferRoot = path.resolve(UPLOAD_ROOT);
    for (const f of found.files) {
      const p = f.storedName
        ? path.resolve(transferRoot, found.code, f.storedName)
        : path.resolve(transferRoot, found.code, `file_${f.index}_${f.name}`);
      if (fs.existsSync(p)) {
        entries.push({ name: f.name, absolutePath: p });
      }
    }

    if (entries.length === 0) {
      res.status(404).json({ error: 'No files available on server disk.' });
      return;
    }

    found.status = 'delivered';
    writeRegistry(registry);

    if (entries.length === 1) {
      res.download(entries[0].absolutePath, entries[0].name);
      return;
    }

    const zipEntries = entries.map((e) => ({
      name: e.name,
      data: fs.readFileSync(e.absolutePath),
    }));
    const zipBuf = createZipArchive(zipEntries);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${found.code}-files.zip"`);
    res.send(zipBuf);
  });

  app.post('/api/share/:token/revoke', express.json({ limit: '32kb' }), (req, res) => {
    const { token } = req.params;
    const registry = readRegistry();
    const found = Object.values(registry).find((t) => t && t.shareUrl && t.shareUrl.includes(token));
    if (!found) {
      res.status(404).json({ success: false, message: 'Transfer not found' });
      return;
    }
    found.status = 'deleted';
    writeRegistry(registry);
    res.json({ success: true, message: 'Sharing link revoked successfully' });
  });

  app.post('/api/webhooks/whatsapp', express.json({ limit: '64kb' }), (req, res) => {
    const body = req.body as any;
    const logPath = path.join(UPLOAD_ROOT, 'whatsapp-logs.json');
    let logs: any[] = [];
    try {
      if (fs.existsSync(logPath)) {
        logs = JSON.parse(fs.readFileSync(logPath, 'utf8'));
      }
    } catch {}
    logs.unshift({
      id: `wa_wh_${Date.now()}`,
      payload: body,
      receivedAt: new Date().toISOString(),
    });
    atomicWriteJson(logPath, logs.slice(0, 500));
    res.json({ success: true });
  });

  app.get('/api/share/:token/status', (req, res) => {
    const { token } = req.params;
    const registry = readRegistry();
    const found = Object.values(registry).find((t) => t && t.shareUrl && t.shareUrl.includes(token));
    if (!found) {
      res.json({ success: true, status: 'expired' });
      return;
    }
    res.json({
      success: true,
      status: found.status === 'deleted' ? 'revoked' : found.status === 'delivered' ? 'downloaded' : found.status,
    });
  });

  app.get('/api/platform-config', (_req, res) => {
    const settings = readAdminSettings();
    res.json({ ok: true, billing: settings.billing || null });
  });

  // =========================================================================
  // 0. REUSABLE ACTIVITY LOGGING & SECURITY REJECTION ENDPOINTS
  // =========================================================================
  app.post('/api/activity', express.json({ limit: '32kb' }), (req, res) => {
    const authCheck = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, [
      'super_admin',
      'admin',
      'user',
    ]);
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ error: authCheck.error });
      return;
    }

    const body = req.body as {
      userId?: unknown;
      actionType?: unknown;
      targetRecordId?: unknown;
      previousValue?: unknown;
      updatedValue?: unknown;
      details?: unknown;
    };

    const targetUserId =
      authCheck.role === 'user'
        ? authCheck.uid
        : String(body.userId || authCheck.uid).slice(0, 128);

    const record = appendActivityLog(UPLOAD_ROOT, {
      userId: targetUserId,
      actorId: authCheck.uid,
      actorRole: authCheck.role,
      actorLabel: authCheck.account.email || authCheck.username,
      actionType: (body.actionType as ActivityActionType) || 'user_details_updated',
      targetRecordId: String(body.targetRecordId || targetUserId),
      ...(body.previousValue !== undefined ? { previousValue: String(body.previousValue) } : {}),
      ...(body.updatedValue !== undefined ? { updatedValue: String(body.updatedValue) } : {}),
      details: String(body.details || 'Activity recorded'),
    });

    res.status(201).json({ ok: true, log: record });
  });

  app.post('/api/security/rejections', express.json({ limit: '32kb' }), (req, res) => {
    let userId = 'guest';
    let actorLabel = 'Guest user';
    if (req.headers.authorization?.startsWith('Bearer ')) {
      const check = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, ['user', 'admin', 'super_admin']);
      if (check.ok) {
        userId = check.uid;
        actorLabel = check.account.email || check.username;
      }
    }

    const body = req.body as {
      filename?: unknown;
      fileSize?: unknown;
      declaredType?: unknown;
      mode?: unknown;
      category?: unknown;
      reason?: unknown;
    };

    const filename = path.basename(String(body.filename || 'unknown')).slice(0, 240);
    const reason = String(body.reason || 'File blocked by security policy.').slice(0, 400);
    const category = (body.category as SecurityRejectionCategory) || 'prohibited_extension';
    const mode: DeliveryMode = body.mode === 'p2p' ? 'p2p' : 'server';

    const rejection = appendSecurityRejection(UPLOAD_ROOT, {
      userId,
      actorLabel,
      filename,
      fileSize: Number(body.fileSize || 0),
      declaredType: String(body.declaredType || 'application/octet-stream'),
      mode,
      category,
      reason,
    });

    appendActivityLog(UPLOAD_ROOT, {
      userId,
      actorId: userId,
      actorRole: userId === 'guest' ? 'system' : 'user',
      actorLabel,
      actionType: 'file_security_rejection',
      targetRecordId: filename,
      details: `Blocked ${filename} (${category}): ${reason}`,
    });

    appendAdminLog({
      actorUid: userId,
      actorEmail: actorLabel,
      actorRole: 'user',
      category: 'security',
      action: 'file_security_rejection',
      targetLabel: filename,
      details: `${category}: ${reason}`,
    });

    res.status(201).json({ ok: true, rejection });
  });

  // =========================================================================
  // 1. SUPER ADMIN AUTH & RBAC ROUTES (/api/super-admin/*)
  // =========================================================================
  app.get('/api/super-admin/auth/status', (_req, res) => {
    res.json({ ok: true, ...getSuperAdminAuthStatus(UPLOAD_ROOT) });
  });

  app.post('/api/super-admin/auth/setup', express.json({ limit: '32kb' }), (req, res) => {
    const status = getSuperAdminAuthStatus(UPLOAD_ROOT);
    if (status.configured) {
      res.status(409).json({
        error: 'A Super Admin account is already configured. Sign in with your username and password.',
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const created = createAccountRecord(UPLOAD_ROOT, {
      username: String(body.username || ''),
      password: String(body.password || ''),
      role: 'super_admin',
      displayName: String(body.username || 'Super Admin').trim(),
    });
    if (!created.ok) {
      res.status(created.status).json({ error: created.error });
      return;
    }

    appendAdminLog({
      actorUid: created.account.uid,
      actorEmail: created.account.username,
      actorRole: 'super_admin',
      category: 'roles',
      action: 'role_granted',
      targetLabel: `Super Admin (${created.account.username})`,
      details: 'Initial Super Admin account created via first-run setup',
    });

    const session = createRbacSessionToken(created.account);
    res.status(201).json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(created.account),
    });
  });

  app.post('/api/super-admin/auth/login', express.json({ limit: '32kb' }), (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const limitKey = `${clientIp}:super_admin`;
    const limitCheck = checkLoginRateLimit(limitKey);
    if (!limitCheck.allowed) {
      res.status(429).json({
        error: `Too many incorrect attempts. Try again in ${limitCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    const status = getSuperAdminAuthStatus(UPLOAD_ROOT);
    if (!status.configured) {
      res.status(404).json({
        error: 'No Super Admin account exists yet. Complete first-time setup.',
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown };
    const authResult = authenticateByRole(UPLOAD_ROOT, 'super_admin', body.username, body.password);
    if (!authResult.ok) {
      recordLoginFailure(limitKey);
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'login_failure',
        affectedUser: String(body.username || 'super_admin'),
        description: `Super Admin login failure: ${authResult.error}`,
        details: `Failed Super Admin login attempt from ${clientIp}`,
      });
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    clearLoginFailures(limitKey);
    const session = createRbacSessionToken(authResult.account, {
      isEnvSuperAdmin: authResult.isEnvSuperAdmin,
    });
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(authResult.account),
    });
  });

  app.get('/api/super-admin/me', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    res.json({ ok: true, user: actor.account });
  });

  app.post(
    '/api/super-admin/password',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      if (actor.isEnvSuperAdmin) {
        res.status(400).json({
          error: 'Environment-configured Super Admin password must be updated via SUPER_ADMIN_PASSCODE env var.',
        });
        return;
      }
      const newPassword = (req.body as { newPassword?: unknown })?.newPassword;
      const pCheck = validatePasswordInput(newPassword);
      if (!pCheck.valid) {
        res.status(400).json({ error: pCheck.error });
        return;
      }
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'super_admin');
      if (idx === -1) {
        res.status(404).json({ error: 'Super Admin account record not found.' });
        return;
      }
      accounts[idx].passwordHash = hashPassword(pCheck.value);
      accounts[idx].updatedAt = new Date().toISOString();
      writeAccounts(UPLOAD_ROOT, accounts);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'roles',
        action: 'admin_password_updated',
        targetLabel: `Super Admin (${actor.username})`,
        details: 'Super Admin rotated account password',
      });

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'super_admin',
        actorLabel: actor.username,
        actionType: 'password_reset',
        targetRecordId: actor.uid,
        details: 'Super Admin rotated own password',
      });

      res.json({ ok: true });
    }
  );

  // Super Admin Analytics (Real 30-day DAU LineChart + Total Transfers BarChart + KPIs)
  app.get('/api/super-admin/analytics', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const accounts = readAccounts(UPLOAD_ROOT);
    const totalUsers = accounts.filter((a) => a.role === 'user').length;
    const totalAdmins = accounts.filter((a) => a.role === 'admin').length;

    const registry = readRegistry();
    const allTransfers = Object.values(registry).filter((r) => r && r.status !== 'deleted');
    const successfulTransfers = allTransfers.filter(
      (r) => r.status === 'ready' || r.status === 'delivered' || r.status === 'streaming'
    ).length;

    const summary = buildVaultSummary(allTransfers);
    const activityLogs = readActivityLogs(UPLOAD_ROOT);
    const securityRejections = readSecurityRejections(UPLOAD_ROOT);

    const series = aggregate30DayAnalytics({
      activityLogs,
      transfers: allTransfers,
      securityRejections,
    });

    res.json({
      ok: true,
      kpis: {
        totalUsers,
        totalAdmins,
        totalTransfers: allTransfers.length,
        successfulTransfers,
        rejectedFiles: securityRejections.length,
        totalRevenueInr: summary.paidInr,
        totalRevenueUsd: summary.paidUsd,
      },
      dailyActiveUsers: series.dailyActiveUsers,
      dailyTransfers: series.dailyTransfers,
    });
  });

  app.get('/api/super-admin/security-rejections', requireRoleMiddleware(['super_admin']), (_req, res) => {
    res.json({ ok: true, rejections: readSecurityRejections(UPLOAD_ROOT) });
  });

  app.delete('/api/super-admin/security-rejections/:id', requireRoleMiddleware(['super_admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const { id } = req.params;
    const removed = deleteSecurityRejections(UPLOAD_ROOT, [id]);
    if (removed === 0) {
      res.status(404).json({ error: 'Security rejection record not found.' });
      return;
    }
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'super_admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: id,
      details: 'Super Admin deleted security-rejected file attempt record',
    });
    res.json({ ok: true });
  });

  app.post('/api/super-admin/security-rejections/batch-delete', requireRoleMiddleware(['super_admin']), express.json({ limit: '32kb' }), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const ids = (req.body as { ids?: string[] })?.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'Select one or more rejection records to delete.' });
      return;
    }
    const removed = deleteSecurityRejections(UPLOAD_ROOT, ids);
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'super_admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: `${removed} records`,
      details: `Super Admin batch deleted ${removed} security-rejected file attempt(s)`,
    });
    res.json({ ok: true, removedCount: removed });
  });

  app.delete('/api/super-admin/security-rejections', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const removed = deleteSecurityRejections(UPLOAD_ROOT);
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'super_admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: 'All records',
      details: `Super Admin cleared all ${removed} security-rejected file attempt records`,
    });
    res.json({ ok: true, removedCount: removed });
  });

  app.get('/api/super-admin/activity', requireRoleMiddleware(['super_admin']), (_req, res) => {
    res.json({ ok: true, activity: readActivityLogs(UPLOAD_ROOT) });
  });

  app.get('/api/super-admin/admin-activity', requireRoleMiddleware(['super_admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const adminUid = typeof req.query.adminUid === 'string' ? req.query.adminUid : undefined;
    const activity = typeof req.query.activity === 'string' ? req.query.activity : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined;
    const toDate = typeof req.query.toDate === 'string' ? req.query.toDate : undefined;

    const logs = queryAdminAuditLogs(UPLOAD_ROOT, {
      superAdminUid: actor.uid,
      isEnvSuperAdmin: actor.isEnvSuperAdmin,
      adminUid,
      activity,
      search,
      fromDate,
      toDate,
    });
    res.json({ ok: true, logs });
  });

  app.get('/api/super-admin/reports', requireRoleMiddleware(['super_admin']), (_req, res) => {
    res.json(buildAdminReportSummary());
  });

  app.get('/api/super-admin/errors', requireRoleMiddleware(['super_admin']), (req, res) => {
    const errors = queryWorkspaceErrors(UPLOAD_ROOT, {
      errorType: typeof req.query.errorType === 'string' ? req.query.errorType : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({ ok: true, errors });
  });

  app.post(
    '/api/super-admin/errors/:id/resolve',
    requireRoleMiddleware(['super_admin']),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const updated = resolveWorkspaceError(UPLOAD_ROOT, req.params.id, actor.username);
      if (!updated) {
        res.status(404).json({ error: 'Error record not found.' });
        return;
      }
      res.json({ ok: true, errorRecord: updated });
    }
  );

  // Manage Admin accounts (CRUD + granular permissions) — Super Admin ONLY
  app.get('/api/super-admin/admins', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const admins = readAccounts(UPLOAD_ROOT)
      .filter((a) => a.role === 'admin')
      .map((a) =>
        sanitizeAccountView(a, {
          viewerRole: 'super_admin',
          viewerUid: actor.uid,
        })
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ ok: true, admins });
  });

  app.post(
    '/api/super-admin/admins',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as {
        username?: unknown;
        password?: unknown;
        displayName?: unknown;
        permissions?: Record<string, unknown>;
      };

      const created = createAccountRecord(UPLOAD_ROOT, {
        username: String(body.username || ''),
        password: String(body.password || ''),
        role: 'admin',
        displayName:
          typeof body.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim()
            : String(body.username || ''),
        permissions: normalizeAdminPermissions(body.permissions),
        createdByUid: actor.uid,
      });

      if (!created.ok) {
        res.status(created.status).json({ error: created.error });
        return;
      }

      const permList = Object.entries(created.account.permissions || {})
        .filter(([, enabled]) => enabled)
        .map(([k]) => k)
        .join(', ');

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'roles',
        action: 'role_granted',
        targetLabel: `${created.account.username} (${created.account.uid})`,
        details: `Created admin account with permissions: ${permList || 'none'}`,
      });

      appendActivityLog(UPLOAD_ROOT, {
        userId: created.account.uid,
        actorId: actor.uid,
        actorRole: 'super_admin',
        actorLabel: actor.username,
        actionType: 'role_changed',
        targetRecordId: created.account.uid,
        updatedValue: permList || 'none',
        details: `Created admin @${created.account.username}`,
      });

      res.status(201).json({
        ok: true,
        admin: sanitizeAccountView(created.account, {
          viewerRole: 'super_admin',
          viewerUid: actor.uid,
        }),
      });
    }
  );

  app.patch(
    '/api/super-admin/admins/:uid',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === uid && a.role === 'admin');
      if (idx === -1) {
        res.status(404).json({ error: 'Admin account not found.' });
        return;
      }

      const body = req.body as {
        displayName?: unknown;
        status?: unknown;
        password?: unknown;
        permissions?: Record<string, unknown>;
      };

      const target = accounts[idx];
      const changes: string[] = [];

      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        target.displayName = body.displayName.trim().slice(0, 80);
        changes.push(`name="${target.displayName}"`);
      }

      if (body.status === 'active' || body.status === 'disabled') {
        target.status = body.status;
        changes.push(`status=${body.status}`);
      }

      if (typeof body.password === 'string' && body.password.length > 0) {
        const pCheck = validatePasswordInput(body.password);
        if (!pCheck.valid) {
          res.status(400).json({ error: pCheck.error });
          return;
        }
        target.passwordHash = hashPassword(pCheck.value);
        changes.push('password updated');
      }

      if (body.permissions && typeof body.permissions === 'object') {
        target.permissions = normalizeAdminPermissions(body.permissions);
        const activePerms = Object.entries(target.permissions)
          .filter(([, v]) => v)
          .map(([k]) => k)
          .join(', ');
        changes.push(`permissions=[${activePerms || 'none'}]`);
      }

      target.updatedAt = new Date().toISOString();
      accounts[idx] = target;
      writeAccounts(UPLOAD_ROOT, accounts);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'roles',
        action: 'role_updated',
        targetLabel: `${target.username} (${target.uid})`,
        details: changes.length ? changes.join(' · ') : 'Admin details updated',
      });

      appendActivityLog(UPLOAD_ROOT, {
        userId: target.uid,
        actorId: actor.uid,
        actorRole: 'super_admin',
        actorLabel: actor.username,
        actionType: 'role_changed',
        targetRecordId: target.uid,
        details: changes.join(' · ') || 'Admin permissions/status updated',
      });

      res.json({
        ok: true,
        admin: sanitizeAccountView(target, {
          viewerRole: 'super_admin',
          viewerUid: actor.uid,
        }),
      });
    }
  );

  app.delete(
    '/api/super-admin/admins/:uid',
    requireRoleMiddleware(['super_admin']),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const target = accounts.find((a) => a.uid === uid && a.role === 'admin');
      if (!target) {
        res.status(404).json({ error: 'Admin account not found.' });
        return;
      }

      const nextAccounts = accounts.filter((a) => a.uid !== uid);
      writeAccounts(UPLOAD_ROOT, nextAccounts);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'roles',
        action: 'role_revoked',
        targetLabel: `${target.username} (${target.uid})`,
        details: 'Deleted admin account',
      });

      appendActivityLog(UPLOAD_ROOT, {
        userId: target.uid,
        actorId: actor.uid,
        actorRole: 'super_admin',
        actorLabel: actor.username,
        actionType: 'role_changed',
        targetRecordId: target.uid,
        details: `Deleted admin @${target.username}`,
      });

      res.json({ ok: true });
    }
  );

  // Super Admin User Management
  app.get('/api/super-admin/users', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const store = readUserStore(UPLOAD_ROOT);
    const users = readAccounts(UPLOAD_ROOT)
      .filter((a) => a.role === 'user')
      .map((a) => {
        const transfers = (store.transfersByUid[a.uid] || []).filter((t) => t.status !== 'deleted');
        return {
          ...sanitizeAccountView(a),
          transferCount: transfers.length,
          totalTransferBytes: transfers.reduce((sum, t) => sum + Number(t.totalBytes || 0), 0),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ ok: true, users });
  });

  app.patch(
    '/api/super-admin/users/:uid',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === uid && a.role === 'user');
      if (idx === -1) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      const target = accounts[idx];
      const body = req.body as {
        creditGb?: unknown;
        status?: unknown;
        displayName?: unknown;
        email?: unknown;
        newPassword?: unknown;
        password?: unknown;
        monthlyBillingPaused?: unknown;
      };
      const prevCredit = target.creditGb;
      const prevStatus = target.status;
      const prevEmail = target.email || target.username;
      const changes: string[] = [];

      if (typeof body.email === 'string' && body.email.trim()) {
        const emailCheck = validateEmailFormat(body.email);
        if (!emailCheck.valid) {
          res.status(400).json({ error: emailCheck.error });
          return;
        }
        if (
          accounts.some(
            (a) =>
              a.uid !== uid &&
              ((a.email && a.email.toLowerCase() === emailCheck.normalized) ||
                a.username.toLowerCase() === emailCheck.normalized)
          )
        ) {
          res.status(409).json({ error: 'Another account already uses this email.' });
          return;
        }
        target.email = emailCheck.normalized;
        target.username = emailCheck.normalized;
        changes.push(`email=${emailCheck.normalized}`);
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'super_admin',
          actorLabel: actor.username,
          actionType: 'user_email_updated',
          targetRecordId: target.uid,
          previousValue: prevEmail,
          updatedValue: emailCheck.normalized,
          details: `Super Admin updated email from ${prevEmail} to ${emailCheck.normalized}`,
        });
      }

      if (typeof body.creditGb === 'number' && Number.isFinite(body.creditGb)) {
        target.creditGb = Math.max(0, Math.min(10000, Math.round(body.creditGb)));
        changes.push(`credit ${prevCredit} GB -> ${target.creditGb} GB`);
      }
      if (body.status === 'active' || body.status === 'disabled') {
        target.status = body.status;
        changes.push(`status=${body.status}`);
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'super_admin',
          actorLabel: actor.username,
          actionType: 'account_status_changed',
          targetRecordId: target.uid,
          previousValue: prevStatus,
          updatedValue: body.status,
          details: `Account status changed to ${body.status}`,
        });
      }
      if (typeof body.monthlyBillingPaused === 'boolean') {
        target.monthlyBillingPaused = body.monthlyBillingPaused;
        changes.push(`monthlyBillingPaused=${body.monthlyBillingPaused}`);
      }
      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        target.displayName = body.displayName.trim().slice(0, 80);
        changes.push(`name="${target.displayName}"`);
      }
      const pwdInput = body.newPassword ?? body.password;
      if (typeof pwdInput === 'string' && pwdInput.length > 0) {
        const pCheck = validateStrongPassword(pwdInput);
        if (!pCheck.valid) {
          res.status(400).json({ error: pCheck.error });
          return;
        }
        target.passwordHash = hashPassword(pwdInput);
        changes.push('password reset');
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'super_admin',
          actorLabel: actor.username,
          actionType: 'password_reset',
          targetRecordId: target.uid,
          details: 'Password reset by Super Admin (credential never logged)',
        });
      }

      target.updatedAt = new Date().toISOString();
      accounts[idx] = target;
      writeAccounts(UPLOAD_ROOT, accounts);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'credits',
        action: 'user_credit_adjusted',
        targetLabel: `${target.displayName} (${target.email || target.username})`,
        details: changes.join(' · ') || 'User account updated',
      });

      res.json({ ok: true, user: sanitizeAccountView(target) });
    }
  );

  app.delete(
    '/api/super-admin/users/:uid',
    requireRoleMiddleware(['super_admin']),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const target = accounts.find((a) => a.uid === uid && a.role === 'user');
      if (!target) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      writeAccounts(
        UPLOAD_ROOT,
        accounts.filter((a) => a.uid !== uid)
      );

      const store = readUserStore(UPLOAD_ROOT);
      delete store.transfersByUid[uid];
      delete store.paymentMethodsByUid[uid];
      delete store.referralsByReferrerUid[uid];
      delete store.invoicesByUid[uid];
      writeUserStore(UPLOAD_ROOT, store);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'roles',
        action: 'role_revoked',
        targetLabel: `${target.email || target.username} (${target.uid})`,
        details: 'Super Admin deleted user account',
      });

      appendActivityLog(UPLOAD_ROOT, {
        userId: target.uid,
        actorId: actor.uid,
        actorRole: 'super_admin',
        actorLabel: actor.username,
        actionType: 'user_deleted',
        targetRecordId: target.uid,
        details: `Deleted user account ${target.email || target.username}`,
      });

      res.json({ ok: true });
    }
  );

  app.get('/api/super-admin/settings', requireRoleMiddleware(['super_admin']), (_req, res) => {
    res.json({ ok: true, ...readAdminSettings() });
  });

  app.post(
    '/api/super-admin/settings',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '64kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as Partial<ServerAdminSettings>;
      const current = readAdminSettings();
      const nowIso = new Date().toISOString();

      if (body.payoutConfig) {
        const p = body.payoutConfig;
        current.payoutConfig = {
          id: 'payoutConfig',
          inrCollectionMode: p.inrCollectionMode || 'upi_vpa',
          inrAccountLabel: String(p.inrAccountLabel || 'Primary Business Collection').slice(0, 80),
          inrUpiOrAccount: String(p.inrUpiOrAccount || '').slice(0, 120),
          inrIfsc: p.inrIfsc ? String(p.inrIfsc).toUpperCase().slice(0, 20) : '',
          beneficiaryName: String(p.beneficiaryName || '').slice(0, 120),
          usdCollectionMode: p.usdCollectionMode === 'bank_wire' ? 'bank_wire' : 'stripe_express',
          usdDestination: String(p.usdDestination || '').slice(0, 140),
          payoutSchedule: p.payoutSchedule || 'daily_t1',
          updatedByUid: actor.uid,
          updatedAt: nowIso,
        };
        appendAdminLog({
          actorUid: actor.uid,
          actorEmail: actor.username,
          actorRole: 'super_admin',
          category: 'payouts',
          action: 'payout_config_updated',
          targetLabel: current.payoutConfig.beneficiaryName || 'Payout Setup',
          details: `INR (${current.payoutConfig.inrCollectionMode}): ${current.payoutConfig.inrUpiOrAccount} · USD: ${current.payoutConfig.usdDestination}`,
        });
      }

      if (body.billing) {
        const b = body.billing;
        current.billing = {
          id: 'billing',
          p2pInrPerGb: Math.max(1, Math.min(10000, Number(b.p2pInrPerGb || CURRENCY_RATES.INR.p2pPerGb))),
          vaultInrPerGb: Math.max(1, Math.min(10000, Number(b.vaultInrPerGb || CURRENCY_RATES.INR.vaultPerGb))),
          p2pUsdPerGb: Math.max(
            0.01,
            Math.min(500, Math.round(Number(b.p2pUsdPerGb || CURRENCY_RATES.USD.p2pPerGb) * 100) / 100)
          ),
          vaultUsdPerGb: Math.max(
            0.01,
            Math.min(500, Math.round(Number(b.vaultUsdPerGb || CURRENCY_RATES.USD.vaultPerGb) * 100) / 100)
          ),
          freeWelcomeGb: Math.max(0, Math.min(100, Math.floor(Number(b.freeWelcomeGb ?? 1)))),
          updatedByUid: actor.uid,
          updatedAt: nowIso,
        };
        appendAdminLog({
          actorUid: actor.uid,
          actorEmail: actor.username,
          actorRole: 'super_admin',
          category: 'billing',
          action: 'billing_rates_updated',
          targetLabel: 'Platform Per-GB Rates',
          details: `INR P2P ₹${current.billing.p2pInrPerGb}/GB, Vault ₹${current.billing.vaultInrPerGb}/GB · USD P2P $${current.billing.p2pUsdPerGb}/GB, Vault $${current.billing.vaultUsdPerGb}/GB`,
        });
        appendActivityLog(UPLOAD_ROOT, {
          userId: 'platform',
          actorId: actor.uid,
          actorRole: 'super_admin',
          actorLabel: actor.username,
          actionType: 'billing_updated',
          targetRecordId: 'billing',
          details: `Updated rates: INR ₹${current.billing.p2pInrPerGb}/${current.billing.vaultInrPerGb} · USD $${current.billing.p2pUsdPerGb}/${current.billing.vaultUsdPerGb}`,
        });
      }

      writeAdminSettings(current);
      res.json({ ok: true, ...current });
    }
  );

  app.get('/api/super-admin/logs', requireRoleMiddleware(['super_admin']), (_req, res) => {
    res.json({ ok: true, logs: readAdminLogs() });
  });

  app.get('/api/super-admin/transfers', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const registry = readRegistry();
    const allRecords = Object.values(registry)
      .filter((r) => r && r.status !== 'deleted')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({
      ok: true,
      ownerEmail: actor.username,
      summary: buildVaultSummary(allRecords),
      transfers: allRecords.map((r) => ({
        ...r,
        files: (r.files || []).map(({ index, name, size, type }) => ({ index, name, size, type })),
      })),
    });
  });

  app.post(
    '/api/super-admin/transfers/:code/status',
    requireRoleMiddleware(['super_admin']),
    express.json({ limit: '64kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { code } = req.params;
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const registry = readRegistry();
      const record = registry[code];
      if (!record || record.status === 'deleted') {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }
      const body = req.body as {
        status?: TransferRecordServer['status'];
        paymentStatus?: TransferRecordServer['paymentStatus'];
      };
      if (body.status && ['ready', 'uploading', 'streaming', 'delivered'].includes(body.status)) {
        record.status = body.status;
      }
      if (
        body.paymentStatus &&
        ['paid', 'pending_receiver', 'monthly_billed'].includes(body.paymentStatus)
      ) {
        record.paymentStatus = body.paymentStatus;
      }
      registry[code] = record;
      writeRegistry(registry);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'vault',
        action: body.paymentStatus === 'paid' ? 'vault_marked_paid' : 'vault_marked_delivered',
        targetLabel: `Transfer ${code}`,
        details: `Updated transfer ${code} (status=${record.status}, payment=${record.paymentStatus})`,
      });

      res.json({
        ...record,
        files: record.files.map(({ index, name, size, type }) => ({ index, name, size, type })),
      });
    }
  );

  app.delete(
    '/api/super-admin/transfers/:code',
    requireRoleMiddleware(['super_admin']),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { code } = req.params;
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const registry = readRegistry();
      if (deleteDiskTransfer(code, registry)) {
        writeRegistry(registry);
      }
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'vault',
        action: 'vault_deleted',
        targetLabel: `Transfer ${code}`,
        details: `Super Admin deleted vault transfer ${code}`,
      });
      res.json({ ok: true });
    }
  );

  app.post('/api/super-admin/transfers/batch-delete', requireRoleMiddleware(['super_admin']), express.json({ limit: '32kb' }), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const codes = (req.body as { codes?: string[] })?.codes;
    if (!Array.isArray(codes) || codes.length === 0) {
      res.status(400).json({ error: 'Select one or more transfers to delete.' });
      return;
    }
    const registry = readRegistry();
    const store = readUserStore(UPLOAD_ROOT);
    const deletedCodes: string[] = [];

    for (const code of codes) {
      const upper = String(code || '').toUpperCase().trim();
      if (registry[upper]) {
        deletedCodes.push(upper);
        deleteDiskTransfer(upper, registry);
      }
    }
    writeRegistry(registry);

    for (const uId of Object.keys(store.transfersByUid)) {
      const list = store.transfersByUid[uId] || [];
      const filtered = list.filter((t) => !deletedCodes.includes(t.code));
      if (filtered.length !== list.length) {
        store.transfersByUid[uId] = filtered;
      }
    }
    writeUserStore(UPLOAD_ROOT, store);

    if (deletedCodes.length > 0) {
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'super_admin',
        category: 'vault',
        action: 'vault_deleted',
        targetLabel: deletedCodes.join(', '),
        details: `Super Admin batch deleted ${deletedCodes.length} transfer file(s)`,
      });
    }

    res.json({ ok: true, deletedCodes });
  });

  app.delete('/api/super-admin/transfers-all', requireRoleMiddleware(['super_admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const registry = readRegistry();
    const codes = Object.keys(registry).filter((c) => registry[c] && registry[c].status !== 'deleted');
    for (const code of codes) {
      deleteDiskTransfer(code, registry);
    }
    writeRegistry(registry);

    const store = readUserStore(UPLOAD_ROOT);
    store.transfersByUid = {};
    writeUserStore(UPLOAD_ROOT, store);

    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'super_admin',
      category: 'vault',
      action: 'vault_deleted',
      targetLabel: 'All application files',
      details: `Super Admin deleted all ${codes.length} file transfer(s) across the application`,
    });

    res.json({ ok: true, deletedCount: codes.length });
  });

  // =========================================================================
  // 2. ADMIN AUTH & PERMISSION-SCOPED RBAC ROUTES (/api/admin/*)
  //    Strictly for role === 'admin'. Remembered HttpOnly cookie session & slug isolation.
  // =========================================================================
  app.post('/api/admin/auth/login', express.json({ limit: '32kb' }), (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const limitKey = `${clientIp}:admin`;
    const limitCheck = checkLoginRateLimit(limitKey);
    if (!limitCheck.allowed) {
      res.status(429).json({
        error: `Too many incorrect attempts. Try again in ${limitCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    const body = req.body as { username?: unknown; password?: unknown; portalSlug?: unknown };
    const cleanPortalSlug =
      typeof body.portalSlug === 'string' && body.portalSlug.trim()
        ? body.portalSlug.trim().toLowerCase()
        : '';

    const authResult = authenticateByRole(UPLOAD_ROOT, 'admin', body.username, body.password);
    if (!authResult.ok) {
      recordLoginFailure(limitKey);
      const cleanUser = String(body.username || 'unknown').trim().toLowerCase();
      const maybeAdmin = readAccounts(UPLOAD_ROOT).find(
        (a) => a.role === 'admin' && a.username === cleanUser
      );
      if (maybeAdmin) {
        logAdminAuditForAccount(
          maybeAdmin,
          'admin_login',
          'Failed',
          `Failed login attempt on ${cleanPortalSlug || 'admin'} portal: ${authResult.error}`
        );
      }
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'login_failure',
        affectedUser: cleanUser || 'admin',
        ...(maybeAdmin ? { adminUid: maybeAdmin.uid } : {}),
        description: `Admin sign-in failed: ${authResult.error}`,
        details: `Admin authentication rejected from ${clientIp}`,
      });
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    if (
      cleanPortalSlug &&
      authResult.account.adminSlug &&
      authResult.account.adminSlug.toLowerCase() !== cleanPortalSlug
    ) {
      logAdminAuditForAccount(
        authResult.account,
        'admin_login',
        'Failed',
        `Blocked login on mismatched portal slug (${cleanPortalSlug})`
      );
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'permission_error',
        affectedUser: authResult.account.username,
        adminUid: authResult.account.uid,
        description: 'Blocked Admin login on mismatched assigned portal URL.',
        details: `Admin ${authResult.account.username} attempted login on /admin/portal/${cleanPortalSlug}`,
      });
      res.status(403).json({
        error: 'Access denied: this portal URL belongs to a different administrator.',
      });
      return;
    }

    clearLoginFailures(limitKey);
    const session = createRbacSessionToken(authResult.account);
    setAdminSessionCookie(req, res, session.token);

    logAdminAuditForAccount(
      authResult.account,
      'admin_login',
      'Success',
      `Signed in via browser portal ${authResult.account.adminLoginUrl || '/admin/login'}`
    );

    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(authResult.account, {
        viewerRole: 'admin',
        viewerUid: authResult.account.uid,
      }),
    });
  });

  app.get('/api/admin/auth/session', (req, res) => {
    const expectedSlug =
      typeof req.query.slug === 'string' && req.query.slug.trim()
        ? req.query.slug.trim()
        : undefined;
    const verified = verifyRoleRequest(
      req.headers.authorization,
      UPLOAD_ROOT,
      ['admin'],
      undefined,
      undefined,
      { cookieHeader: req.headers.cookie, expectedAdminSlug: expectedSlug }
    );
    if (!verified.ok) {
      if (verified.status === 403 && expectedSlug) {
        recordWorkspaceError(UPLOAD_ROOT, {
          errorType: 'permission_error',
          affectedUser: `Portal ${expectedSlug}`,
          description: verified.error,
          details: 'Cross-admin session check rejected',
        });
        res.status(403).json({ ok: false, authenticated: false, error: verified.error });
        return;
      }
      res.status(200).json({ ok: false, authenticated: false });
      return;
    }

    const session = createRbacSessionToken(verified.account);
    setAdminSessionCookie(req, res, session.token);
    logAdminAuditSafe(
      verified,
      'dashboard_access',
      'Success',
      `Restored remembered session on ${verified.account.adminLoginUrl || '/admin/dashboard'}`
    );

    res.json({
      ok: true,
      authenticated: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: verified.account,
    });
  });

  app.post('/api/admin/auth/logout', (req, res) => {
    const verified = verifyRoleRequest(
      req.headers.authorization,
      UPLOAD_ROOT,
      ['admin'],
      undefined,
      undefined,
      { cookieHeader: req.headers.cookie }
    );
    if (verified.ok) {
      logAdminAuditSafe(verified, 'logout', 'Success', 'Administrator signed out and ended session');
    }
    clearAdminSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/admin/me', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    res.json({ ok: true, user: actor.account });
  });

  app.get('/api/admin/users', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewUsers && !actor.permissions?.manageUsers) {
      res.status(403).json({ error: 'You do not have permission to view users.' });
      return;
    }
    const store = readUserStore(UPLOAD_ROOT);
    const users = readAccounts(UPLOAD_ROOT)
      .filter((a) => a.role === 'user')
      .map((a) => {
        const transfers = (store.transfersByUid[a.uid] || []).filter((t) => t.status !== 'deleted');
        return {
          ...sanitizeAccountView(a),
          transferCount: transfers.length,
          totalTransferBytes: transfers.reduce((sum, t) => sum + Number(t.totalBytes || 0), 0),
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ ok: true, users });
  });

  app.post(
    '/api/admin/users',
    requireRoleMiddleware(['admin'], 'manageUsers'),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as {
        email?: unknown;
        password?: unknown;
        displayName?: unknown;
        creditGb?: unknown;
        preferredCurrency?: unknown;
      };
      const settings = readAdminSettings();
      const defaultWelcomeGb = settings.billing?.freeWelcomeGb ?? 1;
      const requestedGb =
        typeof body.creditGb === 'number' && Number.isFinite(body.creditGb)
          ? Math.max(0, Math.min(10000, Math.round(body.creditGb)))
          : defaultWelcomeGb;

      const created = createAccountRecord(UPLOAD_ROOT, {
        email: String(body.email || ''),
        password: String(body.password || ''),
        role: 'user',
        displayName:
          typeof body.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim()
            : undefined,
        creditGb: requestedGb,
        preferredCurrency: body.preferredCurrency === 'USD' ? 'USD' : 'INR',
        createdByUid: actor.uid,
      });

      if (!created.ok) {
        logAdminAuditSafe(actor, 'user_creation', 'Failed', `User creation failed: ${created.error}`);
        recordWorkspaceError(UPLOAD_ROOT, {
          errorType: 'user_operation_error',
          affectedUser: String(body.email || 'new user'),
          adminUid: actor.uid,
          description: `Admin user creation failed: ${created.error}`,
          details: `Admin ${actor.username} attempted creating user account`,
        });
        res.status(created.status).json({ error: created.error });
        return;
      }

      logAdminAuditSafe(
        actor,
        'user_creation',
        'Success',
        `Created user ${created.account.email || created.account.username} with ${created.account.creditGb} GB credit`
      );
      appendActivityLog(UPLOAD_ROOT, {
        userId: created.account.uid,
        actorId: actor.uid,
        actorRole: 'admin',
        actorLabel: actor.username,
        actionType: 'user_created',
        targetRecordId: created.account.uid,
        details: `Admin created user account ${created.account.email || created.account.username}`,
      });

      res.status(201).json({ ok: true, user: sanitizeAccountView(created.account) });
    }
  );

  app.delete(
    '/api/admin/users/:uid',
    requireRoleMiddleware(['admin'], 'manageUsers'),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const target = accounts.find((a) => a.uid === uid && a.role === 'user');
      if (!target) {
        logAdminAuditSafe(actor, 'user_deletion', 'Failed', `User ${uid} not found for deletion`);
        res.status(404).json({ error: 'User account not found.' });
        return;
      }

      writeAccounts(
        UPLOAD_ROOT,
        accounts.filter((a) => a.uid !== uid)
      );

      const store = readUserStore(UPLOAD_ROOT);
      delete store.transfersByUid[uid];
      delete store.paymentMethodsByUid[uid];
      delete store.referralsByReferrerUid[uid];
      delete store.invoicesByUid[uid];
      writeUserStore(UPLOAD_ROOT, store);

      logAdminAuditSafe(
        actor,
        'user_deletion',
        'Success',
        `Deleted user account ${target.email || target.username}`
      );
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'roles',
        action: 'role_revoked',
        targetLabel: `${target.email || target.username} (${target.uid})`,
        details: 'Admin deleted user account',
      });
      appendActivityLog(UPLOAD_ROOT, {
        userId: target.uid,
        actorId: actor.uid,
        actorRole: 'admin',
        actorLabel: actor.username,
        actionType: 'user_deleted',
        targetRecordId: target.uid,
        details: `Admin deleted user account ${target.email || target.username}`,
      });

      res.json({ ok: true });
    }
  );

  app.get('/api/admin/users/:uid/details', requireRoleMiddleware(['admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewUsers && !actor.permissions?.manageUsers) {
      res.status(403).json({ error: 'You do not have permission to view user details.' });
      return;
    }
    const { uid } = req.params;
    const target = readAccounts(UPLOAD_ROOT).find((a) => a.uid === uid && a.role === 'user');
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const { invoices } = refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, uid);
    const freshAccount = readAccounts(UPLOAD_ROOT).find((a) => a.uid === uid) || target;
    const store = readUserStore(UPLOAD_ROOT);
    const transfers = (store.transfersByUid[uid] || []).filter((t) => t.status !== 'deleted');
    const activity = readActivityLogs(UPLOAD_ROOT).filter(
      (log) => log.userId === uid || log.actorId === uid
    );
    const rejections = readSecurityRejections(UPLOAD_ROOT).filter((r) => r.userId === uid);

    res.json({
      ok: true,
      user: sanitizeAccountView(freshAccount),
      transfers,
      invoices,
      activity: activity.slice(0, 100),
      securityRejections: rejections.slice(0, 100),
    });
  });

  app.patch(
    '/api/admin/users/:uid',
    requireRoleMiddleware(['admin'], 'manageUsers'),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { uid } = req.params;
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === uid);
      if (idx === -1) {
        res.status(404).json({ error: 'User account not found.' });
        return;
      }
      if (accounts[idx].role !== 'user') {
        res.status(403).json({ error: 'Admins can only manage regular user accounts.' });
        return;
      }

      const target = accounts[idx];
      const body = req.body as {
        creditGb?: unknown;
        status?: unknown;
        displayName?: unknown;
        email?: unknown;
        newPassword?: unknown;
        monthlyBillingPaused?: unknown;
      };
      const prevCredit = target.creditGb;
      const prevEmail = target.email || target.username;
      const prevStatus = target.status;
      const prevDisplay = target.displayName;
      const changes: string[] = [];

      if (typeof body.email === 'string' && body.email.trim()) {
        const emailCheck = validateEmailFormat(body.email);
        if (!emailCheck.valid) {
          logAdminAuditSafe(
            actor,
            'username_email_change',
            'Failed',
            `Rejected email update for ${prevEmail}: ${emailCheck.error}`
          );
          recordWorkspaceError(UPLOAD_ROOT, {
            errorType: 'user_operation_error',
            affectedUser: prevEmail,
            userId: target.uid,
            adminUid: actor.uid,
            description: emailCheck.error || 'Invalid email during user update.',
          });
          res.status(400).json({ error: emailCheck.error });
          return;
        }
        if (
          accounts.some(
            (a) =>
              a.uid !== uid &&
              ((a.email && a.email.toLowerCase() === emailCheck.normalized) ||
                a.username.toLowerCase() === emailCheck.normalized)
          )
        ) {
          logAdminAuditSafe(
            actor,
            'username_email_change',
            'Failed',
            `Duplicate email rejected for ${prevEmail}`
          );
          recordWorkspaceError(UPLOAD_ROOT, {
            errorType: 'user_operation_error',
            affectedUser: prevEmail,
            userId: target.uid,
            adminUid: actor.uid,
            description: 'Attempted to assign an email already registered to another user.',
          });
          res.status(409).json({ error: 'Another user is already registered with this email.' });
          return;
        }
        target.email = emailCheck.normalized;
        target.username = emailCheck.normalized;
        changes.push(`email=${emailCheck.normalized}`);
        logAdminAuditSafe(
          actor,
          'username_email_change',
          'Success',
          `Changed user email from ${prevEmail} to ${emailCheck.normalized}`
        );
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'admin',
          actorLabel: actor.username,
          actionType: 'user_email_updated',
          targetRecordId: target.uid,
          previousValue: prevEmail,
          updatedValue: emailCheck.normalized,
          details: `Admin updated user email from ${prevEmail} to ${emailCheck.normalized}`,
        });
      }

      if (typeof body.creditGb === 'number' && Number.isFinite(body.creditGb)) {
        target.creditGb = Math.max(0, Math.min(10000, Math.round(body.creditGb)));
        changes.push(`credit ${prevCredit} GB -> ${target.creditGb} GB`);
        logAdminAuditSafe(
          actor,
          'billing_payment_update',
          'Success',
          `Adjusted wallet credit for ${target.email || target.username}: ${prevCredit} GB -> ${target.creditGb} GB`
        );
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'admin',
          actorLabel: actor.username,
          actionType: 'billing_updated',
          targetRecordId: target.uid,
          previousValue: `${prevCredit} GB`,
          updatedValue: `${target.creditGb} GB`,
          details: `Admin updated wallet credit from ${prevCredit} GB to ${target.creditGb} GB`,
        });
      }

      if (body.status === 'active' || body.status === 'disabled') {
        target.status = body.status;
        changes.push(`status=${body.status}`);
        logAdminAuditSafe(
          actor,
          'account_activation',
          'Success',
          `Set account status for ${target.email || target.username} to ${body.status}`
        );
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'admin',
          actorLabel: actor.username,
          actionType: 'account_status_changed',
          targetRecordId: target.uid,
          previousValue: prevStatus,
          updatedValue: body.status,
          details: `Admin set account status to ${body.status}`,
        });
      }

      if (typeof body.monthlyBillingPaused === 'boolean') {
        target.monthlyBillingPaused = body.monthlyBillingPaused;
        changes.push(`monthlyBillingPaused=${body.monthlyBillingPaused}`);
        logAdminAuditSafe(
          actor,
          'billing_payment_update',
          'Success',
          `Set monthlyBillingPaused=${body.monthlyBillingPaused} for ${target.email || target.username}`
        );
      }

      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        const nextDisplay = body.displayName.trim().slice(0, 80);
        if (nextDisplay !== prevDisplay) {
          target.displayName = nextDisplay;
          changes.push(`name="${nextDisplay}"`);
          logAdminAuditSafe(
            actor,
            'user_detail_editing',
            'Success',
            `Updated display name for ${target.email || target.username} to "${nextDisplay}"`
          );
          appendActivityLog(UPLOAD_ROOT, {
            userId: target.uid,
            actorId: actor.uid,
            actorRole: 'admin',
            actorLabel: actor.username,
            actionType: 'user_details_updated',
            targetRecordId: target.uid,
            previousValue: prevDisplay,
            updatedValue: nextDisplay,
            details: `Admin updated display name to "${nextDisplay}"`,
          });
        }
      }

      if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
        const pCheck = validateStrongPassword(body.newPassword);
        if (!pCheck.valid) {
          logAdminAuditSafe(
            actor,
            'password_reset',
            'Failed',
            `Password reset rejected for ${target.email || target.username}: weak password`
          );
          recordWorkspaceError(UPLOAD_ROOT, {
            errorType: 'user_operation_error',
            affectedUser: target.email || target.username,
            userId: target.uid,
            adminUid: actor.uid,
            description: pCheck.error || 'Weak password supplied during reset.',
          });
          res.status(400).json({ error: pCheck.error });
          return;
        }
        target.passwordHash = hashPassword(body.newPassword);
        const nowIso = new Date().toISOString();
        if (!Array.isArray(target.passwordHistory)) {
          target.passwordHistory = [];
        }
        target.passwordHistory.unshift({
          id: `pwd-${Date.now()}`,
          changedAt: nowIso,
          changedByLabel: `Admin (${actor.username})`,
          status: 'Reset by Admin',
        });
        changes.push('password reset');
        logAdminAuditSafe(
          actor,
          'password_reset',
          'Success',
          `Securely reset password for ${target.email || target.username}`
        );
        appendActivityLog(UPLOAD_ROOT, {
          userId: target.uid,
          actorId: actor.uid,
          actorRole: 'admin',
          actorLabel: actor.username,
          actionType: 'password_reset',
          targetRecordId: target.uid,
          details: 'Admin securely reset user password (password value omitted)',
        });
      }

      target.updatedAt = new Date().toISOString();
      accounts[idx] = target;
      writeAccounts(UPLOAD_ROOT, accounts);

      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'credits',
        action: 'user_credit_adjusted',
        targetLabel: `${target.displayName} (${target.email || target.username})`,
        details: changes.join(' · ') || 'User updated by admin',
      });

      res.json({ ok: true, user: sanitizeAccountView(target) });
    }
  );

  app.get('/api/admin/security-rejections', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault && !actor.permissions?.viewUsers) {
      res.status(403).json({ error: 'Permission required to view security rejections.' });
      return;
    }
    res.json({ ok: true, rejections: readSecurityRejections(UPLOAD_ROOT) });
  });

  app.delete('/api/admin/security-rejections/:id', requireRoleMiddleware(['admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault) {
      res.status(403).json({ error: 'Permission required to delete security rejections.' });
      return;
    }
    const { id } = req.params;
    const removed = deleteSecurityRejections(UPLOAD_ROOT, [id]);
    if (removed === 0) {
      res.status(404).json({ error: 'Security rejection record not found.' });
      return;
    }
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: id,
      details: 'Admin deleted security-rejected file attempt record',
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/security-rejections/batch-delete', requireRoleMiddleware(['admin']), express.json({ limit: '32kb' }), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault) {
      res.status(403).json({ error: 'Permission required to delete security rejections.' });
      return;
    }
    const ids = (req.body as { ids?: string[] })?.ids;
    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: 'Select one or more rejection records to delete.' });
      return;
    }
    const removed = deleteSecurityRejections(UPLOAD_ROOT, ids);
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: `${removed} records`,
      details: `Admin batch deleted ${removed} security-rejected file attempt(s)`,
    });
    res.json({ ok: true, removedCount: removed });
  });

  app.delete('/api/admin/security-rejections', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault) {
      res.status(403).json({ error: 'Permission required to delete security rejections.' });
      return;
    }
    const removed = deleteSecurityRejections(UPLOAD_ROOT);
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'admin',
      category: 'security',
      action: 'security_rejection_deleted',
      targetLabel: 'All records',
      details: `Admin cleared all ${removed} security-rejected file attempt records`,
    });
    res.json({ ok: true, removedCount: removed });
  });

  app.get('/api/admin/invoices', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.manageBilling && !actor.permissions?.viewUsers) {
      res.status(403).json({ error: 'Permission required to view billing invoices.' });
      return;
    }
    const accounts = readAccounts(UPLOAD_ROOT);
    const store = readUserStore(UPLOAD_ROOT);
    const allInvoices: MonthlyInvoiceRecord[] = [];
    for (const acc of accounts) {
      if (acc.role !== 'user') continue;
      refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, acc.uid);
      const list = store.invoicesByUid[acc.uid] || [];
      for (const inv of list) {
        allInvoices.push({
          ...inv,
          userEmail: acc.email || acc.username,
          userDisplayName: acc.displayName,
        });
      }
    }
    allInvoices.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    res.json({ ok: true, invoices: allInvoices });
  });

  app.post(
    '/api/admin/invoices/:userId/:invoiceId/mark-paid',
    requireRoleMiddleware(['admin'], 'manageBilling'),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { userId, invoiceId } = req.params;
      const store = readUserStore(UPLOAD_ROOT);
      const list = store.invoicesByUid[userId] || [];
      const idx = list.findIndex((i) => i.id === invoiceId);
      if (idx === -1) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const nowIso = new Date().toISOString();
      list[idx] = {
        ...list[idx],
        status: 'paid',
        paidAt: nowIso,
        updatedAt: nowIso,
      };
      store.invoicesByUid[userId] = list;
      writeUserStore(UPLOAD_ROOT, store);
      const refreshed = refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, userId);

      logAdminAuditSafe(
        actor,
        'billing_payment_update',
        'Success',
        `Verified payment for monthly invoice ${invoiceId} (${list[idx].month})`
      );
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'billing',
        action: 'vault_marked_paid',
        targetLabel: `Invoice ${invoiceId}`,
        details: `Verified payment for monthly invoice ${invoiceId}`,
      });
      appendActivityLog(UPLOAD_ROOT, {
        userId,
        actorId: actor.uid,
        actorRole: 'admin',
        actorLabel: actor.username,
        actionType: 'invoice_paid',
        targetRecordId: invoiceId,
        details: `Admin marked monthly invoice ${list[idx].month} as paid`,
      });

      res.json({ ok: true, invoice: list[idx], monthlyBillingPaused: refreshed.monthlyBillingPaused });
    }
  );

  app.get('/api/admin/settings', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.managePayouts && !actor.permissions?.manageBilling) {
      res.status(403).json({ error: 'You do not have permission to view billing or payout settings.' });
      return;
    }
    const settings = readAdminSettings();
    res.json({
      ok: true,
      ...(actor.permissions?.managePayouts ? { payoutConfig: settings.payoutConfig } : {}),
      ...(actor.permissions?.manageBilling ? { billing: settings.billing } : {}),
    });
  });

  app.post(
    '/api/admin/settings',
    requireRoleMiddleware(['admin']),
    express.json({ limit: '64kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as Partial<ServerAdminSettings>;
      const current = readAdminSettings();
      const nowIso = new Date().toISOString();

      if (body.payoutConfig) {
        if (!actor.permissions?.managePayouts) {
          res.status(403).json({ error: 'Missing managePayouts permission.' });
          return;
        }
        const p = body.payoutConfig;
        current.payoutConfig = {
          id: 'payoutConfig',
          inrCollectionMode: p.inrCollectionMode || 'upi_vpa',
          inrAccountLabel: String(p.inrAccountLabel || 'Primary Business Collection').slice(0, 80),
          inrUpiOrAccount: String(p.inrUpiOrAccount || '').slice(0, 120),
          inrIfsc: p.inrIfsc ? String(p.inrIfsc).toUpperCase().slice(0, 20) : '',
          beneficiaryName: String(p.beneficiaryName || '').slice(0, 120),
          usdCollectionMode: p.usdCollectionMode === 'bank_wire' ? 'bank_wire' : 'stripe_express',
          usdDestination: String(p.usdDestination || '').slice(0, 140),
          payoutSchedule: p.payoutSchedule || 'daily_t1',
          updatedByUid: actor.uid,
          updatedAt: nowIso,
        };
        appendAdminLog({
          actorUid: actor.uid,
          actorEmail: actor.username,
          actorRole: 'admin',
          category: 'payouts',
          action: 'payout_config_updated',
          targetLabel: current.payoutConfig.beneficiaryName || 'Payout Setup',
          details: `INR (${current.payoutConfig.inrCollectionMode}) · Settlement: ${current.payoutConfig.payoutSchedule}`,
        });
      }

      if (body.billing) {
        if (!actor.permissions?.manageBilling) {
          res.status(403).json({ error: 'Missing manageBilling permission.' });
          return;
        }
        const b = body.billing;
        current.billing = {
          id: 'billing',
          p2pInrPerGb: Math.max(1, Math.min(10000, Number(b.p2pInrPerGb || CURRENCY_RATES.INR.p2pPerGb))),
          vaultInrPerGb: Math.max(1, Math.min(10000, Number(b.vaultInrPerGb || CURRENCY_RATES.INR.vaultPerGb))),
          p2pUsdPerGb: Math.max(
            0.01,
            Math.min(500, Math.round(Number(b.p2pUsdPerGb || CURRENCY_RATES.USD.p2pPerGb) * 100) / 100)
          ),
          vaultUsdPerGb: Math.max(
            0.01,
            Math.min(500, Math.round(Number(b.vaultUsdPerGb || CURRENCY_RATES.USD.vaultPerGb) * 100) / 100)
          ),
          freeWelcomeGb: Math.max(0, Math.min(100, Math.floor(Number(b.freeWelcomeGb ?? 1)))),
          updatedByUid: actor.uid,
          updatedAt: nowIso,
        };
        appendAdminLog({
          actorUid: actor.uid,
          actorEmail: actor.username,
          actorRole: 'admin',
          category: 'billing',
          action: 'billing_rates_updated',
          targetLabel: 'Platform Per-GB Rates',
          details: `INR P2P ₹${current.billing.p2pInrPerGb}/GB, Vault ₹${current.billing.vaultInrPerGb}/GB · USD P2P $${current.billing.p2pUsdPerGb}/GB, Vault $${current.billing.vaultUsdPerGb}/GB`,
        });
      }

      writeAdminSettings(current);
      if (body.payoutConfig || body.billing) {
        logAdminAuditSafe(
          actor,
          'billing_payment_update',
          'Success',
          `Updated ${body.payoutConfig ? 'payout collection setup' : ''}${
            body.payoutConfig && body.billing ? ' & ' : ''
          }${body.billing ? 'per-GB billing rates' : ''}`
        );
      }
      res.json({
        ok: true,
        ...(actor.permissions?.managePayouts ? { payoutConfig: current.payoutConfig } : {}),
        ...(actor.permissions?.manageBilling ? { billing: current.billing } : {}),
      });
    }
  );

  app.get('/api/admin/logs', requireRoleMiddleware(['admin'], 'viewLogs'), (_req, res) => {
    const logs = readAdminLogs().filter((entry) => entry.actorRole !== 'super_admin' || entry.category !== 'roles');
    res.json({ ok: true, logs });
  });

  app.get('/api/admin/activity', requireRoleMiddleware(['admin'], 'viewLogs'), (_req, res) => {
    const activity = readActivityLogs(UPLOAD_ROOT)
      .filter((entry) => entry.actorRole !== 'super_admin')
      .slice(0, 200);
    res.json({ ok: true, activity });
  });

  app.get('/api/admin/reports', requireRoleMiddleware(['admin']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (
      !actor.permissions?.viewUsers &&
      !actor.permissions?.manageBilling &&
      !actor.permissions?.manageVault &&
      !actor.permissions?.viewLogs
    ) {
      res.status(403).json({ error: 'Permission required to view workspace reports.' });
      return;
    }
    res.json(buildAdminReportSummary());
  });

  app.get('/api/admin/errors', requireRoleMiddleware(['admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault && !actor.permissions?.viewUsers) {
      res.status(403).json({ error: 'Permission required to view error monitoring.' });
      return;
    }
    const errors = queryWorkspaceErrors(UPLOAD_ROOT, {
      errorType: typeof req.query.errorType === 'string' ? req.query.errorType : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({ ok: true, errors });
  });

  app.post('/api/admin/errors/:id/resolve', requireRoleMiddleware(['admin']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    if (!actor.permissions?.viewLogs && !actor.permissions?.manageVault && !actor.permissions?.manageUsers) {
      res.status(403).json({ error: 'Permission required to resolve errors.' });
      return;
    }
    const updated = resolveWorkspaceError(UPLOAD_ROOT, req.params.id, actor.username);
    if (!updated) {
      res.status(404).json({ error: 'Error record not found.' });
      return;
    }
    res.json({ ok: true, errorRecord: updated });
  });

  app.post('/api/errors/report', express.json({ limit: '16kb' }), (req, res) => {
    let userLabel = 'Guest user';
    let userId: string | undefined;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      const check = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, [
        'user',
        'admin',
        'super_admin',
      ]);
      if (check.ok) {
        userLabel = check.account.email || check.username;
        userId = check.uid;
      }
    }
    const body = req.body as {
      errorType?: WorkspaceErrorType;
      description?: unknown;
      details?: unknown;
    };
    const allowed: Set<WorkspaceErrorType> = new Set([
      'login_failure',
      'upload_error',
      'download_error',
      'security_rejection',
      'payment_failure',
      'database_error',
      'user_operation_error',
      'permission_error',
      'server_error',
    ]);
    const errorType =
      body.errorType && allowed.has(body.errorType) ? body.errorType : 'server_error';
    const record = recordWorkspaceError(UPLOAD_ROOT, {
      errorType,
      affectedUser: userLabel,
      userId,
      description: String(body.description || 'Client-reported application error'),
      details: String(body.details || body.description || ''),
    });
    res.status(201).json({ ok: true, errorRecord: record });
  });

  app.get('/api/admin/transfers', requireRoleMiddleware(['admin'], 'manageVault'), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const registry = readRegistry();
    const allRecords = Object.values(registry)
      .filter((r) => r && r.status !== 'deleted')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({
      ok: true,
      ownerEmail: actor.username,
      summary: buildVaultSummary(allRecords),
      transfers: allRecords.map((r) => ({
        ...r,
        files: (r.files || []).map(({ index, name, size, type }) => ({ index, name, size, type })),
      })),
    });
  });

  app.post(
    '/api/admin/transfers/:code/status',
    requireRoleMiddleware(['admin'], 'manageVault'),
    express.json({ limit: '64kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { code } = req.params;
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const registry = readRegistry();
      const record = registry[code];
      if (!record || record.status === 'deleted') {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }
      const body = req.body as {
        status?: TransferRecordServer['status'];
        paymentStatus?: TransferRecordServer['paymentStatus'];
      };
      if (body.status && ['ready', 'uploading', 'streaming', 'delivered'].includes(body.status)) {
        record.status = body.status;
      }
      if (
        body.paymentStatus &&
        ['paid', 'pending_receiver', 'monthly_billed'].includes(body.paymentStatus)
      ) {
        record.paymentStatus = body.paymentStatus;
      }
      registry[code] = record;
      writeRegistry(registry);

      logAdminAuditSafe(
        actor,
        'billing_payment_update',
        'Success',
        `Updated vault transfer ${code} (status=${record.status}, payment=${record.paymentStatus})`
      );
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'vault',
        action: body.paymentStatus === 'paid' ? 'vault_marked_paid' : 'vault_marked_delivered',
        targetLabel: `Transfer ${code}`,
        details: `Updated transfer ${code} (status=${record.status}, payment=${record.paymentStatus})`,
      });

      res.json({
        ...record,
        files: record.files.map(({ index, name, size, type }) => ({ index, name, size, type })),
      });
    }
  );

  app.delete(
    '/api/admin/transfers/:code',
    requireRoleMiddleware(['admin'], 'manageVault'),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { code } = req.params;
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const registry = readRegistry();
      if (deleteDiskTransfer(code, registry)) {
        writeRegistry(registry);
      }
      logAdminAuditSafe(
        actor,
        'file_deletion',
        'Success',
        `Deleted vault transfer ${code}`
      );
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'vault',
        action: 'vault_deleted',
        targetLabel: `Transfer ${code}`,
        details: `Admin deleted vault transfer ${code}`,
      });
      res.json({ ok: true });
    }
  );

  app.post('/api/admin/transfers/batch-delete', requireRoleMiddleware(['admin'], 'manageVault'), express.json({ limit: '32kb' }), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const codes = (req.body as { codes?: string[] })?.codes;
    if (!Array.isArray(codes) || codes.length === 0) {
      res.status(400).json({ error: 'Select one or more transfers to delete.' });
      return;
    }
    const registry = readRegistry();
    const store = readUserStore(UPLOAD_ROOT);
    const deletedCodes: string[] = [];

    for (const code of codes) {
      const upper = String(code || '').toUpperCase().trim();
      if (registry[upper]) {
        deletedCodes.push(upper);
        deleteDiskTransfer(upper, registry);
      }
    }
    writeRegistry(registry);

    for (const uId of Object.keys(store.transfersByUid)) {
      const list = store.transfersByUid[uId] || [];
      const filtered = list.filter((t) => !deletedCodes.includes(t.code));
      if (filtered.length !== list.length) {
        store.transfersByUid[uId] = filtered;
      }
    }
    writeUserStore(UPLOAD_ROOT, store);

    if (deletedCodes.length > 0) {
      logAdminAuditSafe(
        actor,
        'file_deletion',
        'Success',
        `Batch deleted ${deletedCodes.length} transfer file(s)`
      );
      appendAdminLog({
        actorUid: actor.uid,
        actorEmail: actor.username,
        actorRole: 'admin',
        category: 'vault',
        action: 'vault_deleted',
        targetLabel: deletedCodes.join(', '),
        details: `Admin batch deleted ${deletedCodes.length} transfer file(s)`,
      });
    }

    res.json({ ok: true, deletedCodes });
  });

  app.delete('/api/admin/transfers-all', requireRoleMiddleware(['admin'], 'manageVault'), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const registry = readRegistry();
    const codes = Object.keys(registry).filter((c) => registry[c] && registry[c].status !== 'deleted');
    for (const code of codes) {
      deleteDiskTransfer(code, registry);
    }
    writeRegistry(registry);

    const store = readUserStore(UPLOAD_ROOT);
    store.transfersByUid = {};
    writeUserStore(UPLOAD_ROOT, store);

    logAdminAuditSafe(
      actor,
      'file_deletion',
      'Success',
      `Deleted all ${codes.length} managed file transfer(s)`
    );
    appendAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.username,
      actorRole: 'admin',
      category: 'vault',
      action: 'vault_deleted',
      targetLabel: 'All managed user files',
      details: `Admin deleted all ${codes.length} managed file transfer(s)`,
    });

    res.json({ ok: true, deletedCount: codes.length });
  });

  // =========================================================================
  // 3. USER AUTH & ISOLATED WORKSPACE ROUTES (/api/user/*)
  // =========================================================================
  app.post('/api/user/auth/register', express.json({ limit: '32kb' }), (req, res) => {
    const body = req.body as {
      email?: unknown;
      username?: unknown;
      password?: unknown;
      displayName?: unknown;
      preferredCurrency?: unknown;
      referralCode?: unknown;
    };

    const settings = readAdminSettings();
    const welcomeGb = settings.billing?.freeWelcomeGb ?? 1;
    const rawEmail = String(body.email || body.username || '').trim();

    const created = createAccountRecord(UPLOAD_ROOT, {
      email: rawEmail,
      password: String(body.password || ''),
      role: 'user',
      displayName: typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : undefined,
      creditGb: welcomeGb,
      preferredCurrency: body.preferredCurrency === 'USD' ? 'USD' : 'INR',
      referredByCode: typeof body.referralCode === 'string' ? body.referralCode : undefined,
    });

    if (!created.ok) {
      res.status(created.status).json({ error: created.error });
      return;
    }

    appendActivityLog(UPLOAD_ROOT, {
      userId: created.account.uid,
      actorId: created.account.uid,
      actorRole: 'user',
      actorLabel: created.account.email || created.account.username,
      actionType: 'user_registered',
      targetRecordId: created.account.uid,
      details: `Registered user account ${created.account.email || created.account.username}`,
    });

    const session = createRbacSessionToken(created.account);
    res.status(201).json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(created.account),
    });
  });

  app.post('/api/user/auth/login', express.json({ limit: '32kb' }), (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const limitKey = `${clientIp}:user`;
    const limitCheck = checkLoginRateLimit(limitKey);
    if (!limitCheck.allowed) {
      res.status(429).json({
        error: `Too many incorrect attempts. Try again in ${limitCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    const body = req.body as {
      email?: unknown;
      username?: unknown;
      password?: unknown;
      authorizeDevice?: unknown;
    };
    const authorizeDevice = Boolean(body.authorizeDevice);
    const authResult = authenticateByRole(
      UPLOAD_ROOT,
      'user',
      body.email ?? body.username,
      body.password
    );
    if (!authResult.ok) {
      recordLoginFailure(limitKey);
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'login_failure',
        affectedUser: String(body.email ?? body.username ?? 'user'),
        description: `User sign-in failed: ${authResult.error}`,
        details: `Failed login attempt from ${clientIp}`,
      });
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    clearLoginFailures(limitKey);
    const { newlyPaused } = refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, authResult.account.uid);
    const freshAccount =
      readAccounts(UPLOAD_ROOT).find((a) => a.uid === authResult.account.uid) || authResult.account;

    if (freshAccount.twoFactorEnabled && freshAccount.twoFactorSecret) {
      const challengeToken = createTwoFactorChallengeToken(
        freshAccount.uid,
        freshAccount.email || freshAccount.username,
        { authorizeDevice }
      );
      res.json({
        ok: true,
        requires2fa: true,
        challengeToken,
        email: freshAccount.email || freshAccount.username,
      });
      return;
    }

    appendActivityLog(UPLOAD_ROOT, {
      userId: freshAccount.uid,
      actorId: freshAccount.uid,
      actorRole: 'user',
      actorLabel: freshAccount.email || freshAccount.username,
      actionType: 'user_login',
      targetRecordId: freshAccount.uid,
      details: authorizeDevice
        ? 'Signed in via email & password (30-day trusted device authorized)'
        : 'Signed in via email & password',
    });

    if (newlyPaused) {
      appendActivityLog(UPLOAD_ROOT, {
        userId: freshAccount.uid,
        actorId: 'system',
        actorRole: 'system',
        actorLabel: 'Billing Engine',
        actionType: 'billing_paused',
        targetRecordId: freshAccount.uid,
        details: 'Monthly billing paused automatically due to unpaid invoice past 10-day period',
      });
    }

    let trustedDevice = undefined;
    if (authorizeDevice) {
      const issued = issueTrustedDevice(UPLOAD_ROOT, {
        userId: freshAccount.uid,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        ipAddress: clientIp,
        existingCookieHeader: req.headers.cookie,
      });
      setUserDeviceCookie(req, res, issued.cookieValue);
      trustedDevice = issued.device;
    }

    const session = createRbacSessionToken(freshAccount);
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(freshAccount),
      ...(trustedDevice ? { trustedDevice } : {}),
    });
  });

  app.post('/api/user/auth/verify-2fa', express.json({ limit: '16kb' }), (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const body = req.body as {
      challengeToken?: unknown;
      code?: unknown;
      authorizeDevice?: unknown;
    };
    const verifiedChallenge = verifyTwoFactorChallengeToken(String(body.challengeToken || ''));
    if (!verifiedChallenge.ok) {
      res.status(401).json({ error: verifiedChallenge.error });
      return;
    }

    const accounts = readAccounts(UPLOAD_ROOT);
    const idx = accounts.findIndex(
      (a) => a.uid === verifiedChallenge.uid && a.role === 'user' && a.status === 'active'
    );
    if (idx === -1) {
      res.status(401).json({ error: 'Account unavailable or disabled.' });
      return;
    }

    const account = accounts[idx];
    if (!account.twoFactorEnabled || !account.twoFactorSecret) {
      res.status(400).json({ error: 'Two-factor authentication is not enabled for this account.' });
      return;
    }

    const tfaRes = verifyTotpToken(account.twoFactorSecret, String(body.code || ''), {
      lastUsedStep: account.twoFactorLastStep,
    });
    if (!tfaRes.valid) {
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'login_failure',
        affectedUser: account.email || account.username,
        userId: account.uid,
        description: tfaRes.replayed
          ? '2FA verification code already used.'
          : 'Invalid 6-digit 2FA verification code.',
        details: `2FA sign-in attempt rejected from ${clientIp}`,
      });
      res.status(401).json({
        error: tfaRes.replayed
          ? 'That 2FA code was already used. Wait for the next 30-second code.'
          : 'Invalid 6-digit verification code.',
      });
      return;
    }

    accounts[idx].twoFactorLastStep = tfaRes.step;
    accounts[idx].updatedAt = new Date().toISOString();
    writeAccounts(UPLOAD_ROOT, accounts);

    const authorizeDevice = Boolean(verifiedChallenge.authorizeDevice || body.authorizeDevice);
    let trustedDevice = undefined;
    if (authorizeDevice) {
      const issued = issueTrustedDevice(UPLOAD_ROOT, {
        userId: account.uid,
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
        ipAddress: clientIp,
        existingCookieHeader: req.headers.cookie,
      });
      setUserDeviceCookie(req, res, issued.cookieValue);
      trustedDevice = issued.device;
    }

    appendActivityLog(UPLOAD_ROOT, {
      userId: account.uid,
      actorId: account.uid,
      actorRole: 'user',
      actorLabel: account.email || account.username,
      actionType: 'user_login',
      targetRecordId: account.uid,
      details: authorizeDevice
        ? 'Signed in via email, password, and TOTP 2FA (30-day trusted device authorized)'
        : 'Signed in via email, password, and TOTP 2FA verification',
    });

    const session = createRbacSessionToken(accounts[idx]);
    res.json({
      ok: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeAccountView(accounts[idx]),
      ...(trustedDevice ? { trustedDevice } : {}),
    });
  });

  app.get('/api/user/auth/session', (req, res) => {
    const cookieCheck = verifyTrustedDeviceCookie(UPLOAD_ROOT, req.headers.cookie);
    if (cookieCheck.ok) {
      const account = readAccounts(UPLOAD_ROOT).find(
        (a) => a.uid === cookieCheck.userId && a.role === 'user' && a.status === 'active'
      );
      if (!account) {
        clearUserDeviceCookie(req, res);
        res.status(200).json({ ok: false, authenticated: false, error: 'Account unavailable.' });
        return;
      }
      refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, account.uid);
      const freshAccount =
        readAccounts(UPLOAD_ROOT).find((a) => a.uid === account.uid) || account;
      const session = createRbacSessionToken(freshAccount);
      res.json({
        ok: true,
        authenticated: true,
        token: session.token,
        expiresAt: session.expiresAt,
        user: sanitizeAccountView(freshAccount),
        trustedDevice: cookieCheck.device,
      });
      return;
    }

    if (parseUserDeviceCookieValue(req.headers.cookie)) {
      clearUserDeviceCookie(req, res);
    }

    if (req.headers.authorization?.startsWith('Bearer ')) {
      const verified = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, ['user']);
      if (verified.ok) {
        const session = createRbacSessionToken(verified.account);
        res.json({
          ok: true,
          authenticated: true,
          token: session.token,
          expiresAt: session.expiresAt,
          user: verified.account,
        });
        return;
      }
    }

    res.status(200).json({ ok: false, authenticated: false });
  });

  app.post('/api/user/auth/logout', (req, res) => {
    const cookieCheck = verifyTrustedDeviceCookie(UPLOAD_ROOT, req.headers.cookie);
    if (cookieCheck.ok) {
      revokeTrustedDevice(UPLOAD_ROOT, cookieCheck.userId, cookieCheck.deviceId);
    } else {
      const parsed = parseUserDeviceCookieValue(req.headers.cookie);
      if (parsed && req.headers.authorization?.startsWith('Bearer ')) {
        const verified = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, ['user']);
        if (verified.ok) {
          revokeTrustedDevice(UPLOAD_ROOT, verified.uid, parsed.deviceId);
        }
      }
    }
    clearUserDeviceCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/user/trusted-devices', requireRoleMiddleware(['user']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const devices = listUserTrustedDevices(UPLOAD_ROOT, actor.uid, req.headers.cookie);
    res.json({ ok: true, devices });
  });

  app.post('/api/user/trusted-devices/revoke-all', requireRoleMiddleware(['user']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const count = revokeAllTrustedDevices(UPLOAD_ROOT, actor.uid);
    clearUserDeviceCookie(req, res);
    res.json({ ok: true, revokedCount: count, devices: [] });
  });

  app.delete('/api/user/trusted-devices/:deviceId', requireRoleMiddleware(['user']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const deviceId = String(req.params.deviceId || '').trim();
    const removed = revokeTrustedDevice(UPLOAD_ROOT, actor.uid, deviceId);
    if (!removed) {
      res.status(404).json({ error: 'Authorized device not found.' });
      return;
    }
    const currentCookie = parseUserDeviceCookieValue(req.headers.cookie);
    const revokedCurrent = Boolean(currentCookie && currentCookie.deviceId === deviceId);
    if (revokedCurrent) {
      clearUserDeviceCookie(req, res);
    }
    const devices = listUserTrustedDevices(UPLOAD_ROOT, actor.uid, req.headers.cookie);
    res.json({ ok: true, revokedCurrent, devices });
  });

  app.post('/api/user/2fa/setup', requireRoleMiddleware(['user']), (req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const accounts = readAccounts(UPLOAD_ROOT);
    const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'user');
    if (idx === -1) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const rawSecret = generateBase32Secret();
    accounts[idx].twoFactorPendingSecret = rawSecret;
    accounts[idx].updatedAt = new Date().toISOString();
    writeAccounts(UPLOAD_ROOT, accounts);

    const otpauthUri = buildOtpAuthUri({
      issuer: 'File Share',
      accountName: accounts[idx].email || accounts[idx].username,
      secret: rawSecret,
    });
    res.json({
      ok: true,
      secret: formatManualSecret(rawSecret),
      rawSecret,
      otpauthUri,
    });
  });

  app.post(
    '/api/user/2fa/enable',
    requireRoleMiddleware(['user']),
    express.json({ limit: '16kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const code = String((req.body as { code?: unknown })?.code || '').trim();
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'user');
      if (idx === -1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const pendingSecret = accounts[idx].twoFactorPendingSecret;
      if (!pendingSecret) {
        res.status(400).json({ error: 'Start 2FA setup first to generate a QR secret.' });
        return;
      }
      const check = verifyTotpToken(pendingSecret, code);
      if (!check.valid) {
        res.status(400).json({ error: 'Verification code is invalid or expired. Check your authenticator app.' });
        return;
      }

      accounts[idx].twoFactorEnabled = true;
      accounts[idx].twoFactorSecret = pendingSecret;
      accounts[idx].twoFactorLastStep = check.step;
      delete accounts[idx].twoFactorPendingSecret;
      accounts[idx].updatedAt = new Date().toISOString();
      writeAccounts(UPLOAD_ROOT, accounts);

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'user',
        actorLabel: actor.account.email || actor.username,
        actionType: 'user_details_updated',
        targetRecordId: actor.uid,
        updatedValue: 'TOTP 2FA Enabled',
        details: 'Enabled Two-Factor Authentication (TOTP) for account sign-in',
      });

      res.json({ ok: true, user: sanitizeAccountView(accounts[idx]) });
    }
  );

  app.post(
    '/api/user/2fa/disable',
    requireRoleMiddleware(['user']),
    express.json({ limit: '16kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as { currentPassword?: unknown; code?: unknown };
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'user');
      if (idx === -1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const target = accounts[idx];
      const passwordOk =
        typeof body.currentPassword === 'string' &&
        body.currentPassword.length > 0 &&
        verifyPasswordHash(body.currentPassword, target.passwordHash);
      const codeOk =
        target.twoFactorSecret &&
        typeof body.code === 'string' &&
        verifyTotpToken(target.twoFactorSecret, body.code).valid;

      if (!passwordOk && !codeOk) {
        res.status(401).json({
          error: 'Enter your current password or a valid 6-digit authenticator code to disable 2FA.',
        });
        return;
      }

      accounts[idx].twoFactorEnabled = false;
      delete accounts[idx].twoFactorSecret;
      delete accounts[idx].twoFactorPendingSecret;
      delete accounts[idx].twoFactorLastStep;
      accounts[idx].updatedAt = new Date().toISOString();
      writeAccounts(UPLOAD_ROOT, accounts);

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'user',
        actorLabel: actor.account.email || actor.username,
        actionType: 'user_details_updated',
        targetRecordId: actor.uid,
        updatedValue: 'TOTP 2FA Disabled',
        details: 'Disabled Two-Factor Authentication (TOTP)',
      });

      res.json({ ok: true, user: sanitizeAccountView(accounts[idx]) });
    }
  );

  app.get('/api/user/me', requireRoleMiddleware(['user']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const { invoices, newlyPaused } = refreshUserInvoicesAndPauseStatus(UPLOAD_ROOT, actor.uid);
    if (newlyPaused) {
      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: 'system',
        actorRole: 'system',
        actorLabel: 'Billing Engine',
        actionType: 'billing_paused',
        targetRecordId: actor.uid,
        details: 'Monthly billing paused automatically due to overdue invoice',
      });
    }
    const freshUser = readAccounts(UPLOAD_ROOT).find((a) => a.uid === actor.uid);
    const store = readUserStore(UPLOAD_ROOT);
    const transfers = (store.transfersByUid[actor.uid] || []).filter((t) => t.status !== 'deleted');
    const paymentMethods = store.paymentMethodsByUid[actor.uid] || [];
    const referrals = store.referralsByReferrerUid[actor.uid] || [];

    res.json({
      ok: true,
      user: freshUser ? sanitizeAccountView(freshUser) : actor.account,
      transfers,
      paymentMethods,
      referrals,
      invoices,
    });
  });

  app.patch(
    '/api/user/me',
    requireRoleMiddleware(['user']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as { preferredCurrency?: unknown; displayName?: unknown };
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'user');
      if (idx === -1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      if (body.preferredCurrency === 'INR' || body.preferredCurrency === 'USD') {
        accounts[idx].preferredCurrency = body.preferredCurrency;
      }
      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        accounts[idx].displayName = body.displayName.trim().slice(0, 80);
      }
      accounts[idx].updatedAt = new Date().toISOString();
      writeAccounts(UPLOAD_ROOT, accounts);
      res.json({ ok: true, user: sanitizeAccountView(accounts[idx]) });
    }
  );

  // Secure Account Settings Update (Email + Password + Display Name)
  app.patch(
    '/api/user/account',
    requireRoleMiddleware(['user']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as {
        displayName?: unknown;
        newEmail?: unknown;
        currentPassword?: unknown;
        newPassword?: unknown;
      };
      const accounts = readAccounts(UPLOAD_ROOT);
      const idx = accounts.findIndex((a) => a.uid === actor.uid && a.role === 'user');
      if (idx === -1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const target = accounts[idx];
      const changingEmail =
        typeof body.newEmail === 'string' &&
        body.newEmail.trim().toLowerCase() !== (target.email || target.username).toLowerCase();
      const changingPassword = typeof body.newPassword === 'string' && body.newPassword.length > 0;

      if (changingEmail || changingPassword) {
        if (
          typeof body.currentPassword !== 'string' ||
          !verifyPasswordHash(body.currentPassword, target.passwordHash)
        ) {
          res.status(401).json({ error: 'Current password is incorrect.' });
          return;
        }
      }

      if (changingEmail) {
        const emailCheck = validateEmailFormat(String(body.newEmail));
        if (!emailCheck.valid) {
          res.status(400).json({ error: emailCheck.error });
          return;
        }
        if (
          accounts.some(
            (a) =>
              a.uid !== actor.uid &&
              ((a.email && a.email.toLowerCase() === emailCheck.normalized) ||
                a.username.toLowerCase() === emailCheck.normalized)
          )
        ) {
          res.status(409).json({ error: 'This email address is already registered.' });
          return;
        }
        const prevEmail = target.email || target.username;
        target.email = emailCheck.normalized;
        target.username = emailCheck.normalized;
        appendActivityLog(UPLOAD_ROOT, {
          userId: actor.uid,
          actorId: actor.uid,
          actorRole: 'user',
          actorLabel: emailCheck.normalized,
          actionType: 'user_email_updated',
          targetRecordId: actor.uid,
          previousValue: prevEmail,
          updatedValue: emailCheck.normalized,
          details: `Updated account email from ${prevEmail} to ${emailCheck.normalized}`,
        });
      }

      if (changingPassword) {
        const pwdCheck = validateStrongPassword(String(body.newPassword));
        if (!pwdCheck.valid) {
          res.status(400).json({ error: pwdCheck.error });
          return;
        }
        target.passwordHash = hashPassword(String(body.newPassword));
        appendActivityLog(UPLOAD_ROOT, {
          userId: actor.uid,
          actorId: actor.uid,
          actorRole: 'user',
          actorLabel: target.email || target.username,
          actionType: 'password_reset',
          targetRecordId: actor.uid,
          details: 'User changed account password via Account Settings',
        });
      }

      if (typeof body.displayName === 'string' && body.displayName.trim()) {
        const cleanName = body.displayName.trim().slice(0, 80);
        if (cleanName !== target.displayName) {
          const prev = target.displayName;
          target.displayName = cleanName;
          appendActivityLog(UPLOAD_ROOT, {
            userId: actor.uid,
            actorId: actor.uid,
            actorRole: 'user',
            actorLabel: target.email || target.username,
            actionType: 'user_details_updated',
            targetRecordId: actor.uid,
            previousValue: prev,
            updatedValue: cleanName,
            details: `Updated display name to "${cleanName}"`,
          });
        }
      }

      target.updatedAt = new Date().toISOString();
      accounts[idx] = target;
      writeAccounts(UPLOAD_ROOT, accounts);

      const session = createRbacSessionToken(target);
      res.json({
        ok: true,
        token: session.token,
        expiresAt: session.expiresAt,
        user: sanitizeAccountView(target),
      });
    }
  );

  // User access to activity history is disabled; activity logs remain available to Admin and Super Admin.
  app.get('/api/user/activity', (_req, res) => {
    res.status(403).json({
      ok: false,
      error: 'Activity history access has been removed for regular user accounts.',
    });
  });

  app.get('/api/user/invoices', requireRoleMiddleware(['user']), (_req, res) => {
    const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
    const { invoices, monthlyBillingPaused } = refreshUserInvoicesAndPauseStatus(
      UPLOAD_ROOT,
      actor.uid
    );
    res.json({ ok: true, invoices, monthlyBillingPaused });
  });

  app.post(
    '/api/user/invoices/:invoiceId/pay',
    requireRoleMiddleware(['user']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { invoiceId } = req.params;
      const method = (req.body as { method?: MonthlyInvoiceRecord['paymentMethod'] })?.method || 'upi';

      const store = readUserStore(UPLOAD_ROOT);
      const list = store.invoicesByUid[actor.uid] || [];
      const idx = list.findIndex((inv) => inv.id === invoiceId);
      if (idx === -1) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      if (list[idx].status === 'paid') {
        res.status(400).json({ error: 'Invoice is already paid.' });
        return;
      }

      const nowIso = new Date().toISOString();
      list[idx] = {
        ...list[idx],
        status: 'paid',
        paymentMethod: method,
        paidAt: nowIso,
        updatedAt: nowIso,
      };
      store.invoicesByUid[actor.uid] = list;
      writeUserStore(UPLOAD_ROOT, store);

      const { invoices, monthlyBillingPaused } = refreshUserInvoicesAndPauseStatus(
        UPLOAD_ROOT,
        actor.uid
      );
      const freshAccount = readAccounts(UPLOAD_ROOT).find((a) => a.uid === actor.uid);

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'user',
        actorLabel: actor.account.email || actor.username,
        actionType: 'invoice_paid',
        targetRecordId: invoiceId,
        updatedValue: `${list[idx].currency} ${list[idx].amountDue}`,
        details: `Paid monthly invoice ${list[idx].month} via ${list[idx].gateway} (${method})`,
      });

      res.json({
        ok: true,
        invoice: list[idx],
        invoices,
        monthlyBillingPaused,
        user: freshAccount ? sanitizeAccountView(freshAccount) : actor.account,
      });
    }
  );

  app.post(
    '/api/user/referrals/claim',
    requireRoleMiddleware(['user']),
    express.json({ limit: '16kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const referredUid = String((req.body as { referredUid?: unknown })?.referredUid || '').trim();
      const store = readUserStore(UPLOAD_ROOT);
      const list = store.referralsByReferrerUid[actor.uid] || [];
      const refIdx = list.findIndex((r) => r.referredUid === referredUid);
      if (refIdx === -1) {
        res.status(404).json({ error: 'Referral entry not found.' });
        return;
      }
      if (list[refIdx].referrerClaimed) {
        res.status(400).json({ error: 'Referral reward already claimed.' });
        return;
      }
      const rewardGb = Math.max(0, Number(list[refIdx].creditGb || 1));
      list[refIdx].referrerClaimed = true;
      list[refIdx].updatedAt = new Date().toISOString();
      store.referralsByReferrerUid[actor.uid] = list;
      writeUserStore(UPLOAD_ROOT, store);

      const accounts = readAccounts(UPLOAD_ROOT);
      const accIdx = accounts.findIndex((a) => a.uid === actor.uid);
      if (accIdx !== -1) {
        accounts[accIdx].creditGb = Math.max(0, accounts[accIdx].creditGb + rewardGb);
        accounts[accIdx].updatedAt = new Date().toISOString();
        writeAccounts(UPLOAD_ROOT, accounts);
      }

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'user',
        actorLabel: actor.account.email || actor.username,
        actionType: 'billing_updated',
        targetRecordId: referredUid,
        details: `Claimed +${rewardGb} GB referral credit`,
      });

      res.json({
        ok: true,
        user: accIdx !== -1 ? sanitizeAccountView(accounts[accIdx]) : actor.account,
        referrals: list,
      });
    }
  );

  app.post(
    '/api/user/transfers',
    requireRoleMiddleware(['user']),
    express.json({ limit: '128kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const body = req.body as Partial<UserTransferHistoryServer>;
      if (!body.code || !isSafeCode(body.code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const accounts = readAccounts(UPLOAD_ROOT);
      const accIdx = accounts.findIndex((a) => a.uid === actor.uid);
      if (accIdx === -1) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }

      const codeUpper = body.code.toUpperCase();
      const serverReg = readRegistry()[codeUpper];
      const now = new Date().toISOString();

      const item: UserTransferHistoryServer = {
        code: codeUpper,
        ownerUid: actor.uid,
        headline: serverReg?.headline || String(body.headline || 'Transfer').slice(0, 180),
        fileCount: serverReg?.fileCount || Math.max(1, Number(body.fileCount || 1)),
        totalBytes: serverReg?.totalBytes ?? Math.max(0, Number(body.totalBytes || 0)),
        billedGb: serverReg?.billedGb || Math.max(1, Number(body.billedGb || 1)),
        creditAppliedGb: serverReg?.creditAppliedGb ?? Math.max(0, Number(body.creditAppliedGb || 0)),
        mode: serverReg?.mode || (body.mode === 'p2p' ? 'p2p' : 'server'),
        destination: serverReg?.destination || String(body.destination || 'Share link & QR').slice(0, 180),
        currency: serverReg?.currency || (body.currency === 'USD' ? 'USD' : 'INR'),
        priceAmount: serverReg?.priceAmount ?? Math.max(0, Number(body.priceAmount || 0)),
        priceFormatted: serverReg?.priceFormatted || String(body.priceFormatted || '₹0').slice(0, 32),
        paymentGateway: serverReg?.paymentGateway || (body.paymentGateway === 'stripe' ? 'stripe' : 'razorpay'),
        paymentMethod: serverReg?.paymentMethod || body.paymentMethod || 'upi',
        payerRole: serverReg?.payerRole || (body.payerRole === 'receiver' || body.payerRole === 'monthly' ? body.payerRole : 'sender'),
        paymentStatus:
          serverReg?.paymentStatus ||
          (body.paymentStatus === 'pending_receiver' ||
          body.paymentStatus === 'monthly_billed' ||
          body.paymentStatus === 'pending_upi'
            ? body.paymentStatus
            : 'paid'),
        ...(serverReg?.invoiceId ? { invoiceId: serverReg.invoiceId } : {}),
        status:
          body.status && ['ready', 'uploading', 'streaming', 'delivered'].includes(body.status)
            ? body.status
            : body.mode === 'p2p'
            ? 'streaming'
            : 'ready',
        shareUrl: String(body.shareUrl || `/?code=${encodeURIComponent(codeUpper)}`).slice(0, 240),
        expiresAt:
          serverReg?.expiresAt ||
          new Date(
            Date.now() +
              (body.mode === 'p2p' ? P2P_EXPIRY_HOURS * 3600 * 1000 : SERVER_EXPIRY_DAYS * 24 * 3600 * 1000)
          ).toISOString(),
        createdAt: now,
        updatedAt: now,
      };

      const store = readUserStore(UPLOAD_ROOT);
      const list = store.transfersByUid[actor.uid] || [];
      store.transfersByUid[actor.uid] = [
        item,
        ...list.filter((t) => t.code !== item.code),
      ].slice(0, 500);
      writeUserStore(UPLOAD_ROOT, store);

      appendActivityLog(UPLOAD_ROOT, {
        userId: actor.uid,
        actorId: actor.uid,
        actorRole: 'user',
        actorLabel: actor.account.email || actor.username,
        actionType: 'file_uploaded',
        targetRecordId: item.code,
        updatedValue: `${item.mode.toUpperCase()} · ${item.billedGb} GB (${item.priceFormatted})`,
        details: `Created ${item.mode === 'p2p' ? 'Direct P2P' : 'Server Vault'} transfer ${item.code}: ${item.headline}`,
      });

      res.status(201).json({
        ok: true,
        transfer: item,
        user: sanitizeAccountView(accounts[accIdx]),
      });
    }
  );

  app.patch(
    '/api/user/transfers/:code',
    requireRoleMiddleware(['user']),
    express.json({ limit: '32kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const { code } = req.params;
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const status = (req.body as { status?: unknown })?.status;
      if (
        typeof status !== 'string' ||
        !['ready', 'uploading', 'streaming', 'delivered', 'deleted'].includes(status)
      ) {
        res.status(400).json({ error: 'Invalid transfer status.' });
        return;
      }
      const store = readUserStore(UPLOAD_ROOT);
      const list = store.transfersByUid[actor.uid] || [];
      const idx = list.findIndex((t) => t.code === code.toUpperCase());
      if (idx === -1) {
        res.status(404).json({ error: 'Transfer not found in your history.' });
        return;
      }
      list[idx].status = status as UserTransferHistoryServer['status'];
      list[idx].updatedAt = new Date().toISOString();
      store.transfersByUid[actor.uid] = list;
      writeUserStore(UPLOAD_ROOT, store);
      res.json({ ok: true, transfer: list[idx] });
    }
  );

  app.post(
    '/api/user/transfers/batch-delete',
    requireRoleMiddleware(['user']),
    express.json({ limit: '64kb' }),
    (req, res) => {
      const actor = res.locals.actor as ReturnType<typeof verifyRoleRequest> & { ok: true };
      const rawCodes = (req.body as { codes?: unknown })?.codes;
      if (!Array.isArray(rawCodes) || rawCodes.length === 0) {
        res.status(400).json({ error: 'Select one or more transfers to delete.' });
        return;
      }
      const targets = new Set(
        rawCodes.map((c) => String(c || '').trim().toUpperCase()).filter((c) => isSafeCode(c))
      );
      if (targets.size === 0) {
        res.status(400).json({ error: 'No valid transfer codes provided.' });
        return;
      }

      const store = readUserStore(UPLOAD_ROOT);
      const existing = store.transfersByUid[actor.uid] || [];
      const ownedCodes = new Set(existing.map((t) => t.code));
      const deletedCodes: string[] = [];

      const registry = readRegistry();
      let registryChanged = false;
      for (const code of targets) {
        if (!ownedCodes.has(code)) continue;
        deletedCodes.push(code);
        if (deleteDiskTransfer(code, registry)) {
          registryChanged = true;
        }
      }
      if (registryChanged) {
        writeRegistry(registry);
      }

      const deletedSet = new Set(deletedCodes);
      store.transfersByUid[actor.uid] = existing.filter((t) => !deletedSet.has(t.code));
      writeUserStore(UPLOAD_ROOT, store);

      if (deletedCodes.length > 0) {
        appendActivityLog(UPLOAD_ROOT, {
          userId: actor.uid,
          actorId: actor.uid,
          actorRole: 'user',
          actorLabel: actor.account.email || actor.username,
          actionType: 'transfer_deleted',
          targetRecordId: deletedCodes.join(','),
          details: `Deleted ${deletedCodes.length} transfer(s): ${deletedCodes.join(', ')}`,
        });
      }

      res.json({ ok: true, deletedCodes });
    }
  );

  // Payment methods removed per requirements

  // =========================================================================
  // 4. FILE TRANSFER VAULT & P2P RELAY ROUTES (Backend-enforced limits, pricing & AV)
  // =========================================================================
  app.post('/api/transfers', express.json({ limit: '2mb' }), (req, res) => {
    const body = req.body as Partial<TransferRecordServer> & {
      applyCredit?: boolean;
      deferUpiPayment?: boolean;
    };
    if (!body.code || !isSafeCode(body.code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }

    let ownerActor: (ReturnType<typeof verifyRoleRequest> & { ok: true }) | null = null;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      const check = verifyRoleRequest(req.headers.authorization, UPLOAD_ROOT, ['user']);
      if (check.ok) {
        ownerActor = check;
      }
    }

    const mode: DeliveryMode = body.mode === 'p2p' ? 'p2p' : 'server';
    const rawFiles = Array.isArray(body.files) ? body.files : [];
    const declaredCount = Math.max(rawFiles.length, Number(body.fileCount || 0));
    const computedBytes = rawFiles.reduce((acc, f) => acc + Math.max(0, Number(f.size || 0)), 0);
    const totalBytes = Math.max(computedBytes, Number(body.totalBytes || 0));

    // Enforce backend limits: P2P 20 TB, Server 50 GB & 2000 files
    const limitRes = validateTransferLimits({
      mode,
      fileCount: declaredCount,
      totalBytes,
    });
    if (!limitRes.valid) {
      res.status(400).json({ error: limitRes.error });
      return;
    }

    const candidateFiles = rawFiles.slice(0, 2000).map((f, idx) => ({
      index: idx,
      name: path.basename(String(f.name || `file_${idx}`)).slice(0, 240),
      size: Math.max(0, Number(f.size || 0)),
      type: String(f.type || 'application/octet-stream').slice(0, 120),
    }));

    // Check every selected file separately; reject only failing files and let safe files proceed
    const files: Array<{ index: number; name: string; size: number; type: string }> = [];
    const rejectedFiles: Array<{
      index: number;
      filename: string;
      category: string;
      label: string;
      reason: string;
    }> = [];

    for (const f of candidateFiles) {
      const metaScan = scanFileMetadataServer(f);
      if (!metaScan.safe) {
        const uid = ownerActor?.uid || 'guest';
        const label = ownerActor?.account.email || ownerActor?.username || 'Guest user';
        const rejectionLabel = metaScan.label || 'Unsupported format';
        const reason = metaScan.reason || 'Blocked file type.';
        const category = metaScan.category || 'prohibited_extension';

        appendSecurityRejection(UPLOAD_ROOT, {
          userId: uid,
          actorLabel: label,
          filename: metaScan.filename,
          fileSize: f.size,
          declaredType: f.type,
          mode,
          category,
          reason,
        });
        recordWorkspaceError(UPLOAD_ROOT, {
          errorType: 'security_rejection',
          affectedUser: label,
          userId: ownerActor?.uid,
          description: `Security blocked ${metaScan.filename} (${rejectionLabel})`,
          details: reason,
        });
        appendActivityLog(UPLOAD_ROOT, {
          userId: uid,
          actorId: uid,
          actorRole: ownerActor ? 'user' : 'system',
          actorLabel: label,
          actionType: 'file_security_rejection',
          targetRecordId: metaScan.filename,
          details: `File rejected (${rejectionLabel}): ${reason}`,
        });
        appendAdminLog({
          actorUid: uid,
          actorEmail: label,
          actorRole: 'user',
          category: 'security',
          action: 'file_security_rejection',
          targetLabel: metaScan.filename,
          details: reason,
        });

        rejectedFiles.push({
          index: f.index,
          filename: metaScan.filename,
          category,
          label: rejectionLabel,
          reason,
        });
      } else {
        files.push({
          index: files.length,
          name: f.name,
          size: f.size,
          type: f.type,
        });
      }
    }

    if (candidateFiles.length > 0 && files.length === 0) {
      const first = rejectedFiles[0];
      res.status(422).json({
        blocked: true,
        filename: first.filename,
        category: first.category,
        label: first.label,
        reason: first.reason,
        error: first.reason,
        rejectedFiles,
      });
      return;
    }

    const effectiveTotalBytes =
      files.length > 0
        ? files.reduce((acc, f) => acc + Math.max(0, Number(f.size || 0)), 0)
        : totalBytes;

    const currency: CurrencyCode = body.currency === 'USD' ? 'USD' : 'INR';
    const settings = readAdminSettings();
    const payerRole: TransferRecordServer['payerRole'] =
      body.payerRole === 'receiver'
        ? 'receiver'
        : body.payerRole === 'monthly'
        ? 'monthly'
        : 'sender';

    if (payerRole === 'monthly') {
      if (!ownerActor) {
        res.status(401).json({ error: 'Sign in with a user account to use monthly billing.' });
        return;
      }
      const { monthlyBillingPaused } = refreshUserInvoicesAndPauseStatus(
        UPLOAD_ROOT,
        ownerActor.uid
      );
      if (monthlyBillingPaused) {
        res.status(402).json({
          error:
            'Monthly billing is paused because an invoice is unpaid beyond the 10-day grace period. Pay your open invoice in Account Settings.',
        });
        return;
      }
    }

    // Authoritative server-side credit & price calculation (₹1/GB P2P, ₹2/GB Server; min 1 GB rounded up)
    let availableCreditGb = 0;
    const accounts = readAccounts(UPLOAD_ROOT);
    const accIdx = ownerActor ? accounts.findIndex((a) => a.uid === ownerActor!.uid) : -1;
    if (accIdx !== -1 && payerRole !== 'receiver') {
      availableCreditGb = Math.max(0, accounts[accIdx].creditGb);
    }

    const quote = calculateTransferQuote({
      totalBytes: effectiveTotalBytes,
      mode,
      currency,
      availableCreditGb,
      applyCredit: Boolean(body.applyCredit !== false && body.creditAppliedGb !== 0 && payerRole !== 'receiver'),
      rateOverrides: getEffectiveRateOverrides(settings, currency),
    });

    const billableDeductionGb = quote.billedGb;
    if (accIdx !== -1 && payerRole !== 'receiver') {
      accounts[accIdx].creditGb = Math.max(0, accounts[accIdx].creditGb - billableDeductionGb);
      accounts[accIdx].updatedAt = new Date().toISOString();
      writeAccounts(UPLOAD_ROOT, accounts);
    }

    let invoiceId: string | undefined;
    let paymentStatus: TransferRecordServer['paymentStatus'] = 'paid';
    if (payerRole === 'receiver' && quote.finalAmount > 0) {
      paymentStatus = 'pending_receiver';
    } else if (payerRole === 'monthly' && ownerActor) {
      paymentStatus = 'monthly_billed';
      if (quote.finalAmount > 0) {
        const inv = addChargeToMonthlyInvoice(UPLOAD_ROOT, {
          userId: ownerActor.uid,
          currency: quote.currency,
          gateway: quote.gateway,
          chargeableGb: quote.chargeableGb,
          amountDue: quote.finalAmount,
        });
        invoiceId = inv.id;
      }
    } else if (
      payerRole === 'sender' &&
      quote.currency === 'INR' &&
      body.paymentMethod === 'upi' &&
      quote.finalAmount > 0 &&
      body.deferUpiPayment
    ) {
      paymentStatus = 'pending_upi';
    }

    const now = new Date();
    const expires =
      mode === 'p2p'
        ? new Date(now.getTime() + P2P_EXPIRY_HOURS * 60 * 60 * 1000)
        : new Date(now.getTime() + SERVER_EXPIRY_DAYS * 24 * 60 * 60 * 1000);

    const record: TransferRecordServer = {
      code: body.code.toUpperCase(),
      ...(ownerActor ? { ownerUid: ownerActor.uid } : {}),
      headline: String(body.headline || files[0]?.name || 'Transfer').slice(0, 180),
      files,
      fileCount: Math.max(1, files.length),
      totalBytes: effectiveTotalBytes,
      billedGb: calculateBilledGb(effectiveTotalBytes),
      creditAppliedGb: quote.creditAppliedGb,
      mode,
      destination: String(body.destination || 'Share link & QR').slice(0, 180),
      currency: quote.currency,
      priceAmount: quote.finalAmount,
      priceFormatted: quote.formattedFinal,
      paymentGateway: quote.gateway,
      paymentMethod: body.paymentMethod || 'upi',
      payerRole,
      paymentStatus,
      ...(invoiceId ? { invoiceId } : {}),
      status: mode === 'p2p' ? 'streaming' : 'uploading',
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    };

    const registry = readRegistry();
    registry[record.code] = record;
    writeRegistry(registry);

    res.status(201).json({ ...record, rejectedFiles });
  });

  app.post(
    '/api/transfers/:code/file',
    express.raw({ type: '*/*', limit: '64mb' }),
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!err) {
        next();
        return;
      }
      const errObj = err as { type?: string; status?: number; statusCode?: number; message?: string };
      if (errObj.type === 'entity.too.large' || errObj.status === 413 || errObj.statusCode === 413) {
        res.status(413).json({
          error: 'Upload chunk exceeded the server payload limit. Retry with smaller chunks.',
        });
        return;
      }
      res.status(errObj.status || 400).json({
        error: errObj.message || 'Invalid upload chunk payload.',
      });
    },
    (req: express.Request, res: express.Response) => {
      const code = req.params.code.toUpperCase();
      if (!isSafeCode(code)) {
        res.status(400).json({ error: 'Invalid transfer code.' });
        return;
      }
      const registry = readRegistry();
      const record = registry[code];
      if (!record || record.status === 'deleted') {
        res.status(404).json({ error: 'Transfer session not found.' });
        return;
      }

      const fileIndex = Math.max(0, Number(req.query.index || 0));
      if (!Number.isFinite(fileIndex) || fileIndex >= 2000) {
        res.status(400).json({ error: 'Maximum 2,000 files per transfer exceeded.' });
        return;
      }

      const chunkIndex = Math.max(0, Math.floor(Number(req.query.chunkIndex || 0)));
      const totalChunks = Math.max(1, Math.floor(Number(req.query.totalChunks || 1)));
      const chunkOffset = Math.max(0, Math.floor(Number(req.query.offset || 0)));

      if (!Number.isFinite(chunkIndex) || !Number.isFinite(totalChunks) || chunkIndex >= totalChunks) {
        res.status(400).json({ error: 'Invalid upload chunk index.' });
        return;
      }

      const rawName = String(
        req.headers['x-file-name'] || record.files[fileIndex]?.name || 'payload.bin'
      );
      let decodedName = rawName;
      try {
        decodedName = decodeURIComponent(rawName);
      } catch {
        decodedName = rawName;
      }
      const originalBaseName = path.basename(decodedName);
      const declaredType = String(
        req.headers['content-type'] || record.files[fileIndex]?.type || 'application/octet-stream'
      );
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from([]);

      // Keep stored disk filename well within Linux 255-byte limits while preserving extension
      const parsedExt = path.extname(originalBaseName).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24);
      const rawStem = path.basename(originalBaseName, path.extname(originalBaseName));
      const safeStem = rawStem.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140) || 'file';
      const safeName = `${fileIndex}_${safeStem}${parsedExt}`;

      const transferDir = path.join(UPLOAD_ROOT, code);
      fs.mkdirSync(transferDir, { recursive: true });
      const targetPath = path.join(transferDir, safeName);
      const partPath = `${targetPath}.part`;

      try {
        if (totalChunks === 1) {
          fs.writeFileSync(targetPath, buffer);
        } else {
          if (chunkIndex === 0) {
            const fd = fs.openSync(partPath, 'w');
            try {
              if (buffer.length > 0) {
                fs.writeSync(fd, buffer, 0, buffer.length, chunkOffset);
              }
            } finally {
              fs.closeSync(fd);
            }
          } else {
            if (!fs.existsSync(partPath)) {
              res.status(409).json({ error: 'Previous upload chunks missing. Please restart this file upload.' });
              return;
            }
            const fd = fs.openSync(partPath, 'r+');
            try {
              if (buffer.length > 0) {
                fs.writeSync(fd, buffer, 0, buffer.length, chunkOffset);
              }
            } finally {
              fs.closeSync(fd);
            }
          }

          if (chunkIndex < totalChunks - 1) {
            res.json({
              ok: true,
              code,
              fileIndex,
              chunkIndex,
              totalChunks,
              bytesReceived: buffer.length,
              partial: true,
            });
            return;
          }

          fs.renameSync(partPath, targetPath);
        }
      } catch (writeErr) {
        const msg = writeErr instanceof Error ? writeErr.message : 'Disk write error';
        res.status(500).json({ error: `Failed saving ${originalBaseName} to vault storage: ${msg}` });
        return;
      }

      const finalFileSize = fs.existsSync(targetPath) ? fs.statSync(targetPath).size : buffer.length;
      const scanRes = scanUploadedFileServerFromDisk({
        filename: originalBaseName,
        declaredType,
        diskPath: targetPath,
        fileSize: finalFileSize,
      });

      if (!scanRes.safe) {
        // Delete ONLY this rejected file from disk; preserve other valid files in the same transfer
        try {
          if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
        } catch {
          // Ignore file unlink failure
        }

        record.files = (record.files || []).filter((f) => f.index !== fileIndex);
        record.fileCount = record.files.length;
        record.totalBytes = record.files.reduce(
          (acc, f) => acc + Math.max(0, Number(f.size || 0)),
          0
        );
        record.billedGb = calculateBilledGb(record.totalBytes);
        if (record.files.length > 0 && record.files.some((f) => Boolean(f.storedName))) {
          record.status = 'ready';
        } else if (record.files.length === 0) {
          deleteDiskTransfer(code, registry);
        }
        registry[code] = record;
        writeRegistry(registry);

        const uid = record.ownerUid || 'guest';
        const acc = record.ownerUid
          ? readAccounts(UPLOAD_ROOT).find((a) => a.uid === record.ownerUid)
          : undefined;
        const label = acc?.email || acc?.username || 'Guest user';
        const rejectionLabel = scanRes.label || 'Malicious content';

        appendSecurityRejection(UPLOAD_ROOT, {
          userId: uid,
          actorLabel: label,
          filename: scanRes.filename,
          fileSize: finalFileSize,
          declaredType,
          mode: record.mode,
          category: scanRes.category || 'malware_signature',
          reason: scanRes.reason || 'Malicious or prohibited file payload detected by server scan.',
        });
        recordWorkspaceError(UPLOAD_ROOT, {
          errorType: 'security_rejection',
          affectedUser: label,
          userId: record.ownerUid,
          description: `Server AV blocked ${scanRes.filename} (${rejectionLabel})`,
          details: scanRes.reason || 'Malicious or prohibited payload',
        });
        appendActivityLog(UPLOAD_ROOT, {
          userId: uid,
          actorId: uid,
          actorRole: acc ? 'user' : 'system',
          actorLabel: label,
          actionType: 'file_security_rejection',
          targetRecordId: scanRes.filename,
          details: `Server security scan blocked ${scanRes.filename} (${rejectionLabel}): ${scanRes.reason}`,
        });
        appendAdminLog({
          actorUid: uid,
          actorEmail: label,
          actorRole: 'user',
          category: 'security',
          action: 'file_security_rejection',
          targetLabel: scanRes.filename,
          details: `Server upload blocked (${rejectionLabel}): ${scanRes.reason}`,
        });

        res.status(422).json({
          blocked: true,
          fileIndex,
          filename: scanRes.filename,
          category: scanRes.category,
          label: rejectionLabel,
          reason: scanRes.reason,
          error: scanRes.reason,
          remainingFileCount: record.fileCount,
        });
        return;
      }

      const existingIdx = record.files.findIndex((f) => f.index === fileIndex);
      if (existingIdx !== -1) {
        record.files[existingIdx].storedName = safeName;
        record.files[existingIdx].size = finalFileSize;
      } else {
        record.files.push({
          index: fileIndex,
          name: originalBaseName,
          size: finalFileSize,
          type: declaredType,
          storedName: safeName,
        });
      }
      record.status = 'ready';
      registry[code] = record;
      writeRegistry(registry);

      res.json({ ok: true, code, fileIndex, bytesStored: finalFileSize, status: record.status });
    }
  );

  app.get('/api/transfers/:code', (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    const record = registry[code];
    if (!record || record.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found or expired.' });
      return;
    }
    if (isTransferExpired(record)) {
      deleteDiskTransfer(code, registry);
      writeRegistry(registry);
      res.status(410).json({ error: 'This transfer link has expired.' });
      return;
    }
    res.json({
      ...record,
      files: record.files.map(({ index, name, size, type }) => ({ index, name, size, type })),
    });
  });

  app.post('/api/transfers/:code/pay', express.json({ limit: '128kb' }), (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    const record = registry[code];
    if (!record || record.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found.' });
      return;
    }
    const body = req.body as { method?: TransferRecordServer['paymentMethod'] };
    record.paymentStatus = 'paid';
    if (body.method) {
      record.paymentMethod = body.method;
    }
    registry[code] = record;
    writeRegistry(registry);

    if (record.ownerUid) {
      const store = readUserStore(UPLOAD_ROOT);
      const list = store.transfersByUid[record.ownerUid] || [];
      const tIdx = list.findIndex((t) => t.code === code);
      if (tIdx !== -1) {
        list[tIdx].paymentStatus = 'paid';
        list[tIdx].paymentMethod = record.paymentMethod;
        list[tIdx].updatedAt = new Date().toISOString();
        store.transfersByUid[record.ownerUid] = list;
        writeUserStore(UPLOAD_ROOT, store);
      }
      appendActivityLog(UPLOAD_ROOT, {
        userId: record.ownerUid,
        actorId: 'receiver',
        actorRole: 'system',
        actorLabel: 'Receiver Payment',
        actionType: 'billing_updated',
        targetRecordId: code,
        details: `Receiver paid ${record.priceFormatted} via ${record.paymentGateway} (${record.paymentMethod})`,
      });
    }

    res.json(record);
  });

  app.get('/api/transfers/:code/download', (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    const record = registry[code];
    if (!record || record.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found or deleted.' });
      return;
    }
    if (isTransferExpired(record)) {
      deleteDiskTransfer(code, registry);
      writeRegistry(registry);
      res.status(410).json({ error: 'This transfer link has expired.' });
      return;
    }


    const idx = Math.max(0, Number(req.query.index || 0));
    const fileMeta = record.files[idx];
    if (!fileMeta || !fileMeta.storedName) {
      res.status(404).json({ error: 'Requested file not found in vault.' });
      return;
    }

    const filePath = path.join(UPLOAD_ROOT, code, path.basename(fileMeta.storedName));
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File payload missing from vault.' });
      return;
    }

    record.status = 'delivered';
    registry[code] = record;
    writeRegistry(registry);

    if (record.ownerUid) {
      appendActivityLog(UPLOAD_ROOT, {
        userId: record.ownerUid,
        actorId: record.ownerUid,
        actorRole: 'user',
        actorLabel: 'Download',
        actionType: 'file_downloaded',
        targetRecordId: code,
        details: `Original-quality file downloaded: ${fileMeta.name} (${code})`,
      });
    }

    // Stream exact unmodified original file bytes (no compression / transcoding)
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.download(filePath, fileMeta.name);
  });

  app.get('/api/transfers/:code/download-all', (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    const record = registry[code];
    if (!record || record.status === 'deleted') {
      res.status(404).json({ error: 'Transfer not found or deleted.' });
      return;
    }
    if (isTransferExpired(record)) {
      deleteDiskTransfer(code, registry);
      writeRegistry(registry);
      res.status(410).json({ error: 'This transfer link has expired.' });
      return;
    }


    const transferRoot = path.resolve(UPLOAD_ROOT, code);
    const entries: ZipInputEntry[] = [];

    for (const fileMeta of record.files || []) {
      if (!fileMeta.storedName) continue;
      const safeBase = path.basename(fileMeta.storedName);
      const resolvedPath = path.resolve(transferRoot, safeBase);
      if (!resolvedPath.startsWith(transferRoot + path.sep) || !fs.existsSync(resolvedPath)) {
        continue;
      }
      entries.push({
        name: fileMeta.name || safeBase,
        data: fs.readFileSync(resolvedPath),
      });
    }

    if (entries.length === 0) {
      res.status(404).json({ error: 'No files ready in vault for archive download.' });
      return;
    }

    const zipBuffer = createZipArchive(entries);
    record.status = 'delivered';
    registry[code] = record;
    writeRegistry(registry);

    if (record.ownerUid) {
      appendActivityLog(UPLOAD_ROOT, {
        userId: record.ownerUid,
        actorId: record.ownerUid,
        actorRole: 'user',
        actorLabel: 'Download',
        actionType: 'file_downloaded',
        targetRecordId: code,
        details: `Downloaded uncompressed bundle (${entries.length} original files) for ${code}`,
      });
    }

    const safeZipBase = (record.code || 'bundle').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeZipBase}_files.zip"`);
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  });

  app.post('/api/transfers/download-manifest', express.json({ limit: '64kb' }), (req, res) => {
    const rawCodes = (req.body as { codes?: unknown })?.codes;
    if (!Array.isArray(rawCodes) || rawCodes.length === 0) {
      res.status(400).json({ error: 'Select at least one vault transfer to download.' });
      return;
    }

    const uniqueCodes = Array.from(
      new Set(
        rawCodes
          .map((c) => String(c || '').trim().toUpperCase())
          .filter((c) => isSafeCode(c))
      )
    ).slice(0, 50);

    if (uniqueCodes.length === 0) {
      res.status(400).json({ error: 'No valid transfer codes provided.' });
      return;
    }

    const registry = readRegistry();
    const files: Array<{
      code: string;
      index: number;
      name: string;
      size: number;
      url: string;
    }> = [];
    const includedCodes: string[] = [];

    for (const code of uniqueCodes) {
      const record = registry[code];
      if (!record || record.status === 'deleted' || record.mode !== 'server') {
        continue;
      }
      if (
        record.paymentStatus === 'pending_receiver' ||
        record.paymentStatus === 'pending_upi' ||
        isTransferExpired(record)
      ) {
        continue;
      }

      const transferRoot = path.resolve(UPLOAD_ROOT, code);
      let addedForCode = false;

      for (const fileMeta of record.files || []) {
        if (!fileMeta.storedName) continue;
        const safeBase = path.basename(fileMeta.storedName);
        const resolvedPath = path.resolve(transferRoot, safeBase);
        if (!resolvedPath.startsWith(transferRoot + path.sep) || !fs.existsSync(resolvedPath)) {
          continue;
        }
        files.push({
          code,
          index: fileMeta.index,
          name: fileMeta.name || safeBase,
          size: Number(fileMeta.size || 0),
          url: `/api/transfers/${encodeURIComponent(code)}/download?index=${fileMeta.index}`,
        });
        addedForCode = true;
      }

      if (addedForCode) {
        includedCodes.push(code);
      }
    }

    if (files.length === 0) {
      res.status(404).json({
        error: 'No paid vault files were found on server disk for the selected transfers.',
      });
      return;
    }

    res.json({ ok: true, includedCodes, files });
  });

  app.post('/api/transfers/:code/p2p-complete', (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    const record = registry[code];
    if (record && record.mode === 'p2p') {
      // Direct P2P links expire upon delivery as well as 24h TTL
      record.status = 'delivered';
      record.expiresAt = new Date().toISOString();
      registry[code] = record;
      writeRegistry(registry);
      if (record.ownerUid) {
        const store = readUserStore(UPLOAD_ROOT);
        const list = store.transfersByUid[record.ownerUid] || [];
        const tIdx = list.findIndex((t) => t.code === code);
        if (tIdx !== -1) {
          list[tIdx].status = 'delivered';
          list[tIdx].expiresAt = record.expiresAt;
          list[tIdx].updatedAt = record.expiresAt;
          store.transfersByUid[record.ownerUid] = list;
          writeUserStore(UPLOAD_ROOT, store);
        }
        appendActivityLog(UPLOAD_ROOT, {
          userId: record.ownerUid,
          actorId: record.ownerUid,
          actorRole: 'user',
          actorLabel: 'Direct P2P',
          actionType: 'file_downloaded',
          targetRecordId: code,
          details: `Direct P2P delivery completed & link expired (${code})`,
        });
      }
    }
    res.json({ ok: true });
  });

  app.delete('/api/transfers/:code', (req, res) => {
    const code = req.params.code.toUpperCase();
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid transfer code.' });
      return;
    }
    const registry = readRegistry();
    if (deleteDiskTransfer(code, registry)) {
      writeRegistry(registry);
    }
    res.json({ ok: true });
  });

  // SSE signaling for Direct P2P WebRTC
  app.get('/api/signal/:code/events', (req, res) => {
    const { code } = req.params;
    const role = req.query.role === 'receiver' ? 'receiver' : 'sender';
    if (!isSafeCode(code)) {
      res.status(400).end();
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');

    const room = getOrCreateRoom(code);
    if (role === 'sender') {
      room.sender = res;
      for (const msg of room.pendingForSender) {
        res.write(`data: ${msg}\n\n`);
      }
      room.pendingForSender = [];
    } else {
      room.receiver = res;
      for (const msg of room.pendingForReceiver) {
        res.write(`data: ${msg}\n\n`);
      }
      room.pendingForReceiver = [];
    }

    req.on('close', () => {
      if (role === 'sender' && room.sender === res) {
        room.sender = undefined;
      } else if (role === 'receiver' && room.receiver === res) {
        room.receiver = undefined;
      }
    });
  });

  app.post('/api/signal/:code', express.json({ limit: '256kb' }), (req, res) => {
    const { code } = req.params;
    if (!isSafeCode(code)) {
      res.status(400).json({ error: 'Invalid code' });
      return;
    }
    const { from, payload } = req.body as { from: 'sender' | 'receiver'; payload: unknown };
    const room = getOrCreateRoom(code);
    const serialized = JSON.stringify(payload);

    if (from === 'sender') {
      if (room.receiver) {
        room.receiver.write(`data: ${serialized}\n\n`);
      } else {
        room.pendingForReceiver.push(serialized);
      }
    } else {
      if (room.sender) {
        room.sender.write(`data: ${serialized}\n\n`);
      } else {
        room.pendingForSender.push(serialized);
      }
    }
    res.json({ ok: true });
  });

  // Payment endpoints removed per requirements

  const isProduction =
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.APP_NAME && process.env.DATA_DIR);

  if (!isProduction) {
    const noWsViteClient = `import "/node_modules/vite/dist/client/env.mjs";
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== "undefined") {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document
      .querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`)
      .forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
export class ErrorOverlay extends (typeof HTMLElement !== "undefined" ? HTMLElement : Object) {}
`;

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(noWsViteClient);
    });

    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const msg = err instanceof Error ? err.message : 'Unexpected server error';
      recordWorkspaceError(UPLOAD_ROOT, {
        errorType: 'server_error',
        affectedUser: 'Server Runtime',
        description: msg,
        details: `Unhandled exception on ${req.method} ${req.path}`,
      });
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error.' });
      }
    }
  );

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`file.jalpi.com listening on http://localhost:${PORT}`);
  });
}

void startServer();
