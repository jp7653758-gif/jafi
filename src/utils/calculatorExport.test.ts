import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalculationsClipboardText,
  buildCalculationsCsv,
  escapeCsvCell,
} from './calculatorExport';
import type { CalculatorCacheState } from './calculatorStorage';

test('escapeCsvCell quotes strings with commas, quotes, or newlines', () => {
  assert.equal(escapeCsvCell('simple'), 'simple');
  assert.equal(escapeCsvCell('10, 20'), '"10, 20"');
  assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"');
});

test('buildCalculationsCsv outputs chronological entries and running total', () => {
  const cache: CalculatorCacheState = {
    version: 1,
    runningTotalGb: 35,
    lastExpression: '5 * 3',
    history: [
      {
        id: 'c2',
        expression: '5 * 3',
        result: 15,
        formattedResult: '15',
        savedAt: '2026-12-01T10:01:00.000Z',
      },
      {
        id: 'c1',
        expression: '12 + 8',
        result: 20,
        formattedResult: '20',
        savedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  };

  const csv = buildCalculationsCsv(cache);
  const lines = csv.split('\r\n');

  assert.equal(lines.length, 4);
  assert.equal(lines[0], 'Index,Expression,Added Value (GB),Saved At');
  assert.equal(lines[1], '1,12 + 8,20,2026-12-01T10:00:00.000Z');
  assert.equal(lines[2], '2,5 * 3,15,2026-12-01T10:01:00.000Z');
  assert.equal(lines[3], 'Total,Running Total (2 items),35,');
});

test('buildCalculationsClipboardText formats added calculations and total clearly', () => {
  const cache: CalculatorCacheState = {
    version: 1,
    runningTotalGb: 42.5,
    lastExpression: '22.5',
    history: [
      {
        id: 'c2',
        expression: '45 / 2',
        result: 22.5,
        formattedResult: '22.5',
        savedAt: '2026-12-01T10:01:00.000Z',
      },
      {
        id: 'c1',
        expression: '20',
        result: 20,
        formattedResult: '20',
        savedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
  };

  const text = buildCalculationsClipboardText(cache);
  assert.equal(
    text,
    [
      'GB Sum Calculations',
      '1. 20 = 20 GB',
      '2. 45 / 2 = 22.5 GB',
      'Running Total: 42.5 GB',
    ].join('\n')
  );
});

test('buildCalculationsCsv and clipboard handle empty history gracefully', () => {
  const empty: CalculatorCacheState = {
    version: 1,
    runningTotalGb: 0,
    lastExpression: '',
    history: [],
  };

  const csv = buildCalculationsCsv(empty);
  assert.equal(
    csv,
    'Index,Expression,Added Value (GB),Saved At\r\nTotal,Running Total (0 items),0,'
  );

  const text = buildCalculationsClipboardText(empty);
  assert.match(text, /No added calculations yet/);
  assert.match(text, /Running Total: 0 GB/);
});
