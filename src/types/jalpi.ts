export type DeliveryMode = 'p2p' | 'server';
export type CurrencyCode = 'INR' | 'USD';
export type BillingRegion = 'IN' | 'GLOBAL';
export type PaymentGateway = 'razorpay' | 'stripe';
export type PaymentMethodType = 'upi' | 'card' | 'netbanking' | 'wallet';
export type PayerRole = 'sender' | 'receiver' | 'monthly';
export type PaymentStatus = 'paid' | 'pending_receiver' | 'monthly_billed' | 'pending_upi';
export type TransferStatus = 'ready' | 'uploading' | 'streaming' | 'delivered' | 'deleted';

export type RoleType = 'super_admin' | 'admin' | 'user';
export type AccountStatus = 'active' | 'disabled';

export interface AdminPermissions {
  viewUsers: boolean;
  manageUsers: boolean;
  manageBilling: boolean;
  managePayouts: boolean;
  manageVault: boolean;
  viewLogs: boolean;
}

export interface AuthAccount {
  uid: string;
  username: string;
  email?: string;
  displayName: string;
  role: RoleType;
  status: AccountStatus;
  monthlyBillingPaused?: boolean;
  twoFactorEnabled?: boolean;
  permissions?: AdminPermissions;
  adminUniqueId?: string;
  adminSlug?: string;
  adminLoginUrl?: string;
  createdByUid?: string;
  creditGb: number;
  preferredCurrency: CurrencyCode;
  referralCode: string;
  createdAt: string;
  updatedAt: string;
  transferCount?: number;
  totalTransferBytes?: number;
  passwordHistory?: Array<{
    id: string;
    changedAt: string;
    changedByLabel: string;
    status: 'Updated' | 'Reset by Admin' | 'Registered';
  }>;
}

export interface RoleSession {
  token: string;
  expiresAt: string;
  user: AuthAccount;
}

