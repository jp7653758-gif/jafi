import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityActionType,
  ActivityLogRecord,
  DeliveryMode,
  RoleType,
  SecurityRejectionCategory,
  SecurityRejectionRecord,
} from '../src/types/jalpi.ts';

function getActivityFilePath(storageDir: string): string {
  return path.join(storageDir, 'activity-logs.json');
}

function getRejectionsFilePath(storageDir: string): string {
  return path.join(storageDir, 'security-rejections.json');
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readActivityLogs(storageDir: string): ActivityLogRecord[] {
  const filePath = getActivityFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as ActivityLogRecord[]) : [];
  } catch {
    return [];
  }
}

export function appendActivityLog(
  storageDir: string,
  entry: {
    userId: string;
    actorId: string;
    actorRole: RoleType | 'system';
    actorLabel: string;
    actionType: ActivityActionType;
    targetRecordId: string;
    previousValue?: string;
    updatedValue?: string;
    details: string;
    timestamp?: string;
  }
): ActivityLogRecord {
  const safeId = `act_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const full: ActivityLogRecord = {
    id: safeId,
    userId: (entry.userId || 'system').slice(0, 128),
    actorId: (entry.actorId || 'system').slice(0, 128),
    actorRole: entry.actorRole,
    actorLabel: (entry.actorLabel || 'System').slice(0, 160),
    actionType: entry.actionType,
    targetRecordId: (entry.targetRecordId || 'platform').slice(0, 160),
    ...(entry.previousValue !== undefined
      ? { previousValue: String(entry.previousValue).slice(0, 400) }
      : {}),
    ...(entry.updatedValue !== undefined
      ? { updatedValue: String(entry.updatedValue).slice(0, 400) }
      : {}),
    details: (entry.details || 'Action recorded').slice(0, 400),
    timestamp: entry.timestamp || new Date().toISOString(),
  };

  const existing = readActivityLogs(storageDir);
  const next = [full, ...existing].slice(0, 2000);
  atomicWriteJson(getActivityFilePath(storageDir), next);
  return full;
}

export function readSecurityRejections(storageDir: string): SecurityRejectionRecord[] {
  const filePath = getRejectionsFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as SecurityRejectionRecord[]) : [];
  } catch {
    return [];
  }
}

export function appendSecurityRejection(
  storageDir: string,
  entry: {
    userId: string;
    actorLabel: string;
    filename: string;
    fileSize: number;
    declaredType: string;
    mode: DeliveryMode;
    category: SecurityRejectionCategory;
    reason: string;
  }
): SecurityRejectionRecord {
  const full: SecurityRejectionRecord = {
    id: `rej_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    userId: (entry.userId || 'guest').slice(0, 128),
    actorLabel: (entry.actorLabel || 'Guest').slice(0, 160),
    filename: (entry.filename || 'unknown').slice(0, 240),
    fileSize: Math.max(0, Math.floor(Number(entry.fileSize || 0))),
    declaredType: (entry.declaredType || 'application/octet-stream').slice(0, 120),
    mode: entry.mode === 'p2p' ? 'p2p' : 'server',
    category: entry.category,
    reason: (entry.reason || 'File blocked by security policy').slice(0, 400),
    createdAt: new Date().toISOString(),
  };

  const existing = readSecurityRejections(storageDir);
  const next = [full, ...existing].slice(0, 1000);
  atomicWriteJson(getRejectionsFilePath(storageDir), next);
  return full;
}

export function writeSecurityRejections(
  storageDir: string,
  rejections: SecurityRejectionRecord[]
): void {
  atomicWriteJson(getRejectionsFilePath(storageDir), rejections);
}

export function deleteSecurityRejections(storageDir: string, ids?: string[]): number {
  const existing = readSecurityRejections(storageDir);
  if (!ids || ids.length === 0) {
    writeSecurityRejections(storageDir, []);
    return existing.length;
  }
  const idSet = new Set(ids);
  const next = existing.filter((r) => !idSet.has(r.id));
  const removedCount = existing.length - next.length;
  writeSecurityRejections(storageDir, next);
  return removedCount;
}

