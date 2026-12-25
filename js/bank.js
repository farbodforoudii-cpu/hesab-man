// Blu Bank statement import: parsing, classification and matching against manual entries.
import { parseJalaliString, fromJalali, monthLength } from './jalali.js';
import { norm } from './format.js';
import { newId } from './model.js';

const HEADERS = { balance: 'مانده', out: 'برداشت', in: 'واریز', ttype: 'نوع تراکنش', desc: 'شرح سند', doc: 'شماره سند', date: 'تاریخ' };

// Strict imports use exact integer rial arithmetic and Tehran wall time (current bank statements).
const digits = s => String(s ?? '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
const rial = (v, empty = false) => {
  if (v == null || String(v).trim() === '') return empty ? 0 : NaN;
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : NaN;
  const s = digits(v).trim().replace(/٬/g, ',').replace(/−/g, '-');
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return NaN;
  const n = Number(s.replace(/,/g, ''));
  return Number.isSafeInteger(n) ? n : NaN;
};
function strictDate(value) {
  const match = digits(value).trim().match(/^(\d{4})\/(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01]) (\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/);
  if (!match) return null;
  const [y,m,d,h,mi,s] = match.slice(1).map(v=>Number(v ?? 0));
  // Iran no longer observes DST from 1402 onward. Earlier statements need explicit historic-time handling.
  if (y < 1402 || y > 1500 || d > monthLength(y,m) || h > 23) return null;
  const g=fromJalali(y,m,d,12);
  return new Date(Date.UTC(g.getFullYear(),g.getMonth(),g.getDate(),h,mi,s)-210*60000);
}

// rows: array of arrays (SheetJS sheet_to_json with header:1)
export function parseStatement(rows, { strict = false } = {}) {
  let hi = -1, cols = {};
  let opening = null;
  for (let i = 0; i < rows.length; i++) {
    const r = Array.from(rows[i] || [], c => String(c ?? '').trim());
    const op = r.find(c => norm(c).startsWith('مانده از قبل'));
    if (op) {
      const match = digits(op).match(/[-−]?[0-9][0-9,٬]*/);
      const n = match ? rial(match[0]) : NaN;
      if (strict && !Number.isSafeInteger(n)) throw Error('ماندهٔ آغازین صورت‌حساب نامعتبر است');
      if (Number.isSafeInteger(n)) opening = n / 10;
    }
    const names = r.map(norm);
    if (names.some(c => c.startsWith('تاریخ')) && names.some(c => c.startsWith('واریز'))) {
      hi = i;
      names.forEach((c, j) => {
        for (const [k, h] of Object.entries(HEADERS)) if (c.startsWith(h) && cols[k] === undefined) cols[k] = j;
      });
      break;
    }
  }
  if (hi < 0) throw new Error('ساختار فایل بلو شناخته نشد');
  if (strict && ['in','out','doc','date','balance'].some(k=>cols[k]===undefined)) {
    throw Error('ستون‌های تاریخ، مبلغ، مانده و شمارهٔ سند لازم‌اند');
  }
  const out = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const present = [r[cols.in],r[cols.out],r[cols.doc],r[cols.date],r[cols.balance]].some(x=>String(x??'').trim());
    if (strict && !present) continue;
    const date = strict ? strictDate(r[cols.date]) : parseJalaliString(r[cols.date]);
    const inn = strict ? rial(r[cols.in],true) : Number(r[cols.in] || 0);
    const outv = strict ? rial(r[cols.out],true) : Number(r[cols.out] || 0);
    const balance = strict ? rial(r[cols.balance]) : Number(r[cols.balance] || 0);
    if (strict && (!date || !String(r[cols.doc]??'').trim() || (typeof r[cols.doc]==='number' && !Number.isSafeInteger(r[cols.doc])) ||
        [inn,outv].some(n=>!Number.isSafeInteger(n)||n<0) || (inn>0)===(outv>0) ||
        !Number.isSafeInteger(balance))) {
      throw Error('ردیف '+(i+1)+' فایل صورت‌حساب نیاز به بررسی دارد');
    }
    if (!date || (!inn && !outv)) continue;
    const desc = norm(r[cols.desc]);
    const row = {
      ts: date.toISOString(),
      dir: inn ? 'in' : 'out',
      amount: (inn || outv) / 10,
      ttype: norm(r[cols.ttype]),
      desc,
      doc: String(r[cols.doc] ?? '').trim(),
      balance: balance / 10,
      ...extractParty(desc),
      ...(strict ? { fileRow: i+1 } : {}),
    };
    // Preserve the deployed key format so previous statement imports are recognized.
    row.key = `${String(r[cols.date]).trim()}|${row.doc}|${row.dir}|${inn || outv}`;
    out.push(row);
  }
  out.sort((a, b) => a.ts.localeCompare(b.ts));
  if (strict && !out.length) throw Error('صورت‌حساب ردیف مالی معتبر ندارد');
  return { rows: out, opening };
}

