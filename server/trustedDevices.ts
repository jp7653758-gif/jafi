import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const USER_DEVICE_COOKIE_NAME = 'jalpi_user_device';
export const TRUSTED_DEVICE_TTL_DAYS = 30;
export const TRUSTED_DEVICE_TTL_MS = TRUSTED_DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface TrustedDeviceRecord {
  deviceId: string;
  userId: string;
  tokenHash: string;
  deviceLabel: string;
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt?: string;
}

export interface PublicTrustedDeviceView {
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

function getTrustedDevicesFilePath(storageDir: string): string {
  return path.join(storageDir, 'trusted-devices.json');
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function hashDeviceToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseDeviceLabel(userAgentInput?: string): string {
  const ua = String(userAgentInput || '').trim();
  if (!ua) return 'Authorized Browser';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/HeadlessChrome/i.test(ua)) browser = 'Chrome';

  let os = 'Desktop';
  if (/iPhone|iPad|iOS/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} on ${os}`;
}

export function maskIpAddress(rawIp?: string): string {
  const clean = String(rawIp || '').replace(/^::ffff:/, '').trim();
  if (!clean) return 'Unknown';
  if (clean === '::1' || clean === '127.0.0.1') return 'Localhost';
  const v4 = clean.split('.');
  if (v4.length === 4) {
    return `${v4[0]}.${v4[1]}.*.*`;
  }
  return clean.slice(0, 18);
}

export function readTrustedDevices(storageDir: string): TrustedDeviceRecord[] {
  const filePath = getTrustedDevicesFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as TrustedDeviceRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeTrustedDevices(storageDir: string, records: TrustedDeviceRecord[]): void {
  atomicWriteJson(getTrustedDevicesFilePath(storageDir), records);
}

export function parseUserDeviceCookieValue(
  cookieHeader?: string
): { deviceId: string; rawToken: string } | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  let rawCookie = '';
  for (const part of pairs) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === USER_DEVICE_COOKIE_NAME) {
      try {
        rawCookie = decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        rawCookie = part.slice(eqIdx + 1).trim();
      }
      break;
    }
  }
  if (!rawCookie || !rawCookie.startsWith('td1.')) return null;
  const segments = rawCookie.split('.');
  if (segments.length !== 3 || !segments[1] || !segments[2]) return null;
  return { deviceId: segments[1], rawToken: segments[2] };
}

export function toPublicTrustedDeviceView(
  record: TrustedDeviceRecord,
  currentDeviceId?: string
): PublicTrustedDeviceView {
  return {
    deviceId: record.deviceId,
    deviceLabel: record.deviceLabel,
    ipAddress: record.ipAddress,
    createdAt: record.createdAt,
    lastActiveAt: record.lastActiveAt,
    expiresAt: record.expiresAt,
    isCurrent: Boolean(currentDeviceId && currentDeviceId === record.deviceId),
  };
}

export function issueTrustedDevice(
  storageDir: string,
  params: {
    userId: string;
    userAgent?: string;
    ipAddress?: string;
    existingCookieHeader?: string;
    nowMs?: number;
  }
): { cookieValue: string; device: PublicTrustedDeviceView } {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + TRUSTED_DEVICE_TTL_MS).toISOString();

  const rawToken = crypto.randomBytes(32).toString('base64url');
  const deviceId = `dev_${crypto.randomBytes(8).toString('hex')}`;
  const tokenHash = hashDeviceToken(rawToken);
  const label = parseDeviceLabel(params.userAgent);
  const maskedIp = maskIpAddress(params.ipAddress);

  const existing = parseUserDeviceCookieValue(params.existingCookieHeader);
  const all = readTrustedDevices(storageDir).filter((r) => {
    // Prune expired or previously replaced cookie for same browser
    if (existing && r.deviceId === existing.deviceId && r.userId === params.userId) {
      return false;
    }
    const expMs = new Date(r.expiresAt).getTime();
    return Number.isFinite(expMs) && expMs > nowMs && !r.revokedAt;
  });

  const record: TrustedDeviceRecord = {
    deviceId,
    userId: params.userId,
    tokenHash,
    deviceLabel: label,
    userAgent: String(params.userAgent || '').slice(0, 220),
    ipAddress: maskedIp,
    createdAt: nowIso,
    lastActiveAt: nowIso,
    expiresAt,
  };

  all.unshift(record);
  writeTrustedDevices(storageDir, all.slice(0, 500));

  return {
    cookieValue: `td1.${deviceId}.${rawToken}`,
    device: toPublicTrustedDeviceView(record, deviceId),
  };
}

export function verifyTrustedDeviceCookie(
  storageDir: string,
  cookieHeader?: string,
  nowMs = Date.now()
):
  | { ok: true; userId: string; deviceId: string; device: PublicTrustedDeviceView }
  | { ok: false; error: string } {
  const parsed = parseUserDeviceCookieValue(cookieHeader);
  if (!parsed) {
    return { ok: false, error: 'No trusted device cookie found.' };
  }

  const all = readTrustedDevices(storageDir);
  const idx = all.findIndex((r) => r.deviceId === parsed.deviceId);
  if (idx === -1) {
    return { ok: false, error: 'Trusted device record not found.' };
  }

  const rec = all[idx];
  if (rec.revokedAt) {
    return { ok: false, error: 'Trusted device authorization has been revoked.' };
  }

  const expMs = new Date(rec.expiresAt).getTime();
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return { ok: false, error: '30-day device authorization expired. Please sign in again.' };
  }

  const candidateHash = Buffer.from(hashDeviceToken(parsed.rawToken), 'utf8');
  const storedHash = Buffer.from(rec.tokenHash, 'utf8');
  if (
    candidateHash.length !== storedHash.length ||
    !crypto.timingSafeEqual(candidateHash, storedHash)
  ) {
    return { ok: false, error: 'Invalid device authorization token.' };
  }

  all[idx] = {
    ...rec,
    lastActiveAt: new Date(nowMs).toISOString(),
  };
  writeTrustedDevices(storageDir, all);

  return {
    ok: true,
    userId: rec.userId,
    deviceId: rec.deviceId,
    device: toPublicTrustedDeviceView(all[idx], rec.deviceId),
  };
}

export function listUserTrustedDevices(
  storageDir: string,
  userId: string,
  cookieHeader?: string,
  nowMs = Date.now()
): PublicTrustedDeviceView[] {
  const parsed = parseUserDeviceCookieValue(cookieHeader);
  const currentId = parsed?.deviceId;
  return readTrustedDevices(storageDir)
    .filter((r) => {
      if (r.userId !== userId || r.revokedAt) return false;
      const expMs = new Date(r.expiresAt).getTime();
      return Number.isFinite(expMs) && expMs > nowMs;
    })
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    .map((r) => toPublicTrustedDeviceView(r, currentId));
}

export function revokeTrustedDevice(
  storageDir: string,
  userId: string,
  deviceId: string,
  nowMs = Date.now()
): boolean {
  const all = readTrustedDevices(storageDir);
  const idx = all.findIndex((r) => r.deviceId === deviceId && r.userId === userId && !r.revokedAt);
  if (idx === -1) return false;
  all[idx] = {
    ...all[idx],
    revokedAt: new Date(nowMs).toISOString(),
  };
  writeTrustedDevices(storageDir, all);
  return true;
}

export function revokeAllTrustedDevices(
  storageDir: string,
  userId: string,
  nowMs = Date.now()
): number {
  const nowIso = new Date(nowMs).toISOString();
  const all = readTrustedDevices(storageDir);
  let count = 0;
  const next = all.map((r) => {
    if (r.userId === userId && !r.revokedAt) {
      count += 1;
      return { ...r, revokedAt: nowIso };
    }
    return r;
  });
  if (count > 0) {
    writeTrustedDevices(storageDir, next);
  }
  return count;
}
