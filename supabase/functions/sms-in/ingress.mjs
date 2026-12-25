// Pure Blu SMS parser and request handler. No raw message is retained or logged.
// The fingerprint format intentionally matches the deployed function for valid inputs.
const normalize = text => text.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
  .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
  .replace(/(?<=\d)[٬،](?=\d)/g, ',').replace(/[٬،]/g, ' ').replace(/[\u200c-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
  .replace(/\u00a0/g, ' ').replace(/：/g, ':');

const decimal = (str, signed = false) => {
  if (typeof str !== 'string' || !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(str)) return null;
  if (!signed && str.startsWith('-')) return null;
  const n = Number(str.replace(/,/g, ''));
  // Integer rial is the source; conversion to toman occurs only once.
  if (!Number.isSafeInteger(n) || (!signed && n <= 0)) return null;
  const toman = Object.is(n, -0) ? 0 : n / 10;
  return Math.round(toman * 10) === n ? toman : null;
};
const two = n => String(n).padStart(2, '0');

function monthLength(year, month) {
  // For the accepted range (1300..1499) the existing Jalali calendar's
  // leap-year break is 1210..1634. Same rule as app/js/jalali.js.
  if (month < 1 || month > 12) return 0;
  if (month <= 6) return 31;
  if (month <= 11) return 30;
  return (((year - 1210 + 1) % 33 - 1) % 4) === 0 ? 30 : 29;
}

export function parse(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 2000) return null;
  const t = normalize(text);
  // A notification describing a failed or cancelled transaction is not evidence.
  if (/ناموفق|لغو شد|انجام نشد|رد شد/.test(t)) return null;
  const labels = [...t.matchAll(/موجودی/g)];
  if (labels.length > 1) return null;
  let remainder = t, bal = null;
  if (labels.length === 1) {
    const start = labels[0].index;
    const b = t.slice(start).match(/^موجودی(?:[ \t]+(?:حساب|قابل[ \t]+برداشت))?\s*:?\s*([+-]?\d[\d,]*)(?=\s|ریال|$)(?:[ \t]*ریال)?/);
    if (!b || /\d[ \t]+\d/.test(b[0]) || /^[ \t]+\d[\d,]*(?=[ \t]|ریال|$)/.test(t.slice(start + b[0].length))) return null;
    bal = decimal(b[1], true);
    if (bal === null) return null;
    remainder = t.slice(0, start) + ' ' + t.slice(start + b[0].length);
  }
  const incoming = /واریز|به\s+حساب(?:\s+شما)?\s+نشست/.test(remainder);
  const outgoing = /برداشت|از\s+حساب(?:\s+شما)?\s+(?:پرید|کسر\s+شد)/.test(remainder);
  if (incoming === outgoing) return null; // neither or both
  const amounts = [...remainder.matchAll(/(?<![\d,.+\-])([+-]?\d[\d,]*)\s*ریال(?![\p{L}])/gu)];
  if (amounts.length !== 1) return null;
  if (/\d[ \t]+$/.test(remainder.slice(0, amounts[0].index))) return null;
  const amount = decimal(amounts[0][1]);
  if (amount === null) return null;
  const dates = [...remainder.matchAll(/(?<!\d)(1[34]\d{2})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g)];
  const times = [...remainder.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])/g)];
  if (dates.length !== 1 || times.length !== 1) return null;
  const [,y,m,d] = dates[0], [,h,mi,se] = times[0];
  if (+d < 1 || +d > monthLength(+y, +m) || +h > 23 || +mi > 59 || (se != null && +se > 59)) return null;
  return { dir: incoming ? 'in' : 'out', amount, bal, date: y+'-'+two(+m)+'-'+two(+d), time: two(+h)+':'+two(+mi),
    ...(!incoming && /بابت\s+تسویه\s+وام\s+نقدی\s+بلو/.test(remainder) ? { bankIntent: 'loan_pay' } : {}) };
}

export async function hex(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
}
export const fingerprint = async p => (await hex(`${p.dir}|${p.amount}|${p.bal}|${p.date}|${p.time}`)).slice(0, 20);

const out = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const MAX_BODY_BYTES = 16_384;
async function readBody(req) {
  const size = req.headers.get('content-length');
  if (size != null && Number(size) > MAX_BODY_BYTES) return { tooLarge: true };
  const reader = req.body?.getReader();
  if (!reader) return { text: '' };
  let n = 0, text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_BODY_BYTES) { await reader.cancel(); return { tooLarge: true }; }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { text };
  } finally { reader.releaseLock(); }
}

// SQL operations are deliberately injected so request parsing, authentication,
// scoping and replay behavior can be tested without Deno, secrets or a live DB.
export function createSmsHandler({ lookup, insert, now = () => new Date().toISOString() }) {
  return async req => {
    if (req.method !== 'POST') return out(405, { error: 'POST only' });
    let body;
    try {
      const r = await readBody(req);
      if (r.tooLarge) return out(413, { error: 'body too large' });
      body = JSON.parse(r.text);
    } catch { return out(400, { error: 'bad body' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.k !== 'string'
      || body.k.length < 24 || body.k.length > 128 || (body.t != null && typeof body.t !== 'string')
      || (body.t?.length ?? 0) > 2000) return out(400, { error: 'bad input' });
    const text = body.t ?? '';
    try {
      const scopes = await lookup(await hex(body.k));
      if (!Array.isArray(scopes) || scopes.length !== 1 || scopes[0]?.app !== 'hesab'
        || typeof scopes[0]?.space_id !== 'string' || !scopes[0].space_id) return out(403, { error: 'unknown key' });
      // Running the automation in the Shortcut editor may have no message input.
      if (!text.trim()) return out(200, { ok: true, test: true });
      const p = parse(text);
      if (!p) return out(422, { ok: false, error: 'unsupported or incomplete bank message' });
      const id = await fingerprint(p), stamp = now();
      const rec = { id: `h:sms:${id}`, kind: 'sms', key: id, app: 'hesab', updatedAt: stamp, value: { id, ...p, got: stamp } };
      const accepted = await insert(scopes[0].space_id, rec);
      return out(200, { ok: true, status: accepted ? 'accepted' : 'duplicate', amount: p.amount, dir: p.dir });
    } catch {
      // The response must never include raw message/key or database error details.
      return out(503, { ok: false, error: 'temporarily unavailable' });
    }
  };
}
