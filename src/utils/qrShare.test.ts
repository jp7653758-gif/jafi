import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQrDownloadFilename,
  generateTransferQrDataUrl,
  resolveTransferShareUrl,
} from './qrShare';

test('resolveTransferShareUrl prefers existing shareUrl and falls back to origin + code', () => {
  assert.equal(
    resolveTransferShareUrl(
      { code: 'ABCD1234', shareUrl: 'https://example.com/?code=ABCD1234' },
      'https://fallback.test'
    ),
    'https://example.com/?code=ABCD1234'
  );
  assert.equal(
    resolveTransferShareUrl({ code: 'XY99Z1', shareUrl: '' }, 'https://fallback.test'),
    'https://fallback.test/?code=XY99Z1'
  );
});

test('buildQrDownloadFilename sanitizes transfer code into safe PNG filename', () => {
  assert.equal(buildQrDownloadFilename('UQ4YYPEF'), 'transfer-UQ4YYPEF-qr.png');
  assert.equal(buildQrDownloadFilename('../bad/code'), 'transfer-___bad_code-qr.png');
});

test('generateTransferQrDataUrl produces a valid PNG data URL for transfer links', async () => {
  const dataUrl = await generateTransferQrDataUrl('https://file.jalpi.com/?code=UQ4YYPEF', 320);
  assert.ok(dataUrl.startsWith('data:image/png;base64,'));
  assert.ok(dataUrl.length > 200);
});

test('generateTransferQrDataUrl rejects empty URLs', async () => {
  await assert.rejects(
    () => generateTransferQrDataUrl('   '),
    /Cannot generate a QR code/i
  );
});
