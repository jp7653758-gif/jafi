import React, { useMemo, useState } from 'react';
import { Calculator, Equal, Gift, HardDrive, Radio } from 'lucide-react';
import type { CurrencyCode, PlatformBillingConfig } from '../types/jalpi';
import {
  CURRENCY_RATES,
  calculateTransferQuote,
  evaluateArithmeticExpression,
} from '../utils/transferLogic';

import {
  readCalculatorCache,
  recordCalculationResult,
  resetCalculatorCache,
  setCachedLastExpression,
  type CalculatorCacheState,
} from '../utils/calculatorStorage';
import { CalculatorExportActions } from './CalculatorExportActions';

interface PricingSectionProps {
  currency: CurrencyCode;
  onChangeCurrency: (currency: CurrencyCode) => void;
  onStartSend: () => void;
  onOpenAccount: () => void;
  billingConfig?: PlatformBillingConfig | null;
}

export const PricingSection: React.FC<PricingSectionProps> = ({
  currency,
  onChangeCurrency,
  onStartSend,
  onOpenAccount,
  billingConfig,
}) => {
  const baseRate = CURRENCY_RATES[currency];
  const p2pPerGb =
    currency === 'INR'
      ? billingConfig?.p2pInrPerGb ?? baseRate.p2pPerGb
      : billingConfig?.p2pUsdPerGb ?? baseRate.p2pPerGb;
  const vaultPerGb =
    currency === 'INR'
      ? billingConfig?.vaultInrPerGb ?? baseRate.vaultPerGb
      : billingConfig?.vaultUsdPerGb ?? baseRate.vaultPerGb;
  const welcomeGb = billingConfig?.freeWelcomeGb ?? 1;

  const [calcCache, setCalcCache] = useState<CalculatorCacheState>(() => readCalculatorCache());
  const [sumExpression, setSumExpression] = useState(() => readCalculatorCache().lastExpression || '10 + 5 * 2 - 4 / 2');

  const evalResult = useMemo(
    () => evaluateArithmeticExpression(sumExpression),
    [sumExpression]
  );

  const positiveGb = evalResult.ok && evalResult.value > 0 ? evalResult.value : 1;

  const p2pQuote = useMemo(
    () =>
      calculateTransferQuote({
        totalBytes: 0,
        overrideGb: positiveGb,
        mode: 'p2p',
        currency,
        rateOverrides: { p2pPerGb, vaultPerGb },
      }),
    [positiveGb, currency, p2pPerGb, vaultPerGb]
  );

  const vaultQuote = useMemo(
    () =>
      calculateTransferQuote({
        totalBytes: 0,
        overrideGb: positiveGb,
        mode: 'server',
        currency,
        rateOverrides: { p2pPerGb, vaultPerGb },
      }),
    [positiveGb, currency, p2pPerGb, vaultPerGb]
  );

  const handleResolveInput = () => {
    if (evalResult.ok) {
      const updated = recordCalculationResult({
        expression: sumExpression,
        result: evalResult.value,
      });
      setCalcCache(updated);
      setSumExpression(evalResult.formatted);
    }
  };

  return (
    <section aria-labelledby="pricing-heading" className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2 max-w-xl">
          <h1 id="pricing-heading" className="text-2xl sm:text-3xl font-extrabold text-[#0B1220]">
            Pay only for the gigabytes you send
          </h1>
          <p className="text-sm text-[#475569]">
            Zero monthly seats or storage tiers. Every transfer rounds up to the nearest gigabyte,
            starting at 1 GB minimum.
          </p>
        </div>

        <div
          role="group"
          aria-label="Pricing currency"
          className="inline-flex items-center p-1 rounded-xl bg-white border border-[#E2E8F0] shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeCurrency('INR')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              currency === 'INR' ? 'bg-[#0B1220] text-white' : 'text-[#475569]'
            }`}
          >
            INR ₹ (Razorpay)
          </button>
          <button
            type="button"
            onClick={() => onChangeCurrency('USD')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
              currency === 'USD' ? 'bg-[#0B1220] text-white' : 'text-[#475569]'
            }`}
          >
            USD $ (Stripe)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <Radio className="w-4 h-4 text-[#1D4ED8]" />
              <span>Direct (P2P)</span>
            </div>
            <div className="font-mono text-3xl font-bold text-[#0B1220] tabular-nums">
              {baseRate.symbol}
              {p2pPerGb}
              <span className="text-sm font-normal text-[#64748B]"> / GB</span>
            </div>
            <p className="text-sm text-[#475569] leading-relaxed">
              Computer-to-computer encrypted stream when both sender and receiver are online. Zero
              server disk storage.
            </p>
            <ul className="space-y-2 pt-3 border-t border-[#E2E8F0] text-xs text-[#475569]">
              <li>Maximum size: 20 TB per transfer</li>
              <li>Security scan in both browsers</li>
              <li>Expires after 24 hours or upon delivery</li>
              <li>Original quality preserved (no compression)</li>
            </ul>
          </div>
          <button
            type="button"
            onClick={onStartSend}
            className="w-full min-h-[44px] rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] transition-colors"
          >
            Start Direct P2P transfer
          </button>
        </div>

        <div className="bg-white border-2 border-[#1D4ED8] rounded-2xl p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <HardDrive className="w-4 h-4 text-[#1D4ED8]" />
              <span>Server Upload</span>
            </div>
            <div className="font-mono text-3xl font-bold text-[#0B1220] tabular-nums">
              {baseRate.symbol}
              {vaultPerGb}
              <span className="text-sm font-normal text-[#64748B]"> / GB</span>
            </div>
            <p className="text-sm text-[#475569] leading-relaxed">
              Upload via scanned server vault so recipients can download anytime within 7 days.
            </p>
            <ul className="space-y-2 pt-3 border-t border-[#E2E8F0] text-xs text-[#475569]">
              <li>Maximum size: 50 GB · up to 2,000 files</li>
              <li>Dual browser + server antivirus &amp; archive scan</li>
              <li>Expires after 7 days · receiver-pays option</li>
              <li>Original quality preserved (no compression)</li>
            </ul>
          </div>
          <button
            type="button"
            onClick={onStartSend}
            className="w-full min-h-[44px] rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors"
          >
            Upload to server
          </button>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-sm font-bold text-[#0B1220]">
              <Gift className="w-4 h-4 text-[#15803D]" />
              <span>Monthly Billing &amp; Credits</span>
            </div>
            <div className="font-mono text-3xl font-bold text-[#0B1220] tabular-nums">
              10-Day
              <span className="text-sm font-normal text-[#64748B]"> grace</span>
            </div>
            <p className="text-sm text-[#475569] leading-relaxed">
              Consolidate team transfers into one monthly Razorpay (India) or Stripe (Global)
              invoice, plus +{welcomeGb} GB referral rewards.
            </p>
            <ul className="space-y-2 pt-3 border-t border-[#E2E8F0] text-xs text-[#475569]">
              <li>Monthly invoices with 10-day payment period</li>
              <li>Automatic pause if invoices stay unpaid past 10 days</li>
              <li>Minimum 1 GB per transfer, rounded up</li>
            </ul>
          </div>
          <button
            type="button"
            onClick={onOpenAccount}
            className="w-full min-h-[44px] rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0B1220] hover:bg-[#F8FAFC] transition-colors"
          >
            Manage billing &amp; credits
          </button>
        </div>
      </div>

      {/* Multi-Operation Arithmetic Sum Calculator */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-base font-bold text-[#0B1220]">
              <Calculator className="w-4 h-4 text-[#1D4ED8]" />
              <h2>Batch GB &amp; cost sum calculator</h2>
            </div>
            <p className="text-xs text-[#475569]">
              Supports multi-operation arithmetic (<span className="font-mono">+</span>,{' '}
              <span className="font-mono">-</span>, <span className="font-mono">*</span>,{' '}
              <span className="font-mono">/</span>, and parentheses) directly inside the input field.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {['+', '-', '*', '/', '(', ')'].map((op) => (
              <button
                key={op}
                type="button"
                onClick={() => setSumExpression((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${op} `)}
                className="min-h-[34px] min-w-[34px] px-2 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs font-semibold text-[#0B1220] hover:bg-[#EFF6FF] hover:border-[#1D4ED8]"
              >
                {op}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleResolveInput();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="flex-1">
            <label htmlFor="pricing-sum-expression" className="sr-only">
              Arithmetic GB expression
            </label>
            <input
              id="pricing-sum-expression"
              type="text"
              value={sumExpression}
              onChange={(e) => setSumExpression(e.target.value)}
              placeholder="e.g. 12 + 8 * 2 - 4 / 2"
              className="w-full h-12 px-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-sm text-[#0B1220] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
          </div>
          <button
            type="submit"
            disabled={!evalResult.ok}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B1220] text-white text-sm font-semibold hover:bg-[#1E293B] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <Equal className="w-4 h-4" />
            <span>Calculate in field</span>
          </button>
        </form>

        <div className="pt-2 border-t border-[#E2E8F0] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#64748B]">
                Recent sum calculations ({calcCache.history.length})
              </p>
              <span
                data-testid="pricing-running-total"
                className="font-mono text-xs font-bold text-[#0B1220] tabular-nums px-2 py-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]"
              >
                Running total: {calcCache.runningTotalGb} GB
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CalculatorExportActions cache={calcCache} />
              {calcCache.history.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const reset = resetCalculatorCache();
                    setCalcCache(reset);
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg border border-transparent text-xs font-medium text-[#475569] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors"
                >
                  Clear history
                </button>
              )}
            </div>
          </div>
          {calcCache.history.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {calcCache.history.slice(0, 8).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSumExpression(item.expression);
                    setCalcCache(setCachedLastExpression(item.expression));
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] font-mono text-xs text-[#0B1220] hover:bg-[#EFF6FF] hover:border-[#1D4ED8] transition-colors"
                  title={`Result: ${item.formattedResult} GB`}
                >
                  {item.expression} = {item.formattedResult} GB
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#64748B]">
              Click <span className="font-semibold text-[#0B1220]">Calculate in field</span> to add a result to your running total before exporting or copying.
            </p>
          )}
        </div>

        {evalResult.ok ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <p className="text-xs text-[#64748B]">Evaluated GB sum</p>
              <p
                data-testid="pricing-sum-result"
                className="font-mono text-xl font-bold text-[#0B1220] tabular-nums mt-1"
              >
                {evalResult.formatted} GB
              </p>
              <p className="text-[11px] text-[#64748B] font-mono mt-0.5 tabular-nums">
                {p2pQuote.billedGb} GB billable (min 1 GB)
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
              <p className="text-xs text-[#64748B]">Direct P2P total ({currency})</p>
              <p
                data-testid="pricing-p2p-total"
                className="font-mono text-xl font-bold text-[#0B1220] tabular-nums mt-1"
              >
                {p2pQuote.formattedFinal}
              </p>
              <p className="text-[11px] text-[#64748B] font-mono mt-0.5 tabular-nums">
                {p2pQuote.billedGb} × {baseRate.symbol}
                {p2pPerGb}
              </p>
            </div>
            <div className="p-4 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE]">
              <p className="text-xs text-[#1D4ED8] font-medium">7-Day Vault total ({currency})</p>
              <p
                data-testid="pricing-vault-total"
                className="font-mono text-xl font-bold text-[#0B1220] tabular-nums mt-1"
              >
                {vaultQuote.formattedFinal}
              </p>
              <p className="text-[11px] text-[#475569] font-mono mt-0.5 tabular-nums">
                {vaultQuote.billedGb} × {baseRate.symbol}
                {vaultPerGb}
              </p>
            </div>
          </div>
        ) : (
          <div
            role="status"
            className="p-3.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C]"
          >
            {evalResult.error}
          </div>
        )}
      </div>
    </section>
  );
};

