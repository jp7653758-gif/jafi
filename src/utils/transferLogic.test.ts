import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GB_IN_BYTES,
  MAX_P2P_BYTES,
  MAX_SERVER_FILES,
  MAX_SERVER_UPLOAD_BYTES,
  aggregate30DayAnalytics,
  buildShareUrl,
  calculateBilledGb,
  calculateTransferQuote,
  computeUserOverviewStats,
  evaluateArithmeticExpression,
  filterAdminActivityLogs,
  formatAdminLogActionLabel,
  formatBytes,
  generateReferralCode,
  generateShortCode,
  getAdminPortalDashboardPath,
  getAdminPortalLoginPath,
  getDashboardPathForRole,
  getLoginPathForRole,
  isInvoicePastGracePeriod,
  resolveAppRoute,
  sanitizeAdminLogDraft,
  sanitizeHeadline,
  shouldPauseMonthlyBilling,
  validateBlueprintId,
  validateEmailFormat,
  validatePaymentMethodDraft,
  validateReferralCodeInput,
  validateStrongPassword,
  validateTransferLimits,
} from './transferLogic';

test('calculateBilledGb rounds up to minimum 1 GB and caps at 25000', () => {
  assert.equal(calculateBilledGb(0), 1);
  assert.equal(calculateBilledGb(1024), 1);
  assert.equal(calculateBilledGb(GB_IN_BYTES), 1);
  assert.equal(calculateBilledGb(GB_IN_BYTES + 1), 2);
  assert.equal(calculateBilledGb(1.4 * GB_IN_BYTES), 2);
  assert.equal(calculateBilledGb(30000 * GB_IN_BYTES), 25000);
});

test('calculateTransferQuote computes INR ₹1/₹2 and USD rates and applies referral credits', () => {
  const quoteInr = calculateTransferQuote({
    totalBytes: 1.5 * GB_IN_BYTES,
    mode: 'server',
    currency: 'INR',
    availableCreditGb: 1,
    applyCredit: true,
  });
  assert.equal(quoteInr.billedGb, 2);
  assert.equal(quoteInr.creditAppliedGb, 1);
  assert.equal(quoteInr.chargeableGb, 1);
  assert.equal(quoteInr.subtotalAmount, 4);
  assert.equal(quoteInr.finalAmount, 2);
  assert.equal(quoteInr.formattedFinal, '₹2');
  assert.equal(quoteInr.gateway, 'razorpay');

  const p2pInr = calculateTransferQuote({
    totalBytes: 3 * GB_IN_BYTES,
    mode: 'p2p',
    currency: 'INR',
  });
  assert.equal(p2pInr.billedGb, 3);
  assert.equal(p2pInr.finalAmount, 3);
  assert.equal(p2pInr.formattedFinal, '₹3');

  const quoteUsd = calculateTransferQuote({
    totalBytes: 2.2 * GB_IN_BYTES,
    mode: 'p2p',
    currency: 'USD',
    availableCreditGb: 5,
    applyCredit: true,
  });
  assert.equal(quoteUsd.billedGb, 3);
  assert.equal(quoteUsd.creditAppliedGb, 3);
  assert.equal(quoteUsd.chargeableGb, 0);
  assert.equal(quoteUsd.finalAmount, 0);
  assert.equal(quoteUsd.formattedFinal, '$0.00');
  assert.equal(quoteUsd.gateway, 'stripe');

  const quoteOverride = calculateTransferQuote({
    totalBytes: 0,
    mode: 'server',
    currency: 'INR',
    overrideGb: 18,
  });
  assert.equal(quoteOverride.billedGb, 18);
  assert.equal(quoteOverride.finalAmount, 36);
});

test('validateEmailFormat and validateStrongPassword validate registration inputs', () => {
  assert.equal(validateEmailFormat('User@Example.COM ').valid, true);
  assert.equal(validateEmailFormat('User@Example.COM ').normalized, 'user@example.com');
  assert.equal(validateEmailFormat('not-an-email').valid, false);
  assert.equal(validateEmailFormat('bad@domain').valid, false);

  assert.equal(validateStrongPassword('Abcd123!').valid, true);
  assert.equal(validateStrongPassword('short1!').valid, false);
  assert.equal(validateStrongPassword('nouppercase1!').valid, false);
  assert.equal(validateStrongPassword('NOLOWERCASE1!').valid, false);
  assert.equal(validateStrongPassword('NoNumbers!!').valid, false);
  assert.equal(validateStrongPassword('NoSymbol123').valid, false);
});