export interface UserProfile {
  uid: string;
  username?: string;
  email?: string;
  displayName: string;
  preferredCurrency: CurrencyCode;
  referralCode: string;
  creditGb: number;
  status?: AccountStatus;
  monthlyBillingPaused?: boolean;
  twoFactorEnabled?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralRecord {
  referredUid: string;
  referredLabel: string;
  referrerUid: string;
  referralCode: string;
  creditGb: number;
  referrerClaimed: boolean;
  referredClaimed: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentMethodRecord {
  id: string;
  ownerUid: string;
  label: string;
  region: BillingRegion;
  gateway: PaymentGateway;
  method: PaymentMethodType;
  detail: string;
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TransferHistoryRecord {
  code: string;
  ownerUid: string;
  headline: string;
  fileCount: number;
  totalBytes: number;
  billedGb: number;
  creditAppliedGb?: number;
  mode: DeliveryMode;
  destination: string;
  currency: CurrencyCode;
  priceAmount: number;
  priceFormatted: string;
  paymentGateway: PaymentGateway;
  paymentMethod: PaymentMethodType;
  payerRole: PayerRole;
  paymentStatus: PaymentStatus;
  invoiceId?: string;
  status: TransferStatus;
  shareUrl: string;
  expiresAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QueuedFileItem {
  id: string;
  file: File;
  name: string;
  size: number;
  type: string;
  thumbnailUrl?: string;
  status?: 'valid' | 'rejected';
  rejectionCategory?: SecurityRejectionCategory;
  rejectionLabel?: string;
  rejectionReason?: string;
}

export interface ServerTransferMetadata {
  code: string;
  headline: string;
  files: Array<{
    index: number;
    name: string;
    size: number;
    type: string;
  }>;
  fileCount: number;
  totalBytes: number;
  billedGb: number;
  creditAppliedGb: number;
  mode: DeliveryMode;
  destination: string;
  currency: CurrencyCode;
  priceAmount: number;
  priceFormatted: string;
  paymentGateway: PaymentGateway;
  paymentMethod: PaymentMethodType;
  payerRole: PayerRole;
  paymentStatus: PaymentStatus;
  invoiceId?: string;
  status: TransferStatus;
  createdAt: string;
  expiresAt: string;
}

export type InrCollectionMode = 'upi_vpa' | 'bank_account' | 'razorpay_merchant';
export type UsdCollectionMode = 'stripe_express' | 'bank_wire';
export type PayoutSchedule = 'instant' | 'daily_t1' | 'weekly';

export interface AdminPayoutConfig {
  id: 'payoutConfig';
  inrCollectionMode: InrCollectionMode;
  inrAccountLabel: string;
  inrUpiOrAccount: string;
  inrIfsc?: string;
  beneficiaryName: string;
  usdCollectionMode: UsdCollectionMode;
  usdDestination: string;
  payoutSchedule: PayoutSchedule;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformBillingConfig {
  id: 'billing';
  p2pInrPerGb: number;
  vaultInrPerGb: number;
  p2pUsdPerGb: number;
  vaultUsdPerGb: number;
  freeWelcomeGb: number;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminVaultOverview {
  ok: boolean;
  ownerEmail: string;
  summary: {
    totalTransfers: number;
    activeTransfers: number;
    totalBytes: number;
    totalGb: number;
    paidInr: number;
    paidUsd: number;
    pendingInr: number;
    pendingUsd: number;
  };
  transfers: ServerTransferMetadata[];
}

export type AdminActivityCategory = 'roles' | 'billing' | 'credits' | 'payouts' | 'vault' | 'security';

export type AdminActivityAction =
  | 'role_granted'
  | 'role_updated'
  | 'role_revoked'
  | 'admin_password_updated'
  | 'billing_rates_updated'
  | 'user_credit_adjusted'
  | 'payout_config_updated'
  | 'vault_marked_paid'
  | 'vault_marked_delivered'
  | 'vault_deleted'
  | 'file_security_rejection';

export interface AdminActivityLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole?: RoleType;
  category: AdminActivityCategory;
  action: AdminActivityAction;
  targetLabel: string;
  details: string;
  createdAt?: unknown;
}

export type ActivityActionType =
  | 'user_login'
  | 'user_registered'
  | 'user_created'
  | 'user_deleted'
  | 'user_details_updated'
  | 'user_email_updated'
  | 'account_status_changed'
  | 'password_reset'
  | 'role_changed'
  | 'billing_updated'
  | 'invoice_paid'
  | 'billing_paused'
  | 'file_uploaded'
  | 'file_downloaded'
  | 'transfer_deleted'
  | 'file_security_rejection'
  | 'payout_updated'
  | 'vault_updated';

export interface ActivityLogRecord {
  id: string;
  userId: string;
  actorId: string;
  actorRole: RoleType | 'system';
  actorLabel: string;
  actionType: ActivityActionType;
  targetRecordId: string;
  previousValue?: string;
  updatedValue?: string;
  details: string;
  timestamp: string;
}

export type SecurityRejectionCategory =
  | 'prohibited_extension'
  | 'magic_bytes_mismatch'
  | 'renamed_executable'
  | 'macro_office'
  | 'script_payload'
  | 'archive_threat'
  | 'malware_signature'
  | 'corrupted_file';

export interface SecurityRejectionRecord {
  id: string;
  userId: string;
  actorLabel: string;
  filename: string;
  fileSize: number;
  declaredType: string;
  mode: DeliveryMode;
  category: SecurityRejectionCategory;
  reason: string;
  createdAt: string;
}

export type MonthlyInvoiceStatus = 'open' | 'paid' | 'overdue' | 'paused';

export interface MonthlyInvoiceRecord {
  id: string;
  userId: string;
  userEmail?: string;
  userDisplayName?: string;
  month: string; // YYYY-MM
  currency: CurrencyCode;
  gateway: PaymentGateway;
  paymentMethod?: PaymentMethodType;
  transferCount: number;
  totalGb: number;
  amountDue: number;
  status: MonthlyInvoiceStatus;
  issuedAt: string;
  dueAt: string;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminAnalyticsResponse {
  ok: boolean;
  kpis: {
    totalUsers: number;
    totalAdmins: number;
    totalTransfers: number;
    successfulTransfers: number;
    rejectedFiles: number;
    totalRevenueInr: number;
    totalRevenueUsd: number;
  };
  dailyActiveUsers: Array<{
    date: string;
    label: string;
    activeUsers: number;
  }>;
  dailyTransfers: Array<{
    date: string;
    label: string;
    transfers: number;
  }>;
}

export interface SuperAdminAuthStatus {
  configured: boolean;
  needsBootstrap: boolean;
  envConfigured: boolean;
}

export type AdminAuditActionType =
  | 'admin_login'
  | 'logout'
  | 'dashboard_access'
  | 'user_creation'
  | 'user_deletion'
  | 'user_detail_editing'
  | 'username_email_change'
  | 'password_reset'
  | 'file_upload_transfer'
  | 'file_deletion'
  | 'billing_payment_update'
  | 'account_activation'
  | 'permission_role_change';

export interface AdminAuditLogRecord {
  id: string;
  adminUid: string;
  adminName: string;
  adminUniqueId: string;
  createdBySuperAdminUid: string;
  activity: AdminAuditActionType;
  date: string;
  time: string;
  status: 'Success' | 'Failed';
  details: string;
  createdAt: string;
}

export type WorkspaceErrorType =
  | 'login_failure'
  | 'upload_error'
  | 'download_error'
  | 'security_rejection'
  | 'payment_failure'
  | 'database_error'
  | 'user_operation_error'
  | 'permission_error'
  | 'server_error';

export interface WorkspaceErrorRecord {
  id: string;
  errorType: WorkspaceErrorType;
  affectedUser: string;
  userId?: string;
  adminUid?: string;
  description: string;
  details: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface AdminReportSummary {
  ok: boolean;
  generatedAt: string;
  users: {
    total: number;
    active: number;
    inactive: number;
  };
  transfers: {
    totalSentAndReceived: number;
    successful: number;
    failedOrBlocked: number;
    p2pCount: number;
    serverCount: number;
  };
  storage: {
    totalActiveBytes: number;
    totalBillableGb: number;
  };
  revenue: {
    paidInr: number;
    paidUsd: number;
    pendingInr: number;
    pendingUsd: number;
    paidInvoicesCount: number;
    openInvoicesCount: number;
  };
  periods: {
    daily: { logins: number; transfers: number; errors: number; rejections: number };
    weekly: { logins: number; transfers: number; errors: number; rejections: number };
    monthly: { logins: number; transfers: number; errors: number; rejections: number };
  };
  userActivitySummary: Array<{
    uid: string;
    email: string;
    displayName: string;
    status: AccountStatus;
    transferCount: number;
    totalBytes: number;
    creditGb: number;
    monthlyBillingPaused: boolean;
  }>;
  billingReport: MonthlyInvoiceRecord[];
}

export type UpiTransactionPurpose = 'transfer' | 'invoice' | 'receive_unlock';
export type UpiTransactionStatus = 'pending' | 'successful' | 'failed' | 'expired';

export interface UpiTransactionRecord {
  txnRef: string;
  orderId: string;
  ownerUid: string;
  payeeUpiId: string;
  payeeName: string;
  amountInr: number;
  currency: 'INR';
  purpose: UpiTransactionPurpose;
  targetId: string;
  upiUri: string;
  status: UpiTransactionStatus;
  settledApplied?: boolean;
  gatewayPaymentId?: string;
  gatewaySignatureVerified?: boolean;
  failureReason?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  verifiedAt?: string;
}

export interface TrustedDeviceRecord {
  deviceId: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