// A closed group sharing one timestamp may contain fees with unknown internal order.
// Compare the group total against an observed terminal balance; never synthesize an adjustment.
export function checkStatementBalances(rows, opening) {
  if (opening == null || !Number.isSafeInteger(Math.round(opening*10))) return { verified: false, mismatches: [], closing: null };
  let running=Math.round(opening*10);
  const groups=new Map(), seen=new Set(), mismatches=[];
  for(const row of rows) {
    if(seen.has(row.key)) continue;
    seen.add(row.key);
    if(!groups.has(row.ts)) groups.set(row.ts,[]);
    groups.get(row.ts).push(row);
  }
  for(const step of groups.values()) {
    running += step.reduce((a,r)=>a+Math.round(r.amount*10)*(r.dir==='in'?1:-1),0);
    if(!step.some(r=>Math.round(r.balance*10)===running)) mismatches.push(step[step.length-1].fileRow ?? step[step.length-1].key);
  }
  return { verified: mismatches.length===0, mismatches, closing: running/10 };
}

export function extractParty(desc) {
  const nm = desc.match(/بنام[:\s]+(.+?)(?:\s+از (?:درگاه|خودپرداز|کیوسک)|\s+-\s|$)/);
  const iban = desc.match(/IR\d{24}/i);
  const term = desc.match(/(?:پایانه فروش|از اینترنت)\s+(\d+)/);
  const name = nm ? nm[1].replace(/\s+/g, ' ').trim() : '';
  let party = null;
  if (name) party = 'N:' + norm(name).replace(/\s/g, '');
  else if (term) party = 'T:' + term[1];
  else if (iban) party = 'I:' + iban[0].toUpperCase();
  return { name, terminal: term ? term[1] : '', iban: iban ? iban[0].toUpperCase() : '', party };
}

function systemRule(row) {
  const t = row.ttype;
  if (t.includes('کارمزد') || t.includes('تمبر')) return { type: 'expense', cat: 'fees', desc: 'کارمزد بانکی' };
  if (t.includes('سود بانکی')) return { type: 'other_in', desc: 'سود بانکی' };
  if (t.includes('هدیه')) return { type: 'other_in', desc: 'جایزهٔ بلو' };
  if (t.includes('برگشت')) return { type: 'other_in', desc: 'برگشت وجه' };
  if (t.includes('اصلاح سند')) return { type: row.dir === 'in' ? 'other_in' : 'expense', cat: row.dir === 'in' ? null : 'fees', desc: 'اصلاح سند بانکی' };
  if (t.includes('تسهیلات')) return { type: row.dir === 'in' ? 'loan_in' : 'loan_pay', cp: 'وام بلو', desc: 'وام بلو' };
  if (t.includes('قبض')) return row.desc.includes('همراه')
    ? { type: 'expense', cat: 'digital', desc: 'قبض موبایل' }
    : { type: 'expense', cat: 'home', desc: 'قبض' };
  return null;
}

function defaultDesc(row) {
  if (row.name) return row.name;
  if (row.terminal) return (row.ttype.includes('اینترنت') ? 'خرید اینترنتی' : 'خرید از فروشگاه');
  return row.ttype || 'تراکنش بانکی';
}

// rules: { parties: { [partyKey]: { in?: {...}, out?: {...} } }, overrides: [{ key, set }] }
export function classify(row, rules, mode = 'new') {
  const base = { cat: null, ctx: 'personal', cp: '', desc: defaultDesc(row) };
  const ov = rules.overrides && rules.overrides.find(o => o.key === row.key);
  if (ov) return { ...base, ...ov.set, status: 'ok' };
  const sys = systemRule(row);
  if (sys) return { ...base, ...sys, status: 'ok' };
  const pr = row.party && rules.parties && rules.parties[row.party];
  const r = pr && pr[row.dir];
  if (r) return { ...base, ...r, status: 'ok' };
  if (row.dir === 'out') {
    return { ...base, type: 'expense', cat: mode === 'history' ? 'uncat' : null, status: mode === 'history' ? 'ok' : 'pending' };
  }
  return { ...base, type: null, status: 'pending' };
}

export function bankToTx(row, cls) {
  return {
    id: newId(),
    ts: row.ts,
    dir: row.dir,
    amount: row.amount,
    desc: cls.desc,
    cp: cls.cp || '',
    type: cls.type,
    cat: cls.type === 'expense' ? cls.cat : null,
    ctx: cls.ctx || 'personal',
    status: cls.type ? cls.status : 'pending',
    src: 'bank',
    bank: { key: row.key, name: row.name, party: row.party, terminal: row.terminal, ttype: row.ttype, desc: row.desc, balance: row.balance },
    created: new Date().toISOString(),
  };
}

