import type { SecurityRejectionCategory } from '../types/jalpi';

export const PROHIBITED_EXTENSIONS = new Set<string>([
  'exe', 'msi', 'msp', 'mst', 'bat', 'cmd', 'com', 'scr', 'pif',
  'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'ps1', 'ps1xml', 'ps2',
  'ps2xml', 'psc1', 'psc2', 'psm1', 'psd1', 'msh', 'msh1', 'msh2',
  'mshxml', 'msh1xml', 'msh2xml', 'sh', 'bash', 'zsh', 'csh', 'ksh',
  'app', 'dmg', 'pkg', 'deb', 'rpm', 'apk', 'aab', 'ipa', 'jar',
  'war', 'ear', 'dll', 'sys', 'drv', 'cpl', 'ocx', 'so', 'dylib',
  'hta', 'reg', 'lnk', 'url', 'inf', 'scf', 'iso', 'img', 'vhd',
  'vhdx', 'php', 'phtml', 'php3', 'php4', 'php5', 'asp', 'aspx',
  'jsp', 'jspx', 'py', 'pyc', 'pyo', 'pyw', 'rb', 'pl', 'cgi',
  'docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm', 'ppam', 'sldm',
  'xlam', 'docb', 'mdb', 'accdb', 'mde', 'accde', 'chm', 'swf',
  'crx', 'xpi', 'vxd', '386', 'gadget', 'msc', 'application',
  'appref-ms', 'action', 'command', 'workflow', 'elf', 'out', 'bin',
]);

export const MACRO_OFFICE_EXTENSIONS = new Set<string>([
  'docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm', 'ppam', 'sldm', 'xlam', 'docb',
]);

export const SCRIPT_EXTENSIONS = new Set<string>([
  'js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh', 'ps1', 'psm1', 'psd1',
  'bat', 'cmd', 'sh', 'bash', 'zsh', 'csh', 'hta', 'php', 'asp',
  'aspx', 'jsp', 'py', 'rb', 'pl', 'cgi', 'reg',
]);

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export interface FileSecurityScanResult {
  safe: boolean;
  filename: string;
  category?: SecurityRejectionCategory;
  label?: string;
  reason?: string;
}

export function getRejectionSummaryLabel(category?: SecurityRejectionCategory): string {
  switch (category) {
    case 'prohibited_extension':
      return 'Unsupported format';
    case 'magic_bytes_mismatch':
      return 'Unsupported format';
    case 'corrupted_file':
      return 'Corrupted file';
    case 'malware_signature':
      return 'Virus detected';
    case 'renamed_executable':
    case 'script_payload':
    case 'macro_office':
    case 'archive_threat':
      return 'Malicious content';
    default:
      return 'Security error';
  }
}

export type InflateRawFn = (compressed: Uint8Array) => Uint8Array;

