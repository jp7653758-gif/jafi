import { formatCachedNumber, type CalculatorCacheState } from './calculatorStorage';

export function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCalculationsCsv(cache: CalculatorCacheState): string {
  const chronological = [...cache.history].reverse();
  const lines: string[] = ['Index,Expression,Added Value (GB),Saved At'];

  chronological.forEach((entry, idx) => {
    const formattedVal = entry.formattedResult || formatCachedNumber(entry.result);
    lines.push(
      [
        escapeCsvCell(idx + 1),
        escapeCsvCell(entry.expression),
        escapeCsvCell(formattedVal),
        escapeCsvCell(entry.savedAt),
      ].join(',')
    );
  });

  lines.push(
    [
      escapeCsvCell('Total'),
      escapeCsvCell(`Running Total (${chronological.length} item${chronological.length === 1 ? '' : 's'})`),
      escapeCsvCell(formatCachedNumber(cache.runningTotalGb)),
      escapeCsvCell(''),
    ].join(',')
  );

  return lines.join('\r\n');
}

export function buildCalculationsClipboardText(cache: CalculatorCacheState): string {
  const chronological = [...cache.history].reverse();
  const totalFormatted = formatCachedNumber(cache.runningTotalGb);

  if (chronological.length === 0) {
    return `GB Sum Calculations\nNo added calculations yet.\nRunning Total: ${totalFormatted} GB`;
  }

  const itemLines = chronological.map((entry, idx) => {
    const val = entry.formattedResult || formatCachedNumber(entry.result);
    return `${idx + 1}. ${entry.expression} = ${val} GB`;
  });

  return ['GB Sum Calculations', ...itemLines, `Running Total: ${totalFormatted} GB`].join('\n');
}

export async function copyCalculationsToClipboard(cache: CalculatorCacheState): Promise<boolean> {
  const text = buildCalculationsClipboardText(cache);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      document.body.removeChild(textarea);
      return false;
    }
  }

  return false;
}

export function downloadCalculationsCsv(
  cache: CalculatorCacheState,
  filenamePrefix = 'gb-calculations'
): string {
  const csv = buildCalculationsCsv(cache);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `${filenamePrefix}-${dateStamp}.csv`;

  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return filename;
}
