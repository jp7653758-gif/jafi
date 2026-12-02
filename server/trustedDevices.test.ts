import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  TRUSTED_DEVICE_TTL_MS,
  USER_DEVICE_COOKIE_NAME,
  issueTrustedDevice,
  listUserTrustedDevices,
  parseDeviceLabel,
  revokeAllTrustedDevices,
  revokeTrustedDevice,
  verifyTrustedDeviceCookie,
} from './trustedDevices.ts';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'jalpi-trusted-dev-'));
}

test('30-day trusted device issuance validates before expiry and fails after 30 days', () => {
  const dir = makeTempDir();
  const baseNow = Date.UTC(2026, 10, 1, 12, 0, 0);

  const issued = issueTrustedDevice(dir, {
    userId: 'usr_123',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
    ipAddress: '103.21.44.99',
    nowMs: baseNow,
  });

  assert.equal(issued.device.deviceLabel, 'Chrome on Linux');
  assert.equal(issued.device.ipAddress, '103.21.*.*');
  const cookieHeader = `${USER_DEVICE_COOKIE_NAME}=${encodeURIComponent(issued.cookieValue)}`;

  // Valid at +29 days
  const valid29 = verifyTrustedDeviceCookie(dir, cookieHeader, baseNow + 29 * 24 * 60 * 60 * 1000);
  assert.equal(valid29.ok, true);
  if (valid29.ok) {
    assert.equal(valid29.userId, 'usr_123');
    assert.equal(valid29.deviceId, issued.device.deviceId);
  }

  // Expired at +30 days
  const expired30 = verifyTrustedDeviceCookie(dir, cookieHeader, baseNow + TRUSTED_DEVICE_TTL_MS);
  assert.equal(expired30.ok, false);
});

test('Trusted device listing and revocation block subsequent auto-login', () => {
  const dir = makeTempDir();
  const baseNow = Date.UTC(2026, 10, 1, 12, 0, 0);

  const d1 = issueTrustedDevice(dir, {
    userId: 'usr_abc',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15',
    nowMs: baseNow,
  });
  const d2 = issueTrustedDevice(dir, {
    userId: 'usr_abc',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Edg/130.0.0.0',
    nowMs: baseNow + 1000,
  });

  const cookie1 = `${USER_DEVICE_COOKIE_NAME}=${encodeURIComponent(d1.cookieValue)}`;
  const activeList = listUserTrustedDevices(dir, 'usr_abc', cookie1, baseNow + 2000);
  assert.equal(activeList.length, 2);
  assert.equal(activeList.find((d) => d.deviceId === d1.device.deviceId)?.isCurrent, true);

  // Revoke device 1
  const revoked = revokeTrustedDevice(dir, 'usr_abc', d1.device.deviceId, baseNow + 3000);
  assert.equal(revoked, true);

  const afterRevoke = verifyTrustedDeviceCookie(dir, cookie1, baseNow + 4000);
  assert.equal(afterRevoke.ok, false);

  // Revoke all remaining devices
  const count = revokeAllTrustedDevices(dir, 'usr_abc', baseNow + 5000);
  assert.equal(count, 1);
  assert.equal(listUserTrustedDevices(dir, 'usr_abc', cookie1, baseNow + 6000).length, 0);
  assert.equal(parseDeviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1'), 'Safari on iOS');
});
