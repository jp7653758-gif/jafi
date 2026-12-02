import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ADMIN_SESSION_COOKIE_NAME,
  authenticateByRole,
  checkLoginRateLimit,
  clearLoginFailures,
  createAccountRecord,
  createRbacSessionToken,
  createTwoFactorChallengeToken,
  getSuperAdminAuthStatus,
  hashPassword,
  recordLoginFailure,
  sanitizeAccountView,
  verifyPasswordHash,
  verifyRbacSessionToken,
  verifyRoleRequest,
  verifyTwoFactorChallengeToken,
} from './rbacAuth.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jalpi-rbac-test-'));
}

test('hashPassword uses scrypt with random salt and verifies securely', () => {
  const h1 = hashPassword('StrongPass!2026');
  const h2 = hashPassword('StrongPass!2026');
  assert.notEqual(h1, h2);
  assert.ok(h1.startsWith('scrypt$'));
  assert.equal(verifyPasswordHash('StrongPass!2026', h1), true);
  assert.equal(verifyPasswordHash('wrong-pass', h1), false);
});

test('bootstrap status detects super_admin creation and blocks duplicate role login', () => {
  const dir = makeTempDir();
  try {
    const initialStatus = getSuperAdminAuthStatus(dir);
    assert.equal(initialStatus.configured, false);
    assert.equal(initialStatus.needsBootstrap, true);

    const saRes = createAccountRecord(dir, {
      username: 'root_owner',
      password: 'OwnerPassword#1',
      role: 'super_admin',
      displayName: 'Root Owner',
    });
    assert.equal(saRes.ok, true);

    const afterStatus = getSuperAdminAuthStatus(dir);
    assert.equal(afterStatus.configured, true);
    assert.equal(afterStatus.needsBootstrap, false);

    // Super admin cannot log into the admin or user portal
    const wrongPortal = authenticateByRole(dir, 'admin', 'root_owner', 'OwnerPassword#1');
    assert.equal(wrongPortal.ok, false);
    if (!wrongPortal.ok) {
      assert.equal(wrongPortal.status, 403);
    }

    const validSa = authenticateByRole(dir, 'super_admin', 'root_owner', 'OwnerPassword#1');
    assert.equal(validSa.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('strict RBAC enforces role boundaries and granular admin permissions', () => {
  const dir = makeTempDir();
  const secret = 'test-hmac-secret-at-least-32-chars!!';
  try {
    const sa = createAccountRecord(dir, {
      username: 'super_boss',
      password: 'BossPassword!1',
      role: 'super_admin',
    });
    const opsAdmin = createAccountRecord(dir, {
      username: 'ops_manager',
      password: 'AdminPassword!1',
      role: 'admin',
      permissions: {
        viewUsers: true,
        manageUsers: false,
        manageBilling: true,
        managePayouts: false,
        manageVault: false,
        viewLogs: true,
      },
    });
    const regularUser = createAccountRecord(dir, {
      email: 'alice_creator@example.com',
      password: 'UserPassword!1',
      role: 'user',
      creditGb: 2,
    });
    assert.equal(sa.ok && opsAdmin.ok && regularUser.ok, true);
    if (!sa.ok || !opsAdmin.ok || !regularUser.ok) return;

    const saToken = createRbacSessionToken(sa.account, { secretOverride: secret }).token;
    const admToken = createRbacSessionToken(opsAdmin.account, { secretOverride: secret }).token;
    const usrToken = createRbacSessionToken(regularUser.account, { secretOverride: secret }).token;

    // Tampered or expired tokens are rejected with 401
    const tampered = `${admToken.slice(0, -4)}zzzz`;
    const tamperedVerify = verifyRbacSessionToken(tampered, secret);
    assert.equal(tamperedVerify.ok, false);

    // User cannot access admin or super_admin routes
    const usrToAdm = verifyRoleRequest(`Bearer ${usrToken}`, dir, ['admin'], undefined, secret);
    assert.equal(usrToAdm.ok, false);
    if (!usrToAdm.ok) assert.equal(usrToAdm.status, 403);

    const usrToSa = verifyRoleRequest(`Bearer ${usrToken}`, dir, ['super_admin'], undefined, secret);
    assert.equal(usrToSa.ok, false);
    if (!usrToSa.ok) assert.equal(usrToSa.status, 403);

    // Admin cannot access super_admin routes
    const admToSa = verifyRoleRequest(`Bearer ${admToken}`, dir, ['super_admin'], undefined, secret);
    assert.equal(admToSa.ok, false);
    if (!admToSa.ok) assert.equal(admToSa.status, 403);

    // Admin permission enforcement
    const admViewUsers = verifyRoleRequest(
      `Bearer ${admToken}`,
      dir,
      ['admin'],
      'viewUsers',
      secret
    );
    assert.equal(admViewUsers.ok, true);

    const admManageUsers = verifyRoleRequest(
      `Bearer ${admToken}`,
      dir,
      ['admin'],
      'manageUsers',
      secret
    );
    assert.equal(admManageUsers.ok, false);
    if (!admManageUsers.ok) assert.equal(admManageUsers.status, 403);

    // Super Admin can access super_admin routes
    const saCheck = verifyRoleRequest(`Bearer ${saToken}`, dir, ['super_admin'], undefined, secret);
    assert.equal(saCheck.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('login rate limiter locks out after repeated failures and clears on reset', () => {
  const key = '198.51.100.77:admin';
  clearLoginFailures(key);
  const t0 = 2_000_000;
  for (let i = 0; i < 6; i++) {
    assert.equal(checkLoginRateLimit(key, t0 + i * 1000).allowed, true);
    recordLoginFailure(key, t0 + i * 1000);
  }
  const blocked = checkLoginRateLimit(key, t0 + 10_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
  clearLoginFailures(key);
  assert.equal(checkLoginRateLimit(key, t0 + 10_000).allowed, true);
});

test('per-admin unique URL, creator-only adminUniqueId, cookie session & cross-admin slug isolation', () => {
  const dir = makeTempDir();
  const secret = 'test-portal-secret-32-characters!!';
  try {
    const sa1 = createAccountRecord(dir, {
      username: 'creator_one',
      password: 'Password!111',
      role: 'super_admin',
    });
    const sa2 = createAccountRecord(dir, {
      username: 'creator_two',
      password: 'Password!222',
      role: 'super_admin',
    });
    assert.equal(sa1.ok && sa2.ok, true);
    if (!sa1.ok || !sa2.ok) return;

    const adm1 = createAccountRecord(dir, {
      username: 'alpha_admin',
      password: 'AdminPass!11',
      role: 'admin',
      createdByUid: sa1.account.uid,
    });
    const adm2 = createAccountRecord(dir, {
      username: 'beta_admin',
      password: 'AdminPass!22',
      role: 'admin',
      createdByUid: sa2.account.uid,
    });
    assert.equal(adm1.ok && adm2.ok, true);
    if (!adm1.ok || !adm2.ok) return;

    assert.equal(adm1.account.adminUniqueId, 'ADM001');
    assert.equal(adm2.account.adminUniqueId, 'ADM002');
    assert.ok(adm1.account.adminSlug);
    assert.equal(adm1.account.adminLoginUrl, `/admin/portal/${adm1.account.adminSlug}/login`);

    // Creator Super Admin sees ADM001; non-creator Super Admin, Self Admin, and User must NOT see ADM001
    const creatorView = sanitizeAccountView(adm1.account, {
      viewerRole: 'super_admin',
      viewerUid: sa1.account.uid,
    });
    assert.equal(creatorView.adminUniqueId, 'ADM001');

    const otherSaView = sanitizeAccountView(adm1.account, {
      viewerRole: 'super_admin',
      viewerUid: sa2.account.uid,
    });
    assert.equal(otherSaView.adminUniqueId, undefined);

    const selfAdminView = sanitizeAccountView(adm1.account, {
      viewerRole: 'admin',
      viewerUid: adm1.account.uid,
    });
    assert.equal(selfAdminView.adminUniqueId, undefined);
    assert.equal(selfAdminView.adminSlug, adm1.account.adminSlug);

    // Cookie-based remembered admin session works on own slug, rejects another admin's slug (403)
    const adm1Token = createRbacSessionToken(adm1.account, { secretOverride: secret }).token;
    const ownPortalOk = verifyRoleRequest(undefined, dir, ['admin'], undefined, secret, {
      cookieHeader: `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(adm1Token)}`,
      expectedAdminSlug: adm1.account.adminSlug,
    });
    assert.equal(ownPortalOk.ok, true);

    const crossAdminBlocked = verifyRoleRequest(undefined, dir, ['admin'], undefined, secret, {
      cookieHeader: `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(adm1Token)}`,
      expectedAdminSlug: adm2.account.adminSlug,
    });
    assert.equal(crossAdminBlocked.ok, false);
    if (!crossAdminBlocked.ok) {
      assert.equal(crossAdminBlocked.status, 403);
    }

    // Challenge token round-trip and expiry
    const challenge = createTwoFactorChallengeToken('usr_abc', 'alice@example.com', {
      secretOverride: secret,
      nowMs: 1_000_000,
    });
    const verified = verifyTwoFactorChallengeToken(challenge, secret, 1_060_000);
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.uid, 'usr_abc');
      assert.equal(verified.email, 'alice@example.com');
    }
    const expired = verifyTwoFactorChallengeToken(challenge, secret, 1_000_000 + 6 * 60_000);
    assert.equal(expired.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

