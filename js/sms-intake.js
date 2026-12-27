// Pure Blu SMS intake. Bank evidence and user classification are separate.
import { fromJalali, monthLength } from './jalali.js';

const MIN = 60000, WINDOW = 36 * 3600000;
export const rial = n => typeof n === 'number' && Number.isFinite(n) && Number.isSafeInteger(Math.round(n * 10)) && Math.abs(n * 10 - Math.round(n * 10)) < 1e-4 ? Math.round(n * 10) : null;

// Iran bank timestamps use Tehran wall time, not the current device time zone.
// Blu messages relevant to this app are after Iran stopped DST in 1402.
export function smsTimestamp(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date || '') || !/^\d{2}:\d{2}$/.test(s.time || '')) return null;
  const [y, m, d] = s.date.split('-').map(Number), [h, mi] = s.time.split(':').map(Number);
  if (y < 1402 || y > 1499 || m < 1 || m > 12 || d < 1 || d > monthLength(y, m) || h > 23 || mi > 59) return null;
  const g = fromJalali(y, m, d, 12);
  return new Date(Date.UTC(g.getFullYear(), g.getMonth(), g.getDate(), h, mi) - 210 * MIN);
}

export function validSms(s) {
  return !!s && typeof s.id === 'string' && /^[\w-]{1,128}$/.test(s.id) && ['in','out'].includes(s.dir) && rial(s.amount) > 0 && (s.bal == null || rial(s.bal) !== null) && (s.bankIntent == null || (s.bankIntent === 'loan_pay' && s.dir === 'out')) && !!smsTimestamp(s);
}

export function smsEvidence(s) {
  return { id: s.id, dir: s.dir, amount: s.amount, bal: s.bal ?? null, date: s.date, time: s.time, ts: smsTimestamp(s).toISOString(), ...(s.bankIntent === 'loan_pay' && s.dir === 'out' ? { bankIntent: 'loan_pay' } : {}) };
}

// Only explicit bank wording, never a guess, can assign the loan classification.
export function bankSmsClassification(s) {
  return validSms(s) && s.bankIntent === 'loan_pay'
    ? { desc: 'تسویه وام نقدی بلو', type: 'loan_pay', cat: null, ctx: 'personal', cp: 'بلو', status: 'ok' }
    : null;
}

function amountMatches(t, s) { return t.dir === s.dir && rial(t.amount) === rial(s.amount); }
function distance(t, s) { return Math.abs(Date.parse(t.ts) - +smsTimestamp(s)); }
// Manual entries previously rounded a fractional toman. Never book a second
// transaction merely because of that rounding; the owner can link bank evidence.
function roundedManualMatch(t, s) {
  const a = rial(t.amount), b = rial(s.amount);
  return t.src === 'manual' && t.dir === s.dir && !t.bank && a !== null && b !== null &&
    Math.abs(a-b) > 0 && Math.abs(a-b) < 10 && distance(t,s) <= 30*MIN;
}
function candidatesFor(s, txs) {
  return txs.filter(t => t && !t.sms && t.id !== `sms-${s.id}` && t.src !== 'roundup' && t.status !== 'void' && (amountMatches(t, s) || roundedManualMatch(t,s)) && distance(t, s) <= WINDOW
    // Different observed balances at different moments distinguish real equal-amount bank movements.
    && !(s.bal != null && t.bank?.balance != null && rial(t.bank.balance) !== rial(s.bal) && distance(t, s) > 5 * MIN));
}
function strong(t, s) {
  return !!t.bank?.key && s.bal != null && rial(t.bank.balance) === rial(s.bal) && distance(t, s) <= 5 * MIN;
}

