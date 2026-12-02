import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { getRejectionSummaryLabel, scanFileBytes } from './fileSecurity';
import { createZipArchive } from '../../server/zipBuilder';

test('allows safe PNG, JPEG, PDF, TXT, and clean ZIP files', () => {
  const safePng = scanFileBytes({
    name: 'render_final.png',
    size: 16,
    type: 'image/png',
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
  });
  assert.equal(safePng.safe, true);

  const safePdf = scanFileBytes({
    name: 'contract.pdf',
    size: 32,
    type: 'application/pdf',
    bytes: new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF'),
  });
  assert.equal(safePdf.safe, true);

  const cleanZipBuf = createZipArchive([
    { name: 'readme.txt', data: Buffer.from('Hello clean world', 'utf8') },
  ]);
  const safeZip = scanFileBytes({
    name: 'bundle.zip',
    size: cleanZipBuf.length,
    type: 'application/zip',
    bytes: new Uint8Array(cleanZipBuf),
  });
  assert.equal(safeZip.safe, true);
});

test('blocks prohibited executable extensions and double extensions', () => {
  const exe = scanFileBytes({
    name: 'setup.exe',
    size: 10,
    type: 'application/octet-stream',
    bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]),
  });
  assert.equal(exe.safe, false);
  assert.equal(exe.category, 'prohibited_extension');

  const doubleExt = scanFileBytes({
    name: 'invoice.pdf.exe',
    size: 10,
    type: 'application/pdf',
    bytes: new TextEncoder().encode('%PDF-1.7\n'),
  });
  assert.equal(doubleExt.safe, false);
  assert.equal(doubleExt.category, 'prohibited_extension');

  const disguisedMiddle = scanFileBytes({
    name: 'payload.ps1.txt',
    size: 20,
    type: 'text/plain',
    bytes: new TextEncoder().encode('echo hello'),
  });
  assert.equal(disguisedMiddle.safe, false);
});

test('detects renamed executables via PE/ELF/Mach-O/shebang magic bytes', () => {
  const renamedPe = scanFileBytes({
    name: 'photo.jpg',
    size: 12,
    type: 'image/jpeg',
    bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
  });
  assert.equal(renamedPe.safe, false);
  assert.equal(renamedPe.category, 'renamed_executable');

  const renamedElf = scanFileBytes({
    name: 'dataset.csv',
    size: 8,
    type: 'text/csv',
    bytes: new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
  });
  assert.equal(renamedElf.safe, false);
  assert.equal(renamedElf.category, 'renamed_executable');

  const shebangTxt = scanFileBytes({
    name: 'notes.txt',
    size: 32,
    type: 'text/plain',
    bytes: new TextEncoder().encode('#!/bin/bash\nrm -rf /\n'),
  });
  assert.equal(shebangTxt.safe, false);
  assert.equal(shebangTxt.category, 'script_payload');
});

test('blocks EICAR malware signature, active PDF JS, active SVG scripts, and macro Office files', () => {
  const eicar = scanFileBytes({
    name: 'test_payload.txt',
    size: 68,
    type: 'text/plain',
    bytes: new TextEncoder().encode(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
    ),
  });
  assert.equal(eicar.safe, false);
  assert.equal(eicar.category, 'malware_signature');

  const evilPdf = scanFileBytes({
    name: 'statement.pdf',
    size: 64,
    type: 'application/pdf',
    bytes: new TextEncoder().encode('%PDF-1.7\n1 0 obj << /OpenAction << /JS (app.alert(1)) >> >>'),
  });
  assert.equal(evilPdf.safe, false);
  assert.equal(evilPdf.category, 'script_payload');

  const evilSvg = scanFileBytes({
    name: 'logo.svg',
    size: 64,
    type: 'image/svg+xml',
    bytes: new TextEncoder().encode('<svg><script>alert(1)</script></svg>'),
  });
  assert.equal(evilSvg.safe, false);
  assert.equal(evilSvg.category, 'script_payload');

  const docm = scanFileBytes({
    name: 'budget.xlsm',
    size: 32,
    type: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
  });
  assert.equal(docm.safe, false);
  assert.equal(docm.category, 'macro_office');
});

test('inspects contents inside ZIP archives and OOXML containers for hidden threats or macros', () => {
  const evilZipBuf = createZipArchive([
    { name: 'readme.txt', data: Buffer.from('innocent note') },
    { name: 'payload/runme.bat', data: Buffer.from('@echo off') },
  ]);
  const zipScan = scanFileBytes(
    {
      name: 'docs.zip',
      size: evilZipBuf.length,
      type: 'application/zip',
      bytes: new Uint8Array(evilZipBuf),
    },
    { inflateRaw: (c) => new Uint8Array(zlib.inflateRawSync(c)) }
  );
  assert.equal(zipScan.safe, false);
  assert.equal(zipScan.category, 'archive_threat');

  const macroDocxBuf = createZipArchive([
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    { name: 'word/vbaProject.bin', data: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) },
  ]);
  const docxScan = scanFileBytes(
    {
      name: 'report.docx',
      size: macroDocxBuf.length,
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: new Uint8Array(macroDocxBuf),
    },
    { inflateRaw: (c) => new Uint8Array(zlib.inflateRawSync(c)) }
  );
  assert.equal(docxScan.safe, false);
  assert.equal(docxScan.category, 'macro_office');

  const corruptedZip = scanFileBytes({
    name: 'broken.zip',
    size: 16,
    type: 'application/zip',
    bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x01, 0x02]),
  });
  assert.equal(corruptedZip.safe, false);
  assert.equal(corruptedZip.category, 'corrupted_file');
});

test('maps rejection categories to clear labels and evaluates mixed batches independently', () => {
  assert.equal(getRejectionSummaryLabel('prohibited_extension'), 'Unsupported format');
  assert.equal(getRejectionSummaryLabel('magic_bytes_mismatch'), 'Unsupported format');
  assert.equal(getRejectionSummaryLabel('corrupted_file'), 'Corrupted file');
  assert.equal(getRejectionSummaryLabel('malware_signature'), 'Virus detected');
  assert.equal(getRejectionSummaryLabel('script_payload'), 'Malicious content');
  assert.equal(getRejectionSummaryLabel('renamed_executable'), 'Malicious content');
  assert.equal(getRejectionSummaryLabel('macro_office'), 'Malicious content');
  assert.equal(getRejectionSummaryLabel('archive_threat'), 'Malicious content');

  const mixed = [
    scanFileBytes({
      name: 'good.txt',
      size: 12,
      type: 'text/plain',
      bytes: new TextEncoder().encode('clean document'),
    }),
    scanFileBytes({
      name: 'virus.txt',
      size: 68,
      type: 'text/plain',
      bytes: new TextEncoder().encode(
        'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
      ),
    }),
    scanFileBytes({
      name: 'installer.exe',
      size: 4,
      type: 'application/octet-stream',
      bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]),
    }),
  ];

  assert.equal(mixed[0].safe, true);
  assert.equal(mixed[1].safe, false);
  assert.equal(getRejectionSummaryLabel(mixed[1].category), 'Virus detected');
  assert.equal(mixed[2].safe, false);
  assert.equal(getRejectionSummaryLabel(mixed[2].category), 'Unsupported format');
});
