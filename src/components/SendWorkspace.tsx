import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Check,
  Copy,
  FileArchive,
  FolderPlus,
  HardDrive,
  Lock,
  Radio,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  CurrencyCode,
  DeliveryMode,
  PayerRole,
  PaymentMethodRecord,
  PaymentMethodType,
  PlatformBillingConfig,
  QueuedFileItem,
  ServerTransferMetadata,
  TransferHistoryRecord,
  UpiTransactionRecord,
  UserProfile,
} from '../types/jalpi';
import { ActivityLogger } from '../utils/activityLogger';
import { getRejectionSummaryLabel, scanBrowserFileSafe } from '../utils/fileSecurity';
import {
  readCalculatorCache,
  recordCalculationResult,
  resetCalculatorCache,
  setCachedLastExpression,
  type CalculatorCacheState,
} from '../utils/calculatorStorage';
import { CalculatorExportActions } from './CalculatorExportActions';
import { requestNotificationPermission, showBrowserNotification } from '../utils/browserNotifications';
import { uploadFileInChunks } from '../utils/chunkedUpload';
import {
  CURRENCY_RATES,
  buildShareUrl,
  calculateTransferQuote,
  evaluateArithmeticExpression,
  formatBytes,
  generateShortCode,
  getGatewayLabel,
  getPaymentMethodLabel,
  sanitizeDestination,
  sanitizeHeadline,
  validateTransferLimits,
} from '../utils/transferLogic';
import { startP2PSenderRoom, type P2PProgress } from '../lib/webrtcP2P';
import { PWAInstallButton } from './PWAInstallButton';
import { UpiQrModal } from './UpiQrModal';

interface SendWorkspaceProps {
  currency: CurrencyCode;
  onChangeCurrency: (currency: CurrencyCode) => void;
  userProfile: UserProfile | null;
  authToken?: string;
  paymentMethods: PaymentMethodRecord[];
  onTransferCreated: (record: TransferHistoryRecord) => Promise<void>;
  onOpenAccount: () => void;
  onOpenReceiveCode: (code: string) => void;
  onSecurityRejection?: () => void;
  onTransferSettled?: () => void;
  billingConfig?: PlatformBillingConfig | null;
}

