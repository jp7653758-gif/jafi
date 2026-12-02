import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { crc32, createZipArchive } from './zipBuilder';

test('createZipArchive writes valid ZIP headers, CRC32, and decompressable entries', () => {
  const payloadA = Buffer.from('Hello File Share! '.repeat(20), 'utf8');
  const payloadB = Buffer.from('Second file payload', 'utf8');

  const zip = createZipArchive([
    { name: 'folder/report.txt', data: payloadA },
    { name: 'folder/report.txt', data: payloadB },
  ]);

  // Local file header signature PK\x03\x04
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  // End of central directory signature PK\x05\x06 at tail
  const eocdOffset = zip.length - 22;
  assert.equal(zip.readUInt32LE(eocdOffset), 0x06054b50);
  assert.equal(zip.readUInt16LE(eocdOffset + 8), 2);
  assert.equal(zip.readUInt16LE(eocdOffset + 10), 2);

  // Verify first entry decompresses cleanly and matches CRC32
  const method = zip.readUInt16LE(8);
  const compSize = zip.readUInt32LE(18);
  const nameLen = zip.readUInt16LE(26);
  const entryName = zip.subarray(30, 30 + nameLen).toString('utf8');
  assert.equal(entryName, 'folder_report.txt');
  const storedPayload = zip.subarray(30 + nameLen, 30 + nameLen + compSize);
  const decoded = method === 8 ? zlib.inflateRawSync(storedPayload) : storedPayload;
  assert.deepEqual(decoded, payloadA);
  assert.equal(zip.readUInt32LE(14), crc32(payloadA));
});
