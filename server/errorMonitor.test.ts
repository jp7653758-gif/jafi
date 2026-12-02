import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  queryWorkspaceErrors,
  recordWorkspaceError,
  resolveWorkspaceError,
  scrubSensitiveText,
} from './errorMonitor.ts';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jalpi-errmon-test-'));
}

test('scrubSensitiveText redacts secrets, passwords, hashes, and bearer tokens', () => {
  const raw = 'Login failed for password=MySecret99! Bearer abc.def.ghi token=xyz123 rbac1.aaa.bbb';
  const cleaned = scrubSensitiveText(raw);
  assert.equal(cleaned.includes('MySecret99!'), false);
  assert.equal(cleaned.includes('abc.def.ghi'), false);
  assert.equal(cleaned.includes('xyz123'), false);
  assert.equal(cleaned.includes('rbac1.aaa.bbb'), false);
});

test('recordWorkspaceError creates sequential ERR IDs and resolves cleanly', () => {
  const dir = makeTempDir();
  try {
    const e1 = recordWorkspaceError(dir, {
      errorType: 'login_failure',
      affectedUser: 'alice@example.com',
      description: 'Invalid credentials submitted',
    });
    const e2 = recordWorkspaceError(dir, {
      errorType: 'payment_failure',
      affectedUser: 'bob@example.com',
      description: 'UPI verification signature mismatch',
    });

    assert.equal(e1.id, 'ERR-1001');
    assert.equal(e2.id, 'ERR-1002');
    assert.equal(e1.status, 'open');

    const resolved = resolveWorkspaceError(dir, e1.id, 'admin_ops');
    assert.ok(resolved);
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.resolvedBy, 'admin_ops');

    const openOnly = queryWorkspaceErrors(dir, { status: 'open' });
    assert.equal(openOnly.length, 1);
    assert.equal(openOnly[0].id, 'ERR-1002');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