// Import new statement rows: link to manual entries when possible, create the rest.
export function importRows(rows, txs, rules, mode = 'new') {
  const known = new Set(txs.filter(t => t.bank).map(t => t.bank.key));
  const free = txs.filter(t => !t.bank && t.src !== 'bank');
  const linked = [], created = [];
  for (const row of rows) {
    if (!row.key || known.has(row.key) || !Number.isFinite(row.amount) || row.amount <= 0) continue;
    known.add(row.key);
    let best = null, bestGap = Infinity;
    for (const t of free) {
      if (t.dir !== row.dir || Math.abs(t.amount - row.amount) > 1) continue;
      const gap = Math.abs(new Date(t.ts) - new Date(row.ts));
      if (gap <= 3 * 864e5 && gap < bestGap) { best = t; bestGap = gap; }
    }
    if (best) {
      free.splice(free.indexOf(best), 1);
      best.bank = { key: row.key, name: row.name, party: row.party, terminal: row.terminal, ttype: row.ttype, desc: row.desc, balance: row.balance };
      linked.push(best);
    } else {
      created.push(bankToTx(row, classify(row, rules, mode)));
    }
  }
  return { linked, created };
}

// Remember how a bank counterparty was labelled so future imports are automatic.
export function learnRule(rules, tx) {
  const party = tx.bank && tx.bank.party;
  if (!party || !tx.type || tx.cat === 'uncat') return false;
  rules.parties = rules.parties || {};
  const p = rules.parties[party] || (rules.parties[party] = {});
  p[tx.dir] = { type: tx.type, cat: tx.cat || null, ctx: tx.ctx || 'personal', cp: tx.cp || '', desc: tx.desc };
  return true;
}

// Stable across devices without exposing statement fields in transaction IDs.
export async function bankId(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return 'bank-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// The preview never mutates the ledger or learns new rules. Only unique, exact
// manual matches can be linked. Ambiguous matches block the entire statement.
export function planStatementImport(rows, txs, rules = {}) {
  const blocked = [], linked = [], created = [], reviewLinks = [];
  const groups = new Map(), old = new Map(), claims = new Map();
  let skipped = 0;
  const valid = row => typeof row?.key === 'string' && row.key.length > 0 &&
    typeof row.doc === 'string' && row.doc.trim() &&
    Number.isFinite(Date.parse(row.ts)) && ['in', 'out'].includes(row.dir) &&
    Number.isFinite(row.amount) && row.amount > 0 && Number.isSafeInteger(Math.round(row.amount * 10)) &&
    Math.abs(Math.round(row.amount * 10) - row.amount * 10) < 1e-7;
  const signature = row => JSON.stringify([row.ts, row.dir, row.amount, row.balance, row.ttype, row.desc]);
  for (const tx of txs) if (tx.bank?.key) {
    if (!old.has(tx.bank.key)) old.set(tx.bank.key, []);
    old.get(tx.bank.key).push(tx);
  }
  for (const [i, row] of rows.entries()) {
    const n = row?.fileRow ?? i+1;
    if (!valid(row)) { blocked.push(n); continue; }
    if (!groups.has(row.key)) groups.set(row.key, []);
    groups.get(row.key).push({ row, n });
  }
  for (const group of groups.values()) {
    const [{ row, n }] = group;
    if (group.some(x => signature(x.row) !== signature(row))) {
      blocked.push(...group.map(x => x.n));
      continue;
    }
    skipped += group.length-1;
    const known = old.get(row.key);
    if (known) {
      if (known.length === 1 && known[0].status !== 'void' && known[0].dir === row.dir && known[0].amount === row.amount &&
        (!Number.isFinite(known[0].bank.balance) || !Number.isFinite(row.balance) || known[0].bank.balance===row.balance)) skipped++;
      else blocked.push(n);
      continue;
    }
    const matches = txs.filter(t => !t.bank && t.src !== 'bank' && t.status !== 'void' &&
      t.dir === row.dir && Math.abs(t.amount-row.amount) <= 1 &&
      Math.abs(Date.parse(t.ts)-Date.parse(row.ts)) <= 3*864e5);
    if (!matches.length) { created.push(bankToTx(row, classify(row, rules))); continue; }
    // Strong evidence may disambiguate repeating fees or amounts in the same three-day window.
    const strong = matches.filter(t=>t.amount===row.amount &&
      Math.floor(Date.parse(t.ts)/60000)===Math.floor(Date.parse(row.ts)/60000) &&
      (t.sms || t.timeSet || t.feeOf));
    const candidates = strong.length ? strong : matches;
    if (candidates.length !== 1 || candidates[0].amount !== row.amount) { blocked.push(n); continue; }
    const t = candidates[0], prior = claims.get(t.id);
    if (prior !== undefined) { blocked.push(prior, n); continue; }
    claims.set(t.id, n);
    const bank = { key: row.key, name: row.name, party: row.party, terminal: row.terminal,
      ttype: row.ttype, desc: row.desc, balance: row.balance };
    linked.push({ ...t, bank });
    const sameMinute = Math.floor(Date.parse(t.ts)/60000)===Math.floor(Date.parse(row.ts)/60000);
    if (!sameMinute || (!t.sms && !t.timeSet && !t.feeOf)) reviewLinks.push({ row: n, tx: t, bank: row });
  }
  if (blocked.length) return { blocked: [...new Set(blocked)].sort((a,b)=>a-b), skipped, linked: [], created: [], reviewLinks: [] };
  return { blocked, skipped, linked, created, reviewLinks };
}
