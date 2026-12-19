// Final receipts have one identity per series. Instalments keep their own IDs.
export const positive = n => Number.isFinite(n) && n > 0;
export const receiptId = id => 'bill-receipt-' + id;
export const billRest = b => Math.max(0, b.total - (b.got ?? 0));
export function payable(b) {
  const got = b?.got ?? 0;
  return !!b?.seriesId && !b.missing && positive(b.total) &&
    Number.isFinite(got) && got >= 0 && positive(billRest(b));
}

export function candidates(txs, b) {
  const start = new Date(b.from + 'T00:00:00');
  return txs.filter(t => t.dir === 'in' && positive(t.amount) && t.status !== 'void' &&
    !t.life && !t.part && !t.coach && Math.abs(t.amount - billRest(b)) < 1000 &&
    (new Date(t.ts) >= start || t.period === b.period));
}

export function settlement(txs, b, matches) {
  if (!payable(b)) return { action: 'invalid' };
  const prior = txs.find(t => t.life === b.seriesId || t.id === receiptId(b.seriesId));
  if (prior) return prior.life === b.seriesId && prior.dir === 'in' && prior.amount === billRest(b)
    ? { action: 'link', tx: prior } : { action: 'invalid' };
  const options = candidates(txs, b);
  if (!options.length) return { action: 'create', id: receiptId(b.seriesId) };
  const [tx] = options;
  return options.length === 1 && tx.type === 'income_work' && tx.status === 'ok' && matches(tx, b)
    ? { action: 'link', tx } : { action: 'review' };
}

export function gordanChanges(txs, sent, monthFor) {
  const totals = new Map();
  for (const t of txs) {
    if (t.dir !== 'in' || t.type !== 'income_work' || t.status !== 'ok' ||
        !positive(t.amount) || !/گردان/.test(t.desc || '')) continue;
    const m = t.period || monthFor(t.ts);
    totals.set(m, (totals.get(m) || 0) + t.amount);
  }
  return [...new Set([...totals.keys(), ...Object.keys(sent)])].sort()
    .filter(m => m >= '1405-08' && (sent[m] || 0) !== (totals.get(m) || 0))
    .map(m => ({ month: m, amount: totals.get(m) || 0 }));
}
