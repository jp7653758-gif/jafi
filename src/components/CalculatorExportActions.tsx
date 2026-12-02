import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { CalculatorCacheState } from '../utils/calculatorStorage';
import {
  copyCalculationsToClipboard,
  downloadCalculationsCsv,
} from '../utils/calculatorExport';

interface CalculatorExportActionsProps {
  cache: CalculatorCacheState;
  compact?: boolean;
}

export const CalculatorExportActions: React.FC<CalculatorExportActionsProps> = ({
  cache,
  compact = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const hasEntries = cache.history.length > 0 || cache.runningTotalGb !== 0;

  const handleCopy = async () => {
    if (!hasEntries) return;
    setCopyError(false);
    const ok = await copyCalculationsToClipboard(cache);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } else {
      setCopyError(true);
      setTimeout(() => setCopyError(false), 2200);
    }
  };

  const handleExportCsv = () => {
    if (!hasEntries) return;
    downloadCalculationsCsv(cache);
    setExported(true);
    setTimeout(() => setExported(false), 1800);
  };

  const btnBase = compact
    ? 'min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap'
    : 'min-h-[34px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap';

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={handleExportCsv}
        disabled={!hasEntries}
        title={
          hasEntries
            ? 'Export running total and added numbers as CSV'
            : 'Add at least one calculation to export'
        }
        aria-label="Export calculation total and added numbers as CSV"
        data-testid="calc-export-csv"
        className={`${btnBase} border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#EFF6FF] hover:border-[#1D4ED8]`}
      >
        {exported ? (
          <Check className="w-3.5 h-3.5 text-[#15803D]" />
        ) : (
          <Download className="w-3.5 h-3.5 text-[#1D4ED8]" />
        )}
        <span>{exported ? 'Exported CSV' : 'Export CSV'}</span>
      </button>

      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={!hasEntries}
        title={
          hasEntries
            ? 'Copy running total and added numbers to clipboard'
            : 'Add at least one calculation to copy'
        }
        aria-label="Copy calculation total and added numbers to clipboard"
        data-testid="calc-copy-clipboard"
        className={`${btnBase} border-[#CBD5E1] bg-white text-[#0B1220] hover:bg-[#EFF6FF] hover:border-[#1D4ED8]`}
      >
        {copied ? (
          <Check className="w-3.5 h-3.5 text-[#15803D]" />
        ) : (
          <Copy className="w-3.5 h-3.5 text-[#475569]" />
        )}
        <span>
          {copied ? 'Copied' : copyError ? 'Copy failed' : 'Copy'}
        </span>
      </button>
    </div>
  );
};
