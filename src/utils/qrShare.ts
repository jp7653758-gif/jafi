import QRCode from 'qrcode';
import { buildShareUrl } from './transferLogic';

export function resolveTransferShareUrl(
  transfer: { code: string; shareUrl?: string | null },
  origin?: string
): string {
  const existing = (transfer.shareUrl || '').trim();
  if (existing) {
    return existing;
  }
  const baseOrigin =
    origin || (typeof window !== 'undefined' ? window.location.origin : 'https://file.jalpi.com');
  return buildShareUrl(baseOrigin, transfer.code || '');
}

export function buildQrDownloadFilename(code: string): string {
  const safeCode = (code || 'transfer').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `transfer-${safeCode}-qr.png`;
}

export async function generateTransferQrDataUrl(
  shareUrl: string,
  width: number = 600
): Promise<string> {
  const cleanUrl = (shareUrl || '').trim();
  if (!cleanUrl) {
    throw new Error('Cannot generate a QR code for an empty transfer link.');
  }
  return QRCode.toDataURL(cleanUrl, {
    width,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: {
      dark: '#0B1220',
      light: '#FFFFFF',
    },
  });
}