function asciiFromBytes(bytes: Uint8Array, start = 0, length = bytes.length): string {
  const end = Math.min(bytes.length, start + length);
  let out = '';
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function getAllExtensionParts(filename: string): { primaryExt: string; allExts: string[] } {
  const base = filename.split(/[\\/]/).pop() || '';
  const cleaned = base.trim().toLowerCase();
  const segments = cleaned.split('.').filter(Boolean);
  if (segments.length <= 1) {
    return { primaryExt: '', allExts: [] };
  }
  const exts = segments.slice(1);
  return {
    primaryExt: exts[exts.length - 1] || '',
    allExts: exts,
  };
}

function hasMagic(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function detectBinaryThreat(bytes: Uint8Array, filename: string): FileSecurityScanResult | null {
  if (bytes.length >= 2 && hasMagic(bytes, [0x4d, 0x5a])) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason:
        'Executable PE/MZ binary header detected inside this file. Disguised or renamed Windows executables are strictly blocked.',
    };
  }
  if (hasMagic(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason:
        'Linux ELF executable binary header detected. Binary executables are not permitted.',
    };
  }
  if (
    hasMagic(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    hasMagic(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    hasMagic(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    hasMagic(bytes, [0xce, 0xfa, 0xed, 0xfe])
  ) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason: 'macOS Mach-O executable binary header detected. Executables are not permitted.',
    };
  }
  if (hasMagic(bytes, [0x4c, 0x00, 0x00, 0x00, 0x01, 0x14, 0x02, 0x00])) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason: 'Windows Shortcut (.lnk) binary signature detected and blocked for security.',
    };
  }
  if (hasMagic(bytes, [0x49, 0x54, 0x53, 0x46])) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason: 'Compiled HTML Help (.chm) binary signature detected and blocked.',
    };
  }
  if (hasMagic(bytes, [0x46, 0x57, 0x53]) || hasMagic(bytes, [0x43, 0x57, 0x53])) {
    return {
      safe: false,
      filename,
      category: 'renamed_executable',
      reason: 'Adobe Flash SWF payload detected and blocked.',
    };
  }

  // Shebang executable scripts (#!/bin/bash, #!/usr/bin/env python, etc.)
  if (bytes.length >= 4 && bytes[0] === 0x23 && bytes[1] === 0x21) {
    return {
      safe: false,
      filename,
      category: 'script_payload',
      reason:
        'Executable shell/interpreter shebang (#!) header detected inside the file payload.',
    };
  }

  // EICAR standard antivirus signature
  const inspectLen = Math.min(bytes.length, 4 * 1024 * 1024);
  const textHead = asciiFromBytes(bytes, 0, inspectLen);
  if (textHead.includes(EICAR_SIGNATURE)) {
    return {
      safe: false,
      filename,
      category: 'malware_signature',
      reason:
        'Antivirus scanner detected an EICAR malware test signature. Upload halted immediately.',
    };
  }

  // OLE Compound document macro markers (old .doc/.xls/.ppt or disguised .msi)
  if (hasMagic(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const normalized = textHead.replace(/\u0000/g, '');
    if (
      /VBAProject/i.test(normalized) ||
      /\_VBA\_PROJECT/i.test(normalized) ||
      /AutoOpen|AutoExec|Document\_Open|Workbook\_Open/i.test(normalized) ||
      /Windows Installer/i.test(normalized)
    ) {
      return {
        safe: false,
        filename,
        category: 'macro_office',
        reason:
          'Active VBA macros or Windows Installer structures were found inside this Office/OLE document.',
      };
    }
  }

  return null;
}

function inspectTextPayloadThreats(
  bytes: Uint8Array,
  filename: string,
  primaryExt: string,
  declaredType: string
): FileSecurityScanResult | null {
  const sample = asciiFromBytes(bytes, 0, Math.min(bytes.length, 2 * 1024 * 1024));
  const lower = sample.toLowerCase();

  const isSvg = primaryExt === 'svg' || declaredType.toLowerCase().includes('svg');
  if (isSvg) {
    if (
      /<script[\s>]/i.test(sample) ||
      /\bon[a-z]+\s*=/i.test(sample) ||
      /javascript\s*:/i.test(sample) ||
      /<foreignobject[\s>]/i.test(sample)
    ) {
      return {
        safe: false,
        filename,
        category: 'script_payload',
        reason:
          'SVG image contains active <script>, javascript: URI, or inline event handlers and is blocked.',
      };
    }
  }

  const isHtml = primaryExt === 'html' || primaryExt === 'htm' || declaredType.includes('text/html');
  if (isHtml) {
    if (/<script[\s>]/i.test(sample) || /javascript\s*:/i.test(sample)) {
      return {
        safe: false,
        filename,
        category: 'script_payload',
        reason: 'HTML file contains active <script> code and cannot be shared directly.',
      };
    }
  }

  const isPdf = primaryExt === 'pdf' || declaredType === 'application/pdf';
  if (isPdf) {
    if (!sample.startsWith('%PDF-')) {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason:
          'File extension is .pdf but magic bytes do not match a valid %PDF- document signature.',
      };
    }
    if (
      /\/JavaScript\b/i.test(sample) ||
      /\/JS\b/.test(sample) ||
      /\/Launch\b/i.test(sample) ||
      /\/OpenAction\b/i.test(sample) ||
      /\/AA\b/.test(sample)
    ) {
      return {
        safe: false,
        filename,
        category: 'script_payload',
        reason:
          'PDF contains active /JavaScript, /Launch, or /OpenAction triggers and has been blocked.',
      };
    }
  }

  // Detect disguised Windows PowerShell / VBS / WScript payloads in plain files
  if (
    lower.includes('powershell -enc') ||
    lower.includes('powershell.exe -') ||
    lower.includes('wscript.shell') ||
    lower.includes('invoke-expression') ||
    lower.includes('cmd.exe /c ')
  ) {
    return {
      safe: false,
      filename,
      category: 'script_payload',
      reason: 'Suspicious command-execution script instructions detected inside file content.',
    };
  }

  return null;
}