// Every new fact is either posted once, linked to exact bank evidence, or queued for owner review.
// No amount-only/time-only match is an authoritative identity.
export function planSmsIntake(messages, txs, done = {}, startDate = null) {
  const processed = new Set(txs.filter(t => t.sms).map(t => t.sms));
  const ids = new Set(txs.map(t => t.id));
  const seen = new Set(), pending = [], old = [], invalid = [];
  for (const s of messages) {
    if (!validSms(s)) { invalid.push(s?.id || 'invalid'); continue; }
    if (seen.has(s.id) || done[s.id] || processed.has(s.id) || ids.has(`sms-${s.id}`)) continue;
    seen.add(s.id);
    if (startDate && +smsTimestamp(s) < Date.parse(startDate)) { old.push(s.id); continue; }
    pending.push({ sms: s, candidates: candidatesFor(s, txs) });
  }
  const uses = new Map();
  for (const p of pending) for (const t of p.candidates) uses.set(t.id, (uses.get(t.id) || 0) + 1);
  const actions = pending.map(p => {
    if (!p.candidates.length) return { kind: 'new', sms: p.sms };
    if (p.candidates.length === 1 && uses.get(p.candidates[0].id) === 1 && strong(p.candidates[0], p.sms)) return { kind: 'link', sms: p.sms, tx: p.candidates[0] };
    return { kind: 'review', sms: p.sms, candidates: p.candidates };
  });
  return { actions, old, invalid };
}

export function manualSmsCandidates(tx, txs) {
  return txs.filter(t => t.sms && (t.smsAuto || t.status === 'pending' || Math.abs(Date.parse(t.ts) - Date.parse(tx.ts)) <= 2 * MIN) && t.id !== tx.id && amountMatches(t, tx) && Math.abs(Date.parse(t.ts) - Date.parse(tx.ts)) <= WINDOW)
    .sort((a,b) => Math.abs(Date.parse(a.ts) - Date.parse(tx.ts)) - Math.abs(Date.parse(b.ts) - Date.parse(tx.ts)));
}

// Statements at equal minutes are unordered. Only a unique end of a complete balance chain is usable.
export function latestSmsCheckpoint(messages) {
  const valid = messages.filter(validSms).filter(s => s.bal != null);
  if (!valid.length) return null;
  const latest = Math.max(...valid.map(s => +smsTimestamp(s)));
  const same = [...new Map(valid.filter(s => +smsTimestamp(s) === latest).map(s => [s.id,s])).values()];
  const at = `${same[0].date} ${same[0].time}`;
  if (messages.some(s => validSms(s) && s.bal == null && +smsTimestamp(s) === latest)) return { at, ambiguous: true };
  if (same.length === 1) return { at, ts: latest + MIN - 1, bal: same[0].bal };
  if (same.length > 8) return { at, ambiguous: true };
  const edges = same.map(s => {const after = rial(s.bal); return {after, before: after - rial(s.amount) * (s.dir === 'in' ? 1 : -1)};});
  const ends = new Set();
  function walk(mask, last) {
    if (ends.size > 1) return;
    if (mask === (1 << edges.length) - 1) { ends.add(last); return; }
    edges.forEach((e,i) => {if (!(mask & (1 << i)) && (last == null || e.before === last)) walk(mask | (1 << i), e.after);});
  }
  walk(0, null);
  return ends.size === 1 ? { at, ts: latest + MIN - 1, bal: [...ends][0] / 10 } : { at, ambiguous: true };
}

export function smsBalanceStatus(messages, txs, settings) {
  const c = latestSmsCheckpoint(messages);
  if (!c) return null;
  if (c.ambiguous) return { at: c.at, ambiguous: true };
  const opening = rial(settings.openingBalance ?? 0), since = settings.openingDate ? Date.parse(settings.openingDate) : 0;
  if (opening == null || !Number.isFinite(since) || c.ts < since) return { at: c.at, unavailable: true };
  let total = opening;
  for (const t of txs) {
    const time = Date.parse(t.ts), a = rial(t.amount);
    if (!Number.isFinite(time) || time < since || time > c.ts) continue;
    if (a == null || !['in','out'].includes(t.dir)) return { at: c.at, unavailable: true };
    total += t.dir === 'in' ? a : -a;
  }
  return { at: c.at, bal: c.bal, gap: (total - rial(c.bal)) / 10 };
}