test('validateTransferLimits enforces P2P 20 TB and Server 50 GB / 2000 files limits', () => {
  assert.equal(validateTransferLimits({ mode: 'server', fileCount: 2000, totalBytes: MAX_SERVER_UPLOAD_BYTES }).valid, true);
  assert.equal(validateTransferLimits({ mode: 'server', fileCount: 2001, totalBytes: 1024 }).valid, false);
  assert.equal(validateTransferLimits({ mode: 'server', fileCount: 1, totalBytes: MAX_SERVER_UPLOAD_BYTES + 1 }).valid, false);

  assert.equal(validateTransferLimits({ mode: 'p2p', fileCount: 1, totalBytes: MAX_P2P_BYTES }).valid, true);
  assert.equal(validateTransferLimits({ mode: 'p2p', fileCount: 1, totalBytes: MAX_P2P_BYTES + 1 }).valid, false);
});

test('invoice overdue check and automatic monthly billing pause logic work accurately', () => {
  const now = new Date('2026-11-25T12:00:00Z').getTime();
  const openFresh = {
    id: 'inv_1',
    userId: 'usr_1',
    month: '2026-11',
    currency: 'INR' as const,
    gateway: 'razorpay' as const,
    transferCount: 2,
    totalGb: 4,
    amountDue: 8,
    status: 'open' as const,
    issuedAt: '2026-11-20T00:00:00Z',
    dueAt: '2026-11-30T00:00:00Z',
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
  };
  assert.equal(isInvoicePastGracePeriod(openFresh, now), false);
  assert.equal(shouldPauseMonthlyBilling([openFresh], now), false);

  const pastDue = {
    ...openFresh,
    id: 'inv_2',
    month: '2026-10',
    issuedAt: '2026-10-01T00:00:00Z',
    dueAt: '2026-11-10T00:00:00Z',
  };
  assert.equal(isInvoicePastGracePeriod(pastDue, now), true);
  assert.equal(shouldPauseMonthlyBilling([openFresh, pastDue], now), true);
  assert.equal(shouldPauseMonthlyBilling([{ ...pastDue, status: 'paid' }], now), false);
});

test('aggregate30DayAnalytics builds 30-day DAU and transfer series from real logs', () => {
  const nowMs = new Date('2026-11-25T12:00:00Z').getTime();
  const today = '2026-11-25';
  const yesterday = '2026-11-24';

  const result = aggregate30DayAnalytics({
    nowMs,
    activityLogs: [
      {
        id: 'a1',
        userId: 'u1',
        actorId: 'u1',
        actorRole: 'user',
        actorLabel: 'u1@test.com',
        actionType: 'user_login',
        targetRecordId: 'u1',
        details: 'Login',
        timestamp: `${today}T10:00:00Z`,
      },
      {
        id: 'a2',
        userId: 'u1',
        actorId: 'u1',
        actorRole: 'user',
        actorLabel: 'u1@test.com',
        actionType: 'file_uploaded',
        targetRecordId: 'T1',
        details: 'Upload',
        timestamp: `${today}T10:05:00Z`,
      },
      {
        id: 'a3',
        userId: 'u2',
        actorId: 'u2',
        actorRole: 'user',
        actorLabel: 'u2@test.com',
        actionType: 'user_login',
        targetRecordId: 'u2',
        details: 'Login',
        timestamp: `${yesterday}T08:00:00Z`,
      },
    ],
    transfers: [
      { createdAt: `${today}T10:05:00Z`, status: 'ready' },
      { createdAt: `${today}T11:05:00Z`, status: 'delivered' },
      { createdAt: `${today}T12:05:00Z`, status: 'deleted' },
    ],
    securityRejections: [],
  });

  assert.equal(result.dailyActiveUsers.length, 30);
  assert.equal(result.dailyTransfers.length, 30);
  assert.equal(result.dailyActiveUsers.find((d) => d.date === today)?.activeUsers, 1);
  assert.equal(result.dailyActiveUsers.find((d) => d.date === yesterday)?.activeUsers, 1);
  assert.equal(result.dailyTransfers.find((d) => d.date === today)?.transfers, 2);
});

test('evaluateArithmeticExpression supports +, -, *, / with precedence and parentheses', () => {
  const multi = evaluateArithmeticExpression('10 + 5 * 2 - 4 / 2');
  assert.equal(multi.ok, true);
  assert.equal(multi.value, 18);
  assert.equal(multi.isExpression, true);

  const parens = evaluateArithmeticExpression('=(10 + 5) * 2 / 3');
  assert.equal(parens.ok, true);
  assert.equal(parens.value, 10);

  const decimals = evaluateArithmeticExpression('1,200 / 4 + 12.5 * 2 - 5');
  assert.equal(decimals.ok, true);
  assert.equal(decimals.value, 320);

  const single = evaluateArithmeticExpression('42');
  assert.equal(single.ok, true);
  assert.equal(single.value, 42);
  assert.equal(single.isExpression, false);

  const divZero = evaluateArithmeticExpression('10 + 5 / 0');
  assert.equal(divZero.ok, false);

  const malformed = evaluateArithmeticExpression('10 + * 2');
  assert.equal(malformed.ok, false);
});

