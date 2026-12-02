import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AdminAuditActionType, AdminAuditLogRecord } from '../src/types/jalpi.ts';

const ADMIN_AUDIT_FILENAME = 'admin-audit.json';
const MAX_AUDIT_RECORDS = 2000;

function getAuditFilePath(storageDir: string): string {
  return path.join(storageDir, ADMIN_AUDIT_FILENAME);
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readAdminAuditLogs(storageDir: string): AdminAuditLogRecord[] {
  const filePath = getAuditFilePath(storageDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as AdminAuditLogRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordAdminAudit(
  storageDir: string,
  params: {
    adminUid: string;
    adminName: string;
    adminUniqueId: string;
    createdBySuperAdminUid: string;
    activity: AdminAuditActionType;
    status: 'Success' | 'Failed';
    details: string;
    nowMs?: number;
  }
): AdminAuditLogRecord {
  const nowDate = new Date(params.nowMs ?? Date.now());
  const iso = nowDate.toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19);

  const entry: AdminAuditLogRecord = {
    id: `aud_${nowDate.getTime().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    adminUid: String(params.adminUid || '').slice(0, 128),
    adminName: String(params.adminName || 'Admin').slice(0, 120),
    adminUniqueId: String(params.adminUniqueId || 'ADM000').slice(0, 24),
    createdBySuperAdminUid: String(params.createdBySuperAdminUid || 'env_super_admin').slice(0, 128),
    activity: params.activity,
    date,
    time,
    status: params.status === 'Failed' ? 'Failed' : 'Success',
    details: String(params.details || params.activity).slice(0, 400),
    createdAt: iso,
  };

  const existing = readAdminAuditLogs(storageDir);
  const next = [entry, ...existing].slice(0, MAX_AUDIT_RECORDS);
  atomicWriteJson(getAuditFilePath(storageDir), next);
  return entry;
}

export interface AdminAuditQuery {
  superAdminUid: string;
  isEnvSuperAdmin?: boolean;
  adminUid?: string;
  activity?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
}

export function queryAdminAuditLogs(
  storageDir: string,
  query: AdminAuditQuery
): AdminAuditLogRecord[] {
  const all = readAdminAuditLogs(storageDir);
  const cleanSearch = (query.search || '').trim().toLowerCase();
  const cleanAdminUid = (query.adminUid || '').trim();
  const cleanActivity = (query.activity || '').trim();
  const cleanFrom = (query.fromDate || '').trim();
  const cleanTo = (query.toDate || '').trim();

  return all
    .filter((row) => {
      // Strict creator isolation: only the Super Admin who created the Admin sees their audit trail
      if (
        !query.isEnvSuperAdmin &&
        row.createdBySuperAdminUid !== query.superAdminUid &&
        row.createdBySuperAdminUid !== 'env_super_admin'
      ) {
        return false;
      }
      if (cleanAdminUid && cleanAdminUid !== 'all' && row.adminUid !== cleanAdminUid) {
        return false;
      }
      if (cleanActivity && cleanActivity !== 'all' && row.activity !== cleanActivity) {
        return false;
      }
      if (cleanFrom && row.date < cleanFrom) {
        return false;
      }
      if (cleanTo && row.date > cleanTo) {
        return false;
      }
      if (cleanSearch) {
        const hay = `${row.adminName} ${row.adminUniqueId} ${row.activity} ${row.details}`.toLowerCase();
        if (!hay.includes(cleanSearch)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