function checkImageMimeAndMagic(
  bytes: Uint8Array,
  filename: string,
  primaryExt: string,
  declaredType: string
): FileSecurityScanResult | null {
  if (bytes.length < 4) return null;

  if (primaryExt === 'png' || declaredType === 'image/png') {
    if (!hasMagic(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason: 'File claims to be a PNG image but lacks valid PNG magic bytes.',
      };
    }
  }

  if (primaryExt === 'jpg' || primaryExt === 'jpeg' || declaredType === 'image/jpeg') {
    if (!hasMagic(bytes, [0xff, 0xd8, 0xff])) {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason: 'File claims to be a JPEG image but lacks valid JPEG magic bytes.',
      };
    }
  }

  if (primaryExt === 'gif' || declaredType === 'image/gif') {
    const header = asciiFromBytes(bytes, 0, 6);
    if (header !== 'GIF87a' && header !== 'GIF89a') {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason: 'File claims to be a GIF image but lacks a valid GIF87a/GIF89a signature.',
      };
    }
  }

  if (primaryExt === 'webp' || declaredType === 'image/webp') {
    if (
      asciiFromBytes(bytes, 0, 4) !== 'RIFF' ||
      bytes.length < 12 ||
      asciiFromBytes(bytes, 8, 4) !== 'WEBP'
    ) {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason: 'File claims to be a WebP image but lacks a valid RIFF/WEBP signature.',
      };
    }
  }

  return null;
}

function inspectZipArchiveBytes(
  bytes: Uint8Array,
  filename: string,
  primaryExt: string,
  inflateRaw?: InflateRawFn
): FileSecurityScanResult | null {
  const isOoxml = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'].includes(primaryExt);

  // Locate EOCD record (signature 0x06054b50) from end of archive
  const minSearch = Math.max(0, bytes.length - 65558);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    return {
      safe: false,
      filename,
      category: 'corrupted_file',
      reason: 'Archive structure is corrupted or missing a valid ZIP Central Directory.',
    };
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const cdSize = readUint32LE(bytes, eocdOffset + 12);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);

  if (cdOffset + cdSize > bytes.length || totalEntries > 50000) {
    return {
      safe: false,
      filename,
      category: 'corrupted_file',
      reason: 'ZIP archive directory bounds are invalid or corrupted.',
    };
  }

  let cursor = cdOffset;
  let parsedCount = 0;

  while (cursor + 46 <= cdOffset + cdSize && parsedCount < totalEntries) {
    if (
      bytes[cursor] !== 0x50 ||
      bytes[cursor + 1] !== 0x4b ||
      bytes[cursor + 2] !== 0x01 ||
      bytes[cursor + 3] !== 0x02
    ) {
      return {
        safe: false,
        filename,
        category: 'corrupted_file',
        reason: 'ZIP archive Central Directory contains malformed entry headers.',
      };
    }

    const compressionMethod = readUint16LE(bytes, cursor + 10);
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const nameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);
    const localHeaderOffset = readUint32LE(bytes, cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > bytes.length) {
      return {
        safe: false,
        filename,
        category: 'corrupted_file',
        reason: 'ZIP entry filename extends past end of file.',
      };
    }

    const entryName = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(cursor + 46, nameEnd)
    );
    const cleanEntryName = entryName.replace(/\\/g, '/');

    if (cleanEntryName.includes('../') || cleanEntryName.startsWith('/')) {
      return {
        safe: false,
        filename,
        category: 'archive_threat',
        reason: `Archive entry "${cleanEntryName}" contains a dangerous path traversal sequence.`,
      };
    }

    // Check OOXML VBA macro payloads
    if (/vbaProject\.bin$/i.test(cleanEntryName) || /\.bin$/i.test(cleanEntryName) && isOoxml && /vba/i.test(cleanEntryName)) {
      return {
        safe: false,
        filename,
        category: 'macro_office',
        reason: `Macro payload (${cleanEntryName}) detected inside Office document.`,
      };
    }

    // Skip directory entries and standard internal OOXML/archive structural files
    const isStandardOoxmlStructure =
      /(^|\/)(_rels\/|docProps\/|word\/|xl\/|ppt\/|customXml\/|\[Content_Types\]\.xml|\.rels|\.xml$)/i.test(
        cleanEntryName
      );

    if (!cleanEntryName.endsWith('/') && !isStandardOoxmlStructure) {
      const extRes = validateFilenameExtension(cleanEntryName);
      if (!extRes.safe) {
        return {
          safe: false,
          filename,
          category: 'archive_threat',
          reason: `Prohibited file "${cleanEntryName}" found inside archive (${extRes.reason})`,
        };
      }
    }

    // Inspect entry data via Local File Header if available
    if (
      !cleanEntryName.endsWith('/') &&
      localHeaderOffset + 30 <= bytes.length &&
      bytes[localHeaderOffset] === 0x50 &&
      bytes[localHeaderOffset + 1] === 0x4b &&
      bytes[localHeaderOffset + 2] === 0x03 &&
      bytes[localHeaderOffset + 3] === 0x04
    ) {
        const lfhNameLen = readUint16LE(bytes, localHeaderOffset + 26);
        const lfhExtraLen = readUint16LE(bytes, localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
        const dataEnd = Math.min(bytes.length, dataStart + compressedSize);

        if (dataEnd >= dataStart && compressedSize <= 16 * 1024 * 1024) {
          const rawEntryBytes = bytes.subarray(dataStart, dataEnd);
          let payloadBytes: Uint8Array | null = null;
          if (compressionMethod === 0) {
            payloadBytes = rawEntryBytes;
          } else if (compressionMethod === 8 && inflateRaw) {
            try {
              payloadBytes = inflateRaw(rawEntryBytes);
            } catch {
              return {
                safe: false,
                filename,
                category: 'corrupted_file',
                reason: `Archive entry "${cleanEntryName}" could not be decompressed cleanly.`,
              };
            }
          }

          if (payloadBytes) {
            const binaryThreat = detectBinaryThreat(payloadBytes, cleanEntryName);
            if (binaryThreat) {
              return {
                safe: false,
                filename,
                category: 'archive_threat',
                reason: `Malicious payload detected inside archive entry "${cleanEntryName}": ${binaryThreat.reason}`,
              };
            }
            const { primaryExt: entryExt } = getAllExtensionParts(cleanEntryName);
            const textThreat = inspectTextPayloadThreats(
              payloadBytes,
              cleanEntryName,
              entryExt,
              ''
            );
            if (textThreat) {
              return {
                safe: false,
                filename,
                category: 'archive_threat',
                reason: `Unsafe script/content detected inside archive entry "${cleanEntryName}": ${textThreat.reason}`,
              };
            }
          }
        }
      }

    cursor = nameEnd + extraLen + commentLen;
    parsedCount++;
  }

  return null;
}

