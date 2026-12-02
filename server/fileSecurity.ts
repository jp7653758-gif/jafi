import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  getRejectionSummaryLabel,
  scanFileBytes,
  validateFilenameExtension,
  type FileSecurityScanResult,
} from '../src/utils/fileSecurity.ts';

function scanWithClamAvIfInstalled(filePath: string, filename: string): FileSecurityScanResult | null {
  for (const bin of ['clamdscan', 'clamscan']) {
    try {
      execFileSync(bin, ['--no-summary', filePath], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
      });
      return null; // Clean exit code 0
    } catch (err: unknown) {
      const execErr = err as { status?: number; stdout?: Buffer | string; code?: string };
      // status === 1 means ClamAV found malware/virus
      if (execErr.status === 1) {
        const out = String(execErr.stdout || '').trim();
        return {
          safe: false,
          filename,
          category: 'malware_signature',
          label: 'Virus detected',
          reason: `Server antivirus (${bin}) flagged a threat${out ? `: ${out}` : '.'}`,
        };
      }
      // ENOENT means binary isn't installed; continue gracefully
    }
  }
  return null;
}

export function scanFileMetadataServer(meta: {
  name: string;
  size: number;
  type?: string;
}): FileSecurityScanResult {
  const extRes = validateFilenameExtension(meta.name);
  if (!extRes.safe) {
    return {
      ...extRes,
      label: extRes.label || getRejectionSummaryLabel(extRes.category),
    };
  }
  const declaredType = (meta.type || '').trim().toLowerCase();
  if (
    declaredType.includes('x-msdownload') ||
    declaredType.includes('x-dosexec') ||
    declaredType.includes('x-executable') ||
    declaredType.includes('x-sh') ||
    declaredType.includes('javascript')
  ) {
    return {
      safe: false,
      filename: meta.name,
      category: 'prohibited_extension',
      label: 'Unsupported format',
      reason: `Declared MIME type (${declaredType}) is prohibited for security.`,
    };
  }
  return { safe: true, filename: meta.name };
}

export function scanUploadedFileServer(params: {
  filename: string;
  declaredType?: string;
  buffer: Buffer;
  diskPath?: string;
}): FileSecurityScanResult {
  const scanRes = scanFileBytes(
    {
      name: params.filename,
      size: params.buffer.length,
      type: params.declaredType || '',
      bytes: new Uint8Array(
        params.buffer.buffer,
        params.buffer.byteOffset,
        params.buffer.byteLength
      ),
    },
    {
      inflateRaw: (compressed) => new Uint8Array(zlib.inflateRawSync(compressed)),
      isPartialSample: false,
    }
  );

  if (!scanRes.safe) {
    return {
      ...scanRes,
      label: scanRes.label || getRejectionSummaryLabel(scanRes.category),
    };
  }

  if (params.diskPath && fs.existsSync(params.diskPath)) {
    const avRes = scanWithClamAvIfInstalled(params.diskPath, params.filename);
    if (avRes && !avRes.safe) {
      return avRes;
    }
  }

  return { safe: true, filename: params.filename };
}

export function scanUploadedFileServerFromDisk(params: {
  filename: string;
  declaredType?: string;
  diskPath: string;
  fileSize: number;
}): FileSecurityScanResult {
  const MAX_FULL_SCAN_BYTES = 64 * 1024 * 1024;
  const PARTIAL_SAMPLE_BYTES = 4 * 1024 * 1024;

  const size = Math.max(0, Number(params.fileSize || 0));
  if (size <= MAX_FULL_SCAN_BYTES) {
    const buffer = fs.readFileSync(params.diskPath);
    return scanUploadedFileServer({
      filename: params.filename,
      declaredType: params.declaredType,
      buffer,
      diskPath: params.diskPath,
    });
  }

  // Stream only the leading header slice into memory for >64 MB files so large videos/archives never OOM
  const sampleLen = Math.min(size, PARTIAL_SAMPLE_BYTES);
  const sampleBuf = Buffer.allocUnsafe(sampleLen);
  const fd = fs.openSync(params.diskPath, 'r');
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, sampleBuf, 0, sampleLen, 0);
  } finally {
    fs.closeSync(fd);
  }

  const scanRes = scanFileBytes(
    {
      name: params.filename,
      size,
      type: params.declaredType || '',
      bytes: new Uint8Array(sampleBuf.buffer, sampleBuf.byteOffset, bytesRead),
    },
    { isPartialSample: true }
  );

  if (!scanRes.safe) {
    return {
      ...scanRes,
      label: scanRes.label || getRejectionSummaryLabel(scanRes.category),
    };
  }

  if (fs.existsSync(params.diskPath)) {
    const avRes = scanWithClamAvIfInstalled(params.diskPath, params.filename);
    if (avRes && !avRes.safe) {
      return avRes;
    }
  }

  return { safe: true, filename: params.filename };
}

