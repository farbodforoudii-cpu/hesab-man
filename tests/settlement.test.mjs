import test from 'node:test';
import assert from 'node:assert/strict';
import { settlement, gordanChanges, payable } from '../js/settlement.js';
import { importRows, bankId } from '../js/bank.js';

const bill = { seriesId: 'example', from: '2026-01-01', total: 9000, got: 2000 };
const tx = { id: 'sample', amount: 7000, ts: '2026-01-02', dir: 'in', type: 'income_work', status: 'ok' };
const plan = list => settlement(list, bill, () => true);

test('independent devices create the same final receipt ID and retries reuse a legacy receipt', () => {
  const a = plan([]), b = plan([]);
  assert.equal(a.action, 'create');
  assert.ok(a.id);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, settlement([], { ...bill, seriesId: 'other' }).id);
  assert.equal(plan([{ ...tx, life: bill.seriesId }]).tx.id, tx.id);
  assert.equal(plan([{ ...tx, life: bill.seriesId, amount: 1 }]).action, 'invalid');
});

test('ambiguous or pending deposits need review and existing allocations stay separate', () => {
  assert.equal(plan([{ ...tx, status: 'pending', type: null }]).action, 'review');
  assert.equal(plan([tx, { ...tx, id: 'other' }]).action, 'review');
  assert.equal(plan([tx]).action, 'link');
  assert.equal(plan([{ ...tx, part: 'another' }, { ...tx, coach: 'sale' }]).action, 'create');
});

test('no zero, overpaid, missing-price or invalid receipts', () => {
  for (const patch of [{ got: 9000 }, { got: 9999 }, { got: -1 }, { missing: 1 },
    { total: 0 }, { total: NaN }, { total: Infinity }]) assert.equal(payable({ ...bill, ...patch }), false);
});

test('bank keys deduplicate within one file, after linking and on replay', async () => {
  const row = { ...tx, key: 'synthetic-1', desc: '', ttype: '' };
  const batch = [row, row, { ...row, key: 'zero', amount: 0 }];
  const { created } = importRows(batch, [], {});
  assert.equal(created.length, 1);
  assert.equal(importRows(batch, created, {}).created.length, 0);
  const linked = importRows(batch, [{ ...tx }], {});
  assert.equal(linked.linked.length, 1);
  assert.equal(linked.created.length, 0);
  assert.equal(await bankId(row.key), await bankId(row.key));
  assert.notEqual(await bankId(row.key), await bankId('synthetic-2'));
});

test('Gordan changes aggregate, correct, retract and stop on replay', () => {
  const month = '1405-10', row = { ...tx, desc: 'گردان آزمایشی' };
  const changes = (list, previous) => gordanChanges(list, { [month]: previous }, () => month);
  assert.deepEqual(changes([row, { ...row, id: 'two', period: month }], 7000), [{ month, amount: 14000 }]);
  assert.deepEqual(changes([row], 14000), [{ month, amount: 7000 }]);
  assert.deepEqual(changes([], 7000), [{ month, amount: 0 }]);
  assert.deepEqual(changes([row], 7000), []);
});
