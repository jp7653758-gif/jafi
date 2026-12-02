import crypto from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = (input || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[\s-]+/g, '');
  if (!clean) return Buffer.alloc(0);

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

export function generateBase32Secret(byteLength = 20): string {
  return base32Encode(crypto.randomBytes(Math.max(16, byteLength)));
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
  digits?: number;
  period?: number;
}): string {
  const issuer = (params.issuer || 'File Share').trim();
  const accountName = (params.accountName || 'user').trim();
  const digits = params.digits ?? 6;
  const period = params.period ?? 30;
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const query = new URLSearchParams({
    secret: params.secret.replace(/\s+/g, '').toUpperCase(),
    issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export function formatManualSecret(secret: string): string {
  return secret
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

export function generateHotpToken(
  secret: string,
  counter: number,
  digits = 6
): string {
  const key = base32Decode(secret);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function getTotpStep(nowMs = Date.now(), periodSeconds = 30): number {
  return Math.floor(nowMs / 1000 / periodSeconds);
}

export function generateTotpToken(
  secret: string,
  nowMs = Date.now(),
  periodSeconds = 30,
  digits = 6
): string {
  return generateHotpToken(secret, getTotpStep(nowMs, periodSeconds), digits);
}

export function verifyTotpToken(
  secret: string,
  codeInput: string,
  options: {
    nowMs?: number;
    periodSeconds?: number;
    digits?: number;
    window?: number;
    lastUsedStep?: number;
  } = {}
): { valid: boolean; step?: number; replayed?: boolean } {
  const digits = options.digits ?? 6;
  const cleanCode = (codeInput || '').replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(cleanCode) || cleanCode.length !== digits) {
    return { valid: false };
  }

  let currentStep: number;
  try {
    // Ensure valid Base32 secret before checking windows
    base32Decode(secret);
    currentStep = getTotpStep(options.nowMs ?? Date.now(), options.periodSeconds ?? 30);
  } catch {
    return { valid: false };
  }

  const window = Math.max(0, Math.min(2, options.window ?? 1));
  const codeBuf = Buffer.from(cleanCode, 'utf8');

  for (let offset = -window; offset <= window; offset++) {
    const candidateStep = currentStep + offset;
    if (candidateStep < 0) continue;
    const expected = generateHotpToken(secret, candidateStep, digits);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (codeBuf.length === expectedBuf.length && crypto.timingSafeEqual(codeBuf, expectedBuf)) {
      if (
        typeof options.lastUsedStep === 'number' &&
        candidateStep <= options.lastUsedStep
      ) {
        return { valid: false, replayed: true };
      }
      return { valid: true, step: candidateStep };
    }
  }

  return { valid: false };
}
