import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  formatManualSecret,
  generateBase32Secret,
  generateHotpToken,
  generateTotpToken,
  verifyTotpToken,
} from './totp.ts';

test('RFC 4226 / RFC 6238 TOTP generation and Base32 round-trip', () => {
  const raw = Buffer.from('12345678901234567890', 'ascii');
  const encoded = base32Encode(raw);
  assert.equal(encoded, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode(encoded), raw);

  // Known RFC 4226 / RFC 6238 test vector for SHA1 counter = 1 (59s -> step 1 -> 94287082 -> last 6 digits 287082)
  assert.equal(generateHotpToken(encoded, 1, 6), '287082');

  const secret = generateBase32Secret();
  assert.ok(secret.length >= 26);
  const manual = formatManualSecret(secret);
  assert.ok(manual.includes(' '));

  const uri = buildOtpAuthUri({
    issuer: 'File Share',
    accountName: 'user@example.com',
    secret,
  });
  assert.ok(uri.startsWith('otpauth://totp/File%20Share:user%40example.com?'));
  assert.ok(uri.includes(`secret=${secret}`));
});

test('verifyTotpToken validates drift window and blocks replay reuse', () => {
  const secret = generateBase32Secret();
  const baseMs = 1_700_000_100_000;
  const code = generateTotpToken(secret, baseMs);

  const ok = verifyTotpToken(secret, code, { nowMs: baseMs });
  assert.equal(ok.valid, true);
  assert.ok(typeof ok.step === 'number');

  // Previous 30s window still accepted within +/-1 drift
  const prevStepAccepted = verifyTotpToken(secret, code, { nowMs: baseMs + 30_000, window: 1 });
  assert.equal(prevStepAccepted.valid, true);

  // Replay using same step blocked when lastUsedStep equals ok.step
  const replay = verifyTotpToken(secret, code, {
    nowMs: baseMs,
    lastUsedStep: ok.step,
  });
  assert.equal(replay.valid, false);
  assert.equal(replay.replayed, true);

  // Wrong or malformed code rejected
  assert.equal(verifyTotpToken(secret, '00000', { nowMs: baseMs }).valid, false);
  assert.equal(verifyTotpToken(secret, 'abcdef', { nowMs: baseMs }).valid, false);
});