export const SendWorkspace: React.FC<SendWorkspaceProps> = ({
  currency,
  onChangeCurrency,
  userProfile,
  authToken,
  paymentMethods,
  onTransferCreated,
  onOpenAccount,
  onOpenReceiveCode,
  onSecurityRejection,
  onTransferSettled,
  billingConfig,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const p2pCleanupRef = useRef<(() => void) | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<QueuedFileItem[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [mode, setMode] = useState<DeliveryMode>('server');
  const [payerRole, setPayerRole] = useState<PayerRole>('sender');
  const [destination, setDestination] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('upi');
  const [applyCredit, setApplyCredit] = useState(true);
  const [calcCache, setCalcCache] = useState<CalculatorCacheState>(() => readCalculatorCache());
  const [gbExpression, setGbExpression] = useState(() => readCalculatorCache().lastExpression);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeTransfer, setActiveTransfer] = useState<TransferHistoryRecord | null>(null);
  const [p2pProgress, setP2PProgress] = useState<P2PProgress | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [upiModalTxn, setUpiModalTxn] = useState<UpiTransactionRecord | null>(null);
  const [upiRazorpayConfigured, setUpiRazorpayConfigured] = useState(false);

  const baseRateConfig = CURRENCY_RATES[currency];
  const rateConfig = useMemo(
    () => ({
      ...baseRateConfig,
      p2pPerGb:
        currency === 'INR'
          ? billingConfig?.p2pInrPerGb ?? baseRateConfig.p2pPerGb
          : billingConfig?.p2pUsdPerGb ?? baseRateConfig.p2pPerGb,
      vaultPerGb:
        currency === 'INR'
          ? billingConfig?.vaultInrPerGb ?? baseRateConfig.vaultPerGb
          : billingConfig?.vaultUsdPerGb ?? baseRateConfig.vaultPerGb,
    }),
    [baseRateConfig, billingConfig, currency]
  );

  useEffect(() => {
    if (!rateConfig.allowedMethods.includes(paymentMethod)) {
      setPaymentMethod(rateConfig.allowedMethods[0]);
    }
  }, [currency, paymentMethod, rateConfig.allowedMethods]);

  useEffect(() => {
    const defaultForRegion = paymentMethods.find(
      (m) => m.isDefault && m.region === rateConfig.region
    );
    if (defaultForRegion) {
      setPaymentMethod(defaultForRegion.method);
    }
  }, [paymentMethods, rateConfig.region]);

  useEffect(() => {
    if (payerRole === 'monthly' && userProfile?.monthlyBillingPaused) {
      setPayerRole('sender');
    }
  }, [payerRole, userProfile?.monthlyBillingPaused]);

  useEffect(() => {
    requestNotificationPermission();
  }, []);

  useEffect(() => {
    return () => {
      if (p2pCleanupRef.current) {
        p2pCleanupRef.current();
      }
    };
  }, []);

  const validFiles = useMemo(
    () => queuedFiles.filter((item) => item.status !== 'rejected'),
    [queuedFiles]
  );

  const rejectedFiles = useMemo(
    () => queuedFiles.filter((item) => item.status === 'rejected'),
    [queuedFiles]
  );

  const totalBytes = useMemo(
    () => validFiles.reduce((acc, item) => acc + item.size, 0),
    [validFiles]
  );

  const gbEval = useMemo(
    () => (gbExpression.trim() ? evaluateArithmeticExpression(gbExpression) : null),
    [gbExpression]
  );

  const previewOverrideGb =
    validFiles.length === 0 && gbEval?.ok && gbEval.value > 0 ? gbEval.value : undefined;

  const quote = useMemo(
    () =>
      calculateTransferQuote({
        totalBytes,
        mode,
        currency,
        availableCreditGb: userProfile?.creditGb ?? 0,
        applyCredit: payerRole !== 'receiver' && applyCredit,
        overrideGb: previewOverrideGb,
        rateOverrides: {
          p2pPerGb: rateConfig.p2pPerGb,
          vaultPerGb: rateConfig.vaultPerGb,
        },
      }),
    [
      totalBytes,
      mode,
      currency,
      userProfile?.creditGb,
      payerRole,
      applyCredit,
      previewOverrideGb,
      rateConfig.p2pPerGb,
      rateConfig.vaultPerGb,
    ]
  );

  const limitCheck = useMemo(() => {
    if (validFiles.length === 0) return { valid: true };
    return validateTransferLimits({
      mode,
      fileCount: validFiles.length,
      totalBytes,
    });
  }, [mode, validFiles.length, totalBytes]);

  const addFilesToQueue = async (files: FileList | File[]) => {
    const incoming = Array.from(files);
    if (!incoming.length) return;
    setErrorMessage(null);
    setIsScanning(true);

    const scannedItems: QueuedFileItem[] = [];

    try {
      for (let idx = 0; idx < incoming.length; idx++) {
        const file = incoming[idx];
        const scan = await scanBrowserFileSafe(file);
        const itemId = `${file.name}-${file.size}-${Date.now()}-${idx}-${Math.random()
          .toString(36)
          .slice(2, 6)}`;

        let thumbnailUrl: string | undefined;
        if (file.type && file.type.startsWith('image/') && file.size <= 15 * 1024 * 1024) {
          try {
            thumbnailUrl = await new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = (e) => resolve(String(e.target?.result || ''));
              reader.onerror = () => resolve('');
              reader.readAsDataURL(file);
            });
          } catch {}
        }

        if (!scan.safe) {
          const category = scan.category || 'prohibited_extension';
          const rejectionLabel = scan.label || getRejectionSummaryLabel(category);
          const rejectionReason =
            scan.reason ||
            'This file type is not permitted. For your security, this file cannot be uploaded or transferred.';

          scannedItems.push({
            id: itemId,
            file,
            name: scan.filename || file.name,
            size: file.size,
            type: file.type || 'application/octet-stream',
            thumbnailUrl,
            status: 'rejected',
            rejectionCategory: category,
            rejectionLabel,
            rejectionReason,
          });

          void ActivityLogger.recordSecurityRejection(
            {
              userId: userProfile?.uid || 'guest',
              actorLabel: userProfile?.email || userProfile?.displayName || 'User',
              filename: scan.filename || file.name,
              fileSize: file.size,
              declaredType: file.type || 'application/octet-stream',
              mode,
              category,
              reason: rejectionReason,
            },
            { token: authToken }
          ).then(() => onSecurityRejection?.());
        } else {
          scannedItems.push({
            id: itemId,
            file,
            name: file.name,
            size: file.size,
            type: file.type || 'application/octet-stream',
            thumbnailUrl,
            status: 'valid',
          });
        }
      }

      if (scannedItems.length > 0) {
        setQueuedFiles((prev) => [...prev, ...scannedItems]);
      }
    } finally {
      setIsScanning(false);
    }
  };

  const attachSampleBundle = () => {
    const sampleContent = [
      'Share by Jalpi — Original Quality Delivery Bundle',
      `Created: ${new Date().toISOString()}`,
      'Verified uncompressed manifest and sample project payload.',
      '',
      '0'.repeat(16384),
    ].join('\n');
    const file = new File([sampleContent], 'Jalpi_Launch_Kit.txt', { type: 'text/plain' });
    void addFilesToQueue([file]);
  };

  const removeQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
  };

  const removeRejectedFiles = () => {
    setQueuedFiles((prev) => prev.filter((item) => item.status !== 'rejected'));
  };

  const handleStartTransfer = async () => {
    if (!validFiles.length) {
      setErrorMessage(
        rejectedFiles.length > 0
          ? 'All selected files failed validation. Remove the rejected files and add at least one valid file to continue.'
          : 'Add at least one safe file before starting a transfer.'
      );
      return;
    }

    const currentLimit = validateTransferLimits({
      mode,
      fileCount: validFiles.length,
      totalBytes,
    });
    if (!currentLimit.valid) {
      setErrorMessage(currentLimit.error || 'Transfer exceeds mode limits.');
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);
    setUploadProgress(0);

    if (p2pCleanupRef.current) {
      p2pCleanupRef.current();
      p2pCleanupRef.current = null;
    }

    const code = generateShortCode(8);
    const headline = sanitizeHeadline(validFiles);
    const cleanDestination = sanitizeDestination(
      destination,
      mode === 'p2p' ? 'Direct browser receiver' : 'Share link & QR'
    );
    const shareUrl = buildShareUrl(window.location.origin, code);

    try {
      const shouldUseUpiQr =
        payerRole === 'sender' &&
        quote.currency === 'INR' &&
        paymentMethod === 'upi' &&
        quote.finalAmount > 0;

      // 1. Register transfer session with safe files only
      const createRes = await fetch('/api/transfers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          code,
          headline,
          files: validFiles.map((f) => ({ name: f.name, size: f.size, type: f.type })),
          fileCount: validFiles.length,
          totalBytes,
          applyCredit: payerRole !== 'receiver' && applyCredit,
          mode,
          destination: cleanDestination,
          currency: quote.currency,
          paymentMethod,
          payerRole,
          deferUpiPayment: shouldUseUpiQr,
        }),
      });

      const createBody = (await createRes.json().catch(() => ({}))) as Partial<ServerTransferMetadata> & {
        error?: string;
        blocked?: boolean;
        filename?: string;
        label?: string;
        reason?: string;
        category?: string;
        rejectedFiles?: Array<{
          filename: string;
          category?: string;
          label?: string;
          reason?: string;
        }>;
      };

      if (createRes.status === 422 || createBody.blocked) {
        const serverRejectedList =
          createBody.rejectedFiles && createBody.rejectedFiles.length > 0
            ? createBody.rejectedFiles
            : [
                {
                  filename: createBody.filename || validFiles[0]?.name || 'Unknown file',
                  category: createBody.category,
                  label: createBody.label,
                  reason: createBody.reason || createBody.error || 'Blocked by server security scan.',
                },
              ];

        setQueuedFiles((prev) =>
          prev.map((q) => {
            const match = serverRejectedList.find((r) => r.filename === q.name);
            if (!match) return q;
            const cat = (match.category || 'prohibited_extension') as QueuedFileItem['rejectionCategory'];
            return {
              ...q,
              status: 'rejected',
              rejectionCategory: cat,
              rejectionLabel: match.label || getRejectionSummaryLabel(cat),
              rejectionReason: match.reason || 'Blocked by server security inspection.',
            };
          })
        );
        onSecurityRejection?.();
        throw new Error('Selected files failed server security inspection. Remove rejected files to continue.');
      }

      if (!createRes.ok) {
        throw new Error(createBody.error || 'Could not initialize transfer session.');
      }

      // 2. Execute Server Upload per file (rejecting only failed files without blocking remaining valid files) or open Direct P2P WebRTC room
      let uploadedFiles: QueuedFileItem[] = validFiles;
      const serverRejectedIds = new Set<string>();

      if (mode === 'server') {
        const metaRejectedNames = new Set(
          (createBody.rejectedFiles || []).map((r) => r.filename)
        );
        if (metaRejectedNames.size > 0) {
          setQueuedFiles((prev) =>
            prev.map((q) => {
              const match = createBody.rejectedFiles?.find((r) => r.filename === q.name);
              if (!match) return q;
              const cat = (match.category || 'prohibited_extension') as QueuedFileItem['rejectionCategory'];
              return {
                ...q,
                status: 'rejected',
                rejectionCategory: cat,
                rejectionLabel: match.label || getRejectionSummaryLabel(cat),
                rejectionReason: match.reason || 'Blocked by server security inspection.',
              };
            })
          );
          onSecurityRejection?.();
        }

        const filesToUpload = validFiles.filter((f) => !metaRejectedNames.has(f.name));
        const totalUploadBytes = Math.max(
          1,
          filesToUpload.reduce((acc, f) => acc + Math.max(0, f.size), 0)
        );
        let completedBytesBeforeCurrent = 0;

        const succeeded: QueuedFileItem[] = [];
        for (let i = 0; i < filesToUpload.length; i++) {
          const item = filesToUpload[i];
          const uploadOutcome = await uploadFileInChunks({
            transferCode: code,
            fileIndex: i,
            file: item.file,
            fileName: item.name,
            contentType: item.type,
            onBytesUploaded: (uploadedForFile) => {
              const overallPct = Math.min(
                100,
                Math.round(((completedBytesBeforeCurrent + uploadedForFile) / totalUploadBytes) * 100)
              );
              setUploadProgress(overallPct);
            },
          });

          completedBytesBeforeCurrent += Math.max(0, item.size);

          if (!uploadOutcome.ok && uploadOutcome.blocked) {
            const cat = (uploadOutcome.category || 'malware_signature') as QueuedFileItem['rejectionCategory'];
            const rejLabel = uploadOutcome.label || getRejectionSummaryLabel(cat);
            const rejReason =
              uploadOutcome.reason ||
              uploadOutcome.error ||
              'Malicious or prohibited payload detected by server antivirus.';

            serverRejectedIds.add(item.id);
            setQueuedFiles((prev) =>
              prev.map((q) =>
                q.id === item.id
                  ? {
                      ...q,
                      status: 'rejected',
                      rejectionCategory: cat,
                      rejectionLabel: rejLabel,
                      rejectionReason: rejReason,
                    }
                  : q
              )
            );
            onSecurityRejection?.();
            setUploadProgress(
              Math.min(100, Math.round((completedBytesBeforeCurrent / totalUploadBytes) * 100))
            );
            continue;
          }

          succeeded.push(item);
          setUploadProgress(
            Math.min(100, Math.round((completedBytesBeforeCurrent / totalUploadBytes) * 100))
          );
        }

        if (succeeded.length === 0) {
          throw new Error(
            'No valid files could be uploaded. Remove the rejected file(s) and add a safe file to continue.'
          );
        }
        uploadedFiles = succeeded;
      } else {
        const primaryFile = validFiles[0].file;
        p2pCleanupRef.current = startP2PSenderRoom(code, primaryFile, (progress) => {
          setP2PProgress(progress);
        });
      }

      const uploadedBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
      const uploadedIds = new Set(uploadedFiles.map((f) => f.id));

      const record: TransferHistoryRecord = {
        code: createBody.code || code,
        ownerUid: userProfile?.uid || 'guest',
        headline: sanitizeHeadline(uploadedFiles) || createBody.headline || headline,
        fileCount: uploadedFiles.length,
        totalBytes: uploadedBytes,
        billedGb: createBody.billedGb || quote.billedGb,
        creditAppliedGb: createBody.creditAppliedGb ?? quote.creditAppliedGb,
        mode,
        destination: createBody.destination || cleanDestination,
        currency: createBody.currency || quote.currency,
        priceAmount: createBody.priceAmount ?? quote.finalAmount,
        priceFormatted: createBody.priceFormatted || quote.formattedFinal,
        paymentGateway: createBody.paymentGateway || quote.gateway,
        paymentMethod: createBody.paymentMethod || paymentMethod,
        payerRole: createBody.payerRole || payerRole,
        paymentStatus: createBody.paymentStatus || 'paid',
        ...(createBody.invoiceId ? { invoiceId: createBody.invoiceId } : {}),
        status: mode === 'p2p' ? 'streaming' : 'ready',
        shareUrl,
        createdAt: createBody.createdAt || new Date().toISOString(),
        expiresAt: createBody.expiresAt,
      };

      await onTransferCreated(record);
      setActiveTransfer(record);
      showBrowserNotification('File Upload Complete!', {
        body: `Your transfer ${record.code} (${record.fileCount} file${record.fileCount === 1 ? '' : 's'}) is uploaded and ready.`,
      });
      setQueuedFiles((prev) =>
        prev.filter((item) => !uploadedIds.has(item.id) && !serverRejectedIds.has(item.id) && item.status === 'rejected')
      );
      setDestination('');

      if (record.paymentStatus === 'pending_upi' && record.priceAmount > 0) {
        await createUpiQrForTransfer(record.code);
      }

      if (typeof window !== 'undefined' && window.scrollY > 40) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Transfer could not be created.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const createUpiQrForTransfer = async (transferCode: string) => {
    const upiRes = await fetch('/api/payments/upi/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ purpose: 'transfer', targetId: transferCode }),
    });
    const upiBody = (await upiRes.json().catch(() => ({}))) as {
      error?: string;
      transaction?: UpiTransactionRecord;
      razorpayConfigured?: boolean;
    };
    if (!upiRes.ok || !upiBody.transaction) {
      throw new Error(upiBody.error || 'Could not generate dynamic UPI QR code.');
    }
    setUpiRazorpayConfigured(Boolean(upiBody.razorpayConfigured));
    setUpiModalTxn(upiBody.transaction);
  };

  const handleRecordCalcResult = () => {
    if (!gbEval?.ok) return;
    const nextCache = recordCalculationResult({
      expression: gbExpression,
      result: gbEval.value,
      addToRunningTotal: true,
    });
    setCalcCache(nextCache);
    setGbExpression(gbEval.formatted);
  };

  const handleResetCalcCache = () => {
    const empty = resetCalculatorCache();
    setCalcCache(empty);
    setGbExpression('');
  };

  const copyTransferCode = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <section aria-labelledby="send-hero-title" className="space-y-6">
      {/* Hero Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium tracking-wide text-[#475569]">
            Direct P2P (20 TB max · ₹1/GB) · Server Upload Vault (50 GB / 2,000 files · ₹2/GB)
          </p>
          <h1
            id="send-hero-title"
            className="text-2xl sm:text-3xl lg:text-[36px] font-extrabold tracking-tight text-[#0B1220] leading-[1.12] [text-wrap:balance]"
          >
            Send original-quality files with strict security scanning.
          </h1>
          <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
            Zero image or video compression. Pay per GB via Razorpay, Stripe, monthly invoice, or
            let the receiver pay before downloading.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <PWAInstallButton />
          <div
            role="group"
            aria-label="Billing currency"
            className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E2E8F0]"
          >
            <button
              type="button"
              onClick={() => onChangeCurrency('INR')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                currency === 'INR'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-[#475569] hover:text-[#0B1220]'
              }`}
            >
              India · INR ₹
            </button>
            <button
              type="button"
              onClick={() => onChangeCurrency('USD')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                currency === 'USD'
                  ? 'bg-[#0B1220] text-white'
                  : 'text-[#475569] hover:text-[#0B1220]'
              }`}
            >
              Global · USD $
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Column: File Queue & Delivery Controls */}
        <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-5">
            {/* Dropzone */}
            <div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  if (e.target.files) {
                    void addFilesToQueue(e.target.files);
                    e.target.value = '';
                  }
                }}
                className="sr-only"
              />
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files) {
                    void addFilesToQueue(e.dataTransfer.files);
                  }
                }}
                className={`rounded-xl border-2 border-dashed p-5 sm:p-6 text-center transition-colors ${
                  isDragging
                    ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                    : 'border-[#CBD5E1] bg-[#F8FAFC] hover:border-[#94A3B8]'
                }`}
              >
                <div className="mx-auto w-11 h-11 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-center text-[#1D4ED8] mb-3">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <p className="text-sm font-semibold text-[#0B1220]">
                  {isScanning
                    ? 'Checking each selected file separately…'
                    : 'Drop photos, RAW video, documents, or clean ZIP archives here'}
                </p>
                <p className="text-xs text-[#64748B] mt-1">
                  Server Upload: max 50 GB &amp; 2,000 files · Direct P2P: max 20 TB · Every file is
                  checked individually
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-4 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>{isScanning ? 'Scanning…' : 'Select files'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={attachSampleBundle}
                    className="min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] bg-white text-sm font-medium text-[#0B1220] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
                  >
                    Attach sample bundle
                  </button>
                </div>
              </div>
            </div>

            {/* Selected Files List (Per-File Validation Status & Rejection Errors Inline) */}
            {queuedFiles.length > 0 && (
              <div className="space-y-2.5" data-testid="selected-files-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#0B1220]">
                      {validFiles.length} {validFiles.length === 1 ? 'file' : 'files'} ready to upload
                    </span>
                    {rejectedFiles.length > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-[#FEE2E2] text-[#991B1B] font-semibold">
                        {rejectedFiles.length} rejected (excluded)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    {rejectedFiles.length > 0 && (
                      <button
                        type="button"
                        onClick={removeRejectedFiles}
                        className="text-xs font-semibold text-[#DC2626] hover:text-[#991B1B] underline underline-offset-2"
                      >
                        Remove rejected ({rejectedFiles.length})
                      </button>
                    )}
                    <span className="font-mono tabular-nums">{formatBytes(totalBytes)}</span>
                  </div>
                </div>

                {rejectedFiles.length > 0 && validFiles.length > 0 && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                    <span>
                      Only the rejected {rejectedFiles.length === 1 ? 'file is' : 'files are'} blocked.
                      Your {validFiles.length} safe {validFiles.length === 1 ? 'file can' : 'files can'} still
                      upload normally, or remove the rejected {rejectedFiles.length === 1 ? 'file' : 'files'} below.
                    </span>
                  </div>
                )}

                <ul className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl overflow-hidden max-h-80 overflow-y-auto">
                  {queuedFiles.map((item) => {
                    const isRejected = item.status === 'rejected';
                    return (
                      <li
                        key={item.id}
                        data-file-status={isRejected ? 'rejected' : 'valid'}
                        className={`flex items-start justify-between gap-3 px-4 py-3 ${
                          isRejected
                            ? 'bg-[#FEF2F2] border-l-4 border-l-[#DC2626]'
                            : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          {item.thumbnailUrl ? (
                            <img
                              src={item.thumbnailUrl}
                              alt={item.name}
                              className="w-10 h-10 object-cover rounded-lg border border-[#CBD5E1] shrink-0 mt-0.5"
                            />
                          ) : isRejected ? (
                            <ShieldAlert className="w-4 h-4 text-[#DC2626] shrink-0 mt-1" />
                          ) : (
                            <FileArchive className="w-4 h-4 text-[#15803D] shrink-0 mt-1" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-sm font-medium truncate max-w-[260px] sm:max-w-xs ${
                                  isRejected ? 'text-[#7F1D1D] line-through' : 'text-[#0B1220]'
                                }`}
                              >
                                {item.name}
                              </span>
                              {isRejected ? (
                                <span className="px-2 py-0.5 rounded-md bg-[#DC2626] text-white text-[11px] font-bold">
                                  {item.rejectionLabel || 'Rejected'}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-[#DCFCE7] text-[#166534] text-[11px] font-semibold">
                                  Safe
                                </span>
                              )}
                            </div>
                            {isRejected && item.rejectionReason && (
                              <p
                                role="alert"
                                className="text-xs font-medium text-[#991B1B] leading-snug"
                              >
                                {item.rejectionReason}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-xs text-[#64748B] tabular-nums">
                            {formatBytes(item.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeQueuedFile(item.id)}
                            aria-label={`Remove ${item.name}`}
                            className={
                              isRejected
                                ? 'min-h-[34px] px-2.5 rounded-lg border border-[#FCA5A5] bg-white text-xs font-semibold text-[#991B1B] hover:bg-[#FEE2E2] inline-flex items-center gap-1'
                                : 'min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEF2F2]'
                            }
                          >
                            {isRejected ? (
                              <>
                                <X className="w-3.5 h-3.5" />
                                <span>Remove</span>
                              </>
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Delivery Mode */}
            <div className="space-y-2.5 pt-2 border-t border-[#E2E8F0]">
              <span className="block text-xs font-semibold text-[#0B1220]">Transfer mode</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMode('server')}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    mode === 'server'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
                      <HardDrive className="w-4 h-4 text-[#1D4ED8]" />
                      <span>Server Upload</span>
                    </span>
                    <span className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                      {rateConfig.symbol}
                      {rateConfig.vaultPerGb}/GB
                    </span>
                  </div>
                  <p className="text-xs text-[#475569] mt-1.5 leading-relaxed">
                    Via server · Online not required · Stored 7 days · Scan: Server + browser · Max
                    50 GB / 2,000 files.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setMode('p2p')}
                  className={`text-left p-4 rounded-xl border transition-colors ${
                    mode === 'p2p'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                      : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
                      <Radio className="w-4 h-4 text-[#1D4ED8]" />
                      <span>Direct (P2P)</span>
                    </span>
                    <span className="font-mono text-xs font-semibold text-[#1D4ED8] tabular-nums">
                      {rateConfig.symbol}
                      {rateConfig.p2pPerGb}/GB
                    </span>
                  </div>
                  <p className="text-xs text-[#475569] mt-1.5 leading-relaxed">
                    Computer to computer · Both online · Never stored · Scan: Both browsers · Max 20
                    TB · Expires 24h or delivery.
                  </p>
                </button>
              </div>
              {!limitCheck.valid && (
                <p role="alert" className="text-xs font-semibold text-[#B91C1C]">
                  {limitCheck.error}
                </p>
              )}
            </div>

            {/* Destination & Who Pays */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#E2E8F0]">
              <div className="space-y-1.5">
                <label
                  htmlFor="destination-input"
                  className="block text-xs font-semibold text-[#0B1220]"
                >
                  Recipient or note (optional)
                </label>
                <input
                  id="destination-input"
                  type="text"
                  maxLength={180}
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="e.g. Studio Post Team · Mumbai"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] bg-white text-sm text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[#0B1220]">Billing option</span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0]">
                  <button
                    type="button"
                    onClick={() => setPayerRole('sender')}
                    className={`min-h-[36px] px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      payerRole === 'sender'
                        ? 'bg-white text-[#0B1220] shadow-xs'
                        : 'text-[#475569] hover:text-[#0B1220]'
                    }`}
                  >
                    Pay now
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayerRole('receiver')}
                    className={`min-h-[36px] px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      payerRole === 'receiver'
                        ? 'bg-white text-[#0B1220] shadow-xs'
                        : 'text-[#475569] hover:text-[#0B1220]'
                    }`}
                  >
                    Receiver pays
                  </button>
                  <button
                    type="button"
                    disabled={!userProfile || Boolean(userProfile.monthlyBillingPaused)}
                    onClick={() => setPayerRole('monthly')}
                    title={
                      userProfile?.monthlyBillingPaused
                        ? 'Monthly billing paused due to overdue invoice'
                        : 'Add to monthly invoice'
                    }
                    className={`min-h-[36px] px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-45 ${
                      payerRole === 'monthly'
                        ? 'bg-white text-[#0B1220] shadow-xs'
                        : 'text-[#475569] hover:text-[#0B1220]'
                    }`}
                  >
                    Monthly bill
                  </button>
                </div>
              </div>
            </div>

            {userProfile?.monthlyBillingPaused && (
              <div className="p-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] flex items-center gap-2 text-xs text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Monthly billing is paused (unpaid invoice past 10 days). Settle your invoice in
                  Account Settings to re-enable monthly billing.
                </span>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-1.5 text-[#15803D] font-medium">
              <Sparkles className="w-4 h-4" />
              <span>Original quality preserved (zero image/video compression)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#15803D]" />
              <span>Min 1 GB · Rounded up</span>
            </span>
          </div>
        </div>

        {/* Right Column: Live Quote, Checkout & Active Share Card */}
        <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between space-y-6">
          {!activeTransfer ? (
            <>
              <div className="space-y-5">
                <div className="flex items-center justify-between pb-4 border-b border-[#E2E8F0]">
                  <div>
                    <h2 className="text-lg font-bold text-[#0B1220]">Transfer summary</h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {getGatewayLabel(quote.gateway)} · {quote.currency} checkout
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-2xl font-bold text-[#0B1220] tabular-nums">
                      {quote.formattedFinal}
                    </div>
                    <div className="text-xs text-[#64748B] font-mono tabular-nums">
                      {quote.billedGb} GB billed
                    </div>
                  </div>
                </div>

                <dl className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <dt className="text-[#475569]">Payload size</dt>
                    <dd className="font-mono text-[#0B1220] tabular-nums">
                      {validFiles.length ? formatBytes(totalBytes) : '0 B'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[#475569]">Billable capacity</dt>
                    <dd className="font-mono text-[#0B1220] tabular-nums">
                      {quote.billedGb} GB × {rateConfig.symbol}
                      {quote.ratePerGb}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-[#475569]">Link retention</dt>
                    <dd className="font-mono text-xs text-[#0B1220]">
                      {mode === 'p2p' ? '24h or delivery' : '7 days in vault'}
                    </dd>
                  </div>
                  {quote.creditAppliedGb > 0 && (
                    <div className="flex items-center justify-between text-[#15803D]">
                      <dt>Referral credit applied</dt>
                      <dd className="font-mono font-semibold tabular-nums">
                        −{quote.creditAppliedGb} GB
                      </dd>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2.5 border-t border-[#E2E8F0] font-semibold">
                    <dt className="text-[#0B1220]">
                      {payerRole === 'receiver' && quote.finalAmount > 0
                        ? 'Due from receiver on download'
                        : payerRole === 'monthly'
                        ? 'Added to monthly invoice'
                        : 'Total due now'}
                    </dt>
                    <dd className="font-mono text-[#0B1220] tabular-nums">{quote.formattedFinal}</dd>
                  </div>
                </dl>

                {/* Multi-operation GB Sum Estimator with localStorage persistence */}
                <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="send-sum-expression"
                      className="text-xs font-semibold text-[#0B1220] inline-flex items-center gap-1.5"
                    >
                      <Calculator className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      <span>GB sum calculator (+ - * /)</span>
                    </label>
                    <span
                      data-testid="gb-running-total"
                      className="font-mono text-[11px] font-bold text-[#0B1220] tabular-nums"
                    >
                      Running total: {calcCache.runningTotalGb} GB
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="send-sum-expression"
                      type="text"
                      value={gbExpression}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGbExpression(val);
                        setCalcCache(setCachedLastExpression(val));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && gbEval?.ok) {
                          e.preventDefault();
                          handleRecordCalcResult();
                        }
                      }}
                      placeholder="e.g. 12 + 8 * 2 - 4 / 2"
                      className="flex-1 h-9 px-3 rounded-lg border border-[#CBD5E1] bg-white font-mono text-xs text-[#0B1220] placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                    <button
                      type="button"
                      disabled={!gbEval?.ok}
                      onClick={handleRecordCalcResult}
                      title="Evaluate & add to running total"
                      className="min-h-[36px] px-3 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#0B1220] hover:bg-[#EFF6FF] disabled:opacity-50"
                    >
                      =
                    </button>
                    <button
                      type="button"
                      onClick={handleResetCalcCache}
                      title="Clear cached calculator total & history"
                      aria-label="Reset calculator cache"
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#475569] hover:text-[#B91C1C] hover:bg-[#FEF2F2] inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>
                  {gbEval && !gbEval.ok && (
                    <p className="text-[11px] text-[#B91C1C]">{gbEval.error}</p>
                  )}
                  {gbEval?.ok && (
                    <p className="font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
                      Preview: = {gbEval.formatted} GB
                    </p>
                  )}
                  <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                        {calcCache.history.length > 0
                          ? `Added calculations (${calcCache.history.length})`
                          : 'Added calculations'}
                      </p>
                      <CalculatorExportActions cache={calcCache} compact />
                    </div>
                    {calcCache.history.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {calcCache.history.slice(0, 5).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setGbExpression(item.formattedResult);
                              setCalcCache(setCachedLastExpression(item.formattedResult));
                            }}
                            className="px-2 py-1 rounded-md border border-[#CBD5E1] bg-white font-mono text-[11px] text-[#0B1220] hover:bg-[#EFF6FF]"
                          >
                            {item.expression} = {item.formattedResult} GB
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[#64748B]">
                        Press <span className="font-mono font-semibold">=</span> to add a calculation to your running total before exporting.
                      </p>
                    )}
                  </div>
                </div>

                {/* Referral Credit Toggle */}
                {userProfile ? (
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0B1220]">
                        Wallet balance: <span className="font-mono tabular-nums">{userProfile.creditGb} GB</span>
                      </p>
                      <p className="text-xs text-[#64748B]">
                        {userProfile.creditGb > 0
                          ? 'Redeem free GB credits on this transfer'
                          : 'Invite a friend in Account & Wallet for +1 GB'}
                      </p>
                    </div>
                    {userProfile.creditGb > 0 && payerRole !== 'receiver' && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={applyCredit}
                        onClick={() => setApplyCredit((prev) => !prev)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          applyCredit
                            ? 'bg-[#15803D] text-white'
                            : 'bg-white border border-[#CBD5E1] text-[#475569]'
                        }`}
                      >
                        {applyCredit ? 'Applied' : 'Apply'}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3">
                    <p className="text-xs text-[#475569]">
                      Sign in to sync transfers, monthly invoices &amp; credits.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenAccount}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                    >
                      Account
                    </button>
                  </div>
                )}

                {/* Payment Method Selector */}
                <div className="space-y-2">
                  <span className="block text-xs font-semibold text-[#0B1220]">
                    {payerRole === 'receiver' && quote.finalAmount > 0
                      ? `Receiver gateway (${getGatewayLabel(quote.gateway)})`
                      : `Payment method (${getGatewayLabel(quote.gateway)})`}
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                    {rateConfig.allowedMethods.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                          paymentMethod === m
                            ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]'
                        }`}
                      >
                        {getPaymentMethodLabel(m)}
                      </button>
                    ))}
                  </div>
                </div>

                {errorMessage && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
                  >
                    {errorMessage}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-2">
                {isSubmitting && mode === 'server' && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs text-[#475569]">
                      <span>Scanning &amp; uploading original files…</span>
                      <span className="font-mono tabular-nums">{uploadProgress}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                      <div
                        className="h-full bg-[#1D4ED8] transition-all"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSubmitting || isScanning || !limitCheck.valid}
                  onClick={() => void handleStartTransfer()}
                  className="w-full min-h-[48px] px-5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <span>
                    {isSubmitting
                      ? 'Verifying & uploading…'
                      : mode === 'p2p'
                      ? 'Open Direct P2P room'
                      : payerRole === 'receiver' && quote.finalAmount > 0
                      ? 'Upload & send pay-on-download link'
                      : payerRole === 'monthly'
                      ? `Bill ${quote.formattedFinal} monthly & upload`
                      : `Pay ${quote.formattedFinal} & upload to server`}
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            </>
          ) : (
            /* Active Transfer Ready Card */
            <div className="space-y-5 flex flex-col justify-between h-full">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#15803D] inline-flex items-center gap-1.5">
                      <Check className="w-4 h-4" />
                      <span>
                        {activeTransfer.mode === 'p2p' ? 'Direct P2P room active' : 'Server upload ready'}
                      </span>
                    </p>
                    <h2 className="text-lg font-bold text-[#0B1220] truncate mt-1">
                      {activeTransfer.headline}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (p2pCleanupRef.current) {
                        p2pCleanupRef.current();
                        p2pCleanupRef.current = null;
                      }
                      setActiveTransfer(null);
                      setP2PProgress(null);
                    }}
                    className="min-h-[36px] px-3 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#475569] hover:text-[#0B1220] whitespace-nowrap shrink-0"
                  >
                    New transfer
                  </button>
                </div>

                {activeTransfer.mode === 'p2p' && p2pProgress && (
                  <div className="p-3.5 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] space-y-1.5">
                    <p className="text-xs font-semibold text-[#1D4ED8]">{p2pProgress.message}</p>
                    <p className="text-[11px] text-[#475569]">
                      Keep this tab open until your recipient finishes receiving via code{' '}
                      <span className="font-mono font-semibold">{activeTransfer.code}</span>.
                    </p>
                  </div>
                )}

                <div className="flex flex-col items-center py-4 bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl space-y-3">
                  <div className="p-2.5 bg-white rounded-xl border border-[#E2E8F0]">
                    <QRCodeSVG value={activeTransfer.shareUrl} size={132} level="M" />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-lg font-bold tracking-wider text-[#0B1220] tabular-nums">
                      {activeTransfer.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyTransferCode(activeTransfer.code)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#0B1220] hover:bg-[#F1F5F9] inline-flex items-center gap-1"
                    >
                      {copiedCode ? (
                        <Check className="w-3.5 h-3.5 text-[#15803D]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>

                <div className="text-xs text-[#475569] space-y-1">
                  <div className="flex justify-between">
                    <span>Transfer Status</span>
                    <span className="font-medium text-[#15803D] inline-flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      <span>Free &amp; Active</span>
                    </span>
                  </div>
                  {activeTransfer.expiresAt && (
                    <div className="flex justify-between">
                      <span>Expires</span>
                      <span className="font-mono text-[#0B1220]">
                        {new Date(activeTransfer.expiresAt).toLocaleString()}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Link</span>
                    <button
                      type="button"
                      onClick={() => void copyTransferCode(activeTransfer.shareUrl)}
                      className="font-mono text-[#1D4ED8] hover:underline truncate max-w-[220px]"
                    >
                      {activeTransfer.shareUrl}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenReceiveCode(activeTransfer.code)}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] transition-colors whitespace-nowrap"
              >
                Open receiver page for {activeTransfer.code}
              </button>
            </div>
          )}
        </div>
      </div>

      <UpiQrModal
        transaction={upiModalTxn}
        razorpayConfigured={upiRazorpayConfigured}
        onClose={() => setUpiModalTxn(null)}
        onPaid={() => {
          setActiveTransfer((prev) =>
            prev ? { ...prev, paymentStatus: 'paid' } : prev
          );
          onTransferSettled?.();
        }}
        onRegenerate={
          activeTransfer
            ? () => createUpiQrForTransfer(activeTransfer.code)
            : undefined
        }
      />
    </section>
  );
};
