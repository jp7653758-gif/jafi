import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { queryAdminAuditLogs, recordAdminAudit } from './adminAudit.ts';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jalpi-audit-test-'));
}

test('recordAdminAudit stores chronological entries and enforces creator isolation & filters', () => {
  const dir = makeTempDir();
  try {
    recordAdminAudit(dir, {
      adminUid: 'adm_1',
      adminName: 'Riya Sharma (@riya)',
      adminUniqueId: 'ADM001',
      createdBySuperAdminUid: 'sa_1',
      activity: 'admin_login',
      status: 'Success',
      details: 'Signed in via /admin/portal/adm001/login',
      nowMs: Date.UTC(2026, 4, 10, 9, 15, 0),
    });

    recordAdminAudit(dir, {
      adminUid: 'adm_2',
      adminName: 'Arjun Patel (@arjun)',
      adminUniqueId: 'ADM002',
      createdBySuperAdminUid: 'sa_2',
      activity: 'user_creation',
      status: 'Success',
      details: 'Created user test@example.com',
      nowMs: Date.UTC(2026, 4, 11, 10, 30, 0),
    });

    recordAdminAudit(dir, {
      adminUid: 'adm_1',
      adminName: 'Riya Sharma (@riya)',
      adminUniqueId: 'ADM001',
      createdBySuperAdminUid: 'sa_1',
      activity: 'password_reset',
      status: 'Failed',
      details: 'Weak password rejected during reset',
      nowMs: Date.UTC(2026, 4, 12, 14, 0, 5),
    });

    const sa1Logs = queryAdminAuditLogs(dir, { superAdminUid: 'sa_1' });
    assert.equal(sa1Logs.length, 2);
    assert.equal(sa1Logs[0].activity, 'password_reset');
    assert.equal(sa1Logs[0].date, '2026-05-12');
    assert.equal(sa1Logs[0].time, '14:00:05');
    assert.equal(sa1Logs[0].status, 'Failed');

    const byUniqueId = queryAdminAuditLogs(dir, {
      superAdminUid: 'sa_1',
      search: 'ADM001',
      fromDate: '2026-05-11',
    });
    assert.equal(byUniqueId.length, 1);
    assert.equal(byUniqueId[0].activity, 'password_reset');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