test('formatBytes formats human-readable byte sizes cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(1.5 * GB_IN_BYTES), '1.50 GB');
});

test('code and blueprint ID validators enforce schema regex and bounds', () => {
  const code = generateShortCode(8);
  assert.equal(code.length, 8);
  assert.equal(validateBlueprintId(code, 4, 32), true);

  const refCode = generateReferralCode('Arjun Studio');
  assert.equal(validateBlueprintId(refCode, 6, 32), true);

  assert.equal(validateBlueprintId('bad/id', 1, 32), false);
  assert.equal(validateBlueprintId('', 1, 32), false);
});

test('validateReferralCodeInput rejects invalid characters or short codes', () => {
  assert.equal(validateReferralCodeInput('').valid, true);
  assert.equal(validateReferralCodeInput('abc').valid, false);
  assert.equal(validateReferralCodeInput('bad code!').valid, false);
  const ok = validateReferralCodeInput(' jalpi8x2 ');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, 'JALPI8X2');
});

test('validatePaymentMethodDraft validates UPI handles and label lengths', () => {
  assert.equal(
    validatePaymentMethodDraft({ label: 'GPay', method: 'upi', detail: 'arjunokaxis' }).valid,
    false
  );
  assert.equal(
    validatePaymentMethodDraft({ label: 'GPay', method: 'upi', detail: 'arjun@okaxis' }).valid,
    true
  );
  assert.equal(
    validatePaymentMethodDraft({ label: '', method: 'card', detail: 'Visa 4242' }).valid,
    false
  );
});

test('sanitizeHeadline and buildShareUrl enforce length caps', () => {
  assert.equal(sanitizeHeadline([]), 'Untitled_Transfer');
  assert.equal(sanitizeHeadline([{ name: 'a.zip' }]), 'a.zip');
  assert.equal(sanitizeHeadline([{ name: 'a.zip' }, { name: 'b.zip' }]), 'a.zip + 1 more');
  assert.equal(
    buildShareUrl('https://file.jalpi.com/', 'JLP8X2K9'),
    'https://file.jalpi.com/?code=JLP8X2K9'
  );
});

test('resolveAppRoute and path builders strictly separate super-admin, admin, and user routes', () => {
  assert.deepEqual(resolveAppRoute({ pathname: '/', search: '', hash: '' }), {
    roleScope: 'public_home',
    view: 'home',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/super-admin/login', search: '', hash: '' }), {
    roleScope: 'super_admin',
    view: 'login',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/super-admin/dashboard', search: '', hash: '' }), {
    roleScope: 'super_admin',
    view: 'dashboard',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/admin/login', search: '', hash: '' }), {
    roleScope: 'admin',
    view: 'login',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/admin/dashboard', search: '', hash: '' }), {
    roleScope: 'admin',
    view: 'dashboard',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/user/login', search: '', hash: '' }), {
    roleScope: 'user',
    view: 'login',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/user/dashboard', search: '', hash: '' }), {
    roleScope: 'user',
    view: 'dashboard',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/user/history', search: '', hash: '' }), {
    roleScope: 'user',
    view: 'dashboard',
    userTab: 'history',
    code: '',
  });
  // Direct URL /user/activity must not grant access to My Activity — falls back to overview
  assert.deepEqual(resolveAppRoute({ pathname: '/user/activity', search: '', hash: '' }), {
    roleScope: 'user',
    view: 'dashboard',
    userTab: 'overview',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/user/settings', search: '', hash: '' }), {
    roleScope: 'user',
    view: 'dashboard',
    userTab: 'settings',
    code: '',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/', search: '?code=jlp8x2k9', hash: '' }), {
    roleScope: 'public_receive',
    view: 'receive',
    userTab: 'receive',
    code: 'JLP8X2K9',
  });

  assert.equal(getLoginPathForRole('super_admin'), '/super-admin/login');
  assert.equal(getLoginPathForRole('admin'), '/admin/login');
  assert.equal(getLoginPathForRole('admin', 'adm-ops-01'), '/admin/portal/adm-ops-01/login');
  assert.equal(getLoginPathForRole('user'), '/user/login');
  assert.equal(getDashboardPathForRole('super_admin'), '/super-admin/dashboard');
  assert.equal(getDashboardPathForRole('admin'), '/admin/dashboard');
  assert.equal(getDashboardPathForRole('admin', undefined, 'adm-ops-01'), '/admin/portal/adm-ops-01/dashboard');
  assert.equal(getAdminPortalLoginPath('adm-ops-01'), '/admin/portal/adm-ops-01/login');
  assert.equal(getAdminPortalDashboardPath('adm-ops-01'), '/admin/portal/adm-ops-01/dashboard');
  assert.equal(getDashboardPathForRole('user'), '/user/dashboard');
  assert.equal(getDashboardPathForRole('user', 'history'), '/user/history');
  assert.equal(getDashboardPathForRole('user', 'settings'), '/user/settings');
  assert.equal(getDashboardPathForRole('user', 'docs'), '/user/docs');
  assert.equal(getDashboardPathForRole('user', 'support'), '/user/support');

  assert.deepEqual(resolveAppRoute({ pathname: '/admin/portal/adm-ops-01/login', search: '', hash: '' }), {
    roleScope: 'admin',
    view: 'login',
    userTab: 'overview',
    code: '',
    adminSlug: 'adm-ops-01',
  });
  assert.deepEqual(resolveAppRoute({ pathname: '/admin/portal/adm-ops-01/dashboard', search: '', hash: '' }), {
    roleScope: 'admin',
    view: 'dashboard',
    userTab: 'overview',
    code: '',
    adminSlug: 'adm-ops-01',
  });
});