export function validateFilenameExtension(filename: string): FileSecurityScanResult {
  const cleanName = (filename || '').trim();
  if (!cleanName || cleanName.includes('\u0000')) {
    return {
      safe: false,
      filename: filename || 'unknown',
      category: 'corrupted_file',
      reason: 'Filename is empty or contains invalid null characters.',
    };
  }

  const { primaryExt, allExts } = getAllExtensionParts(cleanName);
  if (!primaryExt) {
    return {
      safe: false,
      filename: cleanName,
      category: 'prohibited_extension',
      reason: 'Files without a recognized extension are blocked for security.',
    };
  }

  for (const ext of allExts) {
    if (PROHIBITED_EXTENSIONS.has(ext)) {
      if (MACRO_OFFICE_EXTENSIONS.has(ext)) {
        return {
          safe: false,
          filename: cleanName,
          category: 'macro_office',
          reason: `Macro-enabled Office file (.${ext}) is not permitted for your security.`,
        };
      }
      if (SCRIPT_EXTENSIONS.has(ext)) {
        return {
          safe: false,
          filename: cleanName,
          category: 'script_payload',
          reason: `Script/code file (.${ext}) is not permitted. Transfer blocked.`,
        };
      }
      return {
        safe: false,
        filename: cleanName,
        category: 'prohibited_extension',
        reason: 'This file type is not permitted. For your security, this file cannot be uploaded or transferred.',
      };
    }
  }

  return { safe: true, filename: cleanName };
}

