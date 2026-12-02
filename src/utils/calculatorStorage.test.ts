import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALCULATOR_CACHE_KEY,
  MAX_CALCULATOR_HISTORY,
  readCalculatorCache,
  recordCalculationResult,
  resetCalculatorCache,
  setCachedLastExpression,
  type StorageLike,
} from './calculatorStorage';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('calculatorStorage caches recent calculations and running total across reads', () => {
  const mem = createMemoryStorage();
  const initial = readCalculatorCache(mem);
  assert.equal(initial.runningTotalGb, 0);
  assert.equal(initial.history.length, 0);

  const after1 = recordCalculationResult(
    { expression: '12 + 8', result: 20, nowIso: '2026-11-26T01:00:00Z' },
    mem
  );
  assert.equal(after1.runningTotalGb, 20);
  assert.equal(after1.lastExpression, '12 + 8');
  assert.equal(after1.history.length, 1);

  const after2 = recordCalculationResult(
    { expression: '5 * 3', result: 15, nowIso: '2026-11-26T01:01:00Z' },
    mem
  );
  assert.equal(after2.runningTotalGb, 35);
  assert.equal(after2.history.length, 2);
  assert.equal(after2.history[0].expression, '5 * 3');

  setCachedLastExpression('40 / 2', mem);
  const reloaded = readCalculatorCache(mem);
  assert.equal(reloaded.runningTotalGb, 35);
  assert.equal(reloaded.lastExpression, '40 / 2');
  assert.equal(reloaded.history.length, 2);

  const cleared = resetCalculatorCache(mem);
  assert.equal(cleared.runningTotalGb, 0);
  assert.equal(readCalculatorCache(mem).history.length, 0);
});

test('calculatorStorage caps history length and recovers cleanly from corrupt JSON', () => {
  const mem = createMemoryStorage();
  mem.setItem(CALCULATOR_CACHE_KEY, '{not-valid-json');
  const recovered = readCalculatorCache(mem);
  assert.equal(recovered.runningTotalGb, 0);
  assert.equal(recovered.history.length, 0);

  for (let i = 0; i < MAX_CALCULATOR_HISTORY + 5; i++) {
    recordCalculationResult({ expression: `${i} + 1`, result: i + 1 }, mem);
  }
  const capped = readCalculatorCache(mem);
  assert.equal(capped.history.length, MAX_CALCULATOR_HISTORY);
});