test('computeUserOverviewStats summarizes user transfers, delivered count, monthly volume, and mode breakdown', () => {
  const nowMs = new Date('2026-11-26T12:00:00Z').getTime();
  const stats = computeUserOverviewStats(
    [
      {
        totalBytes: 500 * 1024 * 1024,
        mode: 'server',
        status: 'delivered',
        createdAt: '2026-11-26T09:00:00Z',
      },
      {
        totalBytes: 250 * 1024 * 1024,
        mode: 'p2p',
        status: 'ready',
        createdAt: '2026-11-25T10:00:00Z',
      },
      {
        totalBytes: 1024 * 1024 * 1024,
        mode: 'server',
        status: 'deleted',
        createdAt: '2026-11-24T10:00:00Z',
      },
    ],
    nowMs
  );

  assert.equal(stats.transfersSent, 2);
  assert.equal(stats.deliveredCount, 1);
  assert.equal(stats.thisMonthCount, 2);
  assert.equal(stats.totalBytes, 750 * 1024 * 1024);
  assert.equal(stats.dailyDataSeries.length, 14);
  assert.deepEqual(stats.howYouSend, [
    { name: 'Server Vault', key: 'server', value: 1 },
    { name: 'Direct P2P', key: 'p2p', value: 1 },
  ]);
});

test('filterAdminActivityLogs filters by category and search query', () => {
  const sampleLogs = [
    {
      id: 'log_1',
      actorUid: 'u1',
      actorEmail: 'jp7653758@gmail.com',
      category: 'roles' as const,
      action: 'role_granted' as const,
      targetLabel: 'ops@jalpi.com (uid_ops)',
      details: 'Granted ops_admin role',
    },
    {
      id: 'log_2',
      actorUid: 'u1',
      actorEmail: 'jp7653758@gmail.com',
      category: 'credits' as const,
      action: 'user_credit_adjusted' as const,
      targetLabel: 'Arjun',
      details: '0 GB -> 25 GB',
    },
    {
      id: 'log_3',
      actorUid: 'u1',
      actorEmail: 'jp7653758@gmail.com',
      category: 'billing' as const,
      action: 'billing_rates_updated' as const,
      targetLabel: 'Platform Per-GB Rates',
      details: 'P2P ₹1/GB, Vault ₹2/GB',
    },
    {
      id: 'log_4',
      actorUid: 'u1',
      actorEmail: 'jp7653758@gmail.com',
      category: 'security' as const,
      action: 'file_security_rejection' as const,
      targetLabel: 'setup.exe',
      details: 'Blocked executable upload',
    },
  ];

  assert.equal(filterAdminActivityLogs(sampleLogs, 'all').length, 4);
  assert.equal(filterAdminActivityLogs(sampleLogs, 'roles').length, 1);
  assert.equal(filterAdminActivityLogs(sampleLogs, 'billing_credits').length, 2);
  assert.equal(filterAdminActivityLogs(sampleLogs, 'security').length, 1);
  assert.equal(filterAdminActivityLogs(sampleLogs, 'all', 'arjun').length, 1);
  assert.equal(filterAdminActivityLogs(sampleLogs, 'all', 'Role granted').length, 1);
  assert.equal(formatAdminLogActionLabel('user_credit_adjusted'), 'User credit adjusted');

  const sanitized = sanitizeAdminLogDraft({
    actorEmail: '  ',
    targetLabel: '   ',
    details: 'x'.repeat(500),
  });
  assert.equal(sanitized.actorEmail, 'admin@jalpi.local');
  assert.equal(sanitized.targetLabel, 'Admin Console');
  assert.equal(sanitized.details.length, 400);
});