export function scanFileBytes(
  input: {
    name: string;
    size: number;
    type?: string;
    bytes: Uint8Array;
  },
  options?: {
    inflateRaw?: InflateRawFn;
    isPartialSample?: boolean;
  }
): FileSecurityScanResult {
  const filename = (input.name || '').trim() || 'unnamed_file';
  const declaredType = (input.type || '').trim().toLowerCase();

  // 1. Filename & double-extension check
  const extCheck = validateFilenameExtension(filename);
  if (!extCheck.safe) return extCheck;

  const { primaryExt } = getAllExtensionParts(filename);

  // 2. Reject declared dangerous MIME types regardless of extension
  const dangerousMimes = [
    'application/x-msdownload',
    'application/x-msdos-program',
    'application/x-executable',
    'application/x-dosexec',
    'application/x-sh',
    'application/x-shellscript',
    'application/javascript',
    'text/javascript',
    'application/vnd.ms-excel.sheet.macroenabled',
    'application/vnd.ms-word.document.macroenabled',
    'application/vnd.ms-powerpoint.presentation.macroenabled',
    'application/java-archive',
  ];
  if (declaredType && dangerousMimes.some((m) => declaredType.includes(m))) {
    return {
      safe: false,
      filename,
      category: 'prohibited_extension',
      reason: `Declared MIME type (${declaredType}) is prohibited for security.`,
    };
  }

  // 3. Reject empty 0-byte corrupted uploads for binary formats unless plain text/json
  if (input.size <= 0 || input.bytes.length === 0) {
    if (!['txt', 'csv', 'md', 'json'].includes(primaryExt)) {
      return {
        safe: false,
        filename,
        category: 'corrupted_file',
        reason: 'Empty or corrupted 0-byte binary file rejected.',
      };
    }
    return { safe: true, filename };
  }

  // 4. Magic byte & binary executable / EICAR signature inspection
  const binThreat = detectBinaryThreat(input.bytes, filename);
  if (binThreat) return binThreat;

  // 5. Image & PDF MIME vs magic bytes consistency
  const mimeMagicThreat = checkImageMimeAndMagic(input.bytes, filename, primaryExt, declaredType);
  if (mimeMagicThreat) return mimeMagicThreat;

  // 6. Active content in PDF, SVG, HTML, or embedded PowerShell/VBS
  const contentThreat = inspectTextPayloadThreats(
    input.bytes,
    filename,
    primaryExt,
    declaredType
  );
  if (contentThreat) return contentThreat;

  // 7. Deep ZIP & OOXML container scan
  const isZipBased =
    hasMagic(input.bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    primaryExt === 'zip' ||
    ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'].includes(primaryExt);

  if (isZipBased && !options?.isPartialSample) {
    if (!hasMagic(input.bytes, [0x50, 0x4b])) {
      return {
        safe: false,
        filename,
        category: 'magic_bytes_mismatch',
        reason: `File claims to be .${primaryExt} but lacks valid ZIP/OOXML container magic bytes.`,
      };
    }
    const zipThreat = inspectZipArchiveBytes(
      input.bytes,
      filename,
      primaryExt,
      options?.inflateRaw
    );
    if (zipThreat) return zipThreat;
  }

  return { safe: true, filename };
}

export async function scanBrowserFile(file: File): Promise<FileSecurityScanResult> {
  // Fast filename & extension check before reading bytes
  const extCheck = validateFilenameExtension(file.name);
  if (!extCheck.safe) return extCheck;

  const MAX_FULL_READ = 64 * 1024 * 1024; // 64 MB
  const isLargeFile = file.size > MAX_FULL_READ;
  const slice = isLargeFile ? file.slice(0, 4 * 1024 * 1024) : file;
  const buf = new Uint8Array(await slice.arrayBuffer());

  const finalRes = scanFileBytes(
    {
      name: file.name,
      size: file.size,
      type: file.type,
      bytes: buf,
    },
    { isPartialSample: isLargeFile }
  );
  return finalRes.safe
    ? finalRes
    : { ...finalRes, label: getRejectionSummaryLabel(finalRes.category) };
}

export async function scanBrowserFileSafe(file: File): Promise<FileSecurityScanResult> {
  try {
    const res = await scanBrowserFile(file);
    return res.safe
      ? res
      : { ...res, label: res.label || getRejectionSummaryLabel(res.category) };
  } catch {
    return {
      safe: false,
      filename: file.name || 'unnamed_file',
      category: 'corrupted_file',
      label: 'Corrupted file',
      reason: 'This file could not be read or appears corrupted.',
    };
  }
}
