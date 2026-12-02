import fs from 'node:fs';
import path from 'node:path';
import type { WorkspaceErrorRecord, WorkspaceErrorType } from '../src/types/jalpi.ts';

const ERROR_LOG_FILENAME = 'workspace-errors.json';
const MAX_ERROR_RECORDS = 1000;

function getErrorFilePath(storageDir: string): string {
  return path.join(storageDir, ERROR_LOG_FILENAME);
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function scrubSensitiveText(input: unknown, maxLen = 360): string {
  const raw = String(input ?? '').trim();
  if (!raw) return 'Unspecified error';
  const scrubbed = raw
    .replace(/(password|passcode|secret|token|authorization|bearer|signature|totp|otp|hash)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/rbac1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[SESSION_TOKEN_REDACTED]')
    .replace(/scrypt\$[0-9a-f]+\$[0-9a-f]+/gi, '[HASH_REDACTED]')
    .replace(/rzp_(?:live|test)_[A-Za-z0-9]+/gi, '[KEY_REDACTED]');
  return scrubbed.slice(0, maxLen);
}

export function readWorkspaceErrors(storageDir: string): WorkspaceErrorRecord[] {
  const filePath = getErrorFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as WorkspaceErrorRecord[]) : [];
  } catch {
    return [];
  }
}

function generateNextErrorId(existing: WorkspaceErrorRecord[]): string {
  let maxNum = 1000;
  for (const item of existing) {
    const match = /^ERR-(\d+)$/.exec(item.id);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `ERR-${maxNum + 1}`;
}

export function recordWorkspaceError(
  storageDir: string,
  params: {
    errorType: WorkspaceErrorType;
    affectedUser?: string;
    userId?: string;
    adminUid?: string;
    description: string;
    details?: string;
    nowMs?: number;
  }
): WorkspaceErrorRecord {
  const existing = readWorkspaceErrors(storageDir);
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const cleanDescription = scrubSensitiveText(params.description, 300);
  const cleanDetails = scrubSensitiveText(params.details || params.description, 400);

  const entry: WorkspaceErrorRecord = {
    id: generateNextErrorId(existing),
    errorType: params.errorType,
    affectedUser: scrubSensitiveText(params.affectedUser || 'Guest / System', 160),
    ...(params.userId ? { userId: String(params.userId).slice(0, 128) } : {}),
    ...(params.adminUid ? { adminUid: String(params.adminUid).slice(0, 128) } : {}),
    description: cleanDescription,
    details: cleanDetails,
    status: 'open',
    createdAt: nowIso,
  };

  const next = [entry, ...existing].slice(0, MAX_ERROR_RECORDS);
  atomicWriteJson(getErrorFilePath(storageDir), next);
  return entry;
}

export function queryWorkspaceErrors(
  storageDir: string,
  filter?: {
    errorType?: string;
    status?: string;
    search?: string;
  }
): WorkspaceErrorRecord[] {
  const all = readWorkspaceErrors(storageDir);
  const cleanType = (filter?.errorType || '').trim();
  const cleanStatus = (filter?.status || '').trim();
  const cleanSearch = (filter?.search || '').trim().toLowerCase();

  return all
    .filter((row) => {
      if (cleanType && cleanType !== 'all' && row.errorType !== cleanType) return false;
      if (cleanStatus && cleanStatus !== 'all' && row.status !== cleanStatus) return false;
      if (cleanSearch) {
        const hay = `${row.id} ${row.errorType} ${row.affectedUser} ${row.description} ${row.details}`.toLowerCase();
        if (!hay.includes(cleanSearch)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function resolveWorkspaceError(
  storageDir: string,
  errorId: string,
  resolvedBy: string,
  nowMs = Date.now()
): WorkspaceErrorRecord | null {
  const existing = readWorkspaceErrors(storageDir);
  const idx = existing.findIndex((item) => item.id === errorId);
  if (idx === -1) return null;
  if (existing[idx].status === 'resolved') return existing[idx];

  const updated: WorkspaceErrorRecord = {
    ...existing[idx],
    status: 'resolved',
    resolvedBy: scrubSensitiveText(resolvedBy, 120),
    resolvedAt: new Date(nowMs).toISOString(),
  };
  existing[idx] = updated;
  atomicWriteJson(getErrorFilePath(storageDir), existing);
  return updated;
}
