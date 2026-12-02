export const CALCULATOR_CACHE_KEY = 'jalpi_gb_calculator_cache_v1';
export const MAX_CALCULATOR_HISTORY = 20;

export interface CalculatorHistoryEntry {
  id: string;
  expression: string;
  result: number;
  formattedResult: string;
  savedAt: string;
}

export interface CalculatorCacheState {
  version: 1;
  runningTotalGb: number;
  lastExpression: string;
  history: CalculatorHistoryEntry[];
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

const DEFAULT_CACHE_STATE: CalculatorCacheState = {
  version: 1,
  runningTotalGb: 0,
  lastExpression: '',
  history: [],
};

function resolveStorage(customStorage?: StorageLike | null): StorageLike | null {
  if (customStorage !== undefined) return customStorage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function sanitizeNumber(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1e6) / 1e6;
}

export function formatCachedNumber(value: number): string {
  const rounded = sanitizeNumber(value);
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(4)));
}

export function readCalculatorCache(customStorage?: StorageLike | null): CalculatorCacheState {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    return { ...DEFAULT_CACHE_STATE, history: [] };
  }

  try {
    const raw = storage.getItem(CALCULATOR_CACHE_KEY);
    if (!raw) {
      return { ...DEFAULT_CACHE_STATE, history: [] };
    }
    const parsed = JSON.parse(raw) as Partial<CalculatorCacheState> | null;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_CACHE_STATE, history: [] };
    }

    const history: CalculatorHistoryEntry[] = Array.isArray(parsed.history)
      ? parsed.history
          .filter(
            (item): item is CalculatorHistoryEntry =>
              Boolean(item) &&
              typeof item.id === 'string' &&
              typeof item.expression === 'string' &&
              Number.isFinite(Number(item.result))
          )
          .slice(0, MAX_CALCULATOR_HISTORY)
          .map((item) => {
            const cleanRes = sanitizeNumber(item.result);
            return {
              id: item.id,
              expression: item.expression.slice(0, 200),
              result: cleanRes,
              formattedResult:
                typeof item.formattedResult === 'string' && item.formattedResult.trim()
                  ? item.formattedResult
                  : formatCachedNumber(cleanRes),
              savedAt:
                typeof item.savedAt === 'string' && item.savedAt
                  ? item.savedAt
                  : new Date().toISOString(),
            };
          })
      : [];

    return {
      version: 1,
      runningTotalGb: sanitizeNumber(parsed.runningTotalGb),
      lastExpression: typeof parsed.lastExpression === 'string' ? parsed.lastExpression.slice(0, 200) : '',
      history,
    };
  } catch {
    return { ...DEFAULT_CACHE_STATE, history: [] };
  }
}

export function writeCalculatorCache(
  state: CalculatorCacheState,
  customStorage?: StorageLike | null
): CalculatorCacheState {
  const clean: CalculatorCacheState = {
    version: 1,
    runningTotalGb: sanitizeNumber(state.runningTotalGb),
    lastExpression: (state.lastExpression || '').slice(0, 200),
    history: (state.history || []).slice(0, MAX_CALCULATOR_HISTORY),
  };

  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.setItem(CALCULATOR_CACHE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore quota or private-browsing storage restrictions
    }
  }
  return clean;
}

export function recordCalculationResult(
  params: {
    expression: string;
    result: number;
    addToRunningTotal?: boolean;
    nowIso?: string;
  },
  customStorage?: StorageLike | null
): CalculatorCacheState {
  const current = readCalculatorCache(customStorage);
  const cleanResult = sanitizeNumber(params.result);
  const formattedResult = formatCachedNumber(cleanResult);
  const cleanExpr = (params.expression || formattedResult).trim().slice(0, 200);
  const addToTotal = params.addToRunningTotal !== false;

  const entry: CalculatorHistoryEntry = {
    id: `calc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    expression: cleanExpr,
    result: cleanResult,
    formattedResult,
    savedAt: params.nowIso || new Date().toISOString(),
  };

  const nextRunningTotal = addToTotal
    ? sanitizeNumber(current.runningTotalGb + cleanResult)
    : current.runningTotalGb;

  const nextHistory = [entry, ...current.history].slice(0, MAX_CALCULATOR_HISTORY);

  return writeCalculatorCache(
    {
      version: 1,
      runningTotalGb: nextRunningTotal,
      lastExpression: cleanExpr,
      history: nextHistory,
    },
    customStorage
  );
}

export function setCachedLastExpression(
  expression: string,
  customStorage?: StorageLike | null
): CalculatorCacheState {
  const current = readCalculatorCache(customStorage);
  return writeCalculatorCache(
    {
      ...current,
      lastExpression: (expression || '').slice(0, 200),
    },
    customStorage
  );
}

export function resetCalculatorCache(customStorage?: StorageLike | null): CalculatorCacheState {
  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.removeItem(CALCULATOR_CACHE_KEY);
    } catch {
      // Ignore private-browsing storage errors
    }
  }
  return { ...DEFAULT_CACHE_STATE, history: [] };
}
