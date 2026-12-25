import { db, requestPersistence } from './db.js';
import { sync } from './sync.js';
import { TYPES, MAIN_TYPES, typesFor, CATEGORIES, PICKABLE_CATS, inferFromText, newId } from './model.js';
import { buildTemplates, suggest, complete, bestTemplateForText, templateKey } from './suggest.js';
import { blockAt, blockKey, blockLabel, buildBlocks, blockShare, buildWords, catFromWords, usuallyC2c, c2cFee, sameText, mixedDescs, descKey, PARTS, PART_HOUR } from './learn.js';
import { bankId, parseStatement, checkStatementBalances, planStatementImport, learnRule, classify } from './bank.js';
import { monthSummary, balanceAt, bankCheck, balances, txMonth } from './stats.js';
import { toJalali, fromJalali, monthKey, monthLabel, shiftMonth, monthRange, monthLength, formatJalali, dayLabel, faDigits, MONTHS } from './jalali.js';
import { fmt, fmtShort, iso, tomanWords, esc, norm } from './format.js';
import { monthsSeries, analyze, compare, kpis } from './analysis.js';
import { MK, TARGET, MACRO_DAYS, fetchMarket, stats as mstats, signal as msignal, plan as mplan, emaSeries, rsiSeries, liveHist } from './market.js';
import { createChart, createSeriesMarkers, AreaSeries, LineSeries, LineStyle, CrosshairMode, LastPriceAnimationMode } from '../vendor/lightweight-charts.mjs';

const S = {
  tx: [], settings: {}, rules: { parties: {}, overrides: [] }, history: null, tpl: [],
  view: 'entry', amount: '', dayBack: 0, step: 'amount', dir: 'out', what: '',
  month: monthKey(new Date()), listFilter: 'all', listQuery: '', listLimit: 60, mk: { k: 'usd', f: '6m', all: false }, tr: { field: 'expense', cmps: [], pct: false, frame: 'all', hover: null, picking: false },
};
const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const $ov = document.getElementById('overlay');

// ---------- icons (simple line glyphs) ----------
const ICON = {
  coins: '<svg viewBox="0 0 24 24"><ellipse cx="9" cy="6.5" rx="6" ry="2.5"/><path d="M3 6.5v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4"/><path d="M9 13v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4"/><path d="M15 10.5c3.3 0 6 1.1 6 2.5s-2.7 2.5-6 2.5"/></svg>',
  add: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
  ruler: '<svg viewBox="0 0 24 24"><path d="M4 16L16 4l4 4L8 20z"/><path d="M8 12l2 2M11 9l2 2M14 6l2 2"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="M12 4l9 5-9 5-9-5z"/><path d="M3 14l9 5 9-5"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M7 17L17 7M9 7h8v8"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/></svg>',
  chart: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>',
  chevL: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M9 6h11v12H9l-6-6z"/><path d="M13 10l4 4M17 10l-4 4"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.34-5.66"/><path d="M20 4v5h-5"/></svg>',
};

// ---------- data ----------
async function boot() {
  const [tx, settings, rules, history] = await Promise.all([db.allTx(), db.get('settings'), db.get('rules'), db.get('history')]);
  S.tx = tx || [];
  S.settings = settings || {};
  S.rules = rules || { parties: {}, overrides: [] };
  S.history = history || null;
  if (S.settings.startDate && new Date(S.settings.startDate) > new Date()) {
    const firsts = S.tx.filter(t => t.src === 'manual').map(t => +new Date(t.ts));
    const d = new Date(firsts.length ? Math.min(...firsts) - 60000 : Date.now()).toISOString();
    Object.assign(S.settings, { startDate: d, openingDate: d });
    await saveSettings();
  }
  await fixAban1();
  await fixLateMehr();
  await fixBlu0803();
  await fixBox0805();
  await forgiveSeenzhin();
  S.market = (await db.get('market')) || null;
  refresh();
  S.view = (isTablet() || window.innerWidth >= 820) && S.settings.startDate ? 'dash' : 'entry';
  S.step = 'amount';
  openLink();
  render();
  requestPersistence();
  setupUpdates();
  // Prices and the Iran outlook: on start, every 30 minutes, and the moment the phone is back online or the app is reopened.
  loadMarket(); setInterval(loadMarket, 30 * 60e3);
  addEventListener('online', loadMarket);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadMarket(); });
  // Sync starts after the one-time fixes above, so they never overwrite another device's copy.
  await sync.init();
  sync.onRemote = reload;
  await fixLifeDup0804();
  await fixBlu0807();
  await fixBlu0813();
  await fixNoBox();
  await fixBlu0816();
  await fixBlu0816b();
  await fixBlu0819();
  await fixBlu0820();
  await fixBlu0825();
  await fixBlu0825b();
  await fixCourier0814();
  await fixLunch0825();
  await fixMove0827();
  await fixBlu0827();
  await fixUsd0827();
  await fixUsd2000();
  await fixBlu0902();
  await fixAzar0902();
  await fixUsdBack();
  await fixClothes();
  await fixBlu0904();
  await fixBluLoan();
  await fixUsdCash();
  await fixBuys();
  await fixBlu0909();
  await fixBlu0913();
  await fixParts0918();
  await absorbSms();
  await reportGordan();
  await syncParts();
  if (!S.settings.obligations) { S.settings.obligations = [{ label: 'صندوق مریم', amount: 4e6, until: '1405-11' }]; await saveSettings(); }
  // What «زندگی من» sent earlier (bills, monthly hours) is on this device already; show it before the next pull.
  if (sync.state.key) render();
  sync.onChange(() => { if (S.view === 'settings' && !document.querySelector('#sync-code:focus')) render(); });
  sync.run();
}

// Live prices: keep the last copy for offline use; redraw the screens that show money in assets.
// Returns true when the market could be reached (new data or not), false when offline.
async function loadMarket() {
  try {
    const M = await fetchMarket();
    const mAt = x => x && x.macro && x.macro.at;
    if (!M || !M.now) return false;
    if (S.market && S.market.at === M.at && mAt(S.market) === mAt(M)) return true;
    S.market = M; await db.set('market', M);
    if (['dash', 'an', 'assets'].includes(S.view) && !document.querySelector('.sheet')) render();
    return true;
  } catch { return false; /* offline: keep the cached copy */ }
}

// The refresh button: live prices, the Iran outlook, the other devices' records and a new app version, all at once.
let swReg = null;
async function refreshAll(btn) {
  if (btn.classList.contains('spin')) return;
  btn.classList.add('spin');
  const t0 = Date.now();
  const [ok] = await Promise.all([loadMarket(), sync.run().catch(() => {}), swReg ? swReg.update().catch(() => {}) : null]);
  await new Promise(r => setTimeout(r, Math.max(0, 600 - (Date.now() - t0))));
  btn.classList.remove('spin');
  if (!document.querySelector('.sheet')) render();
  toast(ok ? `به‌روز شد، ${clock()}` : 'اینترنت در دسترس نیست؛ آخرین داده‌ها نمایش داده می‌شود');
}
const MARKET_KINDS = ['usd', 'eur', 'gold', 'silver'];
const sigOf = t => msignal(t, S.market && S.market.macro);
// Price used for an asset: the live market price when there is one, otherwise the one typed in.
const livePrice = k => (MARKET_KINDS.includes(k) && S.market && S.market.now && S.market.now[k] && S.market.now[k].p) || assetsState().prices[k] || 0;
const marketAge = () => S.market ? ago(S.market.at) : '';
function heldByKind() {
  const o = { usd: 0, eur: 0, gold: 0, silver: 0 };
  for (const it of assetsState().items) if (o[it.kind] != null) o[it.kind] += (it.qty || 0) * livePrice(it.kind);
  return o;
}
function currentPlan() {
  const T = scoped(), series = monthsSeries(S.history, T, S.settings.startDate), key = monthKey(new Date());
  const done = series.filter(m => !m.running && (m.expense || m.work)).slice(-3);
  const avgExp = done.length ? done.reduce((a, m) => a + (m.expense || 0), 0) / done.length : 0;
  const ms = monthSummary(T, key), c = challengeFor(key), done0 = ms.asset || 0;
  // Work income of the month: what «زندگی من» expects from the schedule when it is more than what has arrived.
  const L = sync.lifeMonth(key), workNow = Math.max(ms.work || 0, (L && L.fcValue) || 0);
  // Money that is really free to invest, in three steps:
  //  1) the month's surplus  = expected work income + usual family support − forecast living costs;
  //  2) after obligations    = minus instalments and fund payments (the usual of the last 3 months);
  //  3) free now             = the smaller of what is left of (2) after this month's buys, and cash minus a 10-day buffer.
  // The challenge sets the goal; the plan never suggests more than what is free now.
  const avg3 = f => done.length ? done.reduce((a, m) => a + (f(m) || 0), 0) / done.length : 0;
  const famE = Math.max(ms.family || 0, avg3(m => m.family));
  const proj = projectMonth(key, ms.expense || 0, avgExp || null, new Date()) || ms.expense || 0;
  // Obligations are only the ones still running (settings.obligations, each with its last month).
  const obl = (S.settings.obligations || []).filter(o => !o.until || key <= o.until), oblig = obl.reduce((a, o) => a + o.amount, 0);
  const cash = balanceAt(S.tx, S.settings), buffer = avgExp / 3;
  const surplus = workNow + famE - proj, afterOblig = surplus - oblig;
  const free = Math.max(0, Math.min(afterOblig - done0, cash - buffer));
  const left = c ? Math.max(0, c.invest - done0) : free;
  const P = mplan({ series, held: heldByKind(), M: S.market, workNow, cash, avgExp, fixed: Math.min(left, free) });
  return Object.assign(P, { target: c ? c.invest : P.total, doneNow: done0, left, free: { workNow, famE, proj, obl, oblig, surplus, afterOblig, cash, buffer, free } });
}

// A newer copy arrived from another device: read it in and redraw what is on screen.
async function reload() {
  const [tx, settings, rules, history] = await Promise.all([db.allTx(), db.get('settings'), db.get('rules'), db.get('history')]);
  S.tx = tx || [];
  S.settings = settings || {};
  S.rules = rules || { parties: {}, overrides: [] };
  S.history = history || null;
  refresh();
  render();
  await absorbSms();
}

// Links from other apps (e.g. Life OS after a coaching session):
//   …/hesab-man/#add?amount=3500000&what=جلسه پویان&dir=in&period=1405-08
// opens «برای چی؟» prefilled; nothing is saved until the user taps «ثبت».
function openLink() {
  const m = location.hash.match(/^#\/?add\?(.*)$/);
  if (!m || !S.settings.startDate) return;
  const q = new URLSearchParams(m[1]), amount = parseAmount(q.get('amount') || '');
  history.replaceState(null, '', location.pathname);
  const dir = q.get('dir') === 'in' ? 'in' : 'out', what = q.get('what') || '';
  // Without an amount, ask «چقدر؟» first and keep the description for the next step.
  if (!amount) Object.assign(S, { view: 'entry', step: 'amount', amount: '', dir, linkWhat: what });
  else Object.assign(S, { view: 'entry', step: 'what', amount: String(amount), dir, what });
  S.linkPeriod = /^\d{4}-\d{2}$/.test(q.get('period') || '') ? q.get('period') : null;
}
window.addEventListener('hashchange', () => { if (/^#\/?add\?/.test(location.hash)) { openLink(); render(); } });

// One-off (1405/08/02): eight purchases from 1 Aban were typed on the evening of 2 Aban.
// Move them back to their bank times. Matches by amount, runs once per device.
async function fixAban1() {
  if (S.settings.fixAban1) return;
  const times = { 1363000: [11, 41], 495000: [12, 15], 1200000: [12, 17], 300000: [13, 26], 20000: [14, 3], 5335000: [15, 38], 420000: [15, 50], 230000: [17, 56] };
  const moved = [];
  for (const t of S.tx) {
    const d = new Date(t.ts), j = toJalali(d);
    const hm = times[t.amount];
    if (!hm || t.src !== 'manual' || t.dir !== 'out' || j.jy !== 1405 || j.jm !== 8 || j.jd !== 2 || d.getHours() < 20) continue;
    t.ts = fromJalali(1405, 8, 1, hm[0], hm[1]).toISOString();
    t.updated = new Date().toISOString();
    delete times[t.amount];
    moved.push(t);
  }
  if (moved.length) await db.putManyTx(moved);
  S.settings.fixAban1 = true;
  await saveSettings();
}

// One-off reconciliation with the Blu statement of 1405/08/01–03 (confirmed by Farbod):
// the 7.666M to Seenzhin was a loan out, not money back; the start balance is the bank's; a missed VPN
// purchase and three card-transfer fees are added. Afterwards the app equals the bank to the toman.
async function fixBlu0803() {
  if (S.settings.fixBlu0803) return;
  const sz = S.tx.find(t => t.ctx === 'seenzhin' && t.type === 'reimburse' && t.amount === 7666000 && txMonth(t) === '1405-08');
  if (!sz) return;
  const now = new Date().toISOString(), at = (h, m) => fromJalali(1405, 8, 3, h, m).toISOString();
  Object.assign(sz, { dir: 'out', type: 'on_behalf', desc: 'قرض به Seenzhin', cp: 'Seenzhin', ts: at(12, 17), updated: now });
  const add = [
    { id: 'blu0803-vpn', ts: at(20, 4), dir: 'out', amount: 1162000, desc: 'VPN', cp: '', type: 'expense', cat: 'digital', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' },
    { id: 'blu0803-fee', ts: at(20, 11), dir: 'out', amount: 6100, desc: 'کارمزد کارت‌به‌کارت (۳ مورد)', cp: '', type: 'expense', cat: 'fees', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' },
  ].filter(t => !S.tx.some(x => x.id === t.id));
  S.tx.push(...add);
  await db.putManyTx([sz, ...add]);
  if (S.settings.openingBalance === 52615249) S.settings.openingBalance = 54274098.5;
  S.settings.fixBlu0803 = true;
  await saveSettings();
}

// One-off (1405/08/05): Blu's home balance leaves the Box out; the statement balance includes it.
// On 1 Aban the Box already held 2,535,350 (today 2,733,255 = that + the three round-ups of 4 Aban).
// So the start balance drops by that amount and the Box becomes its own asset, growing with round-ups.
async function fixBox0805() {
  if (S.settings.fixBox0805 || S.settings.openingBalance !== 54274098.5) return;
  const BOX0 = 2535350;
  S.settings.openingBalance -= BOX0;
  const A = assetsState();
  if (!A.items.some(it => it.kind === 'box')) A.items.push({ id: newId(), kind: 'box', label: 'باکس بلو', qty: BOX0, since: S.settings.roundSince || new Date().toISOString() });
  S.settings.fixBox0805 = true;
  await saveSettings();
}

// One-off (1405/08/04): five finished packages from «زندگی من» were received here although the money was
// already counted: three in the Numbers months (bank deposits of 31 Mordad, 29 Shahrivar, 27 Mehr) and two
// as the 2 Aban deposits recorded by hand. Remove the duplicates and tell «زندگی من» they were paid.
async function fixLifeDup0804() {
  if (S.settings.fixLifeDup0804) return;
  const links = { impv2_2: null, impv2_3: null, impv2_4: null, impv4_4: 37500000, impv1_4: 36500000 };
  const dup = S.tx.filter(t => t.src === 'life' && t.life in links);
  for (const t of dup) {
    await delTx(t.id);
    const same = links[t.life] && S.tx.find(x => x.src === 'manual' && x.type === 'income_work' && x.amount === links[t.life] && x.period === '1405-07' && !x.life);
    if (same) await putTx({ ...same, life: t.life });
    if (sync.state.key) await sync.answerBill(t.life, 'existing', same ? same.id : null);
  }
  // Same day, two card amounts typed rounded: the bank has 665,070 and 824,025.
  for (const [was, is] of [[665000, 665070], [824000, 824025]]) {
    const t = S.tx.find(x => x.src === 'manual' && x.amount === was && monthKey(new Date(x.ts)) === '1405-08' && toJalali(new Date(x.ts)).jd === 4);
    if (t) await putTx({ ...t, amount: is });
  }
  S.settings.fixLifeDup0804 = true;
  await saveSettings();
  if (dup.length) render();
}

// One-off (1405/08/07): matched against Blu's statement of 1–7 Aban, every record agrees except these.
// The mobile bill was 8,400 (typed 84,000); three card-to-card fees (4,700) were missing; a courier fee was
// filed as a transfer, one Snapp ride under «other», and «علف» under personal instead of habits.
// Each change applies only if the record still holds the old value, so later edits are never overwritten.
async function fixBlu0807() {
  if (S.settings.fixBlu0807 || !S.tx.some(t => t.id === 'mvt5po0qfb6uq7')) return;
  const by = id => S.tx.find(t => t.id === id), list = [];
  const fix = (id, test, patch) => { const t = by(id); if (t && test(t)) list.push({ ...t, ...patch }); };
  fix('mvt5po0qfb6uq7', t => t.amount === 84000, { amount: 8400 });
  fix('mvmsab6a5fc971', t => t.type === 'transfer_out', { type: 'expense', cat: 'other' });
  fix('mvs2nopw3bqt15', t => t.cat === 'other', { cat: 'car' });
  fix('mvsi9jwfupkgq7', t => t.cat === 'personal', { cat: 'habits' });
  if (!by('blu0807-fee')) {
    const now = new Date().toISOString();
    list.push({ id: 'blu0807-fee', ts: fromJalali(1405, 8, 7, 20, 35).toISOString(), dir: 'out', amount: 4700, desc: 'کارمزد کارت‌به‌کارت (۳ مورد)', cp: '', type: 'expense', cat: 'fees', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' });
  }
  if (list.length) await putTx(list);
  S.settings.fixBlu0807 = true;
  await saveSettings();
  if (list.length) render();
}

// One-off (1405/08/16): Farbod closes Blu's Box and turns off rounding. The Box goes back into the main
// balance: the opening balance gets back what the Box held on 1 Aban, the round-up records go (they were
// only money moved from the main balance into the Box), and the Box leaves the assets.
async function fixNoBox() {
  if (S.settings.fixNoBox) return;
  const A = assetsState(), box = A.items.find(it => it.kind === 'box');
  if (box) { S.settings.openingBalance = (S.settings.openingBalance || 0) + (box.qty || 0); A.items = A.items.filter(it => it.kind !== 'box'); }
  S.settings.roundUp = false;
  const rounds = S.tx.filter(isRound).map(t => t.id);
  S.tx = S.tx.filter(t => !isRound(t));
  for (const id of rounds) await db.deleteTx(id);
  S.settings.fixNoBox = true;
  await saveSettings();
  refresh();
  render();
}

// One-off (1405/08/16): Blu's statement to 16 Aban. The Box was emptied into the main account and recorded
// as «بلو باکس» (+5,082,500); with the Box folded back into the balance (fixNoBox) that record would count
// it twice, so it goes. Two amounts were a few toman off and three card-to-card fees were missing.
async function fixBlu0816() {
  if (S.settings.fixBlu0816 || !S.settings.fixNoBox || !S.tx.some(t => t.id === 'mw5crknp7juw56')) return;
  const by = id => S.tx.find(t => t.id === id), list = [];
  const fix = (id, test, patch) => { const t = by(id); if (t && test(t)) list.push({ ...t, ...patch }); };
  fix('mw2f8h5o97byds', t => t.amount === 605400, { amount: 605440 });
  fix('mw5crknp7juw56', t => t.amount === 3402800, { amount: 3402870 });
  const now = new Date().toISOString(), fee = (id, d, h, m, amount) => ({ id, ts: fromJalali(1405, 8, d, h, m).toISOString(), dir: 'out', amount, desc: 'کارمزد کارت‌به‌کارت', cp: '', type: 'expense', cat: 'fees', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' });
  for (const f of [fee('blu0816-fee1', 13, 13, 36, 1800), fee('blu0816-fee2', 14, 15, 29, 1100), fee('blu0816-fee3', 15, 15, 22, 1100)]) if (!by(f.id)) list.push(f);
  if (list.length) await putTx(list);
  const boxOut = S.tx.find(t => t.id === 'mw66ez16yxuef9' && t.amount === 5082500);
  if (boxOut) await delTx(boxOut.id);
  S.settings.fixBlu0816 = true;
  await saveSettings();
  render();
}

// One-off (1405/08/16): the 8,000,000 that arrived on 16 Aban is part of a client's tuition (paid from a
// different account), so it is work income.
async function fixBlu0816b() {
  if (S.settings.fixBlu0816b || !S.settings.fixBlu0816) return;
  if (!S.tx.some(t => t.id === 'blu0816-work')) {
    const now = new Date().toISOString();
    await putTx({ id: 'blu0816-work', ts: fromJalali(1405, 8, 16, 14, 5).toISOString(), dir: 'in', amount: 8e6, desc: 'شهریهٔ مراجع (قسمتی)', cp: '', type: 'income_work', ctx: 'coaching', src: 'manual', created: now, updated: now, status: 'ok' });
  }
  S.settings.fixBlu0816b = true;
  await saveSettings();
  render();
}

// One-off (1405/08/19): Blu's statement to 19 Aban. The tuition receipt from «زندگی من» (32,000,000 on
// 16 Aban) already holds the 8,000,000 recorded by fixBlu0816b (8 + 10 + 11.5 + 2.5 million from four
// accounts), so that record goes; three card-to-card fees were missing.
async function fixBlu0819() {
  if (S.settings.fixBlu0819 || !S.tx.some(t => t.id === 'mwak6mvq6z3uhm')) return;
  const now = new Date().toISOString(), fee = (id, d, h, m, amount) => ({ id, ts: fromJalali(1405, 8, d, h, m).toISOString(), dir: 'out', amount, desc: 'کارمزد کارت‌به‌کارت', cp: '', type: 'expense', cat: 'fees', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' });
  const add = [fee('blu0819-fee1', 17, 20, 10, 1100), fee('blu0819-fee2', 19, 13, 49, 1450), fee('blu0819-fee3', 19, 14, 9, 1100)].filter(f => !S.tx.some(t => t.id === f.id));
  if (add.length) await putTx(add);
  if (S.tx.some(t => t.id === 'blu0816-work')) await delTx('blu0816-work');
  S.settings.fixBlu0819 = true;
  await saveSettings();
  render();
}

// Blu statement to 20 Aban 22:09: the 20 Aban lunch was paid 7,802,000 at the shop, recorded as 7,800,000.
async function fixBlu0820() {
  if (S.settings.fixBlu0820) return;
  const t = S.tx.find(x => x.id === 'mwcgpgjcprogy2');
  if (!t) return;
  if (t.amount === 7800000) await putTx([{ ...t, amount: 7802000, updated: new Date().toISOString() }]);
  S.settings.fixBlu0820 = true;
  await saveSettings();
  render();
}

// Blu statement to 25 Aban 16:20: two card-to-card payments had no fee (tip 500,000 → 1,100; supermarket
// 2,385,000 → 1,800), and two payments marked card-to-card went Blu-to-Blu, which has no fee.
async function fixBlu0825() {
  if (S.settings.fixBlu0825 || !S.tx.some(t => t.id === 'mwg61s7lq2v1i1')) return;
  const set = (id, c2c) => { const t = S.tx.find(x => x.id === id); return t && !!t.c2c !== c2c ? [{ ...t, c2c: c2c || undefined }] : []; };
  const list = [...set('mwf5fkh8cdadtz', true), ...set('mwf5m8pzmni18z', true), ...set('mwg61s7lq2v1i1', false), ...set('mwg62gtt3ewg4z', false)];
  for (const t of list) if (!t.c2c) delete t.c2c;
  if (list.length) await putTx(list);
  S.settings.fixBlu0825 = true;
  await saveSettings();
  render();
}

// Farbod's answers for 25 Aban: the 85,000,000 and 20,000,000 moved his own money elsewhere (out, not in);
// the vape was 23,300,000 for three (his share 6,300,000; 17,000,000 for two friends, paid back);
// a 190,000 shop purchase was missing.
async function fixBlu0825b() {
  if (S.settings.fixBlu0825b || !S.tx.some(t => t.id === 'mwj3dxksp008ic')) return;
  const now = new Date().toISOString(), at = (h, m) => fromJalali(1405, 8, 25, h, m).toISOString();
  const base = { cp: '', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' };
  const list = [];
  const mv = S.tx.find(t => t.id === 'mwj3dxksp008ic');
  if (mv.dir === 'in') list.push({ ...mv, dir: 'out', type: 'transfer_out', cat: null, desc: 'جابه‌جایی', ts: at(12, 59) });
  const vape = S.tx.find(t => t.id === 'mwg61s7lq2v1i1');
  if (vape && vape.amount === 22300000) {
    list.push({ ...vape, amount: 6300000, desc: 'ویپ، سهم من' });
    list.push({ ...base, id: 'blu0825-vape2', ts: vape.ts, dir: 'out', amount: 17000000, desc: 'ویپ، سهم دوستان', type: 'on_behalf', cat: null });
  }
  for (const x of [
    { ...base, id: 'blu0825-move20', ts: at(10, 57), dir: 'out', amount: 20000000, desc: 'جابه‌جایی', type: 'transfer_out', cat: null },
    { ...base, id: 'blu0825-shop', ts: at(13, 13), dir: 'out', amount: 190000, desc: 'خرید فروشگاه', type: 'expense', cat: 'home' },
  ]) if (!S.tx.some(t => t.id === x.id)) list.push(x);
  if (list.length) await putTx(list);
  S.settings.fixBlu0825b = true;
  await saveSettings();
  render();
}

// The 200,000 courier on 14 Aban was paid with money outside Blu. The expense stays; a matching move in
// from outside Blu is added, so the app balance equals Blu's exactly (no known difference left).
async function fixCourier0814() {
  if (S.settings.fixCourier0814) return;
  const c = S.tx.find(t => t.id === 'mw3l1hosfqqjun');
  if (!c) return;
  if (!S.tx.some(t => t.id === 'courier0814-in')) {
    const now = new Date().toISOString();
    await putTx({ id: 'courier0814-in', ts: new Date(new Date(c.ts).getTime() + 1000).toISOString(), dir: 'in', amount: 200000,
      desc: 'پول بیرون از بلو برای پیک', cp: '', type: 'transfer_in', cat: null, ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' });
  }
  S.settings.fixCourier0814 = true;
  await saveSettings();
  render();
}

// Blu SMS of 25 Aban 16:34 says 4,312,500 rial (431,250 toman); the lunch was typed as 431,500.
async function fixLunch0825() {
  if (S.settings.fixLunch0825) return;
  const t = S.tx.find(x => x.id === 'mwjm6m08o49273');
  if (!t) return;
  if (t.amount === 431500) await putTx({ ...t, amount: 431250 });
  S.settings.fixLunch0825 = true;
  await saveSettings();
}

// The 50,000,000 sent on 27 Aban 13:38 was not card-to-card: Blu's next SMS balance shows no fee taken.
async function fixMove0827() {
  if (S.settings.fixMove0827) return;
  const t = S.tx.find(x => x.sms === 'd9ad765e701f3a5926cc');
  if (!t) return;
  if (t.c2c) { const u = { ...t }; delete u.c2c; await putTx(u); }
  S.settings.fixMove0827 = true;
  await saveSettings();
}

// Blu statement to 27 Aban 21:46: two deposits that came without an SMS — the monthly interest
// (26 Aban 05:36) and a purchase refund (26 Aban 11:15). Every other row matches.
async function fixBlu0827() {
  if (S.settings.fixBlu0827 || !S.tx.some(t => t.sms === 'd9ad765e701f3a5926cc')) return;
  const now = new Date().toISOString(), at = (h, m) => fromJalali(1405, 8, 26, h, m).toISOString();
  const base = { dir: 'in', cp: '', cat: null, ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' };
  const add = [
    { ...base, id: 'blu0827-interest', ts: at(5, 36), amount: 14112.4, desc: 'سود بانکی بلو', type: 'other_in' },
    { ...base, id: 'blu0827-refund', ts: at(11, 15), amount: 78210, desc: 'برگشت پول خرید', type: 'reimburse' },
  ].filter(x => !S.tx.some(t => t.id === x.id));
  if (add.length) await putTx(add);
  S.settings.fixBlu0827 = true;
  await saveSettings();
}

// 27 Aban: 300 dollars at 264,000 toman = 79,200,000. 50,000,000 paid now; the other 29,200,000 follows,
// and its SMS is named the same way when it arrives.
async function fixUsd0827() {
  if (S.settings.fixUsd0827) return;
  const t = S.tx.find(x => x.sms === 'd9ad765e701f3a5926cc');
  if (!t) return;
  await putTx({ ...t, desc: 'خرید ۳۰۰ دلار با نرخ ۲۶۴ هزار، پرداخت اول', type: 'asset', cat: null });
  S.settings.expect = [...(S.settings.expect || []), { dir: 'out', amount: 29200000, desc: 'خرید ۳۰۰ دلار با نرخ ۲۶۴ هزار، بقیهٔ پول', type: 'asset', until: '2026-12-21T00:00:00.000Z' }];
  S.settings.fixUsd0827 = true;
  await saveSettings();
}

// Farbod: the 1,700 dollars held before plus the 300 bought on 27 Aban.
async function fixUsd2000() {
  if (S.settings.fixUsd2000) return;
  const it = (S.settings.assets?.items || []).find(x => x.kind === 'usd');
  if (!it) return;
  if (it.qty === 1700) it.qty = 2000;
  S.settings.fixUsd2000 = true;
  await saveSettings();
}

// Blu statement to 2 Azar 15:39. On 29 Aban the SMS list was processed again from the start: «غذای گربه» got a
// second record, two card-to-card fees were dropped, and the supermarket of 26 Aban lost its name. Repaired here.
async function fixBlu0902() {
  if (S.settings.fixBlu0902 || !S.tx.some(t => t.id === 'sms-m0825a')) return;
  const get = id => S.tx.find(t => t.id === id), put = [];
  for (const id of ['sms-738e54e5deb22183e6b8', 'sms-e2f1f8eb7393cb6b7d47']) { const t = get(id); if (t && !t.c2c) put.push({ ...t, c2c: true }); }
  const sm = get('sms-61c58523b095a8f79f31');
  if (sm && sm.desc === 'صبحانه') put.push({ ...sm, desc: 'سوپر مارکت', type: 'expense', cat: 'home' });
  if (put.length) await putTx(put);
  if (get('mwjm73f6soj2m2')) await delTx('sms-m0825a');
  S.settings.fixBlu0902 = true;
  await saveSettings();
}

// Farbod, 2 Azar: the two package payments received in Azar are for Aban's sessions; and of the 300 dollars
// 100 went back instead of the rest of the money, so 200 dollars for 50,000,000 and nothing more is owed.
async function fixAzar0902() {
  if (S.settings.fixAzar0902) return;
  const put = [];
  for (const id of ['mwr80mqm6q1wp9', 'sms-d5882d9aae937d9480ba']) { const t = S.tx.find(x => x.id === id); if (t && t.period !== '1405-08') put.push({ ...t, period: '1405-08' }); }
  const usd = S.tx.find(x => x.sms === 'd9ad765e701f3a5926cc');
  if (usd) put.push({ ...usd, desc: 'خرید ۲۰۰ دلار، هر دلار ۲۵۰ هزار (۱۰۰ دلار از ۳۰۰ برگشت)' });
  if (put.length) await putTx(put);
  S.settings.expect = (S.settings.expect || []).filter(x => x.amount !== 29200000);
  S.settings.fixAzar0902 = true;
  await saveSettings();
}

// Farbod: the 100 dollars given back were not from the 2,000 held; undo the 1,900 of v92.
async function fixUsdBack() {
  if (S.settings.fixUsdBack) return;
  const it = (S.settings.assets?.items || []).find(x => x.kind === 'usd');
  if (it && it.qty === 1900) it.qty = 2000;
  S.settings.fixUsdBack = true;
  await saveSettings();
}

// Farbod: clothes for two seasons, 180,000,000 in three instalments (50 + 50 + 80 million). A large one-off
// purchase, not living cost: the two paid ones become «خرید بزرگ» and the last one is named when its SMS comes.
async function fixClothes() {
  if (S.settings.fixClothes) return;
  const paid = S.tx.filter(t => t.desc === 'سفارش لباس' && t.amount === 5e7 && t.dir === 'out').sort((a, b) => a.ts.localeCompare(b.ts));
  if (!paid.length) return;
  await putTx(paid.map((t, i) => ({ ...t, type: 'big', cat: null, desc: `لباس دو فصل، قسط ${faDigits(i + 1)} از ۳ (کل ۱۸۰ میلیون)` })));
  S.settings.expect = [...(S.settings.expect || []).filter(x => x.amount !== 8e7), { dir: 'out', amount: 8e7, desc: 'لباس دو فصل، قسط ۳ از ۳ (کل ۱۸۰ میلیون)', type: 'big', until: '2027-03-21T00:00:00.000Z' }];
  S.settings.fixClothes = true;
  await saveSettings();
}

// Blu statement to 4 Azar 11:32. Maryam's fund (20 months × 4,000,000) paid Farbod's turn, 80,000,000 at 10:25,
// which went on the clothes' last instalment at 11:24. It had been typed as an 800,000,000 card-to-card payment;
// that record goes and the deposit comes in. Also the mobile bill (no SMS) and the 11:31 purchase (food).
async function fixBlu0904() {
  if (S.settings.fixBlu0904) return;
  const bad = S.tx.find(t => t.id === 'mwvu51af7qtoyy');
  if (!bad && !S.tx.some(t => t.id === 'sms-cd210e98de286419f132')) return;
  const now = new Date().toISOString(), at = (h, m) => fromJalali(1405, 9, 4, h, m).toISOString();
  const base = { cp: '', cat: null, ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' };
  if (bad && bad.amount === 8e8) await delTx(bad.id);
  const add = [
    { ...base, id: 'blu0904-fund', ts: at(10, 25), dir: 'in', amount: 8e7, desc: 'صندوق مریم، نوبت من (۲۰ ماه × ۴ میلیون)', type: 'fund_payout' },
    { ...base, id: 'blu0904-bill', ts: at(6, 21), dir: 'out', amount: 175100, desc: 'قبض موبایل', type: 'expense', cat: 'digital' },
  ].filter(x => !S.tx.some(t => t.id === x.id));
  const food = S.tx.find(t => t.id === 'sms-cd210e98de286419f132');
  if (food && food.status === 'pending') add.push({ ...food, desc: 'غذا', type: 'expense', cat: 'food', status: 'ok', smsAuto: false });
  if (add.length) await putTx(add);
  S.settings.fixBlu0904 = true;
  await saveSettings();
}

// One-off (1405/09/09): Blu's statement 1–9 Azar matches every record except 22,600 (the SMS-balance gap):
// four card-to-card payments without their 1,100 fee (7 and 8 Azar), the automatic mobile bill of 8,200
// (5 Azar) and a 10,000 card-reader purchase (6 Azar). The 1,106,200 card-to-card of 9 Azar 17:01 comes
// with its SMS; its 1,450 fee is then caught by the SMS-balance check.
async function fixBlu0909() {
  if (S.settings.fixBlu0909) return;
  const ids = ['sms-80751c580ddacbf1b003', 'sms-0aa0c1896488a9f85699', 'sms-4314f759dc8776ec935b', 'sms-8e5906671759d9ae2e88'];
  const pays = ids.map(id => S.tx.find(t => t.id === id)).filter(Boolean);
  if (pays.length < ids.length) return;
  const now = new Date().toISOString(), at = (d, h, m) => fromJalali(1405, 9, d, h, m).toISOString();
  const base = { cp: '', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok', dir: 'out', type: 'expense' };
  const add = [
    { ...base, id: 'blu0909-bill', ts: at(5, 20, 31), amount: 8200, desc: 'قبض موبایل (خودکار)', cat: 'digital' },
    { ...base, id: 'blu0909-pos', ts: at(6, 11, 55), amount: 10000, desc: 'خرید کوچک با کارت‌خوان', cat: 'other' },
  ].filter(x => !S.tx.some(t => t.id === x.id));
  await putTx([...pays.filter(t => !t.c2c).map(t => ({ ...t, c2c: true })), ...add]);
  S.settings.fixBlu0909 = true;
  await saveSettings();
}

// One-off (1405/09/13): Blu's statement 9–13 Azar matches every record except 21,205: nine card-to-card
// payments were read as card purchases, so their fees (11,300 in all) were missing, and a 32,505 refund
// of 12 Azar 11:45 had no SMS.
async function fixBlu0913() {
  if (S.settings.fixBlu0913) return;
  const ids = ['sms-6534d887374d4b99c032', 'sms-1f061d51d37c85dffc48', 'sms-2a8b3b36a430ad2fe9b0', 'sms-1bd1d75d213b25d4b3c2', 'sms-3667f4211eebb6f251f4',
    'sms-9048de1520c54058549d', 'sms-289d25b26930afffe6e7', 'sms-5aab437753e84c92fe80', 'sms-ac216c363203cce1c735'];
  const pays = ids.map(id => S.tx.find(t => t.id === id)).filter(Boolean);
  if (pays.length < ids.length) return;
  const now = new Date().toISOString();
  const add = [{ id: 'blu0913-refund', ts: fromJalali(1405, 9, 12, 11, 45).toISOString(), dir: 'in', amount: 32505, desc: 'برگشت پول از بانک', cp: '', type: 'reimburse', cat: null, ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' }]
    .filter(x => !S.tx.some(t => t.id === x.id));
  await putTx([...pays.filter(t => !t.c2c).map(t => ({ ...t, c2c: true })), ...add]);
  S.settings.fixBlu0913 = true;
  await saveSettings();
}

// One-off (1405/09/18): the 17,000,000 that came with no SMS on 18 Azar was a client's part payment for the
// current package; the 8,000,000 card-to-card of the same evening went to the caster, part of a jewelry invoice
// (bought to sell, not living costs); the other 8,000,000 goes out on Saturday and is named when its SMS comes.
async function fixParts0918() {
  if (S.settings.fixParts0918) return;
  const dep = S.tx.find(t => t.id === 'nosms-b40bb5c72b62510f7acb'), pay = S.tx.find(t => t.id === 'sms-b40bb5c72b62510f7acb');
  if (!dep || !pay) return;
  const put = [];
  // The client's name comes from «زندگی من» (never written here).
  const SID = 'mw64njv22xidky', st = sync.lifeStatus() || {};
  const nm = [...(st.pk || []), ...(st.byGroup || [])].find(x => x.s === SID || x.g === 'impg3')?.name || 'دریافت مراجع';
  if (dep.amount === 17e6) put.push({ ...dep, desc: nm, cp: nm, type: 'income_work', ctx: 'coaching', cat: null, status: 'ok', part: SID });
  if (pay.amount === 8e6) put.push({ ...pay, desc: 'ریخته‌گر، بخشی از فاکتور', cp: 'ریخته‌گر', type: 'inventory', ctx: 'jewelry', cat: null, status: 'ok', smsAuto: false });
  if (put.length) await putTx(put);
  S.settings.expect = [...(S.settings.expect || []).filter(x => !(x.amount === 8e6 && x.ctx === 'jewelry')),
    { dir: 'out', amount: 8e6, desc: 'ریخته‌گر، بقیهٔ فاکتور', type: 'inventory', ctx: 'jewelry', until: '2026-12-21T00:00:00.000Z' }];
  S.settings.fixParts0918 = true;
  await saveSettings();
}

// 5 Azar: Blu cash loan of 55,000,000 (interest waived), 2,275,000 of fees and tax stamp taken at once;
// one repayment of 55,000,000 due 5 Dey. The 2,500,000 tip of 4 Azar was card-to-card (Blu's SMS balance).
async function fixBluLoan() {
  if (S.settings.fixBluLoan) return;
  const now = new Date().toISOString(), at = (h, m) => fromJalali(1405, 9, 5, h, m).toISOString();
  const base = { cp: 'بلو', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' };
  const add = [
    { ...base, id: 'bluloan-in', ts: at(7, 26), dir: 'in', amount: 55e6, desc: 'وام نقدی بلو (بازپرداخت ۵ دی)', type: 'loan_in', cat: null },
    { ...base, id: 'bluloan-fee', ts: at(7, 26), dir: 'out', amount: 2200000, desc: 'کارمزد وام بلو (زیرساخت و اعتبارسنجی)', type: 'expense', cat: 'fees' },
    { ...base, id: 'bluloan-stamp', ts: at(7, 26), dir: 'out', amount: 75000, desc: 'تمبر مالیاتی وام بلو', type: 'expense', cat: 'fees' },
  ].filter(x => !S.tx.some(t => t.id === x.id));
  const tip = S.tx.find(t => t.id === 'sms-792ad5667f486bbff131');
  if (tip && !tip.c2c) add.push({ ...tip, c2c: true });
  if (add.length) await putTx(add);
  S.settings.obligations = [...(S.settings.obligations || []).filter(o => o.label !== 'بازپرداخت وام بلو'), { label: 'بازپرداخت وام بلو', amount: 55e6, until: '1405-10' }];
  S.settings.expect = [...(S.settings.expect || []).filter(x => x.amount !== 55e6), { dir: 'out', amount: 55e6, desc: 'بازپرداخت وام نقدی بلو', type: 'loan_pay', until: '2027-02-20T00:00:00.000Z' }];
  S.settings.fixBluLoan = true;
  await saveSettings();
}

// 5 Azar 09:19: 25,000,000 paid for a purchase made for a friend, who gave 100 dollars in cash for it.
// So the payment is a dollar purchase (250,000 a dollar). Dollars held stay 2,000: 1,900 saved and 100 in hand.
async function fixUsdCash() {
  if (S.settings.fixUsdCash) return;
  const t = S.tx.find(x => x.id === 'sms-0cec74ad6e38b2ce6be6');
  if (!t) return;
  await putTx({ ...t, type: 'asset', cat: null, status: 'ok', smsAuto: false, desc: '۱۰۰ دلار نقد، در ازای خریدی برای یک دوست' });
  const items = S.settings.assets?.items || [], usd = items.filter(x => x.kind === 'usd');
  if (usd.length === 1 && usd[0].qty === 2000) {
    usd[0].qty = 1900; usd[0].label = 'دلار، ذخیره';
    items.push({ id: 'usd-hand', kind: 'usd', qty: 100, label: 'دلار، همراه (نقد)' });
  }
  S.settings.fixUsdCash = true;
  await saveSettings();
}

// What the purchases so far bought: the two dollar buys at 250,000 (Farbod), the silver of 3 Aban at that day's price.
async function fixBuys() {
  if (S.settings.fixBuys) return;
  const put = [], set = (pred, buy) => { const t = S.tx.find(pred); if (t && !t.buy) put.push({ ...t, buy }); };
  set(t => t.sms === 'd9ad765e701f3a5926cc', { kind: 'usd', qty: 200, rate: 250000 });
  set(t => t.id === 'sms-0cec74ad6e38b2ce6be6' && t.type === 'asset', { kind: 'usd', qty: 100, rate: 250000 });
  set(t => t.id === 'mvnk4ju8w8rt6y', { kind: 'silver' });
  if (put.length) await putTx(put);
  if (S.tx.some(t => t.sms === 'd9ad765e701f3a5926cc')) { S.settings.fixBuys = true; await saveSettings(); }
}

// ----- Blu SMS -----
// The iPhone Shortcut sends every Blu SMS to the server (amount, direction, balance, date, time).
// Each one either joins a record already typed (same direction and amount within 36 hours) or becomes a
// record of its own: named from his habits and his «زندگی من» calendar when sure, otherwise left for review.
// After that, the app's balance at the SMS moment is compared with the balance Blu printed in it.
const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
function smsTs(s) {
  const [y, m, d] = s.date.split('-').map(Number), [h, mi] = s.time.split(':').map(Number);
  return fromJalali(y, m, d, h, mi);
}
const smsTwin = (dir, amount, ts) => S.tx.filter(t => t.smsAuto && t.dir === dir && Math.abs(t.amount - amount) < 1 && Math.abs(new Date(t.ts) - ts) < 36 * 36e5)
  .sort((a, b) => Math.abs(new Date(a.ts) - ts) - Math.abs(new Date(b.ts) - ts))[0];

// A payment Farbod said is coming (e.g. the rest of a purchase): the SMS with that exact amount takes its name.
const expected = (s, ts) => (S.settings.expect || []).find(x => x.dir === s.dir && Math.abs(x.amount - s.amount) < 1 && (!x.until || ts.toISOString() <= x.until));
function smsGuess(s, ts) {
  const x = expected(s, ts);
  if (x) return { dir: x.dir, desc: x.desc, type: x.type, cat: x.cat || null, ctx: x.ctx || 'personal', cp: '', status: 'ok' };
  // A deposit the size of a package «زندگی من» is waiting on: name it after that package. The package itself is
  // answered only by the «رسید» tap, which then finds this record and links it instead of counting it twice.
  if (s.dir === 'in') {
    const b = sync.lifeInbox().find(b => Math.abs(b.total - s.amount) < 1000);
    if (b) return { dir: 'in', desc: billDesc(b), type: 'income_work', cat: null, ctx: 'coaching', cp: b.name, status: 'ok' };
  }
  const e = blockAt(S.lifeDays, ts), bk = blockKey(e), where = blockLabel(e);
  const res = suggest(S.tpl, s.amount, ts, { dir: s.dir, limit: 6 });
  for (const r of res) r.score += 3 * blockShare(S.blocks, bk, r.t.key);
  // A pattern that is the usual thing in this block, even when the amount alone did not point to it.
  const B = bk && S.blocks[bk];
  if (B && B.n >= 2) for (const [k, n] of Object.entries(B.by)) {
    if (n < 2 || n / B.n < 0.5) continue;
    const m = S.tpl.find(t => t.key === k && t.dir === s.dir);
    if (!m || s.amount < m.min * 0.5 || s.amount > m.max * 2) continue;
    const r = res.find(x => x.t.key === k), sc = 3 + 3 * n / B.n;
    if (r) r.score = Math.max(r.score, sc); else res.push({ t: m, score: sc });
  }
  res.sort((a, b) => b.score - a.score);
  if (res[0] && res[0].score >= 6) return { ...fromTpl(res[0].t), status: 'ok', where };
  return { dir: s.dir, desc: s.dir === 'out' ? 'برداشت بلو' : 'واریز بلو', type: s.dir === 'out' ? 'expense' : null, cat: null, ctx: 'personal', cp: '', status: 'pending', where };
}

async function absorbSms() {
  if (!canEdit() || !S.settings.startDate) return;
  refresh(); // the «زندگی من» calendar is ready only after sync has started
  const done = { ...(S.settings.smsDone || {}) }, now = new Date().toISOString();
  // An SMS already behind a record (its own or one it joined) is never processed again, even if the
  // «done» list was lost (an older copy of the settings from another device): records are the source of truth.
  const has = new Set(S.tx.filter(t => t.sms).map(t => t.sms));
  const L = sync.smsList().filter(s => !done[s.id] && !has.has(s.id) && !S.tx.some(t => t.id === 'sms-' + s.id) && s.date && s.time && s.amount > 0);
  const put = [];
  // Card-to-card or card purchase, read from Blu's own balances: when the SMS before this one printed a
  // balance, (balance before − amount − balance after) is what the bank took on top; if that equals the
  // card-to-card fee for this amount, the payment was card-to-card. Any bank move without an SMS in
  // between breaks the equality, so nothing is guessed.
  const ALL = sync.smsList().filter(s => s.bal != null && s.date && s.time).sort((a, b) => smsTs(a) - smsTs(b));
  const isC2c = s => { const i = ALL.findIndex(x => x.id === s.id), p = i > 0 ? ALL[i - 1] : null;
    if (!p || s.dir !== 'out' || s.bal == null) return false;
    const fee = Math.round(p.bal - s.amount - s.bal);
    return fee > 0 && fee === c2cFee(s.amount); };
  for (const s of L) {
    const ts = smsTs(s);
    if (ts.toISOString() < S.settings.startDate) { done[s.id] = 'old'; continue; }
    const pool = S.tx.filter(t => !put.some(p => p.id === t.id));
    // A separate SMS for a card-to-card fee: mark the payment it belongs to instead.
    if (s.dir === 'out') {
      const pay = pool.find(t => t.dir === 'out' && !t.feeOf && c2cFee(t.amount) === s.amount && Math.abs(new Date(t.ts) - ts) < 5 * 6e4 && t.amount !== s.amount);
      if (pay) { if (!pay.c2c) put.push({ ...pay, c2c: true }); done[s.id] = pay.id + 'f'; continue; }
    }
    const same = pool.filter(t => t.dir === s.dir && !t.sms && !t.feeOf && !isRound(t) && Math.abs(t.amount - s.amount) < 1 && Math.abs(new Date(t.ts) - ts) < 36 * 36e5)
      .sort((a, b) => Math.abs(new Date(a.ts) - ts) - Math.abs(new Date(b.ts) - ts))[0];
    if (same) { put.push({ ...same, sms: s.id, ts: ts.toISOString(), timeSet: true, ...(isC2c(s) ? { c2c: true } : {}) }); done[s.id] = same.id; continue; }
    const g = smsGuess(s, ts), ex = expected(s, ts);
    if (ex) S.settings.expect = S.settings.expect.filter(y => y !== ex);
    const tx = { id: 'sms-' + s.id, ts: ts.toISOString(), amount: s.amount, ...g, dir: s.dir, src: 'sms', sms: s.id, smsAuto: true, created: now };
    if (isC2c(s)) tx.c2c = true;
    if (tx.type !== 'expense') tx.cat = null;
    if (!tx.where) delete tx.where;
    put.push(tx); done[s.id] = tx.id;
  }
  if (put.length) await putTx(put);
  await chainGaps();
  const gap = await checkSmsBalance();
  if (L.length || JSON.stringify(gap) !== JSON.stringify(S.settings.smsGap ?? null)) {
    S.settings.smsDone = done; S.settings.smsGap = gap;
    await saveSettings();
    render();
  }
}

// Gordan pays a month's students around the 18th of the next month. Each such receipt here (work income named
// «گردان») is sent to «زندگی من» for the month before it arrived (or its own month, when one was set), once per
// month and amount; there it closes that month, so the money-ahead plan stops waiting for it.
async function reportGordan() {
  if (!sync.state.key || !canEdit()) return;
  const sent = { ...(S.settings.gordanSent || {}) }, by = {};
  for (const t of S.tx) {
    if (t.dir !== 'in' || t.type !== 'income_work' || t.status !== 'ok' || !/گردان/.test(t.desc || '')) continue;
    const m = t.period || shiftMonth(monthKey(new Date(t.ts)), -1);
    (by[m] ||= { amount: 0, id: t.id }).amount += t.amount;
  }
  let changed = false;
  for (const [m, x] of Object.entries(by)) {
    if (m < '1405-08' || sent[m] === x.amount) continue;
    await sync.gordanPaid(m, x.amount, x.id); sent[m] = x.amount; changed = true;
  }
  if (changed) { S.settings.gordanSent = sent; await saveSettings(); }
}

// Bank moves that came with no SMS (an automatic bill, a refund, Blu's monthly profit, a lost SMS), found
// from Blu's own numbers: between two SMS, balance after = balance before ± the amount (− the fee of a
// card-to-card). Whatever is left over moved without an SMS, between those two moments, to the toman.
// SMS of the same minute are read as one step (their order is unknown). If the app already has records
// without SMS in that stretch (a fee, a bill typed by hand, a fix), they count first; only what is still
// missing becomes a «منتظر» record with the exact amount, for the user to name. It counts in the balance at
// once, so the app's balance equals the bank's after every SMS. Starts after the last statement checked.
const CHAIN_FROM = '1405-09-13 02:24';
async function chainGaps() {
  const from = S.settings.chainFrom || CHAIN_FROM, seen = { ...(S.settings.chainSeen || {}) };
  const L = sync.smsList().filter(x => x.bal != null && x.date && x.time && x.amount > 0);
  const steps = [];
  for (const x of L) { const k = `${x.date} ${x.time}`, last = steps[steps.length - 1]; if (last && last.k === k) last.list.push(x); else steps.push({ k, list: [x] }); }
  const add = [], now = new Date().toISOString();
  // The balance after a step: with several SMS in one minute, the printed balance nearest to what the step should end at.
  const endOf = (st, prev) => { const want = prev + st.list.reduce((a, x) => a + (x.dir === 'in' ? x.amount : -x.amount), 0);
    return st.list.map(x => x.bal).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0]; };
  let before = steps.length ? steps[0].list[steps[0].list.length - 1].bal : 0;
  for (let i = 1; i < steps.length; i++) {
    const P = steps[i - 1], C = steps[i];
    const prev = before, after = C.list.length > 1 ? endOf(C, prev) : C.list[0].bal;
    before = after;
    if (P.k < from) continue;
    let moved = 0;
    for (const x of C.list) moved += x.dir === 'in' ? x.amount : -x.amount;
    const fromBal = prev;
    let r = Math.round(after - fromBal - moved);
    if (!r) continue;
    const t0 = new Date(smsTs({ date: P.k.slice(0, 10), time: P.k.slice(11) }).getTime() + 59e3), t1 = new Date(smsTs({ date: C.k.slice(0, 10), time: C.k.slice(11) }).getTime() + 59e3);
    const id = 'nosms-' + C.list[0].id;
    // Made once only: one deleted by hand (it was recorded another way) never comes back.
    if (seen[id] || S.tx.some(t => t.id === id)) continue;
    // Records without an SMS already in this stretch (fees ride one second after their payment).
    const known = S.tx.filter(t => !t.sms && t.id !== id && !String(t.id).startsWith('nosms-') && new Date(t.ts) > t0 && new Date(t.ts) <= t1)
      .reduce((a, t) => a + (t.dir === 'in' ? t.amount : -t.amount), 0);
    r = Math.round(r - known);
    if (Math.abs(r) < 1) continue;
    // Exactly the card-to-card fee of a payment in this step: that payment was card-to-card.
    const pays = C.list.map(x => S.tx.find(t => t.sms === x.id)).filter(t => t && t.dir === 'out' && !t.c2c);
    const pay = pays.find(t => c2cFee(t.amount) === -r);
    if (pay) { add.push({ ...pay, c2c: true }); continue; }
    // A card-to-card fee and a move with no SMS in the same stretch (e.g. a deposit came, then a card-to-card):
    // the leftover is round only once the fee is taken out. Bank fees end in 50 or 00; deposits and bills
    // that come without an SMS are whole thousands far more often, so the fee is split off only when that makes
    // the rest a whole thousand and it was not one before.
    const pay2 = r % 1000 ? pays.find(t => (r + c2cFee(t.amount)) % 1000 === 0) : null;
    if (pay2) { add.push({ ...pay2, c2c: true }); r += c2cFee(pay2.amount); }
    // Typed by hand at another hour (same amount, same direction, within a day and a half): already there.
    if (S.tx.some(t => !t.sms && !String(t.id).startsWith('nosms-') && t.amount === Math.abs(r) && (t.dir === 'in') === (r > 0) && Math.abs(new Date(t.ts) - t1) < 36 * 36e5)) continue;
    const ts = new Date(t1.getTime() - 60e3), dir = r > 0 ? 'in' : 'out';
    // The same amount came without an SMS before and was named (an automatic bill): offer that name, still for a tap.
    const twin = S.tx.filter(t => !t.sms && t.status === 'ok' && t.dir === dir && t.amount === Math.abs(r) && t.desc && !t.feeOf).sort((a, b) => b.ts.localeCompare(a.ts))[0];
    add.push({ id, ts: ts.toISOString(), dir, amount: Math.abs(r), desc: twin ? twin.desc : r > 0 ? 'واریز بی‌پیامک' : 'برداشت بی‌پیامک',
      type: twin ? twin.type : r > 0 ? null : 'expense', cat: twin ? twin.cat : null, ctx: 'personal', cp: '', src: 'chain', status: 'pending', nosms: { from: P.k, to: C.k }, created: now });
  }
  if (add.length) {
    for (const t of add) if (t.nosms) seen[t.id] = 1;
    await putTx(add);
    S.settings.chainSeen = seen; await saveSettings();
  }
}

// App balance at the moment of the latest SMS minus the balance Blu printed. A gap equal to a
// card-to-card fee of one payment since the SMS before is fixed on the spot (that payment was card-to-card).
async function checkSmsBalance() {
  const L = sync.smsList().filter(s => s.bal != null && s.date && s.time);
  if (!L.length) return null;
  const last = L[L.length - 1], at = new Date(smsTs(last).getTime() + 59e3);
  if (S.settings.startDate && at.toISOString() < S.settings.startDate) return null;
  let gap = Math.round((balanceAt(S.tx, S.settings, at) - last.bal) * 10) / 10;
  if (gap > 0) {
    const prev = L.length > 1 ? smsTs(L[L.length - 2]) : new Date(at - 864e5);
    const pay = S.tx.find(t => t.dir === 'out' && !t.c2c && !t.feeOf && c2cFee(t.amount) === gap && new Date(t.ts) > prev && new Date(t.ts) <= at);
    if (pay) { await putTx({ ...pay, c2c: true }); gap = 0; }
  }
  return gap ? { gap, at: `${last.date} ${last.time}`, bal: last.bal } : null;
}

// One-off (1405/08/13): Blu's statement to 12 Aban matches every record; only the fee of the
// card-to-card payment of 9 Aban (2,500) was missing.
async function fixBlu0813() {
  if (S.settings.fixBlu0813 || !S.tx.some(t => t.id === 'mvwcn585fbfpwj')) return;
  if (!S.tx.some(t => t.id === 'blu0813-fee')) {
    const now = new Date().toISOString();
    await putTx({ id: 'blu0813-fee', ts: fromJalali(1405, 8, 9, 15, 14).toISOString(), dir: 'out', amount: 2500, desc: 'کارمزد کارت‌به‌کارت', cp: '', type: 'expense', cat: 'fees', ctx: 'personal', src: 'manual', created: now, updated: now, status: 'ok' });
  }
  S.settings.fixBlu0813 = true;
  await saveSettings();
  render();
}

// One-off (1405/08/03): what Seenzhin still owed at the end of Mehr was let go as help.
// Needs the history bundle that separates Seenzhin money (rev 5+), so it also runs after loading it.
async function forgiveSeenzhin() {
  if (S.settings.szForgive || !S.history || (S.history.rev || 1) < 5 || !S.history.months['1405-07']) return;
  const left = Math.round(seenzhinOwed('1405-07'));
  if (left > 0) { S.settings.szForgive = { '1405-07': left }; await saveSettings(); }
}

// One-off (1405/08/02): two coaching payments that arrived on 2 Aban belong to Mehr.
async function fixLateMehr() {
  if (S.settings.fixLateMehr) return;
  const moved = [];
  for (const amt of [36500000, 37500000]) {
    const t = S.tx.find(x => x.dir === 'in' && x.amount === amt && !x.period && txMonth(x) === '1405-08');
    if (!t) continue;
    Object.assign(t, { period: '1405-07', type: 'income_work', ctx: 'coaching', status: 'ok', updated: new Date().toISOString() });
    moved.push(t);
  }
  if (moved.length) await db.putManyTx(moved);
  S.settings.fixLateMehr = true;
  await saveSettings();
}

function refresh() { const own = S.tx.filter(t => !isRound(t)); S.tpl = buildTemplates(own); S.words = buildWords(own); S.lifeDays = sync.lifeDays(); S.blocks = buildBlocks(own, S.lifeDays, templateKey); clearTimeout(moneyTimer); moneyTimer = setTimeout(publishMoney, 2000); }
// This app's half of the shared monthly report with «زندگی من»: work income and living cost per month.
let moneyTimer;
function publishMoney() {
  const rows = monthsSeries(S.history, scoped(), S.settings.startDate).map(m => ({ month: m.key, work: Math.round(m.work || 0), expense: Math.round(m.expense || 0) }));
  sync.publishMoney(rows).catch(() => {});
}

// Self-updating: whenever the app is opened or comes back online, look for a new version and
// switch to it automatically (only while nothing is being typed).
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && S.dayBack) { S.dayBack = 0; if (S.view === 'entry') render(); }
});

function setupUpdates() {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  const idle = () => !$ov.innerHTML && !Number(S.amount) && !(S.what || '').trim();
  const swap = () => { if (reloading) return; if (idle()) { reloading = true; location.reload(); } else setTimeout(swap, 4000); };
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', swap);
  navigator.serviceWorker.register('sw.js').then(reg => {
    swReg = reg;
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    check();
  }).catch(() => {});
}

async function putTx(list) {
  list = [].concat(list);
  const now = new Date().toISOString();
  for (const t of list) {
    t.updated = now;
    const i = S.tx.findIndex(x => x.id === t.id);
    if (i >= 0) S.tx[i] = t; else S.tx.push(t);
  }
  const { put, drop } = syncRoundUps(list, now);
  const fee = syncFees(list, now);
  put.push(...fee.put); drop.push(...fee.drop);
  await db.putManyTx([...list, ...put]);
  for (const id of drop) await db.deleteTx(id);
  refresh();
  if (list.some(t => t.part) || Object.keys(S.settings.partsSent || {}).length) syncParts();
}

async function delTx(id) {
  const gone = S.tx.filter(t => t.id === id || t.ru === id || t.feeOf === id).map(t => t.id);
  S.tx = S.tx.filter(t => !gone.includes(t.id));
  for (const x of gone) await db.deleteTx(x);
  refresh();
  syncParts();
}

// Blu «رند»: every card purchase is rounded up to the next step and the difference goes to the Box.
// Each expense gets a hidden companion «رند بلو» saving so the balance stays equal to Blu's.
const isRound = t => t.src === 'roundup';
function roundFor(t) {
  const st = S.settings;
  // Bank fees are taken by Blu itself and are not rounded into the Box.
  if (!st.roundUp || t.type !== 'expense' || t.cat === 'fees' || t.src !== 'manual' || !st.roundSince || t.created < st.roundSince) return null;
  const step = st.roundStep || 100000, r = (step - t.amount % step) % step;
  return r;
}
function syncRoundUps(list, now) {
  const put = [], drop = [];
  for (const t of list) {
    if (isRound(t)) continue;
    const want = roundFor(t);
    const c = S.tx.find(x => x.ru === t.id);
    if (want == null) { if (c && t.type !== 'expense') drop.push(c.id); continue; }
    if (!want) { if (c) drop.push(c.id); continue; }
    const comp = { ...(c || { id: newId(), created: now }), ru: t.id, src: 'roundup', dir: 'out', type: 'asset', cat: null, ctx: 'personal',
      amount: want, desc: 'رند بلو', cp: 'باکس بلو', ts: new Date(new Date(t.ts).getTime() + 1000).toISOString(), status: 'ok', updated: now };
    const i = S.tx.findIndex(x => x.id === comp.id);
    if (i >= 0) S.tx[i] = comp; else S.tx.push(comp);
    put.push(comp);
  }
  if (drop.length) S.tx = S.tx.filter(x => !drop.includes(x.id));
  return { put, drop };
}

// Card-to-card: a payment marked c2c gets its Blu fee as a companion record that follows it
// (amount changes recompute it, deleting the payment deletes it).
function syncFees(list, now) {
  const put = [], drop = [];
  for (const t of list) {
    if (isRound(t) || t.feeOf) continue;
    const want = t.c2c && t.dir === 'out' ? c2cFee(t.amount) : 0;
    const c = S.tx.find(x => x.feeOf === t.id);
    if (!want) { if (c) drop.push(c.id); continue; }
    const comp = { ...(c || { id: t.id + 'f', created: now, src: 'manual' }), feeOf: t.id, dir: 'out', type: 'expense', cat: 'fees', ctx: 'personal',
      amount: want, desc: 'کارمزد کارت‌به‌کارت', cp: '', ts: new Date(new Date(t.ts).getTime() + 1000).toISOString(), status: 'ok', updated: now };
    if (t.period) comp.period = t.period; else delete comp.period;
    const i = S.tx.findIndex(x => x.id === comp.id);
    if (i >= 0) S.tx[i] = comp; else S.tx.push(comp);
    put.push(comp);
  }
  if (drop.length) S.tx = S.tx.filter(x => !drop.includes(x.id));
  return { put, drop };
}

const saveSettings = () => db.set('settings', S.settings);
const saveRules = () => db.set('rules', S.rules);

// From the start date on, only new data counts; older history is kept only as memory for suggestions.
const live = t => S.settings.showHistory || !S.settings.startDate || t.ts >= S.settings.startDate;
const scoped = () => S.tx.filter(live);
const pendingList = () => S.tx.filter(t => t.status === 'pending' && live(t));

// ---------- helpers ----------
const toAscii = s => String(s || '').replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const parseAmount = s => Number(toAscii(s).replace(/[^\d.]/g, '')) || 0;

function entryDate() {
  const d = new Date();
  d.setDate(d.getDate() - S.dayBack);
  return d;
}

function roundNote(t) {
  const c = S.tx.find(x => x.ru === t.id);
  return c ? `، رند ${esc(fmtShort(c.amount))}` : '';
}

function subtitle(t) {
  if (!t.type) return 'نیاز به بررسی';
  if (t.type === 'expense') return t.cat ? CATEGORIES[t.cat].label : 'خرج';
  return TYPES[t.type].label;
}

const dotColor = t => t.type === 'expense' ? (CATEGORIES[t.cat] || CATEGORIES.other).color
  : t.dir === 'in' ? '#34c759' : '#8e8e93';

const isTransfer = t => t.type === 'transfer_in' || t.type === 'transfer_out';
function amountHtml(t) {
  const cls = isTransfer(t) ? 'neutral' : t.dir === 'in' ? 'in' : '';
  return `<span class="amt ${cls}">${t.dir === 'in' ? '+' : ''}${fmt(t.amount)}</span>`;
}

function fromTemplate(m, amount, ts) {
  return {
    id: newId(), ts: ts.toISOString(), dir: m.dir, amount,
    desc: m.desc, cp: m.cp || '', type: m.type, cat: m.type === 'expense' ? m.cat : null, ctx: m.ctx || 'personal',
    status: m.type === 'expense' && !m.cat ? 'pending' : 'ok', src: 'manual', created: new Date().toISOString(),
  };
}

let toastTimer = null;
function toast(text, undo) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>واگرد</button>' : ''}`;
  document.body.appendChild(el);
  if (undo) el.querySelector('button').onclick = async () => { el.remove(); await undo(); render(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), undo ? 5000 : 2500);
}

// ---------- motion ----------
const REDUCED = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
let animTimer = null;
const easeOut = t => 1 - Math.pow(1 - t, 3);

// Count numbers up from zero; roll the balance digits like an odometer.
// Big numbers read like the reference: the whole part bright, decimals and units faded.
const NICE = '.b-hero, .b-value, .bc-total, .mb-num, .tl-self';
function niceNum(el) {
  el.innerHTML = esc(el.textContent)
    .replace(/(٫[۰-۹]+)/, '<span class="dim">$1</span>')
    .replace(/\s?(میلیون|میلیارد|هزار|٪)/, '<span class="unit">$1</span>');
}

function animateNumbers(root) {
  root.querySelectorAll('[data-cu]').forEach(el => {
    const to = Number(el.dataset.cu), f = el.dataset.f;
    if (!to || el.dataset.raw) return;
    const show = v => { el.textContent = f === 'int' ? faDigits(Math.round(v)) : f === 'full' ? fmt(v) : f === 'ring' ? ringNum(v, +el.dataset.div) : fmtShort(v); if (el.matches(NICE)) niceNum(el); };
    const t0 = performance.now(), dur = 700;
    const step = now => { const k = Math.min(1, (now - t0) / dur); show(to * easeOut(k)); if (k < 1) requestAnimationFrame(step); };
    show(0); requestAnimationFrame(step);
  });
  root.querySelectorAll('[data-odo]').forEach(odometer);
}

// Odometer: every digit rolls from the value you saw last time to the value now, so a change is
// visible the moment the screen opens. Unchanged digits stay still; a chip shows the difference.
const DIG = '۰۱۲۳۴۵۶۷۸۹';
// «+۵۶٫۲ میلیون» as plain text: the sign sits inside the number's isolate, so it never drifts to the unit's side.
const sgnShort = v => v < 0 ? fmtShort(v) : fmtShort(v).replace('\u2066', '\u2066+');
// «−۲۵۰ هزار»: sign glued to the digits in their own LTR island, the unit after them.
const signedShort = (v, plus = v > 0) => { const [n, ...u] = fmtShort(Math.abs(v)).split(' '); return `<bdi dir="ltr">${plus ? '+' : '−'}${n}</bdi> ${u.join(' ')}`; };
function odometer(el) {
  const to = Number(el.dataset.odo), key = 'odo:' + (el.dataset.odoKey || 'bal');
  const prev = Number(LS(key) ?? NaN);
  try { localStorage.setItem(key, String(to)); } catch {}
  // Same value as last time: roll in from zero like before. Changed: roll from the old value.
  const changed = Number.isFinite(prev) && prev !== to, from = changed ? prev : 0;
  const text = fmt(to), old = [...fmt(Math.abs(from))].filter(c => DIG.includes(c));
  const cut = text.lastIndexOf(',');
  const nd = [...text].filter(c => DIG.includes(c)).length;
  let di = 0;
  el.innerHTML = [...text].map((ch, i) => {
    if (!DIG.includes(ch)) return `<span${cut >= 0 && i >= cut ? ' class="dim"' : ''}>${ch}</span>`;
    const back = nd - 1 - di++, o = old[old.length - 1 - back];
    const fromD = o ? DIG.indexOf(o) : 0, toD = DIG.indexOf(ch);
    return `<span class="odo${cut >= 0 && i > cut ? ' dim' : ''}"><span class="odo-w">${ch}</span><span class="odo-strip" data-f="${fromD}" data-d="${toD}" style="transform:translateY(${-fromD * 10}%)">${[...DIG].map(d => `<span>${d}</span>`).join('')}</span></span>`;
  }).join('');
  const diff = to - from;
  if (changed && Math.abs(diff) >= 1 && !REDUCED() && !el.dataset.noChip) {
    const chip = document.createElement('span');
    chip.className = 'odo-chip ' + (diff > 0 ? 'up' : 'down');
    chip.innerHTML = signedShort(diff);
    el.parentElement.appendChild(chip);
    el.closest('.b-primary')?.classList.add(diff > 0 ? 'glow-up' : 'glow-down');
    setTimeout(() => chip.remove(), 3200);
  }
  if (REDUCED()) { el.querySelectorAll('.odo-strip').forEach(st => { st.style.transform = `translateY(${-st.dataset.d * 10}%)`; }); return; }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    let k = 0;
    el.querySelectorAll('.odo-strip').forEach(st => {
      if (st.dataset.f === st.dataset.d && changed) return;
      st.style.transitionDelay = `${120 + k++ * 55}ms`;
      st.style.transform = `translateY(${-st.dataset.d * 10}%)`;
    });
  }));
}

// ---------- render ----------
const isWide = () => window.innerWidth >= 820;

function render() {
  const n = pendingList().length + sync.lifeInbox().length + sync.coachInbox().length;
  const entry = S.view === 'entry' || !S.settings.startDate;
  document.body.classList.toggle('no-tabs', entry);
  const tabs = [['dash', 'chart', 'خلاصه'], ['an', 'spark', 'تحلیل'], ['assets', 'coins', 'دارایی'], ['list', 'list', 'تراکنش‌ها'], ['settings', 'gear', 'تنظیمات']];
  $tabs.innerHTML = entry ? '' : `<div class="inner">${tabs.map(([v, ic, l]) =>
    `<button data-act="tab" data-v="${v}" class="${S.view === v ? 'on' : ''}">${ICON[ic]}<span>${l}</span>${v === 'list' && n ? `<i class="badge">${faDigits(n)}</i>` : ''}</button>`).join('')}</div>`;
  const views = { entry: viewEntry, list: viewList, dash: viewDash, an: viewAnalysis, settings: viewSettings, assets: viewAssets };
  const fresh = S.view !== S.shownView || S.month !== S.shownMonth;
  $tabs.classList.toggle('pop', S.view !== S.shownView);
  S.shownView = S.view; S.shownMonth = S.month;
  $app.innerHTML = views[S.view]();
  $app.querySelectorAll(NICE).forEach(niceNum);
  if (fresh && !REDUCED()) {
    $app.classList.remove('anim'); void $app.offsetWidth; $app.classList.add('anim');
    clearTimeout(animTimer); animTimer = setTimeout(() => $app.classList.remove('anim'), 1400);
    animateNumbers($app);
  }
  if (S.view === 'list') setTimeout(() => { S.lastId = null; }, 1500);
  if (S.view === 'list') bindList();
  if (S.view === 'an') { bindCarousel(); bindTrend(); }
  if (S.view === 'assets') bindMarketChart();
  if (S.view === 'entry' && S.step === 'what') bindWhat();
  if (S.view === 'entry' && S.step === 'amount') bindAmount();
}

// Page header with a quick way back to entry (entry itself is not a tab).
function pageHead(title, extra = '') {
  return `<div class="page-head"><h1 class="large">${title}</h1><div class="row">${extra}<button class="icon-round refresh" data-act="refresh" aria-label="به‌روزرسانی">${ICON.refresh}</button>${canEdit() ? `<button class="add-pill" data-act="go-entry">${ICON.add}<span>ثبت</span></button>` : ''}</div></div>`;
}

// iPad is for reading: analysis and reports only. Recording happens on the phone, unless editing is
// switched on for this device in Settings. Kept in localStorage so a backup from the phone never changes it.
const LS = k => { try { return localStorage.getItem(k); } catch { return null; } };
const isTablet = () => LS('deviceRole') ? LS('deviceRole') === 'tablet' : Math.min(screen.width, screen.height) >= 700;
const canEdit = () => !isTablet() || LS('editHere') === '1';
const readOnlyToast = () => toast('آیپد فقط برای دیدن است');

// ----- Entry: «چقدر؟» then «برای چی؟» -----
function viewEntry() {
  if (!S.settings.startDate) {
    return `<div class="view">
      <h1 class="large">شروع</h1>
      <div class="group"><div class="cell col">
        <p class="foot" style="margin:0 0 10px">موجودی بلو در لحظهٔ شروع.</p>
        <input class="field" id="start-bal" inputmode="numeric" placeholder="موجودی بلو (تومان)">
      </div><div class="cell col">
        <div class="cell" style="padding:0 0 10px"><span>از تاریخ</span><input class="bare end" id="start-date" inputmode="numeric" value="${formatJalali(new Date())}"></div>
        <input class="field" id="start-pw" dir="ltr" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="رمز اطلاعات قبلی (اختیاری)">
      </div></div>
      <button class="btn-primary" data-act="start">شروع</button>
      <button class="btn-plain" data-act="go-settings">اتصال با کد همگام‌سازی یا وارد کردن فایل</button>
    </div>`;
  }
  const amt = Number(S.amount || 0);
  const top = `<div class="entry-top">
      <button class="today${S.dayBack ? ' back' : ''}" data-act="day">${S.dayBack ? ICON.back : ''}<span>${esc(dayLabel(entryDate()).replace('امروز، ', ''))}</span></button>
      <button class="icon-round" data-act="tab" data-v="${isWide() ? 'dash' : 'dash'}" aria-label="خلاصه">${ICON.chart}</button>
    </div>`;
  if (S.step === 'what') {
    return `<div class="view entry">${top}
      <div class="hero-amt small" data-act="back"><div class="stripes"></div><span class="b-pill" id="what-dir">${guess(S.what, S.dir).dir === 'in' ? 'دریافت' : 'پرداخت'}</span><div class="hero-num">${fmt(amt)}</div></div>
      <h2 class="ask">برای چی؟</h2>
      <div class="what-box ${S.what ? 'has' : ''}"><span class="rot" aria-hidden="true"><span id="rot-word">سوپرمارکت</span></span><input id="what" class="what-input" aria-label="برای چی؟" autocomplete="off" enterkeyhint="done" value="${esc(S.what)}"></div>
      <div id="what-guess">${guessHtml()}</div>
      <div id="what-pk">${pkBoxHtml(S.what, S.pkPick, Number(S.amount || 0), 'data-act="pk"')}</div>
      <div id="what-chips">${whatChips()}</div>
      <button class="btn-big what-save" data-act="save-what">ثبت</button>
      <div id="what-ac"></div>
    </div>`;
  }
  return `<div class="view entry">${top}
    <label class="hero-amt" for="amt">
      <div class="stripes"></div>
      <span class="b-pill">${S.linkWhat ? `چقدر؟، ${esc(S.linkWhat)}` : 'چقدر؟'}</span>
      <input id="amt" class="amt-input" inputmode="numeric" enterkeyhint="next" autocomplete="off" placeholder="۰" value="${amt ? fmt(amt) : ''}">
      <div class="hero-words" id="amt-words">${amt ? esc(tomanWords(amt)) : 'تومان'}</div>
    </label>
    <div class="entry-actions">
      <button class="btn-side" data-act="next" data-dir="in">دریافت</button>
      <button class="btn-big" data-act="next" data-dir="out">ادامه</button>
    </div>
  </div>`;
}

// ----- A deposit for a client's package in «زندگی من» (paid whole or in parts) -----
// The packages still owed (life_status.pk: per client, value and what came in parts so far) are matched by
// name: «سارا» finds «سارا و دوستان». One match is picked at once (a tap drops it); several are offered.
const PK_SKIP = new Set(['و', 'از', 'به', 'برای', 'جلسه', 'جلسه‌های', 'جلسات', 'دوره', 'دورهٔ', 'واریز', 'پول', 'خانواده', 'آقای', 'خانم']);
const pkAll = () => (sync.lifeStatus()?.pk || []).filter(x => x.total - x.got >= 1000);
function pkMatch(text) {
  const words = norm(text).split(/\s+/).filter(w => w.length >= 2 && !PK_SKIP.has(w));
  if (!words.length) return [];
  // The group's name and each member's name: a member's first name finds the group they train in.
  return pkAll().filter(x => { const nw = norm([x.name, ...(x.members || [])].join(' ')).split(/\s+/).filter(w => !PK_SKIP.has(w)); return words.some(w => nw.some(n => n === w || (w.length >= 3 && n.startsWith(w)))); })
    .sort((a, b) => a.start.localeCompare(b.start));
}
// The package picked: 'none' after a tap that dropped it, else the tap's choice, else the only match.
function pkPicked(pick, text) {
  const M = pkMatch(text);
  if (pick === 'none') return null;
  if (pick && M.some(x => x.s === pick)) return pick;
  if (pick && pkAll().some(x => x.s === pick)) return pick;
  return M.length === 1 ? M[0].s : null;
}
function pkBoxHtml(text, pick, amount, act) {
  const M = pkMatch(text), sel = pkPicked(pick, text);
  const cur = sel && !M.some(x => x.s === sel) ? pkAll().filter(x => x.s === sel) : [];
  const L = [...M, ...cur];
  if (!L.length) return '';
  return `<div class="pk-box">${L.map(x => { const on = x.s === sel, after = Math.min(x.total, x.got + (amount || 0));
    return `<button class="pk-row${on ? ' on' : ''}" ${act}="${esc(x.s)}"><i class="pk-tick">${on ? '✓' : ''}</i><span class="grow"><b>${esc(x.name)}</b>
      <small>${x.next ? `دورهٔ بعد، ${faDigits(x.size)} جلسه از ${esc(jDay(x.start))} (پیش‌پرداخت؛ دوره در «زندگی من» خودش ساخته می‌شود): ${fmtShort(x.total)}` : `دورهٔ ${faDigits(x.size)} جلسه از ${esc(jDay(x.start))}: ${x.got ? `${fmtShort(x.got)} از ${fmtShort(x.total)} رسیده` : `${fmtShort(x.total)}، هنوز چیزی نرسیده`}`}${on && amount ? `؛ با این واریز ${fmtShort(after)} از ${fmtShort(x.total)}${x.got + amount > x.total + 999 ? `، ${fmtShort(x.got + amount - x.total)} بیشتر از دوره` : ''}` : ''}</small></span></button>`; }).join('')}
    <p class="pk-foot">${sel ? 'این واریز در «زندگی من» روی همین دوره می‌نشیند. دوره وقتی پرداخت‌شده می‌شود که جمع واریزها به مبلغش برسد.' : 'برای وصل کردن به دورهٔ مراجع، بزن.'}</p></div>`;
}
// Keeps «زندگی من» told about every linked deposit: sent once per amount, taken back (0) when the record is
// deleted, unlinked or moved to another package.
async function syncParts() {
  if (!sync.state.key) return;
  const sent = { ...(S.settings.partsSent || {}) }, now = {};
  for (const t of S.tx) if (t.part && t.dir === 'in' && t.status !== 'void') now[t.id] = { s: t.part, a: t.amount };
  let changed = false;
  for (const [id, x] of Object.entries(now)) {
    const o = sent[id];
    if (o && o.s === x.s && o.a === x.a) continue;
    if (o && o.s !== x.s) await sync.partPay(id + '_' + o.s, o.s, 0);
    await sync.partPay(id, x.s, x.a); sent[id] = x; changed = true;
  }
  for (const [id, o] of Object.entries(sent)) if (!now[id]) { await sync.partPay(id, o.s, 0); delete sent[id]; changed = true; }
  if (changed) { S.settings.partsSent = sent; await saveSettings(); }
}
// Fields a deposit gets when it is linked to a package.
const pkFields = (sel, typed = '') => { const x = pkAll().find(p => p.s === sel) || (sync.lifeStatus()?.pk || []).find(p => p.s === sel);
  if (!x) return {};
  // «سارا» becomes «سارا و دوستان»; anything longer the user wrote stays as written.
  const short = !typed.trim() || norm(x.name).includes(norm(typed).trim());
  return { part: sel, type: 'income_work', ctx: 'coaching', cp: x.name, cat: null, ...(short ? { desc: x.name } : {}) }; };

// Work out what a short description means: his own records first (exact, then the same text with a typo),
// then the words he has used before, then the built-in keyword list.
const pinCat = (desc, cat) => (S.settings.catPick || {})[descKey(desc)] || cat;
// Category from the words he has used before; the keyword list wins when some words are new to the app.
function smartCat(text, kwCat) {
  const w = catFromWords(S.words || new Map(), text);
  return pinCat(text, w && (w.full || !kwCat) ? w.cat : kwCat);
}
function fromTpl(m) { return { dir: m.dir, type: m.type, cat: m.type === 'expense' ? pinCat(m.desc, m.cat) : m.cat, ctx: m.ctx, cp: m.cp, desc: m.desc, sure: true }; }
function guess(text, dirHint) {
  const t = text.trim();
  if (!t) return { dir: dirHint, type: dirHint === 'out' ? 'expense' : null, cat: null, ctx: 'personal', cp: '', desc: '', sure: false };
  const dirs = [dirHint, dirHint === 'out' ? 'in' : 'out'];
  for (const dir of dirs) {
    const m = bestTemplateForText(S.tpl, t, dir);
    if (m) return fromTpl(m);
  }
  for (const dir of dirs) {
    const m = S.tpl.filter(x => x.dir === dir && sameText(x.desc, t)).sort((a, b) => b.count - a.count)[0];
    if (m) return fromTpl(m);
  }
  const ac = complete(S.tpl, t, dirHint).concat(complete(S.tpl, t, dirHint === 'out' ? 'in' : 'out'));
  if (ac.length === 1 || (ac.length && norm(ac[0].desc).startsWith(norm(t)) && t.length >= 3)) return fromTpl(ac[0]);
  const rIn = inferFromText(t, 'in'), rOut = inferFromText(t, 'out');
  const cat = rOut.type === 'expense' ? smartCat(t, rOut.cat) : null;
  if (dirHint === 'in' || (rIn.type && !(rOut.type === 'expense' && cat))) {
    return { dir: 'in', type: rIn.type, cat: null, ctx: rIn.ctx, cp: rIn.type ? t : '', desc: t, sure: !!rIn.type };
  }
  return { dir: 'out', type: rOut.type || 'expense', cat, ctx: rOut.ctx, cp: '', desc: t, sure: rOut.type !== 'expense' || !!cat };
}

function guessHtml() {
  const g = guess(S.what, S.dir);
  if (!S.what.trim()) return '<p class="hint-line">بنویس و «ثبت» را بزن. اپ خودش دسته را پیدا می‌کند.</p>';
  if ((g.dir === 'in' || S.dir === 'in') && pkPicked(S.pkPick, S.what)) return `<div class="guess"><i class="dot" style="background:#34c759"></i><span>دریافت، درآمد مراجع</span></div>`;
  const what = g.type === 'expense' ? (g.cat ? CATEGORIES[g.cat].label : 'بعداً دسته‌بندی می‌شود') : g.type ? TYPES[g.type].label : 'بعداً بررسی می‌شود';
  return `<div class="guess ${g.sure ? '' : 'unsure'}"><i class="dot" style="background:${g.type === 'expense' && g.cat ? CATEGORIES[g.cat].color : g.dir === 'in' ? '#34c759' : '#c7c7cc'}"></i>
    <span>${g.dir === 'in' ? 'دریافت' : 'پرداخت'}، ${esc(what)}</span>
    <button class="link small" data-act="flip-dir">${g.dir === 'in' ? 'پرداخت بود؟' : 'دریافت بود؟'}</button></div>`;
}

// «کی؟»: typed at night or for an earlier day, the clock time is not when the money was spent.
// Nothing is picked for him: untouched, the clock time of the entry is kept; one tap sets the part of the day.
const needPart = () => S.dayBack > 0 || new Date().getHours() >= 20;
const curPart = () => S.part ?? null;
// Card-to-card: on by itself when this kind of payment was card-to-card most times before.
const curC2c = g => g.dir === 'out' && (S.c2c ?? usuallyC2c(S.words || new Map(), S.what));
function whatChips() {
  const g = guess(S.what, S.dir), p = curPart(), on = curC2c(g);
  const part = needPart() ? `<div class="chips"><span class="chips-l">کی؟</span>${PARTS.map((l, i) =>
    `<button class="chip${p === i ? ' on' : ''}" data-act="part" data-v="${i}">${l}</button>`).join('')}</div>` : '';
  const c2c = g.dir === 'out' ? `<div class="chips"><button class="chip${on ? ' on' : ''}" data-act="c2c">کارت‌به‌کارت${on ? `، کارمزد ${iso(fmt(c2cFee(Number(S.amount || 0))))}` : ''}</button></div>` : '';
  return part + c2c;
}
// The moment of a quick entry: the chosen part of the day, never later than now.
function whatTime() {
  let ts = entryDate(), set = false;
  const p = needPart() ? curPart() : null;
  if (p != null && !(S.dayBack === 0 && p === 3)) {
    ts.setHours(PART_HOUR[p][0], PART_HOUR[p][1], 0, 0);
    if (ts > new Date()) ts = new Date();
    set = true;
  }
  return { ts, set };
}

// The account starts the moment the balance is entered.
function startDay() { return new Date(); }

function bindAmount() {
  const input = document.getElementById('amt');
  if (!input) return;
  input.focus();
  input.addEventListener('input', () => {
    const v = parseAmount(input.value);
    S.amount = v ? String(Math.min(v, 9e12)) : '';
    input.value = v ? fmt(v) : '';
    input.setSelectionRange(input.value.length, input.value.length);
    document.getElementById('amt-words').textContent = v ? tomanWords(v) : 'تومان';
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); goWhat('out'); } });
}

// Called from a tap or key press, so iOS keeps the keyboard open while focus moves.
function goWhat(dir) {
  if (!Number(S.amount)) { document.getElementById('amt')?.focus(); return; }
  S.dir = S.linkWhat ? (S.dir || dir) : dir; S.step = 'what'; S.what = S.linkWhat || ''; S.linkWhat = null; S.part = null; S.c2c = null;
  render();
}

const EXAMPLES = ['سوپرمارکت', 'بنزین', 'ناهار', 'کلاس', 'اجاره', 'قهوه', 'هدیه'];
let rotTimer = null;
function startRotate() {
  clearInterval(rotTimer);
  let i = 0;
  rotTimer = setInterval(() => {
    const el = document.getElementById('rot-word');
    if (!el) return clearInterval(rotTimer);
    i = (i + 1) % EXAMPLES.length;
    el.classList.remove('in');
    void el.offsetWidth;
    el.textContent = EXAMPLES[i];
    el.classList.add('in');
  }, 1800);
}

function bindWhat() {
  const input = document.getElementById('what');
  if (!input) return;
  input.focus();
  startRotate();
  input.addEventListener('input', () => {
    S.what = input.value;
    input.parentElement.classList.toggle('has', !!S.what);
    S.pkPick = null;
    document.getElementById('what-guess').innerHTML = guessHtml();
    document.getElementById('what-pk').innerHTML = pkBoxHtml(S.what, null, Number(S.amount || 0), 'data-act="pk"');
    document.getElementById('what-dir').textContent = guess(S.what, S.dir).dir === 'in' ? 'دریافت' : 'پرداخت';
    document.getElementById('what-chips').innerHTML = whatChips();
    const ac = S.what.trim() ? complete(S.tpl, S.what, S.dir).concat(complete(S.tpl, S.what, S.dir === 'out' ? 'in' : 'out')).slice(0, 4) : [];
    document.getElementById('what-ac').innerHTML = ac.length ? `<div class="group">${ac.map(m =>
      `<button class="cell" data-act="pick-what" data-key="${esc(m.key)}"><span>${esc(m.desc)}</span><small>${esc(subtitle(m))}</small></button>`).join('')}</div>` : '';
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveWhat(); } });
  // Tapping a chip keeps the keyboard open.
  document.getElementById('what-chips').addEventListener('mousedown', e => e.preventDefault());
}

async function saveWhat(m) {
  const amount = Number(S.amount || 0);
  if (!amount) return;
  const g = m ? fromTpl(m) : guess(S.what, S.dir);
  const { ts, set } = whatTime(), c2c = curC2c(g);
  if (g.dir === 'in' && g.ctx === 'seenzhin') { S.step = 'amount'; S.what = ''; return seenzhinChoice(amount, ts); }
  const desc = g.desc || (g.type === 'expense' && g.cat ? CATEGORIES[g.cat].label : 'بدون توضیح');
  const pkSel = !m && (g.dir === 'in' || S.dir === 'in') ? pkPicked(S.pkPick, S.what) : null;
  if (pkSel) g.dir = 'in';
  const tx = {
    id: newId(), ts: ts.toISOString(), dir: g.dir, amount, desc, cp: g.cp || '', type: g.type,
    cat: g.type === 'expense' ? g.cat : null, ctx: g.ctx || 'personal', src: 'manual', created: new Date().toISOString(),
    ...(pkSel ? pkFields(pkSel, S.what) : {}),
  };
  S.pkPick = null;
  tx.status = !tx.type || (tx.type === 'expense' && !tx.cat) ? 'pending' : 'ok';
  if (set) tx.timeSet = true;
  if (c2c) tx.c2c = true;
  if (S.linkPeriod && S.linkPeriod !== monthKey(ts)) tx.period = S.linkPeriod;
  S.linkPeriod = null;
  S.step = 'amount'; S.what = ''; S.amount = ''; S.part = null; S.c2c = null;
  // Already here from a Blu SMS? Give that record its name instead of counting the money twice.
  const twin = smsTwin(tx.dir, amount, ts);
  if (twin) {
    const { id, ts: _t, src, created, timeSet, ...what } = tx;
    const done = { ...twin, ...what, smsAuto: false };
    S.lastId = twin.id;
    render();
    await putTx(done);
    return toast(`ثبت شد، ${tx.desc}؛ همان پیامک ساعت ${faDigits(hhmm(new Date(twin.ts)))}`, async () => { await putTx(twin); });
  }
  S.lastId = tx.id;
  render();
  await putTx(tx);
  toast(`ثبت شد، ${tx.desc}${c2c ? ` و کارمزد ${fmt(c2cFee(amount))}` : ''}`, async () => { await delTx(tx.id); });
}

async function commitNew(tx) {
  await putTx(tx);
  S.amount = '';
  S.dayBack = 0;
  render();
  toast(`ثبت شد، ${tx.desc}`, async () => { await delTx(tx.id); });
}

async function useTemplate(key, amount, ts) {
  const m = S.tpl.find(t => t.key === key);
  if (!m) return;
  if (m.dir === 'in' && m.ctx === 'seenzhin') return seenzhinChoice(amount, ts);
  await commitNew(fromTemplate(m, amount, ts));
}

function seenzhinChoice(amount, ts) {
  openSheet(`<div class="sheet-nav"><span></span><b>Seenzhin</b><button class="link" data-close>لغو</button></div>
    <p class="foot">${fmt(amount)} تومان</p>
    <div class="group">
      <button class="cell" data-act="sz" data-v="reimburse"><span>پس گرفتن پولی که داده بودم</span>${ICON.chevL}</button>
      <button class="cell" data-act="sz" data-v="share"><span>سهم من از فروش</span>${ICON.chevL}</button>
    </div>`, {
    sz: async v => {
      const t = v === 'reimburse'
        ? { dir: 'in', cp: 'Seenzhin', ctx: 'seenzhin', type: 'reimburse', desc: 'Seenzhin' }
        : { dir: 'in', cp: 'Seenzhin', ctx: 'jewelry', type: 'income_work', desc: 'Seenzhin — سهم فروش' };
      closeSheet();
      await commitNew(fromTemplate({ ...t, cat: null }, amount, ts));
    },
  });
}

// ----- Transaction sheet -----
let F = null;
function openTxSheet(init) {
  const d = init.ts ? new Date(init.ts) : entryDate();
  const j = toJalali(d);
  F = {
    id: init.id || null, dir: init.dir, amount: init.amount || 0, desc: init.desc || '', cp: init.cp || '',
    type: init.type ?? (init.dir === 'out' ? 'expense' : 'income_work'), cat: init.cat || null, ctx: init.ctx || 'personal',
    date: `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`,
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    touched: !!init.id, bank: init.bank || null, more: false, period: init.period || '',
    c2c: !!init.c2c, c2cSet: !!init.id, part: init.part || null, pkPick: init.part || null,
    buy: init.buy ? { ...init.buy } : { kind: buyKindOf(init) },
  };
  F.initTs = init.ts || null; F.initDate = F.date; F.initTime = F.time;
  // Quietly prefill from the best matching pattern instead of showing suggestions.
  if (!F.id && F.amount) {
    const best = suggest(S.tpl, F.amount, d, { dir: F.dir, limit: 1 })[0];
    if (best && best.score >= 5) Object.assign(F, { desc: best.t.desc, type: best.t.type, cat: best.t.cat, ctx: best.t.ctx, cp: best.t.cp });
  }
  F.more = !MAIN_TYPES[F.dir].includes(F.type);
  openSheet(txSheetHtml(), {}, bindTxSheet);
}

function txSheetHtml() {
  const edit = !!F.id;
  return `<div class="sheet-nav"><button class="link" data-close>لغو</button><b>${edit ? 'ویرایش' : F.dir === 'in' ? 'دریافت' : 'پرداخت'}</b><button class="link strong" data-f="save">${edit ? 'ذخیره' : 'ثبت'}</button></div>
    <div class="sheet-amount"><input id="f-amt" inputmode="numeric" value="${F.amount ? fmt(F.amount) : ''}" placeholder="۰"><div class="words" id="f-words">${esc(tomanWords(F.amount))}</div></div>
    <div class="group">
      <div class="cell"><input class="bare" id="f-desc" value="${esc(F.desc)}" placeholder="توضیح" autocomplete="off"></div>
    </div>
    <div id="f-ac"></div>
    <div id="f-pk">${F.dir === 'in' ? pkBoxHtml(F.desc, F.pkPick, F.amount, 'data-f="pk" data-v') : ''}</div>
    <div id="f-type">${typeSeg()}</div>
    <div id="f-catbox">${catGrid()}</div>
    <div id="f-c2c">${c2cCell()}</div>
    <div id="f-buy">${buyBox()}</div>
    <div class="group">
      <div class="cell"><span>تاریخ</span><input class="bare end" id="f-date" value="${faDigits(F.date)}" inputmode="numeric"></div>
      <div class="cell"><span>ساعت</span><input class="bare end" id="f-time" value="${faDigits(F.time)}" inputmode="numeric"></div>
      <div class="cell"><span>حساب ماهِ</span><select class="bare end" id="f-period">${periodOptions()}</select></div>
    </div>
    <p class="foot" style="margin-bottom:14px">پول دیررسیده را به ماه واقعی‌اش بده.</p>
    ${edit ? '<div class="group"><button class="cell danger" data-f="delete">حذف تراکنش</button></div>' : ''}`;
}

// For a purchase («پس‌انداز»): what was bought, how much and at what rate. One of quantity or rate is enough.
function buyBox() {
  if (F.type !== 'asset') return '';
  const b = F.buy || {}, k = b.kind, U = k ? ASSET_KINDS[k].unit : '';
  const ts = F.initTs || new Date().toISOString(), mk = k ? marketOn(k, ts) : null;
  return `<div class="section-title">چه خریدی؟</div>
    <div class="group"><div class="cell col"><div class="chips">${BUY_KINDS.map(x => `<button class="chip${k === x ? ' on' : ''}" data-f="bk" data-v="${x}">${ASSET_KINDS[x].label}</button>`).join('')}</div></div>
    ${k ? `<div class="cell"><span>مقدار (${U})</span><input class="bare end" id="f-bq" inputmode="decimal" value="${b.qty ? faDigits(String(Math.round(b.qty * 100) / 100)) : ''}" placeholder="${mk && F.amount ? qtyFmt(F.amount / mk, k) : ''}"></div>
    <div class="cell"><span>نرخ هر ${U}</span><input class="bare end" id="f-br" inputmode="numeric" value="${b.rate ? fmt(Math.round(b.rate)) : ''}" placeholder="${mk ? fmt(mk) : ''}"></div>` : ''}</div>
    ${k ? `<p class="foot">${mk ? `نرخ بازار آن روز ${fmt(mk)} تومان. ` : ''}یکی از مقدار یا نرخ را بنویس؛ دیگری از مبلغ حساب می‌شود.</p>` : ''}`;
}

const c2cCell = () => F.dir === 'out' ? `<div class="group"><button class="cell" data-f="c2c"><span>کارت‌به‌کارت${F.c2c && F.amount ? `<small class="c2c-fee">کارمزد ${iso(fmt(c2cFee(F.amount)))} خودش ثبت می‌شود</small>` : ''}</span><i class="switch ${F.c2c ? 'on' : ''}"></i></button></div>` : '';

function periodOptions() {
  const now = monthKey(new Date()), opts = [['', 'همان ماهِ تاریخ']];
  for (let i = 0; i < 12; i++) { const k = shiftMonth(now, -i); opts.push([k, monthLabel(k)]); }
  return opts.map(([k, l]) => `<option value="${k}"${F.period === k ? ' selected' : ''}>${l}</option>`).join('');
}

function typeSeg() {
  const main = MAIN_TYPES[F.dir];
  const segs = `<div class="segmented">${main.map(k => `<button data-f="type" data-v="${k}" class="${F.type === k && !F.more ? 'on' : ''}">${TYPES[k].label}</button>`).join('')}
    <button data-f="more" class="${F.more ? 'on' : ''}">بیشتر</button></div>`;
  if (!F.more) return segs;
  const rest = typesFor(F.dir).filter(k => !main.includes(k));
  return segs + `<div class="group">${rest.map(k => `<button class="cell" data-f="type" data-v="${k}"><span>${TYPES[k].label}</span>${F.type === k ? '<b class="check">✓</b>' : ''}</button>`).join('')}</div>`;
}

const catGrid = () => F.type === 'expense' ? `<div class="cats">${PICKABLE_CATS.map(k =>
  `<button data-f="cat" data-v="${k}" class="${F.cat === k ? 'on' : ''}"><i style="background:${CATEGORIES[k].color}"></i>${CATEGORIES[k].label}</button>`).join('')}</div>` : '';

function bindTxSheet(root) {
  const amt = root.querySelector('#f-amt');
  amt.addEventListener('input', () => {
    F.amount = parseAmount(amt.value);
    amt.value = F.amount ? fmt(F.amount) : '';
    amt.setSelectionRange(amt.value.length, amt.value.length);
    root.querySelector('#f-words').textContent = tomanWords(F.amount);
    if (F.c2c) root.querySelector('#f-c2c').innerHTML = c2cCell();
  });
  amt.addEventListener('blur', () => { if (F.amount) amt.value = fmt(F.amount); });
  root.querySelector('#f-period').addEventListener('change', e => { F.period = e.target.value; });
  // Quantity or rate of a purchase: the other one follows from the amount.
  root.addEventListener('input', e => {
    if (!F.buy || (e.target.id !== 'f-bq' && e.target.id !== 'f-br')) return;
    if (e.target.id === 'f-bq') {
      const q = parseFloat(toAscii(e.target.value).replace('٫', '.').replace(/[^0-9.]/g, '')) || 0;
      F.buy.qty = q || null; F.buy.rate = q && F.amount ? F.amount / q : null;
      const r = root.querySelector('#f-br'); if (r) r.value = F.buy.rate ? fmt(Math.round(F.buy.rate)) : '';
    } else {
      const v = parseAmount(e.target.value);
      e.target.value = v ? fmt(v) : '';
      F.buy.rate = v || null; F.buy.qty = v && F.amount ? F.amount / v : null;
      const q = root.querySelector('#f-bq'); if (q) q.value = F.buy.qty ? faDigits(String(Math.round(F.buy.qty * 100) / 100)) : '';
    }
  });
  const desc = root.querySelector('#f-desc');
  desc.addEventListener('input', () => {
    F.desc = desc.value;
    if (F.pkPick !== 'none' && !(F.part && F.pkPick === F.part)) F.pkPick = null;
    root.querySelector('#f-pk').innerHTML = F.dir === 'in' ? pkBoxHtml(F.desc, F.pkPick, F.amount, 'data-f="pk" data-v') : '';
    const ac = complete(S.tpl, F.desc, F.dir);
    root.querySelector('#f-ac').innerHTML = ac.length && !(ac.length === 1 && norm(ac[0].desc) === norm(F.desc))
      ? `<div class="group">${ac.map(m => `<button class="cell" data-f="ac" data-key="${esc(m.key)}"><span>${esc(m.desc)}</span><small>${esc(subtitle(m))}</small></button>`).join('')}</div>` : '';
    if (!F.touched) {
      const best = bestTemplateForText(S.tpl, F.desc, F.dir)
        || S.tpl.filter(x => x.dir === F.dir && sameText(x.desc, F.desc)).sort((a, b) => b.count - a.count)[0];
      if (best) { const g = fromTpl(best); Object.assign(F, { type: g.type, cat: g.cat, ctx: g.ctx, cp: g.cp }); }
      else {
        const r = inferFromText(F.desc, F.dir), type = r.type || F.type;
        Object.assign(F, { type, cat: type === 'expense' ? smartCat(F.desc, r.cat) : null, ctx: r.ctx, cp: '' });
      }
      F.more = !MAIN_TYPES[F.dir].includes(F.type);
      if (!F.c2cSet) F.c2c = F.dir === 'out' && usuallyC2c(S.words || new Map(), F.desc);
      redraw(root);
    }
  });
  root.querySelector('#f-date').addEventListener('input', e => { F.date = toAscii(e.target.value); });
  root.querySelector('#f-time').addEventListener('input', e => { F.time = toAscii(e.target.value); });
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const f = b.dataset.f, v = b.dataset.v;
    if (f === 'type') { F.type = v; F.touched = true; F.more = !MAIN_TYPES[F.dir].includes(v); if (v !== 'expense') F.cat = null; redraw(root); }
    else if (f === 'more') { F.more = !F.more; if (!F.more && !MAIN_TYPES[F.dir].includes(F.type)) F.type = MAIN_TYPES[F.dir][0]; redraw(root); }
    else if (f === 'cat') { F.cat = v; F.touched = true; redraw(root); }
    else if (f === 'c2c') { F.c2c = !F.c2c; F.c2cSet = true; redraw(root); }
    else if (f === 'bk') { F.buy = { kind: v }; redraw(root); }
    else if (f === 'ac') {
      const m = S.tpl.find(t => t.key === b.dataset.key);
      Object.assign(F, { desc: m.desc, type: m.type, cat: m.cat, ctx: m.ctx, cp: m.cp, touched: true });
      F.more = !MAIN_TYPES[F.dir].includes(F.type);
      if (!F.amount) F.amount = m.lastAmount;
      desc.value = m.desc;
      amt.value = fmt(F.amount);
      root.querySelector('#f-words').textContent = tomanWords(F.amount);
      root.querySelector('#f-ac').innerHTML = '';
      redraw(root);
    }
    else if (f === 'save') await saveSheet();
    else if (f === 'pk') { const cur = pkPicked(F.pkPick, F.desc); F.pkPick = cur === v ? 'none' : v; document.getElementById('f-pk').innerHTML = pkBoxHtml(F.desc, F.pkPick, F.amount, 'data-f="pk" data-v'); }
    else if (f === 'delete') {
      const orig = S.tx.find(t => t.id === F.id);
      closeSheet();
      await delTx(F.id);
      render();
      toast('حذف شد', async () => { await putTx(orig); });
    }
  });
}

function redraw(root) {
  root.querySelector('#f-type').innerHTML = typeSeg();
  root.querySelector('#f-catbox').innerHTML = catGrid();
  root.querySelector('#f-c2c').innerHTML = c2cCell();
  root.querySelector('#f-buy').innerHTML = buyBox();
}

async function saveSheet() {
  if (!F.amount) return toast('مبلغ را وارد کن');
  const dm = F.date.match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/), tm = F.time.match(/(\d{1,2})\D(\d{2})/);
  if (!dm) return toast('تاریخ را مثل ۱۴۰۵/۰۷/۲۶ بنویس');
  // Keep the precise moment unless the user actually changed date or time.
  const ts = F.date === F.initDate && F.time === F.initTime
    ? (F.initTs ? new Date(F.initTs) : entryDate())
    : fromJalali(+dm[1], +dm[2], +dm[3], tm ? +tm[1] : 12, tm ? +tm[2] : 0);
  if (!F.id && F.dir === 'in' && F.ctx === 'seenzhin') { closeSheet(); return seenzhinChoice(F.amount, ts); }
  const desc = F.desc.trim() || (F.type === 'expense' && F.cat ? CATEGORIES[F.cat].label : TYPES[F.type]?.label || 'بدون توضیح');
  const base = F.id ? S.tx.find(t => t.id === F.id) : { id: newId(), src: 'manual', created: new Date().toISOString() };
  const tx = {
    ...base, ts: ts.toISOString(), dir: F.dir, amount: F.amount, desc, cp: F.cp || (F.type !== 'expense' ? desc : ''),
    type: F.type, cat: F.type === 'expense' ? F.cat : null, ctx: F.ctx,
  };
  if (F.dir === 'out' && F.c2c) tx.c2c = true; else delete tx.c2c;
  const pkSel = F.dir === 'in' ? pkPicked(F.pkPick, F.desc) : null;
  if (pkSel) Object.assign(tx, pkFields(pkSel, F.desc)); else delete tx.part;
  if (F.type === 'asset' && F.buy && F.buy.kind && (F.buy.qty || F.buy.rate)) { const q = F.buy.qty || F.amount / F.buy.rate; tx.buy = { kind: F.buy.kind, qty: q, rate: F.amount / q }; }
  else if (F.type === 'asset' && F.buy && F.buy.kind) tx.buy = { kind: F.buy.kind }; else delete tx.buy;
  delete tx.smsAuto;
  if (!F.id) {
    const twin = smsTwin(tx.dir, tx.amount, ts);
    if (twin) Object.assign(tx, { id: twin.id, ts: twin.ts, src: twin.src, sms: twin.sms, created: twin.created, where: twin.where });
  }
  if (F.date !== F.initDate || F.time !== F.initTime) tx.timeSet = true;
  if (F.period && F.period !== monthKey(ts)) tx.period = F.period; else delete tx.period;
  tx.status = !tx.type || (tx.type === 'expense' && !tx.cat) ? 'pending' : 'ok';
  closeSheet();
  const extra = tx.status === 'ok' ? await learnAndSpread(tx) : [];
  if (F.id) {
    await putTx([tx, ...extra]);
    render();
    toast('ذخیره شد');
  } else if (tx.sms) {
    await putTx(tx); render(); toast('ثبت شد؛ به پیامک بلو وصل شد');
  } else {
    await commitNew(tx);
  }
}

// When a bank counterparty gets labelled, remember it and label its other pending rows.
async function learnAndSpread(tx) {
  if (!learnRule(S.rules, tx)) return [];
  await saveRules();
  const out = [];
  for (const t of S.tx) {
    if (t.id === tx.id || t.status !== 'pending' || !t.bank || t.bank.party !== tx.bank.party || t.dir !== tx.dir) continue;
    const c = classify({ ...t.bank, dir: t.dir, key: t.bank.key }, S.rules, 'new');
    if (c.status === 'ok') out.push({ ...t, type: c.type, cat: c.type === 'expense' ? c.cat : null, ctx: c.ctx, cp: c.cp, desc: c.desc, status: 'ok' });
  }
  return out;
}

// ----- Sheet infra -----
function openSheet(html, actions = {}, bind) {
  $ov.innerHTML = `<div class="backdrop" data-close></div><div class="sheet"><div class="grab"></div>${html}</div>`;
  const sheet = $ov.querySelector('.sheet');
  $ov.querySelectorAll('[data-close]').forEach(el => { el.onclick = closeSheet; });
  sheet.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b && actions[b.dataset.act]) { e.stopPropagation(); actions[b.dataset.act](b.dataset.v, b); }
  });
  if (bind) bind(sheet);
}
// A sheet opened from another sheet returns to it when closed (S.backTo), instead of to the page.
function closeSheet() { $ov.innerHTML = ''; const back = S.backTo; S.backTo = null; if (back) back(); }

// «همهٔ جزئیات»: a row opens its list on top; closing that list comes back here.
function storyMore() {
  const { key: k, args } = S.storyArgs;
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(monthLabel(k))}</b><button class="link" data-close>بستن</button></div>${storyFull(k, { ...args, hero: false })}`,
    { detail: (v, el) => { closeSheet(); S.backTo = storyMore; openDetail(el.dataset.k, v); } });
}

// ----- «زندگی من»: finished packages waiting to be received -----
// One tap records the income (coaching) and tells «زندگی من» the package is paid. Nothing is recorded without a tap.
// What a package still owes: its value less the parts already linked to it.
const billRest = b => Math.max(0, b.total - (b.got || 0));
function lifeInbox() {
  const L = sync.lifeInbox();
  if (!L.length) return '';
  const open = L.filter(b => !b.paid), sum = open.reduce((s, b) => s + billRest(b), 0);
  return `<div class="section-title">از «زندگی من»</div>
    <div class="group life-inbox">${L.map(b => `<div class="cell li-row">
      <span class="li-txt"><b>${esc(b.name)}</b><small>${b.paid ? 'در «زندگی من» پرداخت شده؛ این‌جا ثبت نشده' : `${esc(b.period)}، ${faDigits(b.count)} جلسه`}${b.missing ? `، ${faDigits(b.missing)} بدون قیمت` : ''}${b.got ? `، ${fmtShort(b.got)} از ${fmtShort(b.total)} رسیده` : ''}</small></span>
      <span class="li-end"><b class="li-amt">${fmtShort(billRest(b))}</b><span class="row li-acts"><button class="li-more" data-act="bill-more" data-v="${esc(b.seriesId)}" aria-label="گزینه‌ها">•••</button><button class="li-pay" data-act="bill-pay" data-v="${esc(b.seriesId)}">${ICON.ok}<span>رسید</span></button></span></span></div>`).join('')}</div>
    ${open.length ? `<p class="foot">طلب باز ${fmtShort(sum)}، ${faDigits(open.length)} دوره.</p>` : ''}`;
}

// ----- «یکدست کردن»: one description filed under several categories -----
// Asked once per description; the pick is applied to every past record and remembered for new ones.
function mixInbox() {
  const L = mixedDescs(S.tx.filter(t => !isRound(t)), S.settings.catDone || {}).slice(0, 2);
  if (!L.length) return '';
  return `<div class="section-title">یکدست کردن دسته‌ها</div>
    <div class="group">${L.map(g => `<div class="cell col catmix">
      <span class="li-txt"><b>«${esc(g.desc)}»</b><small>${g.order.map(([c, n]) => `${faDigits(n)} بار ${CATEGORIES[c].label}`).join('، ')}. از این به بعد همیشه:</small></span>
      <span class="chips">${g.order.map(([c]) => `<button class="chip" data-act="mix-pick" data-v="${esc(g.key)}" data-c="${c}"><i style="background:${CATEGORIES[c].color}"></i>${CATEGORIES[c].label}</button>`).join('')}<button class="chip ghost" data-act="mix-keep" data-v="${esc(g.key)}">هر بار فرق دارد</button></span>
    </div>`).join('')}</div>`;
}
async function settleMix(key, cat) {
  S.settings.catDone = { ...(S.settings.catDone || {}), [key]: 1 };
  if (cat) {
    S.settings.catPick = { ...(S.settings.catPick || {}), [key]: cat };
    const list = S.tx.filter(t => t.dir === 'out' && t.type === 'expense' && t.cat && t.cat !== cat && descKey(t.desc) === key).map(t => ({ ...t, cat }));
    if (list.length) await putTx(list);
  }
  await saveSettings();
  render();
  toast(cat ? `همه «${CATEGORIES[cat].label}» شد` : 'همین‌طور می‌ماند');
}

// ----- «فربد کوچینگ»: approved online sales waiting to be received -----
// Farbod approves a card-to-card payment on the coach page; here one tap records it as coaching income.
const planLabel = d => ({ 30: 'یک‌ماهه', 60: 'دوماهه', 90: 'سه‌ماهه', 180: 'شش‌ماهه' })[d] || `${faDigits(d)} روزه`;
const saleDesc = x => `فربد کوچینگ، ${x.name}، برنامهٔ ${planLabel(x.days)}`;
function coachInbox() {
  const L = sync.coachInbox();
  if (!L.length) return '';
  return `<div class="section-title">از «فربد کوچینگ»</div>
    <div class="group life-inbox">${L.map(x => `<div class="cell li-row">
      <span class="li-txt"><b>${esc(x.name)}</b><small>برنامهٔ ${planLabel(x.days)}، کد پیگیری ${esc(faDigits(String(x.ref)))}</small></span>
      <span class="li-end"><b class="li-amt">${fmtShort(x.amount)}</b><span class="row li-acts"><button class="li-more" data-act="sale-more" data-v="${esc(x.saleId)}" aria-label="گزینه‌ها">•••</button><button class="li-pay" data-act="sale-pay" data-v="${esc(x.saleId)}">${ICON.ok}<span>رسید</span></button></span></span></div>`).join('')}</div>`;
}

async function receiveSale(id) {
  const x = sync.coachSale(id);
  if (!x) return;
  // The same deposit already typed in or imported from the bank? Link to it instead of counting it twice.
  const paid = new Date(x.paidAt);
  const same = S.tx.find(t => t.dir === 'in' && !t.life && !t.coach && Math.abs(t.amount - x.amount) < 1000 && Math.abs(new Date(t.ts) - paid) < 3 * 864e5);
  if (same) {
    await putTx({ ...same, coach: id, ctx: 'coaching', type: same.type || 'income_work' }); await sync.answerSale(id, 'existing', same.id); render();
    return toast(`همان دریافت «${same.desc}» قبلاً ثبت شده بود؛ به آن وصل شد`);
  }
  const now = new Date();
  const tx = { id: newId(), ts: x.paidAt || now.toISOString(), dir: 'in', amount: x.amount, desc: saleDesc(x), cp: x.name, type: 'income_work', cat: null,
    ctx: 'coaching', src: 'coach', coach: id, created: now.toISOString(), status: 'ok' };
  await putTx(tx);
  await sync.answerSale(id, 'tx', tx.id);
  render();
  toast(`ثبت شد، ${tx.desc}`, async () => { await delTx(tx.id); await sync.answerSale(id, 'undo'); render(); });
}

function saleOptions(id) {
  const x = sync.coachSale(id);
  if (!x) return;
  const paid = new Date(x.paidAt);
  const same = S.tx.filter(t => t.dir === 'in' && !t.coach && Math.abs(t.amount - x.amount) < 1000 && Math.abs(new Date(t.ts) - paid) < 10 * 864e5)
    .sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 4);
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(x.name)}</b><button class="link" data-close>بستن</button></div>
    <p class="foot" style="margin:0 4px 12px">${esc(saleDesc(x))}، ${iso(fmt(x.amount))} تومان</p>
    ${same.length ? `<div class="section-title" style="margin-top:0">همین دریافت قبلاً ثبت شده؟</div><div class="group">${same.map(t =>
      `<button class="cell" data-act="link" data-v="${esc(t.id)}"><span>${esc(t.desc)}<small> ، ${esc(dayLabel(new Date(t.ts)))}</small></span><b>${iso(fmt(t.amount))}</b></button>`).join('')}</div>` : ''}
    <div class="group" style="margin-top:14px">
      <button class="cell" data-act="elsewhere"><span>جای دیگری ثبت شده است</span></button>
      <button class="cell danger" data-act="skip">این فروش این‌جا ثبت نمی‌شود</button></div>`, {
    link: async v => { const t = S.tx.find(y => y.id === v); if (!t) return; await putTx({ ...t, coach: id }); await sync.answerSale(id, 'existing', v); closeSheet(); render(); toast('به همان دریافت وصل شد'); },
    elsewhere: async () => { await sync.answerSale(id, 'existing'); closeSheet(); render(); toast('کنار گذاشته شد؛ جای دیگری ثبت شده'); },
    skip: async () => { await sync.answerSale(id, 'skip'); closeSheet(); render(); toast('کنار گذاشته شد'); },
  });
}


const billDesc = b => `جلسه‌های ${b.name}، ${b.period}`;
// Does a recorded receipt name the same client? Amount alone misleads: two packages can cost almost the same.
const STOP = new Set(['و', 'خانم', 'آقای', 'آقا', 'جلسه', 'جلسه‌های', 'گروه', 'کلاس', 'خانواده']);
const nameWords = b => String(b.name || '').split(/[\s،,]+/).filter(w => w.length > 1 && !STOP.has(w));
const namesMatch = (t, b) => { const txt = `${t.desc || ''} ${t.cp || ''}`; return nameWords(b).some(w => txt.includes(w)); };
async function receiveBill(id) {
  const b = sync.lifeBill(id);
  if (!b) return;
  const now = new Date();
  // Packages that ended before this app's start date are inside the Numbers totals already.
  const pk0 = monthKey(new Date(b.to)), startKey = S.settings.startDate ? monthKey(new Date(S.settings.startDate)) : '';
  if (startKey && pk0 < startKey) {
    await sync.answerBill(id, 'existing'); render();
    return toast(`مبلغ ${b.period} در جدول Numbers همان ماه حساب شده است؛ دوباره ثبت نشد`);
  }
  // The same deposit typed in by hand already? Link to it instead of counting it twice.
  const near = S.tx.filter(t => t.dir === 'in' && t.type === 'income_work' && !t.life && !t.part && Math.abs(t.amount - billRest(b)) < 1000 && new Date(t.ts) >= new Date(b.from));
  const same = near.find(t => namesMatch(t, b));
  // Same amount under another name: let the user choose instead of linking silently.
  if (!same && near.length) return billOptions(id);
  if (same) {
    await putTx({ ...same, life: id }); await sync.answerBill(id, 'existing', same.id); render();
    return toast(`همان دریافت «${same.desc}» قبلاً ثبت شده بود؛ به آن وصل شد`);
  }
  const tx = { id: newId(), ts: now.toISOString(), dir: 'in', amount: billRest(b), desc: billDesc(b), cp: b.name, type: 'income_work', cat: null,
    ctx: 'coaching', src: 'life', life: id, created: now.toISOString(), status: 'ok' };
  // Money for sessions of an earlier month belongs to that month.
  const pk = monthKey(new Date(b.to));
  if (pk < monthKey(now)) tx.period = pk;
  await putTx(tx);
  await sync.answerBill(id, 'tx', tx.id);
  render();
  toast(`ثبت شد، ${tx.desc}`, async () => { await delTx(tx.id); await sync.answerBill(id, 'undo'); render(); });
}

// Other answers: link a receipt already recorded here, mark it received elsewhere, or set it aside.
function billOptions(id) {
  const b = sync.lifeBill(id);
  if (!b) return;
  const from = new Date(b.from);
  const same = S.tx.filter(t => t.dir === 'in' && !t.life && !t.part && Math.abs(t.amount - billRest(b)) < 1000 && new Date(t.ts) >= from)
    .sort((x, y) => (namesMatch(y, b) - namesMatch(x, b)) || y.ts.localeCompare(x.ts)).slice(0, 4);
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(b.name)}</b><button class="link" data-close>بستن</button></div>
    <p class="foot" style="margin:0 4px 12px">${esc(billDesc(b))}، ${iso(fmt(billRest(b)))} تومان${b.got ? ` (از ${iso(fmt(b.total))}؛ بقیه رسیده)` : ''}</p>
    ${same.length ? `<div class="section-title" style="margin-top:0">همین دریافت قبلاً ثبت شده؟</div><div class="group">${same.map(t =>
      `<button class="cell" data-act="link" data-v="${esc(t.id)}"><span>${esc(t.desc)}<small> ، ${esc(dayLabel(new Date(t.ts)))}${namesMatch(t, b) ? '' : '، نام دیگری دارد'}</small></span><b>${iso(fmt(t.amount))}</b></button>`).join('')}</div>` : ''}
    <div class="group" style="margin-top:14px">
      <button class="cell" data-act="elsewhere"><span>جای دیگری ثبت شده است</span></button>
      <button class="cell danger" data-act="skip">این طلب دریافت نمی‌شود</button></div>`, {
    link: async v => { const t = S.tx.find(x => x.id === v); if (!t) return; await putTx({ ...t, life: id }); await sync.answerBill(id, 'existing', v); closeSheet(); render(); toast('به همان دریافت وصل شد'); },
    elsewhere: async () => { await sync.answerBill(id, 'existing'); closeSheet(); render(); toast('در «زندگی من» پرداخت‌شده ثبت می‌شود'); },
    skip: async () => { await sync.answerBill(id, 'skip'); closeSheet(); render(); toast('کنار گذاشته شد'); },
  });
}

// ----- List -----
function viewList() {
  const n = pendingList().length;
  const pend = S.listFilter === 'pending';
  return `<div class="view">
    ${pageHead('تراکنش‌ها')}
    ${coachInbox()}
    ${lifeInbox()}
    ${listBento()}
    <input class="search" id="q" placeholder="جستجو" value="${esc(S.listQuery)}">
    ${pend ? '' : `<div class="segmented">${[['all', 'همه'], ['in', 'دریافت'], ['out', 'پرداخت']].map(([k, l]) =>
      `<button data-act="lf" data-v="${k}" class="${S.listFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>`}
    <div id="list-body">${listBody()}</div>
  </div>`;
}

function listBento() {
  const now = new Date(), day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week0 = new Date(day0); week0.setDate(week0.getDate() - 6);
  let today = 0, week = 0;
  for (const t of scoped()) {
    if (t.type !== 'expense') continue;
    const d = new Date(t.ts);
    if (d >= day0) today += t.amount;
    if (d >= week0) week += t.amount;
  }
  const n = pendingList().length;
  return `<section class="mini-bento">
    <div class="mb-tile dark"><div class="stripes"></div><p class="b-label">خرج امروز</p><p class="mb-num">${fmtShort(today)}</p></div>
    <div class="mb-tile"><p class="b-label">۷ روز اخیر</p><p class="mb-num">${fmtShort(week)}</p></div>
    <button class="mb-tile muted" data-act="lf" data-v="${S.listFilter === 'pending' ? 'all' : 'pending'}"><p class="b-label">${S.listFilter === 'pending' ? 'نمایش همه' : 'نیاز به بررسی'}</p><p class="mb-num">${faDigits(n)}</p></button>
  </section>`;
}

function listBody() {
  const q = norm(S.listQuery), qn = parseAmount(S.listQuery);
  const items = scoped().filter(t => !isRound(t) &&
    (S.listFilter === 'all' || (S.listFilter === 'pending' ? t.status === 'pending' : t.dir === S.listFilter)) &&
    (!q || norm(t.desc).includes(q) || norm(t.cp).includes(q) || norm(t.bank?.name).includes(q) || (qn && Math.abs(t.amount - qn) < 1)));
  items.sort((a, b) => b.ts.localeCompare(a.ts));
  if (!items.length) return `<p class="empty">${S.listFilter === 'pending' ? 'چیزی برای بررسی نیست' : 'تراکنشی نیست'}</p>`;
  const shown = items.slice(0, S.listLimit);
  const groups = [];
  for (const t of shown) {
    const d = new Date(t.ts), k = d.toDateString();
    if (!groups.length || groups.at(-1).k !== k) groups.push({ k, d, items: [] });
    groups.at(-1).items.push(t);
  }
  return groups.map(g => `<div class="section-title">${esc(dayLabel(g.d))}</div>
    <div class="group">${g.items.map(t => itemHtml(t)).join('')}</div>`).join('')
    + (items.length > shown.length ? `<button class="btn-plain" data-act="more">بیشتر</button>` : '');
}

function itemHtml(t, withDay = false) {
  const d = new Date(t.ts);
  const time = (withDay ? dayLabel(d).replace(/^(امروز|دیروز)، /, '$1 ') + '، ' : '') + faDigits(String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
  return `<button class="cell tx ${t.id === S.lastId ? 'new' : ''}" data-act="edit" data-id="${t.id}">
    <i class="dot" style="background:${dotColor(t)}"></i>
    <span class="tx-main"><span class="t1">${esc(t.desc)}</span><span class="t2">${t.status === 'pending' ? `<b class="warn">نیاز به بررسی</b>${t.nosms ? `، بانک بین ${faDigits(t.nosms.from.slice(11))} و ${faDigits(t.nosms.to.slice(11))} جابه‌جا کرد، پیامکش نیامد` : ''}` : esc(subtitle(t))}، ${time}${t.where ? `، ${esc(t.where)}` : ''}${t.smsAuto && t.status !== 'pending' ? '، حدس از پیامک' : ''}${roundNote(t)}</span></span>
    ${amountHtml(t)}</button>`;
}

function bindList() {
  const q = document.getElementById('q');
  q.addEventListener('input', () => { S.listQuery = q.value; S.listLimit = 60; document.getElementById('list-body').innerHTML = listBody(); });
}

// ----- Summary -----
// Layout follows the "StatsBento" + "BudgetCard" references, rebuilt without React/Tailwind.
const WEEKDAY_SHORT = ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش'];

// Months before the start date come from an anonymised monthly summary file (no names, no transactions).

function viewHistory(key) {
  const h = monthsSeries(S.history, scoped(), S.settings.startDate).find(m => m.key === key) || S.history.months[key];
  const ins = (h.ins || [['درآمد کاری', h.work], ['از خانواده', h.family], ['فروش مکمل', h.sale], ['نامشخص', h.otherIn]].filter(x => x[1])).slice();
  // Late payments recorded in the app but counted for this month.
  const lateIn = (h.late || []).filter(t => t.dir === 'in').reduce((a, t) => a + t.amount, 0);
  if (lateIn) ins.push([LATE_LABEL, lateIn]);
  const outs = h.outs || [['دارایی', h.asset], ['قسط وام', h.loanPay], ['پرداخت برای دیگران', h.onBehalf]].filter(x => x[1]);
  const days = h.days || Object.entries(h.byCat).map(([c, v]) => [(CATEGORIES[c] || CATEGORIES.other).label, v]);
  return `<div class="view wide">
    ${pageHead('خلاصه', monthNav(key))}
    ${histUnlock()}
    ${storyHtml(key, { ins: ins.sort((a, b) => b[1] - a[1]), outs, days, h, bank: h.bank, lateNet: lateIn })}
  </div>`;
}

const LATE_LABEL = 'دیر رسید (در آبان واریز شد)';

const monthNav = key => `<div class="month"><button data-act="mon" data-v="-1">${ICON.chevR}</button><button class="month-btn" data-act="month-pick">${monthLabel(key)}<span>▾</span></button><button data-act="mon" data-v="1">${ICON.chevL}</button></div>`;

// Every month from the first history month to now, newest first, with what was left that month.
function openMonthPicker() {
  const series = monthsSeries(S.history, scoped(), S.settings.startDate).slice().reverse();
  openSheet(`<div class="sheet-nav"><span></span><b>کدام ماه؟</b><button class="link" data-close>بستن</button></div>
    <div class="group">${series.map(m => `<button class="cell" data-act="pick" data-v="${m.key}"><span class="grow">${monthLabel(m.key)}${m.running ? ' <small>، در جریان</small>' : ''}</span><small>خرج ${fmtShort(m.expense || 0)}</small>${m.key === S.month ? ICON.ok : ''}</button>`).join('')}</div>`,
    { pick: v => { closeSheet(); S.month = v; S.tr.hover = null; S.view = 'dash'; render(); window.scrollTo(0, 0); } });
}

// Asks once for the password when the shipped history is newer than the one on this device.
function histUnlock() {
  if (S.history && S.history.source === 'numbers' && (S.history.rev || 1) >= HIST_REV) return '';
  return `<div class="group"><div class="cell col">
      <p class="foot" style="margin:0 0 10px">${S.history ? 'نسخهٔ کامل‌تر تاریخچه آماده است (با جزئیات هر ماه).' : 'تاریخچهٔ ماه‌های قبل هنوز وارد نشده.'} رمز را بزن تا بارگذاری شود.</p>
      <input class="field" id="an-pw" dir="ltr" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="رمز اطلاعات قبلی">
      <button class="btn-primary" data-act="an-load" style="margin-top:12px">بارگذاری</button></div></div>`;
}

// «… در یک نگاه»: what came in, what went out, the biggest items, and a few plain sentences.
// What Seenzhin still owes at the end of a month: everything paid for it minus everything it paid back.
function seenzhinOwed(key) {
  let owed = 0;
  const H = (S.history && S.history.months) || {};
  for (const k of Object.keys(H)) {
    if (k > key) continue;
    for (const [l, v] of H[k].outs || []) if (/Seenzhin/.test(l)) owed += v;
    for (const [l, v] of H[k].ins || []) if (/Seenzhin/.test(l)) owed -= v;
  }
  for (const t of scoped()) if (t.ctx === 'seenzhin' && txMonth(t) <= key) {
    if (t.type === 'on_behalf') owed += t.amount;
    if (t.type === 'reimburse') owed -= t.amount;
  }
  // Amounts you chose to let go of (counted as help to Seenzhin, not as a debt).
  for (const [k, v] of Object.entries(S.settings.szForgive || {})) if (k <= key) owed -= v;
  return owed;
}

function storyHtml(key, args) {
  S.storyArgs = { key, args };
  return storyFull(key, { ...args, compact: true });
}

function storyFull(key, { ins, outs, days, h, bank, hero = true, live = false, lateNet = 0, compact = false }) {
  const sum = arr => arr.reduce((a, x) => a + x[1], 0);
  const inT = sum(ins), outT = sum(outs) + sum(days || []), net = inT - outT;
  const name = monthLabel(key).split(' ')[0];
  // Money that only passed through (paid for others / Seenzhin, then paid back) and savings are told apart from spending.
  const passRe = /Seenzhin|برای دیگران|اشخاص/, assetRe = /دلار|نقره|طلا|دوچرخه|سکه|پس‌انداز|باکس|رند/;
  const pass = outs.filter(x => passRe.test(x[0])), assets = outs.filter(x => assetRe.test(x[0]));
  const back = ins.filter(x => /Seenzhin|اشخاص|پس گرفتن/.test(x[0]));
  // Money only moved (in and back out) is not spending, so it never counts among the biggest costs.
  const big = [...outs.filter(x => !passRe.test(x[0]) && !assetRe.test(x[0]) && !/جابه‌جایی/.test(x[0])), ...(days || [])].sort((a, b) => b[1] - a[1]);
  const lines = [];
  if (!h.work) lines.push('این ماه درآمد کاری ثبت نشده.');
  else lines.push(`درآمد کاری ${fmtShort(h.work)} و هزینهٔ زندگی ${fmtShort(h.expense)} بود؛ ${h.work >= h.expense ? 'درآمد کاری همهٔ هزینه‌ها را پوشش داد' : `درآمد کاری ${faDigits(Math.round(h.work / h.expense * 100))}٪ هزینه‌ها را پوشش داد`}.`);
  if (h.family) lines.push(`${fmtShort(h.family)} حمایت خانواده${h.work ? '' : '؛ هزینه‌ها از همین و موجودی تأمین شد'}.`);
  if (big.length) lines.push(`بیشترین خرج‌ها: ${big.slice(0, 3).map(x => `${x[0]} (${fmtShort(x[1])})`).join('، ')}.`);
  if (assets.length) lines.push(`${fmtShort(sum(assets))} خرج نشد، تبدیل شد به دارایی: ${assets.map(x => x[0]).join('، ')}.`);
  // Seenzhin is a running account: money paid for it comes back later, often the next month.
  const szOut = sum(pass.filter(x => /Seenzhin/.test(x[0]))), szIn = sum(back.filter(x => /Seenzhin/.test(x[0])));
  if (szOut || szIn) {
    const owed = seenzhinOwed(key);
    const forgiven = (S.settings.szForgive || {})[key];
    lines.push(`Seenzhin: این ماه ${szOut ? `${fmtShort(szOut)} پرداخت` : 'پرداختی نبود'}${szIn ? ` و ${fmtShort(szIn)} دریافت` : ''}${szIn > szOut ? ' (شامل تسویهٔ ماه قبل)' : ''}. ${forgiven ? `${fmtShort(forgiven)} باقی‌مانده به‌عنوان کمک بخشیده شد؛ حساب تسویه است.` : Math.abs(owed) < 5e5 ? 'حساب تسویه است.' : owed > 0 ? `تا پایان ماه حدود ${fmtShort(owed)} طلب باقی است.` : `تا پایان ماه حدود ${fmtShort(-owed)} بیش از پرداخت‌ها دریافت شده.`} این مبالغ جزو هزینه و درآمد زندگی حساب نمی‌شوند.`);
  }
  const prOut = sum(pass.filter(x => !/Seenzhin/.test(x[0]))), prIn = sum(back.filter(x => !/Seenzhin/.test(x[0])));
  if (prOut || prIn) lines.push(`پول‌های رفت‌وبرگشتی با اشخاص: ${prOut ? `${fmtShort(prOut)} پرداخت` : ''}${prOut && prIn ? ' و ' : ''}${prIn ? `${fmtShort(prIn)} دریافت` : ''}؛ جدا از هزینه و درآمد حساب می‌شوند.`);
  lines.push((net < 0 ? `این ماه ${fmtShort(-net)} بیشتر از آنچه آمد، رفت.` : `این ماه ${fmtShort(net)} بیشتر از آنچه رفت، آمد.`)
    + (lateNet ? ` (${fmtShort(lateNet)} از آن دیرتر، در ماه بعد واریز شد؛ بدون آن: ${sgnShort(net - lateNet)}.)` : ''));
  if (bank) {
    lines.push(`موجودی اول ماه ${fmtShort(bank[0])} بود؛ با ${fmtShort(inT)} ورودی، در مجموع ${fmtShort(bank[0] + inT)} در دسترس بود.`);
    lines.push(`موجودی بلو از ${fmtShort(bank[0])} رسید به ${fmtShort(bank[1])}.`);
    const gap = (bank[1] - bank[0]) - (net - lateNet);
    if (Math.abs(gap) >= 1e6) lines.push(gap < 0 ? `${fmtShort(-gap)} خرج در جدول ثبت نشده.` : `${fmtShort(gap)} واریز در جدول ثبت نشده.`);
  }
  const kindOf = { in: 'in', out: 'out', day: 'day' };
  const bars = (arr, cls) => { const mx = Math.max(1, ...arr.map(x => x[1])); return arr.map(([l, v]) => `<button class="cell bar-row" data-act="detail" data-k="${l === LATE_LABEL ? 'late' : live ? kindOf[cls] : 'hist'}" data-v="${esc(l)}"><span class="grow">${esc(l)}</span><b>${fmtShort(v)}</b>${ICON.chevL}<i class="bar ${cls}" style="width:${(v / mx * 100).toFixed(1)}%"></i></button>`).join(''); };
  if (compact) return insightHtml(key, { outs, days, h, inT, outT, net, name, passRe, assetRe });
  return `${hero ? `<section class="bento an-hero">
      <div class="b-primary tap" data-act="detail" data-k="net"><div class="stripes"></div>
        <div><span class="b-pill">${esc(name)} در یک نگاه</span><h3 class="b-hero">${sgnShort(net)}</h3></div>
        <p class="b-note story-io"><span class="green">${fmtShort(inT)} ورودی</span>، <span class="red">${fmtShort(outT)} خروجی</span></p></div>
    </section>` : ''}
    ${compact ? `<div class="section-title">چه اتفاقی افتاد</div>
      <div class="group story">${lines.slice(0, 3).map(l => `<div class="cell"><span>${esc(l)}</span></div>`).join('')}
        <button class="cell more-row" data-act="story-more"><span class="grow tint">همهٔ جزئیات ${esc(name)}</span>${ICON.chevL}</button></div>` : `
      <div class="group story">${lines.map(l => `<div class="cell"><span>${esc(l)}</span></div>`).join('')}</div>
      <div class="section-title">ورودی‌ها، ${fmtShort(inT)}</div>
      <div class="group">${ins.length ? bars(ins, 'in') : '<div class="cell"><span class="sec">ورودی‌ای ثبت نشده</span></div>'}</div>
      ${outs.length ? `<div class="section-title">پرداخت‌های بزرگ، ${fmtShort(sum(outs))}</div><div class="group">${bars(outs, 'out')}</div>` : ''}
      ${days && days.length ? `<div class="section-title">${h.days ? 'خرج‌های روزانه' : 'خرج‌ها'}، ${fmtShort(sum(days))}</div><div class="group">${bars(days.slice().sort((a, b) => b[1] - a[1]), 'day')}</div>` : ''}`}`;
}

// ----- Month at a glance: first the logic (what happened), then the numbers, then the trend -----
function insightHtml(key, { outs, days, h, inT, outT, net, name, passRe, assetRe }) {
  const sum = a => a.reduce((x, y) => x + y[1], 0);
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  const m = series.find(x => x.key === key) || {};
  const running = !!m.running;
  const rest = series.filter(x => x.key !== key && !x.running && (x.expense || x.work));
  const usual = f => rest.length ? rest.reduce((a, x) => a + (f(x) || 0), 0) / rest.length : null;
  const asset = sum(outs.filter(x => assetRe.test(x[0])));
  const loan = sum(outs.filter(x => /قسط|صندوق/.test(x[0])));
  const exp = h.expense || 0, work = h.work || 0, fam = h.family || 0;
  const uExp = usual(x => x.expense);
  const span = rest.length ? `${faDigits(rest.length)} ماه دیگر (${monthName(rest[0].key)} تا ${monthName(rest.at(-1).key)})` : '';

  // 1) Logic: a few short sentences, biggest first.
  const L = [];
  if (asset >= 5e6) L.push(`${fmtShort(asset)} به دارایی تبدیل شد.`);
  if (running) L.push(`تا امروز ${fmtShort(exp)} هزینهٔ زندگی ثبت شده.`);
  else if (uExp) { const d = (exp - uExp) / uExp; L.push(`هزینهٔ زندگی ${fmtShort(exp)} بود؛ ${Math.abs(d) < .08 ? 'در حد میانگین' : `${faDigits(Math.round(Math.abs(d) * 100))}٪ ${d > 0 ? 'بالاتر' : 'پایین‌تر'} از میانگین`}.`); }
  if (!running && (work || fam)) L.push(work >= exp ? `درآمد کاری (${fmtShort(work)}) همهٔ هزینه‌ها را پوشش داد.` : work ? `درآمد کاری ${fmtShort(work)}؛ باقی از خانواده.` : 'بدون درآمد کاری؛ از خانواده و موجودی.');
  if (!running) L.push(net >= 0 ? `در پایان ماه ${fmtShort(net)} به موجودی اضافه شد.` : `در پایان ماه ${fmtShort(-net)} از موجودی کم شد.`);

  // 2) Numbers: this month, the average of the other months, and the change.
  const rows = [
    { g: 'جریان نقدی' },
    { l: 'ورودی', v: inT, u: usual(x => x.inT), dir: 1 },
    { l: 'خروجی', v: outT, u: usual(x => x.outT), dir: -1 },
    { l: 'ماند یا کم آمد', v: net, u: usual(x => (x.inT || 0) - (x.outT || 0)), dir: 1, signed: true, strong: true },
    { g: 'اجزا' },
    { l: 'درآمد کاری', v: work, u: usual(x => x.work), dir: 1, k: 'work' },
    { l: 'حمایت خانواده', v: fam, u: usual(x => x.family), dir: 0, k: 'family' },
    { l: 'هزینهٔ زندگی', v: exp, u: uExp, dir: -1, k: 'expense' },
    { l: 'سرمایه‌گذاری', v: asset, u: usual(x => x.asset), dir: 1 },
    { l: 'اقساط', v: loan, u: usual(x => x.loanPay), dir: 0 },
  ];
  const num = (v, signed) => {
    if (!signed || !v) return fmtShort(v);
    const [n, ...u] = fmtShort(Math.abs(v)).split(' ');
    return `<bdi dir="ltr">${v < 0 ? '−' : '+'}${n}</bdi> ${u.join(' ')}`;
  };
  const delta = r => {
    if (running || r.u == null || !r.u || r.signed) return '';
    const d = (r.v - r.u) / Math.abs(r.u);
    if (Math.abs(d) < .05) return '<span class="dl">—</span>';
    const tone = !r.dir ? '' : (d > 0) === (r.dir > 0) ? 'green' : 'red';
    return `<span class="dl ${tone}"><bdi dir="ltr">${d > 0 ? '▲' : '▼'} ${faDigits(Math.min(999, Math.round(Math.abs(d) * 100)))}٪</bdi></span>`;
  };
  const body = rows.map((r, i) => r.g ? `<div class="nt-g">${r.g}</div>` : `<${r.k ? `button data-act="detail" data-k="series" data-v="${r.k}"` : 'div'} class="nt-row${r.strong ? ' strong' : ''}" style="animation-delay:${(i * .04).toFixed(2)}s">
      <span class="nt-l">${r.l}</span><b data-cu="${Math.abs(Math.round(r.v))}" data-f="short"${r.signed ? ' data-raw="1"' : ''}>${num(r.v, r.signed)}</b>${running ? '' : `<span class="nt-u">${r.u == null ? '' : num(r.u, r.signed)}</span>${delta(r)}`}</${r.k ? 'button' : 'div'}>`).join('');

  // One card for the month: the flow first, then the few sentences that read it; the numbers fold under it.
  const title = `${name}${running ? '، در جریان' : ''}`, logic = `<ul class="logic">${L.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`;
  return `${flowCard({ work, fam, inT, outT, exp, big: h.big || 0, asset, loan, net, running, title, extra: logic }) || `<div class="ins-card"><p class="eyebrow-s">${esc(title)}</p>${logic}</div>`}
    <details class="ins-card nt nt-fold${running ? ' run' : ''}"><summary>${running ? 'عددهای تا امروز' : 'عددها، در برابر میانگین'}${ICON.chevL}</summary>
      <div class="nt-row nt-head"><span></span><span>${running ? 'تا امروز' : 'این ماه'}</span>${running ? '' : '<span>میانگین</span><span>تغییر</span>'}</div>
      ${body}
      ${running || !span ? '' : `<p class="nt-foot">میانگین: ${span}</p>`}
    </details>
    <button class="cell more-row ins-more" data-act="story-more"><span class="grow tint">همهٔ جزئیات ${esc(name)}</span>${ICON.chevL}</button>`;
}

// Money flow: where the month's money came from (right), through the month (centre), to where it went
// (left). Line thickness is the amount; dots keep moving along the lines so the month reads as a stream.
function flowCard({ work, fam, inT, outT, exp, big = 0, asset, loan, net, running, title = 'جریان پول', extra = '' }) {
  const pos = v => Math.max(0, v || 0);
  const src = [['درآمد کاری', pos(work)], ['حمایت خانواده', pos(fam)], ['سایر ورودی‌ها', pos(inT - work - fam)]].filter(x => x[1] >= 1e5);
  const dst = [['هزینهٔ زندگی', pos(exp)], ['خرید بزرگ', pos(big)], ['سرمایه‌گذاری', pos(asset)], ['اقساط', pos(loan)], ['سایر خروجی‌ها', pos(outT - exp - big - asset - loan)]].filter(x => x[1] >= 1e5);
  if (!src.length && !dst.length) return '';
  const rows = Math.max(src.length, dst.length, 2), H = rows * 46 + 16, hy = H / 2, mx = Math.max(...src.map(x => x[1]), ...dst.map(x => x[1]), 1);
  const w = v => Math.max(1.5, v / mx * 12), ys = (n, i) => (H - n * 46) / 2 + 23 + i * 46;
  const side = (list, out) => list.map(([l, v], i) => {
    const y = ys(list.length, i), hyO = hy + (i - (list.length - 1) / 2) * 7;
    const d = out ? `M140,${hyO.toFixed(1)} C118,${hyO.toFixed(1)} 122,${y} 100,${y}` : `M240,${y} C218,${y} 222,${hyO.toFixed(1)} 200,${hyO.toFixed(1)}`;
    const n = Math.max(1, Math.round(v / mx * 3)), dur = (2.6 - v / mx).toFixed(2);
    const pk = REDUCED() ? '' : Array.from({ length: n }, (_, k) => `<circle r="2.2" class="fl-pkt"><animateMotion dur="${dur}s" begin="${(k * dur / n + i * .3).toFixed(2)}s" repeatCount="indefinite" path="${d}"/></circle>`).join('');
    const tx = out ? 8 : 332, an = out ? 'start' : 'end';
    return `<path d="${d}" class="fl-line ${out ? 'out' : 'in'}" stroke-width="${w(v).toFixed(1)}" style="--i:${i}"/>${pk}
`;
  }).join('');
  // Labels are HTML laid over the drawing: inside SVG, Safari and Chrome both mix up a number and its unit.
  const tags = (list, out) => list.map(([l, v], i) => `<span class="fl-tag ${out ? 'out' : 'in'}" style="top:${((ys(list.length, i) - 15) / H * 100).toFixed(2)}%"><small>${esc(l)}</small><b>${fmtShort(v)}</b></span>`).join('');
  const [nn, ...nu] = fmtShort(Math.abs(net)).replace(/[\u2066-\u2069]/g, '').split(' ');
  return `<div class="ins-card flow"><span class="br tl"></span><span class="br tr"></span><span class="br bl"></span><span class="br br2"></span>
    <p class="eyebrow-s">${running ? '<span class="live-dot"></span>' : ''}${esc(title)}</p>
    <div class="fl-wrap"><svg viewBox="0 0 340 ${H}" class="fl-svg" role="img" aria-label="جریان پول ماه">${side(src, false)}${side(dst, true)}
      <rect x="140" y="${(hy - 26).toFixed(1)}" width="60" height="52" rx="12" class="fl-hub"/>
      <text x="170" y="${(hy + 1).toFixed(1)}" text-anchor="middle" class="fl-v ${net >= 0 ? 'up' : 'down'}" direction="ltr">${net >= 0 ? '+' : '−'}${esc(nn)}</text>
      <text x="170" y="${(hy + 15).toFixed(1)}" text-anchor="middle" class="fl-l">${esc(nu.join(' ') || 'تومان')}</text>
      <text x="170" y="${(hy - 33).toFixed(1)}" text-anchor="middle" class="fl-l">آخر ماه</text></svg>${tags(src, false)}${tags(dst, true)}</div>
    ${extra}</div>`;
}

// The same story for months recorded in the app, built from transactions.
const inLabel = t => t.type ? TYPES[t.type].label : 'بررسی نشده';
const outLabel = t => isRound(t) ? 'رند بلو (باکس)' : TYPES[t.type] ? TYPES[t.type].label : 'بررسی نشده';
const dayLabelOf = t => (CATEGORIES[t.cat] || CATEGORIES.uncat).label;
const STORY_GROUPS = {
  in: [t => t.dir === 'in', inLabel],
  out: [t => t.dir === 'out' && t.type !== 'expense', outLabel],
  day: [t => t.type === 'expense', dayLabelOf],
};
function monthTx(T, key) {
  return T.filter(t => txMonth(t) === key);
}
function liveStory(T, key) {
  const M = monthTx(T, key);
  const group = g => { const [keep, f] = STORY_GROUPS[g], o = {}; for (const t of M.filter(keep)) { const k = f(t); o[k] = (o[k] || 0) + t.amount; } return Object.entries(o).sort((a, b) => b[1] - a[1]); };
  return storyHtml(key, { ins: group('in'), outs: group('out'), days: group('day'), h: monthSummary(T, key), bank: null, hero: false, live: true });
}

// ----- Details: tap any big number to see what it is made of -----
function txSheet(title, sub, list, note = '') {
  list = list.slice().sort((a, b) => b.ts.localeCompare(a.ts));
  const total = list.reduce((a, t) => a + (t.dir === 'in' ? t.amount : -t.amount), 0);
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(title)}</b><button class="link" data-close>بستن</button></div>
    <div class="det-head"><span class="sec">${esc(sub)}</span><b>${fmt(Math.abs(total))} <small>تومان</small></b><span class="sec">${faDigits(list.length)} تراکنش</span></div>
    ${note ? `<p class="foot det-note">${note}</p>` : ''}
    <div class="group">${list.length ? list.map(t => itemHtml(t, true)).join('') : '<div class="cell"><span class="sec">چیزی نیست</span></div>'}</div>
    `,
    { edit: (v, b) => { if (!canEdit()) return readOnlyToast(); const t = S.tx.find(x => x.id === b.dataset.id); if (t) { closeSheet(); openTxSheet({ ...t }); } } });
}

function infoSheet(title, rows, note = '') {
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(title)}</b><button class="link" data-close>بستن</button></div>
    ${note ? `<p class="foot det-note">${note}</p>` : ''}
    <div class="group">${rows.map(([l, v, cls]) => `<div class="cell"><span class="grow ${cls || ''}">${esc(l)}</span><b class="${cls || ''}">${v}</b></div>`).join('')}</div>`);
}

function openDetail(kind, v) {
  const T = scoped(), key = S.month, mName = monthLabel(key);
  const M = monthTx(T, key).filter(t => !isRound(t));
  if (kind === 'work') return txSheet(`درآمد کاری ${mName}`, 'جمع درآمد کاری', M.filter(t => t.type === 'income_work'));
  if (kind === 'count') return txSheet(`تراکنش‌های ${mName}`, 'خالص (آمد منهای رفت)', M);
  if (kind === 'cov') {
    const s = monthSummary(T, key);
    return infoSheet('درآمد کاری در برابر هزینه', [['درآمد کاری', fmt(s.work), 'green'], ['هزینهٔ زندگی', fmt(s.expense), 'red'], ['نسبت', s.expense ? faDigits(Math.round(s.work / s.expense * 100)) + '٪' : '—']],
      'درآمد کاری ÷ هزینهٔ زندگی.');
  }
  if (kind === 'bal') {
    const st = S.settings, all = S.tx.filter(t => t.ts >= (st.openingDate || ''));
    const inn = all.filter(t => t.dir === 'in').reduce((a, t) => a + t.amount, 0), out = all.filter(t => t.dir === 'out' && !isRound(t)).reduce((a, t) => a + t.amount, 0);
    const rnd = all.filter(isRound).reduce((a, t) => a + t.amount, 0);
    return infoSheet('ترکیب موجودی بلو', [
      [`موجودی شروع (${formatJalali(new Date(st.openingDate))})`, fmt(st.openingBalance || 0)],
      ['+ همهٔ ورودی‌ها', fmt(inn), 'green'], ['− همهٔ خروجی‌ها', fmt(out), 'red'],
      ...(rnd ? [['− رند بلو (رفت به باکس)', fmt(rnd), 'red']] : []), ['= موجودی الان', fmt(balanceAt(S.tx, st))]],
      'برای دیدن تک‌تک تراکنش‌ها، به «تراکنش‌ها» برو.');
  }
  if (kind === 'late') return txSheet(`حساب ${mName}، دیر رسیده`, 'جمع', S.tx.filter(t => t.period === key), 'دیر رسیده ولی مال این ماه.');
  if (kind === 'day' && v === '__all') return txSheet(`هزینهٔ زندگی ${mName}`, 'جمع', M.filter(t => t.type === 'expense'));
  if (kind === 'in' || kind === 'out' || kind === 'day') {
    const [keep, f] = STORY_GROUPS[kind];
    return txSheet(v, mName, monthTx(T, key).filter(t => keep(t) && f(t) === v));
  }
  if (kind === 'hist') {
    // History months only have monthly totals: show the same item across all months.
    const H = S.history.months, rows = Object.keys(H).sort().map(k => {
      const h = H[k], hit = [...(h.ins || []), ...(h.outs || []), ...(h.days || [])].find(x => x[0] === v);
      return [monthLabel(k), hit ? fmt(hit[1]) : '—', k === key ? 'tint' : ''];
    });
    return infoSheet(v, rows, 'قبل از آبان فقط جمع ماه هست.');
  }
  if (kind === 'trend') {
    const tr = S.tr, pts = trendPoints(tr.field, tr.frame), i = tr.hover == null || tr.hover >= pts.length ? (pts.findIndex(p => p.key === S.month) >= 0 ? pts.findIndex(p => p.key === S.month) : pts.length - 1) : tr.hover, p = pts[i];
    const match = t => txValue(t, tr.field) > 0;
    let list;
    if (p.d) { const d0 = p.d, d1 = new Date(d0); d1.setDate(d1.getDate() + 1); list = T.filter(t => { const d = new Date(t.ts); return d >= d0 && d < d1 && match(t); }); }
    else if (S.history && S.history.months[p.key] && (!S.settings.startDate || p.key < monthKey(new Date(S.settings.startDate)))) return openDetail('series', tr.field);
    else list = monthTx(T, p.key).filter(match);
    return txSheet(`${trLabel(tr.field)}، ${p.full}`, 'جمع', list.filter(t => !isRound(t)));
  }
  if (kind === 'series') {
    // One field month by month (history months have totals only).
    const pts = trendPoints(v, 'all'), avg = pts.filter(p => !p.running).reduce((a, p, _, arr) => a + p.value / arr.length, 0);
    return infoSheet(`${trLabel(v)} ماه به ماه`, [...pts.map(p => [p.full + (p.running ? ' (تا الان)' : ''), fmt(p.value), p.key === key ? 'tint' : '']), ['میانگین ماه‌های کامل', fmt(avg)]],
      'قبل از آبان فقط جمع ماه هست.');
  }
  if (kind === 'net') {
    const h = S.history.months[key], sum = a => (a || []).reduce((x, y) => x + y[1], 0);
    const inT = sum(h.ins), outT = sum(h.outs) + sum(h.days);
    return infoSheet(`${mName} در یک نگاه`, [['ورودی', fmt(inT), 'green'], ['خروجی', fmt(outT), 'red'], ['ماند یا کم آمد', (inT - outT < 0 ? '−' : '+') + fmt(Math.abs(inT - outT))],
      ...(h.bank ? [['موجودی بلو اول ماه', fmt(h.bank[0])], ['موجودی بلو آخر ماه', fmt(h.bank[1])]] : [])],
      'از جدول Numbers و صورت‌حساب بلو.');
  }
}

// ----- Analysis: the long view from the first month on -----
// Bump when the encrypted history bundle is rebuilt so devices offer to reload it.
const HIST_REV = 8;
function viewAnalysis() {
  const head = pageHead('تحلیل');
  const unlock = histUnlock();
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  const A = analyze(series);
  if (!A) return `<div class="view wide">${head}${unlock}<p class="empty">هنوز ماه کاملی برای تحلیل نیست.</p></div>`;
  const key = series.some(m => m.key === S.anKey) ? S.anKey : A.last;
  const K = kpis(series, balanceAt(S.tx, S.settings), assetsTotal().held);
  const max = Math.max(...series.map(m => Math.max(m.inT || 0, m.outT || 0)), 1);
  // Month cards: what came in, what went out and the net, the same totals as the Numbers sheets.
  const card = m => {
    const net = (m.inT || 0) - (m.outT || 0);
    const tag = m.running ? 'در جریان' : m.asset > 0 ? `سرمایه‌گذاری ${fmtShort(m.asset)}` : m.expense > A.avgExp * 1.25 ? 'پرهزینه' : net >= 0 ? 'پول ماند' : 'کم آمد';
    return `<button class="tl-card${m.key === key ? ' on' : ''}" data-act="an-month" data-v="${m.key}">
      <span class="tl-go">${ICON.arrow}</span>
      <span class="tl-name">${esc(monthName(m.key))}</span>
      <span class="tl-self ${net >= 0 ? 'green' : 'red'}">${sgnShort(net)}</span>
      <span class="tl-bar"><i style="width:${((m.inT || 0) / max * 100).toFixed(0)}%;background:#34c759"></i></span>
      <span class="tl-bar"><i style="width:${((m.outT || 0) / max * 100).toFixed(0)}%;background:var(--tint)"></i></span>
      <span class="tl-tag">${tag}</span></button>`;
  };
  const C = compare(series, key);
  // Up arrow means more than average; colour says whether that is good (income) or bad (spending).
  const arrow = (d, a, upGood = false) => !a || !Math.round(d / a * 100) ? '' : `<span class="${(d > 0) === upGood ? 'green' : 'red'} sec">${d > 0 ? '▲' : '▼'} ${faDigits(Math.abs(Math.round(d / a * 100)))}٪</span>`;
  const list = (items, cls) => items.map(x => `<div class="cell col an-item ${cls}"><b>${esc(x.t)}</b><span class="sec">${esc(x.d)}</span></div>`).join('');
  const sel = series.find(m => m.key === key);
  const flagNote = [
    A.flags.unknown ? `${fmtShort(A.flags.unknown)} ورودی نامشخص` : '',
    A.flags.assumed ? `${fmtShort(A.flags.assumed)} درآمد حدسی` : '',
    A.flags.vague ? `${fmtShort(A.flags.vague)} خرج بی‌عنوان` : '',
  ].filter(Boolean);
  const seg = sync.lifeStatus() || sync.lifeMonth(monthKey(new Date())) ? `<div class="segmented an-seg">${[['money', 'پول'], ['work', 'کار و پول']].map(([k, l]) => `<button data-act="an-view" data-v="${k}" class="${(S.anView || 'money') === k ? 'on' : ''}">${l}</button>`).join('')}</div>` : '';
  if (S.anView === 'work' && seg) return `<div class="view wide">${head}${seg}${viewWork()}</div>`;
  return `<div class="view wide">
    ${head}${seg}${unlock}
    ${newsHero(liveItems(series))}
    <div class="section-title">ماه به ماه</div>
    <div class="tl">${series.map(card).join('')}</div>
    <p class="foot legend-foot"><span><i style="background:#34c759"></i>ورودی</span><span><i style="background:var(--tint)"></i>خروجی</span><span>عدد بالا: آمد منهای رفت</span></p>
    <div class="section-title">روند، ماه به ماه</div>
    <div id="trend">${trendCard()}</div>
    ${bigPicture(series, A)}
    ${lineByLine(series, A)}
    <button class="btn-primary an-share" data-act="report">${ICON.share}<span>گزارش متنی (برای خودم یا Claude)</span></button>
    ${flagNote.length ? `<p class="foot an-flags">دقت داده: ${flagNote.map(esc).join('، ')}.</p>` : ''}
  </div>`;
}

const monthName = k => monthLabel(k).split(' ')[0];

// ----- Analysis, part 2: the whole period as one picture, then the way forward -----
// Early months vs recent months (three each), the shape of spending, and three steps with their numbers.
function bigPicture(series, A) {
  const d = series.filter(m => !m.running && (m.expense || m.work)), n = d.length;
  if (n < 4) return '';
  const k = Math.min(3, Math.floor(n / 2)), avg = (arr, f) => arr.reduce((x, m) => x + (f(m) || 0), 0) / arr.length;
  const early = d.slice(0, k), late = d.slice(-k), span = `${monthName(early[0].key)} تا ${monthName(late.at(-1).key)}`;
  const disc = m => DISC.reduce((x, c) => x + ((m.byCat || {})[c] || 0), 0);
  const T = [
    { t: 'درآمد کاری', f: m => m.work, up: true },
    { t: 'هزینهٔ زندگی', f: m => m.expense, up: false },
    { t: 'حمایت خانواده', f: m => m.family, up: false },
  ].map(x => { const a = avg(early, x.f), b = avg(late, x.f), ch = a ? b / a - 1 : null; return { ...x, a, b, ch, good: ch == null ? null : (ch > 0) === x.up }; });
  const bars = f => { const v = d.map(m => f(m) || 0), mx = Math.max(...v, 1); return `<span class="bp-bars">${v.map(x => `<i style="height:${Math.max(6, x / mx * 100).toFixed(0)}%"></i>`).join('')}</span>`; };
  // One-sentence reading of the period.
  const [W, E, F] = T, cov = A.cov;
  const read = W.ch > .15 && E.ch > .1 ? 'درآمدت بالا رفته، ولی خرج هم پابه‌پایش رفته؛ فاصله هنوز با پول خانواده پر می‌شود.'
    : W.ch > .15 ? 'درآمدت بالا رفته و خرج ثابت مانده؛ در مسیر درستی.'
    : E.ch > .1 ? 'خرج تند‌تر از درآمد بالا رفته.'
    : cov >= 1 ? 'درآمد کاری هزینه‌ها را می‌پوشاند.' : 'درآمد و خرج ثابت مانده‌اند؛ فاصله با پول خانواده پر می‌شود.';
  // Where it goes: three biggest categories over the period.
  const tot = A.expense || 1, top = Object.entries(A.cats).filter(([c]) => CATEGORIES[c] && c !== 'other').sort((x, y) => y[1] - x[1]).slice(0, 3);
  const invMonths = d.filter(m => m.asset > 0).length, discShare = avg(d, disc) / (A.avgExp || 1);
  // The way forward, each step with what it is worth.
  const discNow = avg(d, disc), cut = Math.max(0, discNow - A.avgExp * .25), expAfter = A.avgExp - cut;
  const need = Math.max(0, expAfter - A.avgWork), c = challengeFor(monthKey(new Date()));
  const steps = [
    cut > 2e6 && { t: 'هزینهٔ اختیاری زیر ۲۵٪', d: `از ${pct(discShare)} به ۲۵٪`, v: `+${fmtShort(cut)}` },
    need > 0 && { t: 'درآمد کاری = هزینه', d: `از ${fmtShort(A.avgWork)} به ${fmtShort(expAfter)}`, v: `+${fmtShort(need)}` },
    { t: 'سرمایه‌گذاری هر ماه', d: `نه یک‌جا؛ تا حالا ${faDigits(invMonths)} از ${faDigits(n)} ماه`, v: c ? fmtShort(c.invest) : '' },
  ].filter(Boolean);
  return `<div class="section-title">تصویر کلی، ${span}</div>
    <div class="ins-card bp">
      <p class="bp-read">${read}</p>
      ${T.map(x => `<div class="bp-row"><span class="bp-t">${x.t}</span>${bars(x.f)}<span class="bp-v"><b>${fmtShort(x.b)}</b><small class="${x.good == null ? '' : x.good ? 'green' : 'red'}">${x.ch == null ? '' : `${x.ch > 0 ? '▲' : '▼'} ${pct(Math.abs(x.ch))}`}</small></span></div>`).join('')}
      <p class="nt-foot">ماهانه، ۳ ماه آخر در برابر ۳ ماه اول</p>
      <div class="bp-where">${top.map(([cat, v]) => `<span><i style="background:${CATEGORIES[cat].color}"></i>${CATEGORIES[cat].label}<b>${pct(v / tot)}</b></span>`).join('')}</div>
      <p class="nt-foot">بیشترین سهم از هزینه</p>
    </div>
    <div class="section-title">راه بهتر شدن (در ماه)</div>
    <div class="group acts">${steps.map((x, i) => `<div class="cell act-row"><span class="act-n">${faDigits(i + 1)}</span><span class="grow"><b>${x.t}</b><small>${x.d}</small></span><b class="act-v">${x.v}</b></div>`).join('')}</div>
    <p class="foot">${steps.length >= 2 ? 'با این سه قدم، هزینه از کار خودت می‌آید و پول خانواده می‌تواند یکسره سرمایه شود.' : ''}</p>`;
}
const pct = v => `${faDigits(Math.round(v * 100))}٪`;

// Every income source and every spending category on its own: monthly average, share, trend, its biggest
// month and a one-line reading. Tap a line for its months and a suggested ceiling.
const IN_LINES = [['work', 'درآمد کاری'], ['family', 'حمایت خانواده'], ['sale', 'فروش'], ['reimburse', 'پس گرفتن پول'], ['loanIn', 'وام'], ['otherIn', 'سایر ورودی']];
function lineStats(d, f) {
  const v = d.map(m => f(m) || 0), n = v.length, sum = v.reduce((a, b) => a + b, 0), avg = sum / n;
  const k = Math.min(3, Math.floor(n / 2)), a = v.slice(0, k).reduce((x, y) => x + y, 0) / k, b = v.slice(-k).reduce((x, y) => x + y, 0) / k;
  const peak = v.indexOf(Math.max(...v)), active = v.filter(x => x > 0).length;
  const sd = Math.sqrt(v.reduce((x, y) => x + (y - avg) ** 2, 0) / n);
  return { v, sum, avg, ch: a ? b / a - 1 : (b ? 1 : 0), peak, active, cv: avg ? sd / avg : 0, sorted: v.slice().sort((x, y) => x - y) };
}
function readLine(st, isIn, share, d) {
  const pk = monthName(d[st.peak].key);
  if (isIn) {
    if (st.active <= d.length / 2) return `فقط ${faDigits(st.active)} ماه از ${faDigits(d.length)} ماه؛ منبع ثابتی نیست`;
    if (st.ch > .2) return `رو به رشد؛ اوج ${pk}`;
    if (st.ch < -.2) return `رو به کاهش؛ اوج ${pk} بود`;
    return st.cv > .5 ? `نامنظم؛ اوج ${pk}` : 'ثابت و قابل اتکا';
  }
  if (st.active <= Math.ceil(d.length / 3)) return `یک‌باره؛ بیشترش در ${pk}`;
  if (share >= .12 && st.ch > .2) return 'بزرگ و رو به رشد؛ اولین جا برای کم کردن';
  if (st.ch > .4) return `تند بالا رفته؛ اوج ${pk}`;
  if (st.ch < -.2) return 'کم شده؛ خوب';
  if (st.cv > .6) return `نامنظم؛ اوج ${pk}`;
  return share >= .12 ? 'بزرگ ولی ثابت' : 'ثابت';
}
function lineByLine(series, A) {
  const d = series.filter(m => !m.running && (m.expense || m.work));
  if (d.length < 3) return '';
  const totIn = IN_LINES.reduce((x, [f]) => x + d.reduce((y, m) => y + (m[f] || 0), 0), 0) || 1, totOut = A.expense || 1;
  const ins = IN_LINES.map(([f, l]) => ({ id: f, l, st: lineStats(d, m => m[f]), isIn: true })).filter(x => x.st.sum > 1e6);
  const outs = Object.keys(CATEGORIES).filter(c => !['fees', 'uncat'].includes(c)).map(c => ({ id: c, l: CATEGORIES[c].label, col: CATEGORIES[c].color, st: lineStats(d, m => (m.byCat || {})[c]) })).filter(x => x.st.sum > 1e6);
  const row = (x, tot) => { const share = x.st.sum / tot, mx = Math.max(...x.st.v, 1), bad = x.isIn ? x.st.ch < -.1 : x.st.ch > .1, good = x.isIn ? x.st.ch > .1 : x.st.ch < -.1;
    return `<button class="cell ll" data-act="line" data-v="${x.isIn ? 'in' : 'out'}:${x.id}">
      <span class="ll-t"><b>${x.col ? `<i class="dot" style="background:${x.col}"></i>` : ''}${esc(x.l)}</b><small>${readLine(x.st, x.isIn, share, d)}</small></span>
      <span class="bp-bars ll-bars">${x.st.v.map(v => `<i style="height:${Math.max(6, v / mx * 100).toFixed(0)}%"></i>`).join('')}</span>
      <span class="ll-v"><b>${fmtShort(x.st.avg)}</b><small class="${good ? 'green' : bad ? 'red' : ''}">${pct(share)}${Math.abs(x.st.ch) >= .1 ? ` ${x.st.ch > 0 ? '▲' : '▼'}` : ''}</small></span></button>`; };
  outs.sort((a, b) => b.st.sum - a.st.sum); ins.sort((a, b) => b.st.sum - a.st.sum);
  return `<div class="section-title">درآمدها، یکی‌یکی</div><div class="group">${ins.map(x => row(x, totIn)).join('')}</div>
    <div class="section-title">خرج‌ها، یکی‌یکی</div><div class="group">${outs.map(x => row(x, totOut)).join('')}</div>
    <p class="foot">میانگین ماهانه، سهم از کل، و ▲▼ ۳ ماه آخر در برابر ۳ ماه اول.</p>`;
}
function lineSheet(v) {
  const [side, id] = v.split(':'), isIn = side === 'in';
  const series = monthsSeries(S.history, scoped(), S.settings.startDate), d = series.filter(m => !m.running && (m.expense || m.work));
  const f = isIn ? m => m[id] : m => (m.byCat || {})[id], st = lineStats(d, f);
  const name = isIn ? (IN_LINES.find(x => x[0] === id) || [, id])[1] : CATEGORIES[id].label;
  const mid = st.sorted[Math.floor(st.sorted.length / 2)], cap = Math.round(mid / 1e6) * 1e6;
  const rows = d.map((m, i) => [monthLabel(m.key), fmt(st.v[i])]);
  const run = series.find(m => m.running);
  if (run) rows.push([`${monthLabel(run.key)} (تا الان)`, fmt(f(run) || 0)]);
  infoSheet(name, [['میانگین ماهانه', fmt(st.avg)], ...rows],
    isIn ? `${readLine(st, true, 0, d)}.` : `${readLine(st, false, st.sum / (d.reduce((x, m) => x + (m.expense || 0), 0) || 1), d)}.<br><b>سقف پیشنهادی: ${fmtShort(cap)} در ماه</b> (نصف ماه‌ها کمتر از این خرج کرده‌ای).`);
}

// Tapping a month card: that month against the average of the others.
function monthCompareSheet(key) {
  const series = monthsSeries(S.history, scoped(), S.settings.startDate), C = compare(series, key), m = series.find(x => x.key === key);
  const arrow = (d, a, upGood = false) => !a || !Math.round(d / a * 100) ? '' : `<span class="${(d > 0) === upGood ? 'green' : 'red'} sec">${d > 0 ? '▲' : '▼'} ${faDigits(Math.abs(Math.round(d / a * 100)))}٪</span>`;
  const net = (m.inT || 0) - (m.outT || 0);
  openSheet(`<div class="sheet-nav"><span></span><b>${esc(monthLabel(key))}</b><button class="link" data-close>بستن</button></div>
    <div class="det-head"><span class="sec">آمد منهای رفت</span><b class="${net >= 0 ? 'green' : 'red'}">${sgnShort(net)}</b></div>
    ${C ? `<div class="section-title">در برابر یک ماه معمول</div>
    <div class="group">
      <div class="cell"><span class="grow">درآمد کاری<small class="avg-line">معمولاً ${fmtShort(C.work.a)}</small></span>${arrow(C.work.v - C.work.a, C.work.a, true)}<b>${fmtShort(C.work.v)}</b></div>
      <div class="cell"><span class="grow">هزینهٔ زندگی<small class="avg-line">معمولاً ${fmtShort(C.expense.a)}</small></span>${arrow(C.expense.v - C.expense.a, C.expense.a)}<b>${fmtShort(C.expense.v)}</b></div>
      ${C.rows.map(r => `<div class="cell"><i class="dot" style="background:${CATEGORIES[r.c].color}"></i><span class="grow">${CATEGORIES[r.c].label}<small class="avg-line">معمولاً ${fmtShort(r.a)}</small></span>${arrow(r.d, r.a)}<b>${fmtShort(r.v)}</b></div>`).join('')}
    </div>` : ''}
    ${dayStrip(m)}
    <button class="btn-primary" data-act="open">دیدن کامل ${esc(monthLabel(key))}</button>`,
    { open: () => { closeSheet(); S.month = key; S.view = 'dash'; S.tr.hover = null; render(); window.scrollTo(0, 0); } });
}

// Monthly goals with their arithmetic in plain view.
// spend: ceiling for living costs، disc: share of that ceiling for optional spending، asset: amount to invest.
const GOAL_DEF = { spend: 160e6, disc: .35, asset: 10e6 };
const goals = () => ({ ...GOAL_DEF, ...(S.settings.goals || {}) });
const DISC = ['weekend', 'gift', 'habits', 'personal'];
function goalRows(T, key) {
  const g = goals(), s = monthSummary(T, key), now = new Date();
  const series = monthsSeries(S.history, T, S.settings.startDate);
  const base = baseline(series, m => m.expense || 0);
  const proj = projectMonth(key, s.expense, base, now) || s.expense;
  const { start, end } = monthRange(key);
  const daysAll = Math.round((end - start) / 864e5), dayNow = Math.min(daysAll, Math.floor((now - start) / 864e5) + 1), left = Math.max(1, daysAll - dayNow + 1);
  const disc = DISC.reduce((a, c) => a + (s.byCat[c] || 0), 0), discCap = g.spend * g.disc;
  const asset = s.asset || 0, P = currentPlan();
  const CH = challengeFor(key);
  g.asset = (CH && CH.invest) || P.total || g.asset;
  const pace = (g.spend - s.expense) / left, tf = dayNow / daysAll;
  return [
    { id: 'spend', t: 'هزینهٔ زندگی', tf, v: s.expense, cap: g.spend, p: s.expense / g.spend,
      st: proj <= g.spend ? 'g' : proj <= g.spend * 1.1 ? 'o' : 'r',
      note: pace > 0 ? `برای ماندن در سقف: روزی تا ${fmtShort(pace)} در ${faDigits(left)} روز باقی‌مانده` : `سقف رد شده؛ ${fmtShort(-pace * left)} بالاتر`,
      why: `پیش‌بینی ${fmtShort(proj)} = امروز + روزانهٔ معمول × ${faDigits(left)} روز.` },
    { id: 'disc', t: 'هزینه‌های اختیاری', tf, v: disc, cap: discCap, p: disc / discCap,
      st: disc <= discCap * (dayNow / daysAll) * 1.1 ? 'g' : disc <= discCap ? 'o' : 'r',
      note: `${faDigits(Math.round(g.disc * 100))}٪ از سقف هزینه، تفریح، هدیه، شخصی، دخانیات`,
      why: `سقف این بخش = ${faDigits(Math.round(g.disc * 100))}٪ × ${fmtShort(g.spend)} = ${fmtShort(discCap)}. تا امروز ${fmtShort(disc)} از آن مصرف شده.` },
    // Cash reserve: the weakest point in the analysis. Target = one month of living cost (average of the
    // last three months), then three months; investing is tracked by the challenge card above.
    (() => { const cash = balanceAt(S.tx, S.settings), done3 = series.filter(m => !m.running && (m.expense || m.work)).slice(-3);
      const mexp = done3.length ? done3.reduce((x, m) => x + (m.expense || 0), 0) / done3.length : g.spend;
      const cap = r5(cash >= mexp ? mexp * 3 : mexp), months = cap / mexp;
      return { id: 'cash', t: 'ذخیرهٔ نقدی', tf, v: cash, cap, p: cash / cap, st: cash >= cap ? 'g' : cash >= cap / 2 ? 'o' : 'r',
        note: cash >= cap ? 'ذخیره کامل است' : `${fmtShort(cap - cash)} مانده تا ذخیرهٔ ${faDigits(Math.round(months))} ماهه`,
        why: `هدف = ${faDigits(Math.round(months))} ماه هزینه (${fmtShort(mexp)} در ماه). اول یک ماه، بعد سه ماه.` }; })(),
  ];
}
// Three rings: the arc is what is used or saved; the details and arithmetic live in the goals sheet.
// Ring centre: the number on one line, its unit under it (both in the unit of the final value).
const ringNum = (v, div) => { const x = v / div; return iso(faDigits(x >= 100 || div === 1 ? Math.round(x) : Math.round(x * 10) / 10).replace('.', '٫')); };
function ring(r, i) {
  const p = Math.min(1, r.p || 0), R = 34, div = r.v >= 1e6 ? 1e6 : r.v >= 1e3 ? 1e3 : 1, unit = div === 1e6 ? 'میلیون' : div === 1e3 ? 'هزار' : 'تومان';
  return `<div class="ring ${r.st}" style="--d:${(i * .12).toFixed(2)}s">
    <div class="ring-box"><svg viewBox="0 0 80 80"><circle class="ring-track" cx="40" cy="40" r="${R}"/>
      ${p > 0 ? `<circle class="ring-arc" cx="40" cy="40" r="${R}" pathLength="100" style="--p:${(p * 100).toFixed(1)}"/>` : ''}
      ${r.p > 1 ? `<circle class="ring-over" cx="40" cy="40" r="${R}" pathLength="100" style="--p:${(Math.min(1, r.p - 1) * 100).toFixed(1)}"/>` : ''}
      <b class="ring-num"><span data-cu="${Math.round(r.v)}" data-f="ring" data-div="${div}">${ringNum(r.v, div)}</span><small>${unit}</small></b></div>
    <span class="ring-t">${esc(r.t)}</span><small class="ring-c">${r.id === 'cash' ? 'هدف' : 'سقف'} ${esc(fmtShort(r.cap))}</small></div>`;
}
// ----- Monthly challenge: stretch targets that climb when you hit them -----
// Set once at the start of each month and then fixed, so the bar does not move under you.
//  income: first month = the higher of 110% of your best month and 130% of your average (last 6 months);
//          after a month you beat: +10%; after a miss: same target again (never under 110% of average).
//  invest: a share of the income target; 30% to start, +2.5 points after every won month, up to 45%.
// A month is won when both are reached. Won months in a row are your streak and your level.
const r5 = v => Math.round(v / 5e6) * 5e6;
function challengeFor(key) {
  const C = (S.settings.challenge ||= {});
  if (C[key]) return C[key];
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  const done = series.filter(m => !m.running && m.key < key && (m.expense || m.work)).slice(-6);
  if (!done.length) return null;
  const avg = done.reduce((a, m) => a + (m.work || 0), 0) / done.length, best = Math.max(...done.map(m => m.work || 0));
  const prevKey = shiftMonth(key, -1), prev = C[prevKey], pm = series.find(m => m.key === prevKey);
  let income = r5(Math.max(best * 1.1, avg * 1.3)), rate = .3, streak = 0;
  if (prev) {
    const won = pm && (pm.work || 0) >= prev.income && (pm.asset || 0) >= prev.invest;
    income = r5(Math.max(avg * 1.1, won ? prev.income * 1.1 : prev.income));
    rate = won ? Math.min(.45, prev.rate + .025) : prev.rate;
    streak = won ? (prev.streak || 0) + 1 : 0;
  }
  C[key] = { income, invest: r5(income * rate), rate, streak, avg: Math.round(avg), best: Math.round(best), set: new Date().toISOString() };
  saveSettings();
  return C[key];
}
const LEVELS = ['شروع', 'گرم شدن', 'در مسیر', 'پرقدرت', 'حرفه‌ای', 'استاد'];
function challengeCard(T, key) {
  const c = challengeFor(key);
  if (!c) return '';
  const s = monthSummary(T, key), work = s.work || 0, inv = s.asset || 0;
  const { start, end } = monthRange(key), daysAll = Math.round((end - start) / 864e5);
  const left = Math.max(1, Math.ceil((end - new Date()) / 864e5));
  const gapW = Math.max(0, c.income - work), gapI = Math.max(0, c.invest - inv);
  // Hours behind the money gap, at last month's income per hour from «زندگی من» (when it is known).
  const pk = shiftMonth(key, -1), L = sync.lifeMonth(pk), pm = monthsSeries(S.history, T, S.settings.startDate).find(m => m.key === pk);
  const perH = L && L.workMin >= 20 * 60 && pm ? (pm.work || 0) / (L.workMin / 60) : null;
  const bar = (v, t, id) => { const p = Math.min(1, v / t), pace = Math.min(1, 1 - left / daysAll);
    return `<div class="ch-row"><div class="ch-top"><span>${id === 'w' ? 'درآمد کاری' : 'سرمایه‌گذاری'}</span><b>${fmtShort(v)} <small>از ${fmtShort(t)}</small></b></div>
      <div class="ch-bar"><i class="${p >= 1 ? 'done' : p >= pace ? 'ok' : ''}" style="width:${(p * 100).toFixed(1)}%"></i><em style="right:${(pace * 100).toFixed(1)}%"></em></div></div>`; };
  const lvl = LEVELS[Math.min(LEVELS.length - 1, c.streak)];
  return `<button class="challenge" data-act="challenge">
    <div class="ch-head"><span class="b-label"><span class="live-dot"></span>چالش ${esc(monthName(key))}</span><span class="ch-lvl">سطح ${faDigits(c.streak + 1)}، ${lvl}</span></div>
    ${bar(work, c.income, 'w')}${bar(inv, c.invest, 'i')}
    <p class="ch-note">${gapW ? `برای بردن این ماه: ${fmtShort(gapW)} درآمد دیگر، یعنی روزی ${fmtShort(gapW / left)} در ${faDigits(left)} روز${perH ? `؛ حدود ${faDigits(Math.ceil(gapW / perH))} ساعت کار با نرخ ماه قبل` : ''}.` : 'هدف درآمد این ماه زده شد. '}${gapI ? ` و ${fmtShort(gapI)} سرمایه‌گذاری.` : ' سرمایه‌گذاری کامل شد.'}</p>
  </button>`;
}
function challengeSheet() {
  const key = monthKey(new Date()), c = challengeFor(key);
  if (!c) return;
  const C = S.settings.challenge, hist = Object.keys(C).filter(k => k < key).sort().slice(-6);
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  openSheet(`<div class="sheet-nav"><span></span><b>چالش ماه</b><button class="link" data-close>بستن</button></div>
    <div class="group"><div class="cell col"><small class="sec why">
      <b>درآمد ${fmtShort(c.income)}</b>: ${c.streak || hist.length ? 'بردی، ۱۰٪ بالاتر؛ نبردی، همان' : `۱۱۰٪ بهترین ماه یا ۱۳۰٪ میانگین`}.<br>
      <b>سرمایه‌گذاری ${fmtShort(c.invest)}</b>: ${faDigits(Math.round(c.rate * 100))}٪ درآمد؛ با هر برد بیشتر.<br>
      <b>برد</b>: هر دو هدف. بردهای پشت سر هم، سطح بالاتر.</small></div></div>
    ${hist.length ? `<div class="section-title">ماه‌های قبل</div><div class="group">${hist.map(k => { const h = C[k], m = series.find(x => x.key === k) || {}, won = (m.work || 0) >= h.income && (m.asset || 0) >= h.invest;
      return `<div class="cell"><span class="grow">${esc(monthLabel(k))}<small class="avg-line">درآمد ${fmtShort(m.work || 0)} از ${fmtShort(h.income)}، سرمایه‌گذاری ${fmtShort(m.asset || 0)} از ${fmtShort(h.invest)}</small></span><b class="${won ? 'green' : 'red'}">${won ? 'برد' : 'باخت'}</b></div>`; }).join('')}</div>` : ''}`);
}

// ----- «زندگی من» × «حساب من»: work and money read together -----
// Everything here comes from what «زندگی من» publishes (life_status, month_*) and from this app's own records;
// every number carries its source. Shown only for the running month.
// A tiny bar chart for a suggestion: sage bars, the highlighted one mint, an optional dashed average.
function miniBars(v, hi, ref) {
  const W = 100, H = 46, mx = Math.max(...v, ref || 0, 1e-9), bw = W / v.length;
  return `<svg class="wk-mini" viewBox="0 0 ${W} ${H}">${v.map((x, i) => { const h = Math.max(3, x / mx * (H - 4)); return `<rect x="${(i * bw + bw * .18).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw * .64).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${i === hi ? 'var(--sage)' : 'var(--mint-3)'}"/>`; }).join('')}${ref ? `<line x1="0" x2="${W}" y1="${(H - ref / mx * (H - 4)).toFixed(1)}" y2="${(H - ref / mx * (H - 4)).toFixed(1)}" stroke="var(--sage)" stroke-dasharray="3 3" stroke-width="1"/>` : ''}</svg>`;
}
const dKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function workLink(T, key) {
  const st = sync.lifeStatus(), L = sync.lifeMonth(key);
  if (!st && !L) return null;
  const ms = monthSummary(T, key), now = new Date();
  // Income per hour, from the last finished month: (income ÷ hours) for coaching and for gym shifts.
  const pk = shiftMonth(key, -1), P = sync.lifeMonth(pk);
  const perH = P ? {
    month: pk,
    coach: P.clientMin >= 600 ? (P.earned - (P.shiftEarned || 0)) / (P.clientMin / 60) : null,
    shift: P.shiftMin >= 600 && P.shiftEarned ? P.shiftEarned / (P.shiftMin / 60) : null,
  } : null;
  const renew = (st && st.renew) || [], by = (st && st.byGroup) || [];
  const tips = [];
  for (const r of renew.slice(0, 2)) tips.push(`<b>${esc(r.name)}</b>: ${r.left > 0 ? 'یک جلسه مانده' : 'دوره تمام شد'}؛ وقت تمدید${r.next ? `، یعنی ${(fmtShort(r.next))} در راه` : ''}.`);
  const old = by.filter(x => (now - new Date(x.since)) / 864e5 >= 14).sort((a, b) => a.since.localeCompare(b.since))[0];
  if (old) tips.push(`طلب <b>${esc(old.name)}</b> از ${esc(dayLabel(new Date(old.since)).replace(/^(امروز|دیروز)، /, ''))} مانده: ${faDigits(old.n)} جلسه، ${(fmtShort(old.amount))}.`);
  // Client sessions this week (from Saturday) against the average of the 4 weeks before.
  const D = S.lifeDays || {}, w0 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 1) % 7));
  const count = (a, b) => { let n = 0; for (let d = new Date(a); d < b; d.setDate(d.getDate() + 1)) n += (D[dKey(d)] || []).filter(e => e.cat === 'client').length; return n; };
  const wEnd = new Date(w0); wEnd.setDate(wEnd.getDate() + 7);
  const thisW = count(w0, wEnd), p0 = new Date(w0); p0.setDate(p0.getDate() - 28);
  const avgW = count(p0, w0) / 4, tipCards = [];
  const weeks = [4, 3, 2, 1].map(n => { const a = new Date(w0), b = new Date(w0); a.setDate(a.getDate() - 7 * n); b.setDate(b.getDate() - 7 * (n - 1)); return count(a, b); });
  if (avgW >= 4 && thisW < avgW * 0.75) tipCards.push({ h: 'هفتهٔ کم‌کار', t: `${faDigits(thisW)} جلسه؛ میانگین ۴ هفته ${faDigits(Math.round(avgW))}. خرج‌های اختیاری را نگه دار.`, chart: miniBars([...weeks, thisW], 4, avgW) });
  if (avgW >= 4 && thisW < avgW * 0.75) tips.push(`این هفته ${faDigits(thisW)} جلسه داری؛ میانگین ۴ هفتهٔ قبل ${faDigits(Math.round(avgW))} بود. درآمد کمتری در راه است؛ خرج‌های اختیاری را نگه دار.`);
  // Food on gym-shift days against other days, last 30 days (daily average of each).
  const f0 = new Date(now - 30 * 864e5), food = {}, shiftDay = k => (D[k] || []).some(e => e.cat === 'shift');
  for (const t of T) if (t.type === 'expense' && t.cat === 'food' && new Date(t.ts) >= f0) { const k = dKey(new Date(t.ts)); food[k] = (food[k] || 0) + t.amount; }
  let a = 0, an = 0, b = 0, bn = 0;
  for (let d = new Date(f0); d <= now; d.setDate(d.getDate() + 1)) { const k = dKey(d), v = food[k] || 0; if (shiftDay(k)) { a += v; an++; } else { b += v; bn++; } }
  if (an >= 4 && bn >= 4 && b > 0 && a / an >= 1.4 * (b / bn)) tipCards.push({ h: 'غذا در روز شیفت', t: `روزی ${fmtShort(a / an)}؛ روزهای دیگر ${fmtShort(b / bn)} (۳۰ روز اخیر).`, chart: miniBars([a / an, b / bn], 0) });
  if (an >= 4 && bn >= 4 && b > 0 && a / an >= 1.4 * (b / bn)) tips.push(`در روزهای شیفت، خرج غذا روزی ${(fmtShort(a / an))} است و در روزهای دیگر ${(fmtShort(b / bn))} (میانگین ۳۰ روز اخیر). همراه بردن غذا در روز شیفت بیشترین صرفه را دارد.`);
  if (perH && perH.coach && perH.shift) tips.push(`هر ساعت مربیگری ${(fmtShort(perH.coach))} و هر ساعت شیفت ${(fmtShort(perH.shift))} درآمد داشت (${esc(monthName(pk))}: درآمد ÷ ساعت)؛ یعنی ${faDigits((perH.coach / perH.shift).toFixed(1)).replace('.', '٫')} برابر.`);
  return {
    open: st ? st.open || 0 : 0, openN: st ? st.openSessions || 0 : 0, by, renew,
    renewSum: renew.reduce((s, r) => s + (r.next || 0), 0),
    fc: L ? L.fcValue || 0 : 0, fcPlanned: L ? L.fcPlanned || 0 : 0, fcSessions: L ? L.fcSessions || 0 : 0, sessions: L ? L.sessions || 0 : 0,
    received: ms.work || 0, perH, tips, tipCards,
  };
}
// ----- The month ahead: money on its way, the balance it gives, and when to buy -----
// From what «زندگی من» publishes (life_plan): every package that ends this month is paid on the day of its last
// session (as every bill so far), a client who paid the last package ahead pays the next one on its first session,
// and Gordan pays a month's students around the 18th of the next month.
const dOf = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const jDay = k => { const j = toJalali(dOf(k)); return `${faDigits(j.jd)} ${MONTHS[j.jm - 1]}`; };
function moneyAhead(T, key) {
  const P = sync.lifePlan();
  if (!P || P.month !== key) return null;
  const all = P.items || [], items = all.filter(x => x.date), undated = all.filter(x => !x.date);
  return { items, undated, sum: items.reduce((a, x) => a + x.amount, 0), later: P.later || [], perHead: P.perHead || 0 };
}
function aheadWhy(x, perHead) {
  if (x.type === 'gordan') return `${faDigits(x.heads)} شاگرد ${esc(monthName(x.month))} × ${fmtShort(perHead)}${x.counted ? '' : '، بخشی تخمینی'}`;
  if (x.late) return `دوره تمام شده (${faDigits(x.sessions)} جلسه)؛ پولش هنوز نرسیده`;
  if (x.type === 'renew' && x.ahead) return `دورهٔ تازهٔ ${faDigits(x.sessions)} جلسه؛ دورهٔ قبل را اول دوره داد`;
  if (x.type === 'renew') return `دورهٔ بعد، ${faDigits(x.sessions)} جلسه، اگر برنامهٔ هفتگی بماند`;
  return `پایان دوره؛ ${faDigits(x.left)} جلسه از ${faDigits(x.sessions)} مانده`;
}
function aheadCard(A, key) {
  const { start, end } = monthRange(key), span = end - start, max = Math.max(...A.items.map(x => x.amount), 1);
  // A strip of the month: one bar per payment, at its day, as tall as its amount; today marked.
  const pos = d => Math.min(100, Math.max(0, (d - start) / span * 100));
  const strip = `<div class="ah-strip"><i class="ah-now" style="right:${pos(new Date()).toFixed(1)}%"></i>${A.items.map(x => `<i class="ah-bar${x.type === 'gordan' ? ' g' : ''}" style="right:${pos(dOf(x.date)).toFixed(1)}%;height:${(18 + x.amount / max * 62).toFixed(0)}%"></i>`).join('')}</div>
    <div class="ah-axis"><span>${faDigits(1)}</span><span>${faDigits(15)}</span><span>${faDigits(monthLength(...key.split('-').map(Number)))}</span></div>`;
  const rows = A.items.map(x => `<div class="ah-row${x.late ? ' late' : ''}"><span class="ah-d">${x.late ? 'عقب‌افتاده' : jDay(x.date)}</span><span class="grow">${esc(x.name)}<small>${aheadWhy(x, A.perHead)}</small></span><b>${mm(x.amount)}</b></div>`).join('');
  const later = A.later.map(x => `${esc(x.name)} ${fmtShort(x.amount)} حدود ${jDay(x.date)} (${aheadWhy(x, A.perHead)})`).join('، ');
  return `<section class="wk-card"><div class="wk-lb"><span><span class="live-dot"></span> پول در راه، ${esc(monthName(key))}</span><span>${faDigits(A.items.length)} پرداخت</span></div>
    ${`<div class="wk-big">${fmtShort(A.sum).split(' ')[0]}<small>${fmtShort(A.sum).split(' ').slice(1).join(' ')} تا آخر ماه</small></div>`}
    ${A.items.length ? strip + rows : '<p class="wk-why">تا آخر ماه پرداختی در برنامه نیست.</p>'}
    ${A.undated.length ? `<p class="wk-why">${A.undated.map(x => `${esc(x.name)} ${fmtShort(x.amount)}`).join('، ')}: روزش معلوم نیست (جلسه‌های دوره هنوز در برنامه نیست).</p>` : ''}
    <p class="wk-why">روز هر پرداخت: آخرین جلسهٔ دوره (همهٔ صورت‌حساب‌های قبلی همان روز یا فردایش رسیده)؛ پیش‌پرداخت، اولین جلسه؛ گردان، حدود روز ۱۸ ماه بعد. مبلغ از قیمت مراجع برای تعداد اعضا.${later ? `<br>ماه بعد: ${later}.` : ''}</p></section>`;
}
// The balance day by day to the end of the month: today's balance, plus each payment on its day, minus the usual
// daily spend (forecast living costs still to come ÷ days left).
function cashPath(A, T, key) {
  const now = new Date(), { end } = monthRange(key), ms = monthSummary(T, key);
  const series = monthsSeries(S.history, T, S.settings.startDate), done = series.filter(m => !m.running && (m.expense || m.work)).slice(-3);
  const avgExp = done.length ? done.reduce((a, m) => a + (m.expense || 0), 0) / done.length : 0;
  const proj = projectMonth(key, ms.expense || 0, avgExp || null, now) || ms.expense || 0;
  const days = Math.max(1, Math.ceil((end - now) / 864e5)), daily = Math.max(0, proj - (ms.expense || 0)) / days;
  const inn = {};
  for (const x of A.items) inn[x.date] = (inn[x.date] || 0) + x.amount;
  let b = balanceAt(S.tx, S.settings);
  const pts = [{ k: dKey(now), v: b }];
  for (let i = 1; i <= days; i++) { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), k = dKey(d); b += (inn[k] || 0) - daily; pts.push({ k, v: b, in: inn[k] || 0 }); }
  if (inn[pts[0].k]) pts[0].v += inn[pts[0].k];
  const low = pts.reduce((m, p) => (p.v < m.v ? p : m), pts[0]);
  return { pts, low, daily, start: pts[0].v, end: pts[pts.length - 1].v, buffer: avgExp / 3 };
}
function cashPathCard(A, T, key) {
  const C = cashPath(A, T, key), W = 320, H = 92, v = C.pts.map(p => p.v), lo = Math.min(...v), mx = Math.max(...v, 1), mn = lo - (mx - lo) * .35, r = mx - mn || 1;
  const xy = (p, i) => [W - i / (C.pts.length - 1 || 1) * W, 8 + (1 - (p.v - mn) / r) * (H - 16)];
  const P = C.pts.map(xy), d = P.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const li = C.pts.indexOf(C.low), lp = P[li];
  const dots = C.pts.map((p, i) => p.in ? `<circle cx="${P[i][0].toFixed(1)}" cy="${P[i][1].toFixed(1)}" r="3.5" class="cp-in"/>` : '').join('');
  const tight = C.low.v < C.buffer;
  return `<section class="wk-card"><div class="wk-lb"><span>موجودی تا آخر ماه</span><span>${tight ? 'کم می‌شود' : 'امن'}</span></div>
    <div class="wk-big">${fmtShort(C.end).split(' ')[0]}<small>${fmtShort(C.end).split(' ').slice(1).join(' ')} آخر ${esc(monthName(key))}</small></div>
    <svg class="cp-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d} L0 ${H} L${W} ${H}Z" class="cp-area"/><path d="${d}" class="cp-line"/>${dots}<circle cx="${lp[0].toFixed(1)}" cy="${lp[1].toFixed(1)}" r="4.5" class="cp-low"/></svg>
    <div class="wk-keys"><span style="--c:var(--sage)">کمترین ${mm(C.low.v)}، ${C.low.k === C.pts[0].k ? 'امروز' : jDay(C.low.k)}</span><span style="--c:var(--mint)">پول در راه</span></div>
    <p class="wk-why">موجودی امروز ${fmtShort(C.start)} + پول‌های در راه − خرج روزانهٔ ${fmtShort(C.daily)} (خرج پیش‌بینی‌شدهٔ باقی ماه ÷ روزهای مانده). ${tight ? `کمترین نقطه زیر ذخیرهٔ ۱۰ روزه (${fmtShort(C.buffer)}) است؛ تا ${jDay(C.pts.find((p, i) => i > li && p.in)?.k || C.low.k)} خرج اختیاری را نگه دار.` : 'هیچ روزی زیر ذخیرهٔ ۱۰ روزه نمی‌رود.'}</p></section>`;
}
// When to buy: what is free today now, and the rest of this month's buying spread over the payments still to
// come (the same share of each), split between assets as the monthly plan does. Prices ahead are not predicted:
// each asset shows today's reading and the price zone it says to buy in.
function investAhead(A) {
  const cp = currentPlan(), today = dKey(new Date());
  const now = Math.max(0, Math.min(cp.left, cp.free.free)), rest = Math.max(0, cp.left - now);
  const fut = A.items.filter(x => x.date > today || (x.date === today && !x.late)), inSum = fut.reduce((a, x) => a + x.amount, 0);
  const share = inSum ? Math.min(.5, rest / inSum) : 0;
  const tot = cp.rows.reduce((a, r) => a + r.amt, 0);
  const mix = cp.rows.map(r => ({ k: r.k, w: tot ? r.amt / tot : r.target * r.sig.tilt, sig: r.sig, price: r.price }));
  const wSum = mix.reduce((a, m) => a + m.w, 0) || 1;
  const steps = [];
  if (now >= 1e6) steps.push({ k: today, amt: now, who: '' });
  for (const x of fut) { const a = Math.round(x.amount * share / 5e5) * 5e5; if (a >= 1e6) steps.push({ k: x.date, amt: a, who: x.name }); }
  for (const st of steps) st.parts = mix.map(m => ({ k: m.k, amt: Math.round(st.amt * m.w / wSum / 1e5) * 1e5 })).filter(p => p.amt > 0);
  return { steps, mix, share, now, rest, left: cp.left, target: cp.target };
}
// Each asset's reading in one plain instruction.
const sigDo = s => s.mode === 'now' || s.mode === 'in' ? { t: 'بخر', w: 'قیمت امروز مناسب است' }
  : s.mode === 'dip' ? { t: 'صبر کن', w: `بخر وقتی زیر ${fmtShort(s.zone[1])} آمد` }
  : s.mode === 'sup' ? { t: 'کم‌کم بخر', w: `بهتر نزدیک ${fmtShort(s.sup[0] || s.zone[0])}` }
  : { t: 'فعلاً نخر', w: 'روندش پایین است؛ پولش را کنار بگذار، بعداً بخر' };
// One big purchase per buying day, not a little of everything. Days are pooled until there is at least
// MIN_BUY (or the month ends), and each purchase goes whole to the one asset worth buying most:
//   score = how far it is below its share of the long-term mix × how good its moment is (the signal's tilt);
//   assets whose trend is down («فعلاً نخر») are skipped. After each purchase the mix is updated, so the next
//   purchase may go to another asset.
const MIN_BUY = 10e6;
function buyPlan(I) {
  const held = { ...heldByKind() }, today = dKey(new Date()), out = [];
  let pool = null;
  const flush = () => { if (pool) out.push(pool); pool = null; };
  I.steps.forEach((st, i) => {
    pool = pool ? { ...pool, k: st.k, amt: pool.amt + st.amt, who: [...pool.who, st.who].filter(Boolean) } : { k: st.k, amt: st.amt, who: [st.who].filter(Boolean) };
    if (pool.amt >= MIN_BUY) flush();
  });
  // A small remainder at the end joins the last purchase, on the remainder's day.
  if (pool) { const last = out[out.length - 1]; if (last) Object.assign(last, { k: pool.k, amt: last.amt + pool.amt, who: [...last.who, ...pool.who] }); else out.push(pool); }
  const ok = I.mix.filter(m => m.sig.mode !== 'wait');
  for (const b of out) {
    const V = Object.values(held).reduce((a, x) => a + x, 0) + b.amt;
    const score = m => Math.max(0, TARGET[m.k] * V - (held[m.k] || 0)) * (m.sig.tilt || 1);
    const best = [...(ok.length ? ok : I.mix)].sort((x, y) => score(y) - score(x))[0];
    b.asset = best.k; b.sig = best.sig; b.why = best.sig.mode === 'wait' ? 'همهٔ بازارها پایین‌اند؛ کمترین بد' : (held[best.k] || 0) < TARGET[best.k] * V * .8 ? 'از سهمش در دارایی‌ات عقب‌تر است' : 'وضع بازارش از بقیه بهتر است';
    held[best.k] = (held[best.k] || 0) + b.amt;
    b.today = b.k === today;
  }
  return out;
}
function investAheadCard(A) {
  const I = investAhead(A);
  if (!I.left) return '';
  const lab = k => ({ gold: 'طلا', silver: 'نقره', usd: 'دلار', eur: 'یورو' })[k] || MK[k].label;
  const B = buyPlan(I);
  return `<section class="wk-card"><div class="wk-lb"><span>خرید این ماه</span><span>مانده ${mm(I.left)} از ${mm(I.target)}</span></div>
    <p class="iv-lead">${I.now >= 1e6 ? `امروز ${fmtShort(I.now)} پول آزاد داری.` : 'امروز پول آزاد برای خرید نداری.'}${B.length ? ` ${faDigits(B.length)} خرید درشت، هر بار یک دارایی:` : ''}</p>
    ${B.map(b => { const x = sigDo(b.sig); return `<div class="ah-row"><span class="ah-d">${b.today ? 'امروز' : jDay(b.k)}</span><span class="grow"><b>${fmtShort(b.amt)} ${lab(b.asset)}</b><small>${b.why}${x.t === 'صبر کن' ? `؛ ${x.w}` : ''}${b.today ? '' : `؛ وقتی پول ${b.who.map(esc).join(' و ')} رسید`}</small></span><b class="iv-do${x.t === 'بخر' ? ' go' : ''}">${x.t === 'فعلاً نخر' ? 'بخر' : x.t}</b></div>`; }).join('')}
    <div class="section-sub">وضع امروز هر بازار</div>
    <div class="ah-sig">${I.mix.map(m => { const x = sigDo(m.sig); return `<span><b>${lab(m.k)}</b>${x.t}<small>${x.t === 'فعلاً نخر' ? 'روندش پایین است' : x.w}</small></span>`; }).join('')}</div>
    <p class="wk-why">از هدف خرید ماه ${fmtShort(I.left)} مانده. ${I.share ? `از هر پولی که می‌رسد حدود ${faDigits(Math.round(I.share * 100))}٪ برای خرید کنار می‌رود؛ ` : ''}پول‌های کوچک جمع می‌شوند تا هر خرید دست‌کم ${fmtShort(MIN_BUY)} باشد، و هر بار همه‌اش به یک دارایی می‌رود: آن که از سهمش در دارایی‌ات (طلا ۳۵٪، دلار ۳۰٪، نقره ۲۰٪، یورو ۱۵٪) عقب‌تر است و بازارش بهتر. «بخر» یا «صبر کن» از وضع امروز بازار است؛ قیمت آینده را کسی نمی‌داند، پس روز خرید یک بار دیگر همین‌جا را نگاه کن.</p></section>`;
}
// What an hour of each part of the work brought in, last finished month (value of the sessions or shifts ÷ their
// hours), against the average of all work; and the hours that bring no money.
function hourValue(key) {
  const pick = k => { const m = sync.lifeMonth(k); return m && m.src && m.workMin >= 600 ? m : null; };
  let k = shiftMonth(key, -1), m = pick(k);
  if (!m) { k = key; m = pick(key); }
  if (!m) return null;
  const rows = Object.entries(m.src).filter(([, x]) => x.min >= 120 && x.unpriced < x.n / 2 && x.value > 0)
    .map(([name, x]) => ({ name, cat: x.cat, h: x.min / 60, n: x.n, rate: x.value / (x.min / 60) })).sort((a, b) => b.rate - a.rate);
  if (!rows.length) return null;
  const val = (m.earned || 0) + (m.shiftEarned || 0), avg = val / (m.workMin / 60);
  return { k, rows, avg, workH: m.workMin / 60, uniH: (m.uniMin || 0) / 60, perH: (m.personalMin || 0) / 60, running: k === key };
}
function hourCard(H) {
  const mx = Math.max(...H.rows.map(r => r.rate), H.avg), h = v => faDigits(Math.round(v));
  const best = H.rows[0], low = H.rows[H.rows.length - 1];
  return `<section class="wk-card"><div class="wk-lb"><span>ارزش هر ساعت، ${esc(monthName(H.k))}${H.running ? ' تا امروز' : ''}</span><span>میانگین ${fmtShort(H.avg)}</span></div>
    <div class="hv">${H.rows.map(r => `<div class="hv-row"><span class="hv-n">${esc(r.name)}<small>${h(r.h)} ساعت، ${faDigits(r.n)} ${r.cat === 'shift' ? 'شیفت' : 'جلسه'}</small></span><span class="hv-bar"><i style="width:${(r.rate / mx * 100).toFixed(0)}%;background:${r.cat === 'shift' ? 'var(--mint-2)' : 'var(--sage)'}"></i><em style="right:${(H.avg / mx * 100).toFixed(0)}%"></em></span><b>${fmtShort(r.rate)}</b></div>`).join('')}</div>
    <div class="wk-keys"><span style="--c:var(--sage)">جلسه</span><span style="--c:var(--mint-2)">شیفت</span><span style="--c:transparent;border-right:2px dashed var(--sage);padding-right:4px">میانگین همهٔ کار</span></div>
    <p class="wk-why">هر ردیف = ارزش جلسه‌ها یا شیفت‌های آن ÷ ساعت‌هایش؛ میانگین = ارزش همهٔ کار ÷ ${h(H.workH)} ساعت کار. ${best !== low ? `یک ساعت ${esc(best.name)} ${faDigits((best.rate / low.rate).toFixed(1)).replace('.', '٫')} برابر ${esc(low.name)} می‌ارزد.` : ''}${H.uniH || H.perH ? ` وقت بی‌درآمد همین ماه: ${H.uniH ? `دانشگاه ${h(H.uniH)} ساعت` : ''}${H.uniH && H.perH ? '، ' : ''}${H.perH ? `شخصی ${h(H.perH)} ساعت` : ''}.` : ''} رفت‌وآمد در این ساعت‌ها نیست.</p></section>`;
}
// «کار و پول» in Analysis: each number drawn, sage and mint only, with where it comes from.
const mm = v => fmtShort(v).replace(' میلیون', ' م');
function viewWork() {
  const T = scoped(), key = monthKey(new Date()), W = workLink(T, key);
  if (!W) return '<p class="empty">هنوز از «زندگی من» چیزی نرسیده؛ همگام‌سازی را در هر دو اپ روشن کن.</p>';
  const now = new Date();
  const fc = Math.max(W.fc, W.received), recv = Math.min(W.received, fc), owed = Math.min(W.open, fc - recv), plan = Math.max(0, fc - recv - owed);
  const left = Math.max(0, Math.ceil((monthRange(key).end - now) / 864e5));
  const card = (lbl, side, body) => `<section class="wk-card"><div class="wk-lb"><span>${lbl}</span><span>${side}</span></div>${body}</section>`;
  const big = (v, unit) => `<div class="wk-big">${fmtShort(v).split(' ')[0]}<small>${unit ?? fmtShort(v).split(' ').slice(1).join(' ')}</small></div>`;
  const out = [];
  const A = moneyAhead(T, key);
  if (A) out.push(aheadCard(A, key));
  out.push(card(`ارزش کار ${esc(monthName(key))}`, `${faDigits(left)} روز مانده`, `${big(fc, fmtShort(fc).split(' ').slice(1).join(' ') + ' پیش‌بینی')}
    <div class="wk-prog"><i style="width:${(recv / fc * 100).toFixed(1)}%;background:var(--sage)"></i><i class="wk-stripe" style="width:${(owed / fc * 100).toFixed(1)}%"></i><i style="width:${(plan / fc * 100).toFixed(1)}%;background:var(--mint-3)"></i></div>
    <div class="wk-keys"><span style="--c:var(--sage)">رسیده ${mm(recv)}</span><span style="--c:var(--mint)">کار شده، پولش نیامده ${mm(owed)}</span><span style="--c:var(--mint-3)">کار مانده ${mm(plan)}</span></div>
    <p class="wk-why">ارزش کار ${esc(monthName(key))}، نه پولی که این ماه می‌رسد: همهٔ جلسه‌ها و شیفت‌های این ماه در «زندگی من» (${faDigits(W.sessions)} انجام‌شده، ${faDigits(W.fcSessions)} مانده). پولی که واقعاً می‌رسد در «پول در راه» است.</p>`));
  if (A) out.push(cashPathCard(A, T, key), investAheadCard(A));
  const H = hourValue(key);
  if (H) out.push(hourCard(H));
  const tips = W.tipCards || [];
  if (tips.length) out.push(`<div class="section-title">پیشنهادها</div><div class="wk-tips">${tips.map(t => `<div class="wk-tip"><b>${t.h}</b><span>${t.t}</span>${t.chart || ''}</div>`).join('')}</div>`);
  return out.join('');
}

function goalsCard(T, key) {
  const R = goalRows(T, key), ok = R.filter(r => r.st === 'g').length;
  return `<button class="goals" data-act="goals">
    <div class="goals-head"><span class="b-label"><span class="live-dot"></span>هدف‌های ${esc(monthName(key))}</span><span class="sec">${faDigits(ok)} از ${faDigits(R.length)} در مسیر</span></div>
    <div class="rings">${R.map(ring).join('')}</div>
  </button>`;
}
// Suggested targets from your own last three months: 10% under the usual spend, optional share as it is now (max 40%), invest 10% of work income.
function goalSuggest(T) {
  const series = monthsSeries(S.history, T, S.settings.startDate).filter(m => !m.running && (m.expense || m.work)).slice(-3);
  if (!series.length) return null;
  const avg = f => series.reduce((a, m) => a + f(m), 0) / series.length;
  const exp = avg(m => m.expense || 0), work = avg(m => m.work || 0), disc = avg(m => DISC.reduce((a, c) => a + ((m.byCat || {})[c] || 0), 0));
  const r5 = v => Math.round(v / 5e6) * 5e6;
  return { spend: r5(exp * .9), disc: Math.min(.4, Math.round(disc / exp * 20) / 20 || .35), asset: Math.max(5e6, r5(work * .1)), exp, work };
}
function goalsSheet() {
  const T = scoped(), key = monthKey(new Date()), R = goalRows(T, key), g = goals(), sg = goalSuggest(T);
  openSheet(`<div class="sheet-nav"><button class="link" data-close>بستن</button><b>هدف‌های ماه</b><button class="link strong" data-act="save">ذخیره</button></div>
    <div class="group">${R.map(r => `<div class="cell col"><div class="goal-top"><span><i class="kdot ${r.st}"></i>${esc(r.t)}</span><b>${esc(fmtShort(r.v))} <small>از ${esc(fmtShort(r.cap))}</small></b></div><small class="sec why">${esc(r.why)}</small></div>`).join('')}</div>
    ${sg ? `<div class="section-title">پیشنهاد بر اساس سه ماه اخیر</div>
    <div class="group"><div class="cell col"><small class="sec why">سقف ۱۰٪ زیر میانگین هزینه (${fmtShort(sg.exp)}).</small>
      <div class="goal-top" style="margin-top:8px"><span>سقف ${fmtShort(sg.spend)}، سهم اختیاری ${faDigits(Math.round(sg.disc * 100))}٪</span><button class="link strong" data-act="use">استفاده</button></div></div></div>` : ''}
    <div class="section-title">تنظیم دستی</div>
    <div class="group">
      <div class="cell"><span>سقف هزینهٔ زندگی (تومان)</span><input class="bare end" id="g-spend" inputmode="numeric" value="${fmt(g.spend)}"></div>
      <div class="cell"><span>سهم اختیاری از سقف (٪)</span><input class="bare end" id="g-disc" inputmode="numeric" value="${faDigits(Math.round(g.disc * 100))}"></div>
      <div class="cell"><span>سرمایه‌گذاری ماهانه</span><span class="sec">خودکار، بر اساس درآمد این ماه</span></div>
    </div>`, {
    use: () => { document.getElementById('g-spend').value = fmt(sg.spend); document.getElementById('g-disc').value = faDigits(Math.round(sg.disc * 100)); },
    save: async () => {
      const sp = parseAmount(document.getElementById('g-spend').value), d = parseAmount(document.getElementById('g-disc').value), as = (S.settings.goals || {}).asset;
      S.settings.goals = { spend: sp || GOAL_DEF.spend, disc: d ? Math.min(.9, d / 100) : GOAL_DEF.disc, asset: as || GOAL_DEF.asset };
      await saveSettings(); closeSheet(); render(); toast('هدف‌ها ذخیره شد');
    } }, root => ['g-spend'].forEach(id => { const i = root.querySelector('#' + id); i.addEventListener('input', () => { const v = parseAmount(i.value); i.value = v ? fmt(v) : ''; }); }));
}

function assetTile() {
  const A = assetsState(), { cash, held } = assetsTotal();
  return `<button class="asset-tile" data-act="go-assets"><span class="grow"><span class="b-label">همهٔ دارایی‌ات</span><b>${fmtShort(cash + held)}</b><small>${A.items.length ? `نقد ${fmtShort(cash)}، دلار، طلا و بقیه ${fmtShort(held)}` : 'دلار، طلا، نقره و باکس را اضافه کن'}</small></span>${ICON.chevL}</button>`;
}

// ----- Analysis as a news feed: totals so far, averages, records, events, critiques and suggestions -----
const clock = () => faDigits(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));

// Frosted-glass bars: one per month, the running month faint. Labels all in millions so they compare.
const mil = v => faDigits(String(Math.round(v / 1e6 * (v < 1e7 ? 10 : 1)) / (v < 1e7 ? 10 : 1)).replace('.', '٫'));
function glassBars(pts, pct) {
  const W = 320, H = 86, bw = W / pts.length, mx = Math.max(...pts.map(p => p.v), 1e-9);
  return `<svg viewBox="0 0 ${W} ${H}" class="glass-chart"><defs><linearGradient id="gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity=".08"/></linearGradient></defs>
    ${pts.map((p, i) => { const h = Math.max(3, p.v / mx * (H - 26)), x = i * bw + bw * .16, w = bw * .68;
      return `<rect class="gbar${p.running ? ' run' : ''}" x="${x.toFixed(1)}" y="${(H - 16 - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="5" style="animation-delay:${(i * .05).toFixed(2)}s"/>
        <text x="${(x + w / 2).toFixed(1)}" y="${(H - 19 - h).toFixed(1)}" text-anchor="middle" class="g-val">${p.v ? (pct ? faDigits(Math.round(p.v * 100)) + '٪' : mil(p.v)) : ''}</text>
        <text x="${(x + w / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" class="spark-lbl">${esc(p.l || monthName(p.key))}</text>`; }).join('')}</svg>`;
}

// Headlines like stories: segments fill while a slide is shown, the kicker pill reshapes to the next
// word, the headline arrives word by word. Tap or swipe for next, hold to pause.
const words = t => esc(t).split(' ').map((w, i) => `<span class="w" style="--i:${i}">${w}</span>`).join(' ');
// The chart behind a headline: a price line (x.line) or bars (x.c, the last or running one in mint),
// with an optional dashed reference (x.ref). Quiet white on the card; only the point that matters is mint.
function bgChart(x) {
  const W = 300, H = 150;
  if (x.line && x.line.length > 2) {
    const v = x.line, mn = Math.min(...v), mx = Math.max(...v), r = mx - mn || 1;
    const P = v.map((y, i) => [i / (v.length - 1) * W, 12 + (1 - (y - mn) / r) * (H - 24)]);
    const d = P.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' '), last = P[P.length - 1];
    return `<svg class="car-bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${d} L${W} ${H} L0 ${H}Z" class="cb-area"/><path d="${d}" class="cb-line"/></svg><i class="cb-dot" style="left:calc(${(last[0] / W * 100).toFixed(1)}% - 10px);bottom:calc(${((1 - last[1] / H) * 46).toFixed(1)}% - 5px)"></i>`;
  }
  if (x.c && x.c.length) {
    const v = x.c.map(p => p.v), mx = Math.max(...v, x.ref || 0, 1e-9), bw = W / v.length, hi = x.c.findIndex(p => p.running) >= 0 ? x.c.findIndex(p => p.running) : v.length - 1;
    const yR = x.ref ? H - x.ref / mx * (H - 8) : null;
    return `<svg class="car-bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${v.map((y, i) => { const h = Math.max(4, y / mx * (H - 8));
      return `<rect x="${(i * bw + bw * .14).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw * .72).toFixed(1)}" height="${h.toFixed(1)}" rx="6" class="${i === hi ? 'cb-hi' : 'cb-bar'}"/>`; }).join('')}${yR != null ? `<line x1="0" x2="${W}" y1="${yR.toFixed(1)}" y2="${yR.toFixed(1)}" class="cb-ref"/>` : ''}</svg>`;
  }
  return '';
}
function newsHero(N) {
  const top = N.slice(0, 9);
  if (!top.length) return '';
  return `<section class="car b-primary news" data-carousel><div class="stripes"></div>
    <div class="car-segs">${top.map((_, i) => `<i class="${i ? '' : 'on'}"><b></b></i>`).join('')}</div>
    <div class="car-head"><span><span class="live-dot"></span>زنده، <span data-clock>${clock()}</span></span><span class="car-kick"><span>${esc(top[0].k)}</span></span></div>
    <div class="car-stage">${top.map((x, i) => `<div class="car-slide${i ? '' : ' on'}" data-k="${esc(x.k)}">
      ${x.ago ? `<span class="car-ago" data-ago="${x.ago}">${ago(x.ago)}</span>` : ''}${bgChart(x)}<h3 class="news-t">${words(x.t)}</h3><p class="car-mean">${esc(x.d)}</p>${x.bar != null ? `<i class="car-prog"><em style="width:${(x.bar * 100).toFixed(0)}%"></em></i>` : ''}${x.chip ? `<span class="car-chip">${esc(x.chip)}</span>` : ''}${x.axis ? `<span class="car-axis">${esc(x.axis)}</span>` : ''}</div>`).join('')}</div></section>`;
}

// Headlines, live: one card per item, rotating like stories. What is happening now (today, this month's
// pace, the challenge, the market today) and what has just happened (the last week's records, newest
// first, each read against your own habits). A record from the last two hours comes first.
function liveItems(series) {
  const T = scoped().filter(t => !isRound(t) && t.status !== 'pending');
  const now = new Date(), key = monthKey(now), ms = monthSummary(T, key), day = now.toDateString(), mName = monthName(key);
  const done = series.filter(m => !m.running && (m.expense || m.work)).slice(-3);
  const avgExp = done.length ? done.reduce((a, m) => a + (m.expense || 0), 0) / done.length : 0, dayAvg = avgExp / 30;
  const c = challengeFor(key), sum = a => a.reduce((x, t) => x + t.amount, 0);
  const left = Math.max(1, Math.ceil((monthRange(key).end - now) / 864e5));
  const NOW = [];
  const today = sum(T.filter(t => t.type === 'expense' && new Date(t.ts).toDateString() === day));
  const days = [...Array(7)].map((_, i) => { const d = new Date(now - (6 - i) * 864e5), ds = d.toDateString();
    return { key: '', l: i === 6 ? 'امروز' : WEEKDAY_SHORT[d.getDay()], running: false, v: sum(T.filter(t => t.type === 'expense' && new Date(t.ts).toDateString() === ds)) }; });
  NOW.push({ c: days, ref: dayAvg || null, axis: '۷ روز اخیر', k: 'امروز', t: today ? `امروز ${fmtShort(today)} خرج شده` : 'امروز هنوز خرجی نشده', d: dayAvg ? `روز معمول ${fmtShort(dayAvg)}؛ میانگین خرج ۳ ماه ÷ ۳۰.` : '', tone: !today || today <= dayAvg ? 'g' : today > dayAvg * 1.5 ? 'r' : 'o' });
  const proj = avgExp ? projectMonth(key, ms.expense || 0, avgExp, now) : null;
  if (proj) NOW.push({ k: 'پیش‌بینی', t: `با این روند، خرج ${mName} ${fmtShort(proj)} می‌شود`, d: `${fmtShort(ms.expense || 0)} تا امروز، به‌اضافهٔ میانگین ۳ ماه برای ${faDigits(left)} روز مانده. میانگین: ${fmtShort(avgExp)}.`, c: series.map(m => ({ key: m.key, running: m.running, v: m.running ? proj : m.expense || 0 })).slice(-7), axis: 'خرج ماه‌ها؛ این ماه با پیش‌بینی' });
  if (c) { const w = ms.work || 0, gap = c.income - w;
    NOW.push({ k: 'چالش', t: gap > 0 ? `${pct(w / c.income)} هدف درآمد ${mName}` : `هدف درآمد ${mName} زده شد`, d: gap > 0 ? `${fmtShort(w)} از ${fmtShort(c.income)}؛ روزی ${fmtShort(gap / left)} تا آخر ماه.` : `${fmtShort(w)} از ${fmtShort(c.income)}.`, bar: Math.min(1, w / c.income) }); }
  const st = S.market ? MARKET_KINDS.map(k => mstats(S.market, k)).filter(x => x && x.day != null) : [];
  const mv = st.sort((a, b) => Math.abs(b.day) - Math.abs(a.day))[0];
  const mh = mv ? liveHist(S.market, mv.k).slice(-30).map(r => r[1]) : [];
  const m30 = mh.length > 1 ? mh[mh.length - 1] / mh[0] - 1 : null;
  if (mv) NOW.push({ line: mh, axis: '۳۰ روز اخیر', chip: m30 != null ? `${m30 < 0 ? '▼' : '▲'} ${faDigits(Math.abs(Math.round(m30 * 100)))}٪ در ۳۰ روز` : '', k: 'بازار', t: `${MK[mv.k].label} امروز ${pctS(mv.day)}`, d: `${MK[mv.k].per} ${fmt(mv.last)} تومان؛ ${sigOf(mv).tag ? `سیگنال: ${sigOf(mv).tag}.` : ''}`, ago: S.market.at });

  // Work and money, from «زندگی من»: the month's income forecast against the months before.
  const WL = workLink(T, key);
  if (WL && WL.fc) {
    const past = series.filter(m => !m.running).slice(-5).map(m => ({ key: m.key, running: false, v: (sync.lifeMonth(m.key) || {}).earned || m.work || 0 }));
    NOW.push({ k: 'کار و پول', t: `درآمد ${mName} به ${fmtShort(Math.max(WL.fc, WL.received))} می‌رسد`, d: `${fmtShort(WL.received)} رسیده، ${fmtShort(WL.open)} طلب، ${fmtShort(WL.fcPlanned)} جلسه‌های مانده؛ از برنامهٔ «زندگی من».`,
      c: [...past, { key, running: true, v: Math.max(WL.fc, WL.received) }], axis: '۶ ماه؛ این ماه با پیش‌بینی' });
  }
  // Each record, read in one line against the month, the challenge or the category's usual size.
  const since = now - 7 * 864e5, month = T.filter(t => monthKey(new Date(t.ts)) === key), monthOut = month.filter(t => t.type === 'expense');
  const bigOut = Math.max(0, ...monthOut.map(t => t.amount));
  const read = t => {
    if (t.type === 'expense') {
      const L = (CATEGORIES[t.cat] || CATEGORIES.other).label;
      const same = T.filter(x => x.type === 'expense' && x.cat === t.cat && x.id !== t.id && new Date(x.ts) > now - 90 * 864e5);
      const avg = same.length >= 3 ? sum(same) / same.length : 0;
      if (t.amount === bigOut && monthOut.length > 3 && monthOut.includes(t)) return `${L}؛ بزرگ‌ترین خرج ${mName}.`;
      if (avg && t.amount > avg * 2) return `${L}؛ ${iso(faDigits(Math.round(t.amount / avg)))} برابر خرج معمول این دسته (میانگین ۹۰ روز: ${fmtShort(avg)}).`;
      return avg ? `${L}؛ در حد معمول این دسته (${fmtShort(avg)}).` : `${L}.`;
    }
    if (t.type === 'income_work') return c ? `درآمد کاری؛ ${pct(t.amount / c.income)} هدف چالش با همین یکی.` : 'درآمد کاری.';
    if (t.type === 'asset') return c ? `سرمایه‌گذاری؛ ${pct(Math.min(1, (ms.asset || 0) / c.invest))} هدف ${mName} پر شد.` : 'سرمایه‌گذاری.';
    if (t.type === 'family') return `حمایت خانواده؛ در ${mName} ${fmtShort(ms.family || 0)}.`;
    return TYPES[t.type] ? `${TYPES[t.type].label}.` : '';
  };
  // The record's own line over the last months: its category for an expense, else its type.
  const F = { income_work: 'work', family: 'family', asset: 'asset' };
  const trail = t => { const f = t.type === 'expense' ? m => (m.byCat || {})[t.cat] || 0 : F[t.type] ? m => m[F[t.type]] || 0 : null;
    return f ? series.map(m => ({ key: m.key, running: m.running, v: f(m) })).slice(-7) : null; };
  const E = T.filter(t => new Date(t.ts) >= since && (t.type !== 'expense' || t.amount >= Math.max(2e5, dayAvg * .25)))
    .sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, 5)
    .map(t => ({ k: 'تازه', ago: t.ts, c: trail(t), t: `${t.desc}، ${TYPES[t.type] && TYPES[t.type].dir === 'in' ? sgnShort(t.amount) : fmtShort(t.amount)}`, d: read(t) }));
  const fresh = E.filter(e => Date.now() - new Date(e.ago) < 2 * 36e5);
  return [...fresh, ...NOW, ...E.slice(fresh.length)];
}

const newsCard = x => `<div class="news-card"><span class="news-k ${x.tone || ''}">${esc(x.k)}</span><b>${esc(x.t)}</b><p>${esc(x.d)}</p></div>`;

const TIER = { 1: 'اولویت ۱، پایه‌ای', 2: 'اولویت ۲، مهم', 3: 'اولویت ۳، برای بهتر شدن' };
const kpiNum = (k, v) => k.unit === 'pct' ? faDigits(Math.round(v * 100)) + '٪' : fmtShort(v);

function kpiList(K) {
  return [1, 2].map(t => `<div class="section-title">${TIER[t]}</div><div class="group">${K.filter(k => k.tier === t).map(k =>
    `<button class="cell kpi" data-act="kpi" data-v="${k.id}"><i class="kdot ${k.status}"></i><span class="grow"><b>${esc(k.title)}</b><small>${esc(k.target)}</small></span><b class="kpi-val">${esc(k.value)}</b>${ICON.chevL}</button>`).join('')}</div>`).join('');
}

function kpiSheet(id) {
  const K = kpis(monthsSeries(S.history, scoped(), S.settings.startDate), balanceAt(S.tx, S.settings), assetsTotal().held), k = K.find(x => x.id === id);
  if (!k) return;
  infoSheet(k.title, [['الان', k.value], ...k.points.map(p => [monthLabel(p.key) + (p.running ? ' (تا الان)' : ''), kpiNum(k, p.v)])], `${esc(k.mean)}<br><b>${esc(k.target)}</b>`);
}

function advanceCarousel(el, step = 1) {
  const slides = [...el.querySelectorAll('.car-slide')], segs = [...el.querySelectorAll('.car-segs i')];
  if (slides.length < 2) return;
  const i = slides.findIndex(x => x.classList.contains('on')), j = (i + step + slides.length) % slides.length;
  slides[i].classList.remove('on'); slides[j].classList.add('on');
  segs.forEach((d, n) => { d.classList.remove('on'); d.classList.toggle('done', n < j); });
  void el.offsetWidth; segs[j].classList.add('on');
  const kick = el.querySelector('.car-kick'), inner = kick.firstElementChild;
  kick.style.width = kick.offsetWidth + 'px';
  inner.classList.add('out');
  setTimeout(() => {
    inner.textContent = slides[j].dataset.k; inner.classList.remove('out');
    kick.style.width = (inner.offsetWidth + 24) + 'px';
  }, 180);
}

function bindCarousel() {
  document.querySelectorAll('[data-carousel]').forEach(el => {
    el.addEventListener('animationend', e => { if (e.target.matches('.car-segs i.on b')) advanceCarousel(el); });
    let x0 = 0, y0 = 0, t0 = 0, holdT = null;
    el.addEventListener('pointerdown', e => { x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); holdT = setTimeout(() => el.classList.add('hold'), 220); });
    const end = e => {
      clearTimeout(holdT);
      const held = el.classList.contains('hold'); el.classList.remove('hold');
      if (e.type !== 'pointerup' || held) return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) advanceCarousel(el, dx > 0 ? 1 : -1);
      else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - t0 < 400) advanceCarousel(el);
    };
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => el.addEventListener(t, end));
  });
}

// Plain-text report anyone can read: summary, month by month, critique, suggestions.
function analysisReport() {
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  const A = analyze(series);
  if (!A) return 'هنوز داده‌ای برای گزارش نیست.';
  const m = v => fmtShort(v || 0);
  const L = [`گزارش مالی — ${monthLabel(A.first)} تا ${monthLabel(A.last)} (${faDigits(A.n)} ماه، تومان)`, ''];
  L.push('خلاصه', `• ${A.verdict}`, `• میانگین ماهانه: درآمد کاری ${m(A.avgWork)}، خرج ${m(A.avgExp)}`,
    `• کمک خانواده در کل دوره: ${m(A.family)} (${faDigits(Math.round(A.famShare * 100))}٪ پول ورودی)`, `• دارایی خریده‌شده (دلار، نقره، دوچرخه): ${m(A.asset)}`, '');
  L.push('ماه به ماه (ورودی / خروجی / تراز، درآمد کاری، هزینهٔ زندگی)');
  for (const x of series) { const net = (x.inT || 0) - (x.outT || 0); L.push(`• ${monthLabel(x.key)}${x.running ? ' (در جریان)' : ''}: ${m(x.inT)} / ${m(x.outT)} / ${net >= 0 ? '+' : '−'}${m(Math.abs(net))}، کار ${m(x.work)}، خرج ${m(x.expense)}`); }
  const K = kpis(series, balanceAt(S.tx, S.settings), assetsTotal().held);
  L.push('', 'شاخص‌های مهم');
  for (const k of K) L.push(`• ${k.title}: ${k.value} (${k.status === 'g' ? 'خوب' : k.status === 'o' ? 'متوسط' : 'ضعیف'}) — ${k.target}`);
  const top = Object.entries(A.cats).sort((a, b) => b[1] - a[1]).slice(0, 5);
  L.push('', 'بیشترین خرج‌ها در کل دوره');
  for (const [c, v] of top) L.push(`• ${(CATEGORIES[c] || CATEGORIES.other).label}: ${m(v)} (${faDigits(Math.round(v / A.expense * 100))}٪)`);
  const sec = (t, list) => list.length && L.push('', t, ...list.map(x => `• ${x.t}: ${x.d}`));
  sec('انتقاد', A.critiques); sec('پیشنهاد', A.tips); sec('خوب‌ها', A.good);
  const f = A.flags, notes = [f.unknown && `${m(f.unknown)} ورودی نامشخص جزو درآمد نیست`, f.assumed && `${m(f.assumed)} با حدس درآمد کاری حساب شده`, f.vague && `${m(f.vague)} خرج با عنوان نامعلوم شخصی حساب شده`].filter(Boolean);
  if (notes.length) L.push('', 'دقت داده: ' + notes.join('، '));
  L.push('', 'منبع: جدول Numbers تا مهر، ثبت‌های اپ از آبان. فقط جمع‌ها، بدون نام.');
  return L.join('\n');
}

// Day-by-day spending inside one month (only months recorded in the app have days).
function dayStrip(m) {
  if (!m) return '';
  if (!m.live) return `<p class="foot an-flags">روزبه‌روز از آبان.</p>`;
  const { start, end } = monthRange(m.key);
  const days = Math.round((end - start) / 864e5);
  const v = new Array(days).fill(0);
  for (const t of scoped()) {
    if (t.type !== 'expense') continue;
    const d = new Date(t.ts);
    if (d >= start && d < end) v[Math.floor((d - start) / 864e5)] += t.amount;
  }
  const mx = Math.max(...v, 1);
  const today = Math.floor((Date.now() - start) / 864e5);
  const past = v.slice(0, Math.min(days, today + 1)).filter(x => x > 0);
  const avg = past.length ? past.reduce((a, b) => a + b, 0) / past.length : 0;
  const lo = past.length > 2 ? v.indexOf(Math.min(...past)) : -1;
  return `<div class="section-title">روز به روز</div><div class="group"><div class="cell col">
    <div class="days">${v.map((x, i) => `<i title="${faDigits(i + 1)}" class="${i > today ? 'future' : i === lo ? 'low' : avg && x > avg ? 'over' : ''}" style="height:${x ? Math.max(6, x / mx * 100).toFixed(0) : 3}%"></i>`).join('')}${avg ? `<span class="avg" style="bottom:${(avg / mx * 100).toFixed(1)}%"></span>` : ''}</div>
    <div class="days-axis"><span>${faDigits(1)}</span><span>${faDigits(Math.ceil(days / 2))}</span><span>${faDigits(days)}</span></div>
  </div></div>`;
}

function viewDash() {
  const T = scoped();
  const key = S.month;
  const startKey = S.settings.startDate ? monthKey(new Date(S.settings.startDate)) : '';
  if (S.history && S.history.months && S.history.months[key] && (!startKey || key < startKey || !T.some(t => monthKey(new Date(t.ts)) === key))) return viewHistory(key);
  const s = monthSummary(T, key);
  const bal = balanceAt(S.tx, S.settings);
  const chk = bankCheck(S.tx, S.settings);
  return `<div class="view wide">
    ${pageHead('خلاصه', monthNav(key))}

    <section class="bento one">
      <div class="b-primary tap" data-act="detail" data-k="bal">
        <div class="stripes"></div>
        <div><span class="b-pill"><span class="live-dot"></span>موجودی بلو</span><h3 class="b-hero" data-odo="${Math.round(bal)}">${fmt(bal)}</h3></div>
        <p class="b-note ticker" data-ticker>${liveLines(T, chk).map((m, i) => `<span class="${i ? '' : 'on'}">${m}</span>`).join('')}</p>
      </div>
    </section>
    ${key === monthKey(new Date()) ? coachInbox() + lifeInbox() + mixInbox() : ''}
    ${key === monthKey(new Date()) ? goalsCard(T, key) : ''}
    ${key === monthKey(new Date()) ? challengeCard(T, key) : ''}
    ${liveStory(T, key)}
  </div>`;
}

// Rotating one-liners under the balance so the app feels alive.
function liveLines(T, chk) {
  const now = new Date(), j = toJalali(now), len = monthLength(j.jy, j.jm);
  const today = T.filter(t => t.type === 'expense' && new Date(t.ts).toDateString() === now.toDateString());
  const last = T.filter(t => t.src === 'manual').sort((a, b) => b.ts.localeCompare(a.ts))[0];
  const ms = monthSummary(T, monthKey(now));
  const lines = [];
  const cap = goals().spend, left = Math.max(1, len - j.jd + 1), room = cap - (ms.expense || 0);
  lines.push(room > 0 ? `تا آخر ماه، روزی تا ${fmtShort(room / left)} می‌توانی خرج کنی (سقف ماه ${fmtShort(cap)})` : `سقف خرج ماه (${fmtShort(cap)}) رد شده`);
  lines.push(today.length ? `امروز ${faDigits(today.length)} خرج، ${fmtShort(today.reduce((a, t) => a + t.amount, 0))}` : 'امروز هنوز خرجی ثبت نشده');
  if (last) lines.push(`آخرین ثبت: <span data-ago="${last.ts}">${ago(last.ts)}</span>، ${esc(last.desc)}`);
  lines.push(`روز ${faDigits(j.jd)} از ${faDigits(len)}، ${faDigits(len - j.jd)} روز تا آخر ${monthLabel(monthKey(now)).split(' ')[0]}`);
  const proj = projectMonth(monthKey(now), ms.expense, baseline(monthsSeries(S.history, T, S.settings.startDate), m => m.expense || 0), now);
  if (ms.expense && proj) lines.push(`پیش‌بینی خرج ماه: ${fmtShort(proj)}`);
  const lb = S.settings.lastBackup;
  if (!isTablet() && (!lb || Date.now() - new Date(lb) > 7 * 864e5)) lines.push(`${lb ? 'یک هفته از آخرین پشتیبان گذشته' : 'هنوز پشتیبانی گرفته نشده'}؛ تنظیمات ← ذخیرهٔ پشتیبان`);
  if (chk) lines.push(Math.abs(chk.diff) <= 1000 ? 'با حساب بانکی یکی است' : `${fmtShort(Math.abs(chk.diff))} اختلاف با حساب بانکی`);
  return lines;
}

function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 6e4);
  if (m < 1) return 'همین حالا';
  if (m < 60) return `${faDigits(m)} دقیقه پیش`;
  if (m < 60 * 24) return `${faDigits(Math.round(m / 60))} ساعت پیش`;
  const d = Math.round(m / 1440);
  return d === 1 ? 'دیروز' : `${faDigits(d)} روز پیش`;
}

// One clock for all live bits: rotate tickers, refresh «… ago» labels.
let liveTick = 0;
setInterval(() => {
  liveTick++;
  if (liveTick % 4 === 0) document.querySelectorAll('[data-ticker]').forEach(el => {
    const items = [...el.children];
    if (items.length < 2) return;
    const i = items.findIndex(x => x.classList.contains('on'));
    items[i].classList.remove('on'); items[(i + 1) % items.length].classList.add('on');
  });
  if (liveTick % 5 === 0) document.querySelectorAll('[data-clock]').forEach(el => { el.textContent = clock(); });
  if (liveTick % 30 === 0) document.querySelectorAll('[data-ago]').forEach(el => { el.textContent = ago(el.dataset.ago); });
}, 1000);

// Eleven bars of cumulative income through the month, like the bento "growth" tile.
function incomeBars(T, key) {
  const { start, end } = monthRange(key);
  const [jy, jm] = key.split('-').map(Number);
  const len = monthLength(jy, jm), daily = Array(len).fill(0);
  for (const t of T) {
    const d = new Date(t.ts);
    if (t.type === 'income_work' && d >= start && d < end) daily[toJalali(d).jd - 1] += t.amount;
  }
  for (let i = 1; i < len; i++) daily[i] += daily[i - 1];
  const pts = Array.from({ length: 11 }, (_, i) => daily[Math.round(i * (len - 1) / 10)]);
  const max = Math.max(1, ...pts);
  return pts.map(v => `<i class="${v ? '' : 'zero'}" style="height:${Math.max(8, v / max * 100).toFixed(0)}%"></i>`).join('');
}

// ----- Trend chart (TradingView-like): one field over time, crosshair, compare, measure -----
const TR_FIELDS = [['expense', 'کل خرج'], ['work', 'درآمد کاری'], ['family', 'از خانواده'],
  ...PICKABLE_CATS.map(c => [c, CATEGORIES[c].label])];
const TR_FRAMES = [['1w', '۷ روز'], ['1m', 'این ماه'], ['3m', '۳ ماه'], ['6m', '۶ ماه'], ['all', 'همه']];
const isGlass = () => document.documentElement.classList.contains('glass');
const trLabel = f => (TR_FIELDS.find(x => x[0] === f) || [, ''])[1];
const trColor = f => f === 'work' ? '#30d158' : f === 'family' ? '#ff9f0a' : f === 'expense' ? (isGlass() ? '#e0603a' : '#2962ff') : CATEGORIES[f].color;
const upGood = f => f === 'work' || f === 'family';

// Money of one field inside a transaction (daily frames) or a month record (monthly frames).
const txValue = (t, f) => f === 'expense' ? (t.type === 'expense' ? t.amount : 0)
  : f === 'work' ? (t.type === 'income_work' ? t.amount : 0)
  : f === 'family' ? (t.type === 'family' ? t.amount : 0)
  : (t.type === 'expense' && t.cat === f ? t.amount : 0);
const monthValue = (m, f) => ['expense', 'work', 'family'].includes(f) ? (m[f] || 0) : ((m.byCat || {})[f] || 0);

const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function trendPoints(field, frame) {
  const T = scoped(), now = new Date();
  if (frame === '1w' || frame === '1m') {
    const n = frame === '1w' ? 7 : toJalali(now).jd;
    const pts = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      pts.push({ d, time: isoDay(d), label: frame === '1w' ? WEEKDAY_SHORT[d.getDay()] : faDigits(toJalali(d).jd), full: formatJalali(d), value: 0, running: i === 0 });
    }
    for (const t of T) {
      const d = new Date(t.ts), idx = Math.floor((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - pts[0].d) / 864e5);
      if (idx >= 0 && idx < n) pts[idx].value += txValue(t, field);
    }
    return pts;
  }
  const series = monthsSeries(S.history, T, S.settings.startDate);
  const keep = frame === '3m' ? 3 : frame === '6m' ? 6 : series.length;
  const base = baseline(series, m => monthValue(m, field));
  return series.slice(-keep).map(m => {
    const p = { key: m.key, time: isoDay(monthRange(m.key).start), label: monthLabel(m.key).split(' ')[0], full: monthLabel(m.key), value: monthValue(m, field), running: !!m.running };
    if (m.running && !upGood(field)) p.proj = projectMonth(m.key, p.value, base, now);
    return p;
  });
}

// Typical month: average of the last three finished months.
function baseline(series, get) {
  const done = series.filter(m => !m.running && (m.expense || m.work)).slice(-3);
  return done.length ? done.reduce((a, m) => a + get(m), 0) / done.length : null;
}

// End-of-month estimate: what is already spent plus a typical month's pace for the days left.
// Early in the month a straight line from 2–3 days wildly overshoots, so the rest comes from history.
function projectMonth(key, sofar, base, now = new Date()) {
  const { start, end } = monthRange(key);
  const k = Math.min(1, Math.max(0, (now - start) / (end - start)));
  if (base == null) return k >= .25 ? sofar / k : null;
  return sofar + (1 - k) * base;
}

// Price-scale style ticks: a round step (1, 2, 2.5, 5 × 10^k) and a top that is a multiple of it.
function niceScale(max) {
  const raw = max / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw);
  return { step, top: Math.ceil(max / step) * step };
}

// The chart itself is TradingView's own open-source engine (Lightweight Charts, Apache-2.0), vendored so it
// works offline: same price scale, crosshair, pinch-zoom, pan and pulsing last price as on tradingview.com.
// Around it: field picker, timeframes, compare, and a legend that follows the crosshair.
let trChart = null;
function trendCard() {
  const tr = S.tr, pts = trendPoints(tr.field, tr.frame), col = trColor(tr.field);
  const frames = TR_FRAMES.map(([k, l]) => `<button data-act="tr-frame" data-v="${k}" class="${tr.frame === k ? 'on' : ''}">${l}</button>`).join('');
  const last = pts[pts.length - 1];
  return `<div class="tv">
    <div class="tv-bar">
      <button class="tv-field" data-act="tr-pick"><i style="background:${col}"></i>${esc(trLabel(tr.field))}<span class="sec">▾</span></button>
    </div>
    <div class="tv-frames">${frames}</div>
    <div class="tv-legend" id="tr-legend"></div>
    <div class="tv-stage"><div class="tv-chart lw" id="tr-wrap"></div><div class="tv-ov" id="tr-ov"></div></div>
    ${tr.picking ? `<div class="tr-fields tr-cmp">${TR_FIELDS.filter(x => x[0] !== tr.field).map(([k, l]) => `<button data-act="tr-cmpf" data-v="${k}" class="${tr.cmps.includes(k) ? 'on' : ''}"><i style="background:${trColor(k)}"></i>${l}</button>`).join('')}</div>` : ''}
    ${tr.cmps.length && tr.pct ? `<p class="tv-hint">رشد هر خط از اولین ماهش.</p>` : ''}
    
  </div>`;
}

function redrawTrend() { const el = document.getElementById('trend'); if (el) { el.innerHTML = trendCard(); bindTrend(); } }

function bindTrend() {
  const wrap = document.getElementById('tr-wrap');
  if (trChart) { try { trChart.remove(); } catch {} trChart = null; }
  if (!wrap) return;
  const tr = S.tr, pts = trendPoints(tr.field, tr.frame), cmps = tr.cmps.map(f => ({ f, pts: trendPoints(f, tr.frame) }));
  if (!pts.length) return;
  const daily = tr.frame === '1w' || tr.frame === '1m', col = trColor(tr.field);
  const top = Math.max(1, ...pts.map(p => Math.max(p.value, p.proj || 0)), ...cmps.flatMap(c => c.pts.map(p => p.value)));
  const unit = top >= 2e6 ? 1e6 : 1e3;
  // ٪ mode: each line becomes its change from its own first non-zero value, so growth compares, not size.
  const pctOn = tr.pct && cmps.length;
  const num = pctOn ? v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${faDigits(Math.abs(Math.round(v)))}٪` : v => faDigits(String(Math.round(v / unit * 10) / 10).replace('.', '٫'));
  const rel = arr => { const k = arr.findIndex(p => p.value > 0), b = k >= 0 ? arr[k].value : 0; return arr.map((p, i) => !pctOn ? { time: p.time, value: p.value } : i < k || !b ? { time: p.time } : { time: p.time, value: (p.value / b - 1) * 100 }); };
  const toDate = t => typeof t === 'string' ? new Date(t + 'T12:00') : t.year ? new Date(t.year, t.month - 1, t.day, 12) : new Date(t * 1000);
  const tick = t => { const d = toDate(t), j = toJalali(d); return daily ? faDigits(j.jd) : monthLabel(monthKey(d)).split(' ')[0]; };
  const full = t => { const d = toDate(t); return daily ? formatJalali(d) : monthLabel(monthKey(d)); };
  const ink = a => isGlass() ? `rgba(29,27,25,${a})` : `rgba(235,235,245,${a})`;
  trChart = createChart(wrap, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: ink(.6), fontFamily: 'Estedad, system-ui, sans-serif', fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: ink(.04) }, horzLines: { color: ink(.07) } },
    rightPriceScale: { borderColor: ink(.14), scaleMargins: { top: cmps.length ? .42 : .24, bottom: .08 } },
    timeScale: { borderColor: ink(.14), tickMarkFormatter: tick, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true },
    crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: ink(.45), labelBackgroundColor: isGlass() ? '#1d1b19' : '#e9e9ee' }, horzLine: { color: ink(.45), labelBackgroundColor: col } },
    localization: { priceFormatter: num, timeFormatter: full },
    handleScroll: { vertTouchDrag: false },
  });
  const main = trChart.addSeries(AreaSeries, {
    lineColor: col, topColor: col + '55', bottomColor: col + '00', lineWidth: 2,
    priceFormat: { type: 'custom', formatter: num, minMove: unit / 10 },
    lastPriceAnimation: pts[pts.length - 1].running ? LastPriceAnimationMode.Continuous : LastPriceAnimationMode.Disabled,
    crosshairMarkerRadius: 5, crosshairMarkerBorderColor: isGlass() ? '#fff' : '#0b0c0e', pointMarkersVisible: true, pointMarkersRadius: 2.5,
  });
  main.setData(rel(pts));
  // Small value labels over the points; on busy frames only every few days plus the latest.
  const vals = rel(pts), every = Math.ceil(pts.length / 8);
  createSeriesMarkers(main, vals.map((d, i) => d.value == null || (i % every && i !== pts.length - 1) ? null
    : { time: d.time, position: 'atPriceTop', price: d.value, shape: 'circle', size: 0, color: ink(.75), text: pctOn || Math.abs(d.value) < unit * 10 ? num(d.value) : faDigits(Math.round(d.value / unit)) }).filter(Boolean));
  const done = pts.filter(p => !p.running), avg = done.length > 1 ? done.reduce((a, p) => a + p.value, 0) / done.length : 0;
  if (avg && !pctOn) main.createPriceLine({ price: avg, color: ink(.45), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: 'میانگین' });
  const last = pts[pts.length - 1];
  if (last.proj && !pctOn) main.createPriceLine({ price: last.proj, color: col, lineWidth: 1, lineStyle: LineStyle.SparseDotted, axisLabelVisible: true, title: 'پیش‌بینی' });
  for (const c of cmps) trChart.addSeries(LineSeries, { color: trColor(c.f), lineWidth: 2, pointMarkersVisible: true, pointMarkersRadius: 2, priceFormat: { type: 'custom', formatter: num, minMove: unit / 10 } }).setData(rel(c.pts));
  trChart.timeScale().fitContent();

  // Legend above the chart follows the crosshair, like TradingView's top-left OHLC line.
  const legend = document.getElementById('tr-legend');
  const show = i => {
    const p = pts[i], prev = pts[i - 1]; S.tr.hover = i;
    const v = p.running && p.proj ? p.proj : p.value, d = prev && prev.value && !(p.running && !p.proj && !daily) ? (v - prev.value) / prev.value : null;
    const good = d == null ? null : (d > 0) === upGood(tr.field);
    legend.innerHTML = `<span class="sec">${esc(p.full)}${p.running ? '، <span class="live-dot"></span>تا الان' : ''}</span>
      <button class="tv-num" data-act="detail" data-k="trend"><b>${fmtShort(p.value)}</b>${ICON.chevL}</button>
      ${d != null ? `<span class="tr-delta ${good ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${faDigits(Math.abs(Math.round(d * 100)))}٪ ${p.running && p.proj ? 'پیش‌بینی ' : ''}نسبت به ${esc(daily ? 'روز قبل' : prev.label)}</span>` : ''}
      ${avg ? `<span class="tv-cmp"><i class="dash"></i>میانگین ${fmtShort(avg)}</span>` : ''}
`;
    // On the chart itself, like TradingView's top-left legend: one row per line, + to add, × to remove.
    const ov = document.getElementById('tr-ov');
    if (ov) ov.innerHTML = `<div class="ov-row"><i style="background:${col}"></i><span>${esc(trLabel(tr.field))}</span><b>${fmtShort(p.value)}</b></div>
      ${cmps.map(c => `<div class="ov-row"><i style="background:${trColor(c.f)}"></i><span>${esc(trLabel(c.f))}</span><b>${fmtShort(c.pts[i] ? c.pts[i].value : 0)}</b><button data-act="tr-cmpx" data-v="${c.f}" aria-label="حذف">×</button></div>`).join('')}
      <div class="ov-tools"><button data-act="tr-cmp" class="${tr.picking ? 'on' : ''}">+ مقایسه</button>${cmps.length ? `<button data-act="tr-pct" class="${tr.pct ? 'on' : ''}">٪</button>` : ''}</div>`;
  };
  const focus = pts.findIndex(p => p.key === S.month), home = focus >= 0 ? focus : pts.length - 1;
  show(home);
  trChart.subscribeCrosshairMove(param => {
    const i = param && param.time ? pts.findIndex(p => p.time === (typeof param.time === 'string' ? param.time : isoDay(toDate(param.time)))) : -1;
    show(i >= 0 ? i : home);
  });
}

// Smooth path through points (Catmull-Rom converted to cubic Béziers).
function smooth(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    // Clamp control points between neighbours so the curve never overshoots.
    const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, Math.min(hi, Math.max(lo, p1[1] + (p2[1] - p0[1]) / 6))];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, Math.min(hi, Math.max(lo, p2[1] - (p3[1] - p1[1]) / 6))];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

// ----- Assets: what you own besides Blu cash, valued at prices you enter -----
const ASSET_KINDS = {
  usd: { label: 'دلار', unit: 'دلار', price: 'usd' },
  eur: { label: 'یورو', unit: 'یورو', price: 'eur' },
  gold: { label: 'طلا', unit: 'گرم', price: 'gold' },
  coin: { label: 'سکه', unit: 'عدد', price: 'coin' },
  silver: { label: 'نقره', unit: 'گرم', price: 'silver' },
  crypto: { label: 'کریپتو', unit: 'دلار', price: 'usd' },
  box: { label: 'باکس بلو', unit: 'تومان', price: null },
  toman: { label: 'سایر (به تومان)', unit: 'تومان', price: null },
};
const PRICE_LABELS = { usd: 'هر دلار', eur: 'هر یورو', gold: 'هر گرم طلای ۱۸ عیار', coin: 'هر واحد سکه', silver: 'هر گرم نقره' };
const assetsState = () => (S.settings.assets ||= { items: [], prices: {}, pricesAt: null });

// Box grows on its own with every round-up recorded after the amount was entered.
function assetValue(it) {
  const A = assetsState(), k = ASSET_KINDS[it.kind];
  let v = k.price ? (it.qty || 0) * livePrice(k.price) : (it.qty || 0);
  if (it.kind === 'box' && it.since) v += S.tx.filter(t => isRound(t) && t.ts > it.since).reduce((a, t) => a + t.amount, 0);
  return v;
}
function assetsTotal() {
  const items = assetsState().items, owed = Math.max(0, seenzhinOwed(monthKey(new Date())));
  return { cash: balanceAt(S.tx, S.settings), held: items.reduce((a, it) => a + assetValue(it), 0) + (owed > 5e5 ? owed : 0) };
}
const missingPrice = it => ASSET_KINDS[it.kind].price && !livePrice(ASSET_KINDS[it.kind].price);

const pctS = v => v == null ? '—' : `${v >= 0 ? '▲' : '▼'} ${iso(faDigits(Math.abs(v * 100).toFixed(1).replace('.', '٫')) + '٪')}`;
const unitsTxt = (k, u) => k === 'usd' || k === 'eur' ? faDigits(Math.round(u).toLocaleString('en-US')) : faDigits((u >= 10 ? Math.round(u) : Math.round(u * 10) / 10).toString().replace('.', '٫'));

// Assets, in order of use: today's prices and when to buy, what to buy this month, the next six months,
// then what you own.
const MK_COL = { usd: '#2e7d4f', eur: '#3d5afe', gold: '#d4a017', silver: '#8a8f98' };
// ----- What each purchase bought: kind, quantity and the rate paid -----
// Typed by Farbod on the record (buy: {kind, qty, rate}); otherwise the kind is read from the words and the rate is
// the market's closing price of that day («تخمینی»), so every buy can be compared with today's price.
const BUY_KINDS = ['usd', 'eur', 'gold', 'silver', 'coin'];
const BUY_RE = [[/دلار|usd/i, 'usd'], [/یورو|eur/i, 'eur'], [/سکه|coin/i, 'coin'], [/طلا|gold/i, 'gold'], [/نقره|silver/i, 'silver']];
function marketOn(kind, ts) {
  const h = MARKET_KINDS.includes(kind) ? liveHist(S.market, kind) : [];
  if (!h.length) return null;
  const d = dKey(new Date(ts));
  let p = null;
  for (const [k, v] of h) { if (k <= d) p = v; else break; }
  return p ?? h[0][1];
}
const buyKindOf = t => (t.buy && t.buy.kind) || (BUY_RE.find(([re]) => re.test(`${t.desc || ''} ${t.cp || ''}`)) || [])[1] || null;
function buyOf(t) {
  if (t.type !== 'asset' || isRound(t)) return null;
  const kind = buyKindOf(t), b = t.buy || {};
  if (!kind) return null;
  let rate = b.rate || (b.qty ? t.amount / b.qty : null), est = false;
  if (!rate) { rate = marketOn(kind, t.ts); est = true; }
  if (!rate) return null;
  return { id: t.id, kind, rate, qty: b.qty || t.amount / rate, paid: t.amount, ts: t.ts, est };
}
const qtyFmt = (q, kind) => faDigits(String(Math.round(q * (kind === 'gold' || kind === 'silver' ? 10 : 1)) / (kind === 'gold' || kind === 'silver' ? 10 : 1)).replace('.', '٫'));
// «خریدهای من»: per kind, everything bought, the average rate (paid ÷ quantity) and today's price against it.
function buysCard() {
  const B = S.tx.map(buyOf).filter(Boolean).sort((a, b) => b.ts.localeCompare(a.ts));
  if (!B.length) return '';
  const by = {};
  for (const b of B) (by[b.kind] ||= []).push(b);
  const chg = (now, was) => { if (!now || !was) return ''; const d = now / was - 1; return `<span class="by-ch ${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '▲' : '▼'} ${faDigits(Math.abs(Math.round(d * 1000) / 10)).replace('.', '٫')}٪</span>`; };
  return `<div class="section-title">خریدهای من</div>
    ${Object.entries(by).map(([k, L]) => { const qty = L.reduce((a, b) => a + b.qty, 0), paid = L.reduce((a, b) => a + b.paid, 0), avg = paid / qty, now = livePrice(k), U = ASSET_KINDS[k].unit;
      return `<section class="wk-card by-card">
        <div class="wk-lb"><span>${ASSET_KINDS[k].label}</span>${chg(now, avg)}</div>
        <div class="by-top"><div><b>${qtyFmt(qty, k)}</b><small>${U}</small></div><div><b>${fmtShort(avg)}</b><small>میانگین خرید</small></div><div><b>${now ? fmtShort(now) : '—'}</b><small>امروز</small></div></div>
        <div class="by-list">${L.map(b => `<div class="by-row"><span>${esc(formatJalali(new Date(b.ts)))}</span><span class="by-mid"><span>${qtyFmt(b.qty, k)} ${U} × ${fmtShort(b.rate)}</span>${b.est ? '<i class="by-est">تخمینی</i>' : ''}</span>${chg(now, b.rate)}</div>`).join('')}</div>
        <p class="wk-why">میانگین = کل پول ÷ کل مقدار (${fmtShort(paid)} ÷ ${qtyFmt(qty, k)} ${U}).${L.some(b => b.est) ? ' «تخمینی» یعنی نرخ را ننوشته‌ای و نرخ بازار همان روز گذاشته شد؛ با زدن روی آن ثبت در «تراکنش‌ها» درستش کن.' : ''}</p>
      </section>`; }).join('')}`;
}

function viewAssets() {
  const A = assetsState(), { cash, held } = assetsTotal(), total = cash + held, usd = livePrice('usd');
  const owed = seenzhinOwed(monthKey(new Date()));
  const rows = [['نقد در بلو', cash, 'خودکار از ثبت‌هایت', null], ...(owed > 5e5 ? [['طلب از Seenzhin', owed, 'پرداخت‌ها منهای پس‌گرفته‌ها', null]] : []), ...A.items.map(it => [it.label || ASSET_KINDS[it.kind].label, assetValue(it),
    `${ASSET_KINDS[it.kind].unit === 'تومان' ? fmt(it.qty) : faDigits(String(it.qty).replace('.', '٫'))} ${ASSET_KINDS[it.kind].unit}${it.kind === 'box' ? ' در ابتدا، به‌علاوهٔ رندهای بعد از آن' : ''}${!ASSET_KINDS[it.kind].price ? '' : MARKET_KINDS.includes(it.kind) && S.market ? '، قیمت زنده' : missingPrice(it) ? '، قیمت وارد نشده' : '، قیمت دستی'}`, it.id])];
  const mx = Math.max(1, ...rows.map(r => r[1]));
  const manual = [...new Set(A.items.map(it => ASSET_KINDS[it.kind].price).filter(k => k && !(S.market && MARKET_KINDS.includes(k))))];
  const P = currentPlan(), H = heldByKind(), V = P.V || 1;
  const M = S.market, ST = Object.fromEntries(MARKET_KINDS.map(k => [k, mstats(M, k)]));
  // Price effect over 30 days on what you hold now (same quantities, old vs new price).
  const old30 = MARKET_KINDS.reduce((a, k) => a + (ST[k] && ST[k].m != null ? H[k] / (1 + ST[k].m) : H[k]), 0), eff = V - old30;
  return `<div class="view wide">
    ${pageHead('دارایی‌ها')}

    ${M ? `<div class="section-title"><span class="live-dot"></span>قیمت‌ها، ${esc(marketAge())}</div>
    <div class="mk-grid">${MARKET_KINDS.map(k => { const t = ST[k]; if (!t) return ''; const sg = sigOf(t);
      return `<button class="mk ${S.mk.k === k ? 'on' : ''}" data-act="mk-pick" data-v="${k}"><span class="mk-l">${MK[k].label}<small>${MK[k].per}</small></span><b>${fmt(t.last)}</b>
        <span class="mk-ch ${t.day > 0 ? 'green' : t.day < 0 ? 'red' : ''}">امروز ${pctS(t.day)}</span><span class="mk-sub"><span>۳۰ روز ${pctS(t.m)}</span>، <span>سال ${pctS(t.y)}</span></span>${sg.buyW ? `<span class="news-k ${sg.buyW === 'مناسب' ? 'g' : sg.buyW === 'گران' ? 'r' : ''}">خرید: ${sg.buyW}</span>` : ''}</button>`; }).join('')}</div>
    <div class="tv mk-tv" id="mk-chart-box"><div class="tv-frames">${[['3m', '۳ ماه'], ['6m', '۶ ماه'], ['1y', 'یک سال']].map(([f, l]) => `<button data-act="mk-frame" data-v="${f}" class="${S.mk.f === f ? 'on' : ''}">${l}</button>`).join('')}<button data-act="mk-all" class="${S.mk.all ? 'on' : ''}">مقایسه ٪</button></div>
      <div class="tv-legend" id="mk-legend"></div><div class="tv-chart lw mk-tall" id="mk-chart"></div>
      ${S.mk.all ? '<p class="tv-hint">هر خط از اول بازه صفر شروع می‌شود.</p>' : sigCard(ST[S.mk.k], sigOf(ST[S.mk.k]))}</div>${macroCard(M.macro)}` : `<p class="foot">قیمت‌ها هنوز نرسیده؛ با اینترنت خودکار می‌آید.</p>`}

    ${M ? buyCard(P) : ''}
    ${M ? buyMap(ST, H, V) : ''}

    <div class="section-title">دارایی‌های من</div>
    <div class="ins-card worth"><span>همه روی هم</span><b>${fmtShort(total)}</b>
      <small>${usd ? `حدود ${faDigits(Math.round(total / usd).toLocaleString('en-US'))} دلار` : ''}${M && Math.abs(eff) > 1e6 ? `؛ تغییر قیمت‌ها در ۳۰ روز: <b class="${eff >= 0 ? 'green' : 'red'}">${sgnShort(eff)}</b>` : ''}</small></div>
    <div class="group">${rows.map(([l, v, sub, id]) => `<${id ? `button data-act="as-edit" data-v="${id}"` : 'div'} class="cell bar-row"><span class="grow">${esc(l)}<small class="avg-line">${esc(sub)}</small></span><b>${fmtShort(v)}</b>${id ? ICON.chevL : ''}<i class="bar in" style="width:${(v / mx * 100).toFixed(1)}%"></i></${id ? 'button' : 'div'}>`).join('')}</div>
    <button class="btn-plain" data-act="as-add">+ افزودن دارایی</button>
    ${buysCard()}

    ${manual.length ? `<div>
        <div class="section-title">قیمت‌های دستی (تومان)</div>
        <div class="group">${manual.map(p => `<button class="cell" data-act="as-prices"><span class="grow">${PRICE_LABELS[p]}</span><b>${A.prices[p] ? fmt(A.prices[p]) : '—'}</b>${ICON.chevL}</button>`).join('')}</div>
      </div>` : ''}
  </div>`;
}

// What to buy this month: one priority, in plain words. Priority = how far an asset is behind its share of
// the goal mix, weighted by how good a moment it is to buy it (good ×1.3, normal ×1, expensive ×0.6,
// falling ×0.4). The amount is never more than the money that is really free.
const BUY_F = { مناسب: 1.3, معمولی: 1, گران: .6 };
function buyCard(P) {
  const pri = P.rows.map(r => ({ ...r, gap: Math.max(0, r.target - r.share) }))
    .map(r => ({ ...r, s: r.gap * (BUY_F[r.sig.buyW] || 1) * (r.sig.trendW === 'نزولی' ? .4 : 1) })).sort((a, b) => b.s - a.s);
  const f = pri[0], st = f && mstats(S.market, f.k);
  const why = f && f.s ? [f.gap >= .03 ? `${iso(faDigits(Math.round(f.gap * 100)) + '٪')} از سهمش در سبد عقبی` : '', f.sig.buyW === 'مناسب' ? 'الان وقت خوبی برای خرید است' : '',
    st && st.prem != null && st.prem < 0 ? 'ارزان‌تر از قیمت جهانی' : ''].filter(Boolean) : [];
  const buys = P.rows.filter(r => r.amt > 0).sort((a, b) => b.amt - a.amt);
  return `<div class="section-title">این ماه چه بخرم؟</div>
    <div class="ins-card buy">
      ${f && f.s ? `<small class="by-k">اولویت</small><b class="by-name"><i style="background:${MK_COL[f.k]}"></i>${MK[f.k].label}</b>${why.length ? `<small class="by-why">${why.join('، ')}</small>` : ''}` : '<b class="by-name">سبدت متعادل است</b>'}
      ${buys.length ? `<div class="by-rows">${buys.map(r => `<div class="nt-row"><span class="nt-l">${MK[r.k].label}<small>${r.price ? ` حدود ${unitsTxt(r.k, r.units)} ${MK[r.k].unit}` : ''}</small></span><b>${fmtShort(r.amt)}</b></div>`).join('')}</div>`
        : `<p class="by-line">الان پول اضافه برای خرید نداری${f && f.s ? `؛ با رسیدن درآمد، اول ${MK[f.k].label}` : ''}.</p>`}
      <details class="by-how"><summary>چطور حساب شد؟${ICON.chevL}</summary>${freeRows(P.free)}
        <p class="by-sub">سهم در سبد، الان و هدف: ${P.rows.map(r => `${MK[r.k].label} ${faDigits(Math.round(r.share * 100))}٪ ← ${faDigits(Math.round(r.target * 100))}٪`).join('، ')}.</p></details>
    </div>`;
}

// The next six months: the money usually left each month (average of the last six finished months:
// work income + family help − living costs − instalments and fund), spent month by month on whatever is
// furthest behind its share of the goal mix, at today's prices.
function buyMap(ST, H, V) {
  const series = monthsSeries(S.history, scoped(), S.settings.startDate);
  const done = series.filter(m => !m.running && (m.expense || m.work)).slice(-6);
  if (!done.length) return '';
  const monthly = Math.round(done.reduce((a, m) => a + (m.work || 0) + (m.family || 0) - (m.expense || 0) - (m.loanPay || 0) - (m.fundIn || 0), 0) / done.length / 1e6) * 1e6;
  const head = `<div class="section-title">۶ ماه آینده</div>`;
  if (monthly <= 0) return `${head}<div class="ins-card map"><p class="by-line">با روند ۶ ماه اخیر، آخر هر ماه پولی برای خرید نمی‌ماند. اول باید خرج کم شود یا درآمد بالا برود.</p></div>`;
  const v = { ...H }, key = monthKey(new Date()), months = [];
  for (let i = 1; i <= 6; i++) {
    const tot = MARKET_KINDS.reduce((a, k) => a + v[k], 0) + monthly;
    const need = Object.fromEntries(MARKET_KINDS.map(k => [k, Math.max(0, TARGET[k] * tot - v[k])])), sum = Object.values(need).reduce((a, b) => a + b, 0) || 1;
    const buy = MARKET_KINDS.map(k => [k, Math.round(monthly * need[k] / sum / 1e6) * 1e6]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    buy.forEach(([k, a]) => { v[k] += a; });
    months.push([shiftMonth(key, i), buy]);
  }
  // Months that buy the same assets read as one line («آذر تا اردیبهشت، هر ماه …»).
  const groups = [];
  for (const [k, b] of months) {
    const g = groups.at(-1), sig = b.map(x => x[0]).join();
    if (g && g.sig === sig) { g.to = k; g.n++; g.sum.forEach((x, i) => { x[1] += b[i][1]; }); }
    else groups.push({ from: k, to: k, n: 1, sig, sum: b.map(x => [...x]) });
  }
  groups.forEach(g => { g.buy = g.sum.map(([a, amt]) => [a, Math.round(amt / g.n / 1e6) * 1e6]); });
  const T6 = MARKET_KINDS.reduce((a, k) => a + v[k], 0), usd = livePrice('usd');
  return `${head}<div class="ins-card map">
      ${groups.map(g => `<div class="nt-row"><span class="nt-l">${esc(g.from === g.to ? monthName(g.from) : `${monthName(g.from)} تا ${monthName(g.to)}`)}${g.n > 1 ? '<small> هر ماه</small>' : ''}</span><b>${g.buy.map(([a, amt]) => `${MK[a].label.split(' ')[0]} ${fmtShort(amt)}`).join('، ')}</b></div>`).join('')}
      <div class="nt-row strong"><span class="nt-l">بعد از ۶ ماه</span><b>${usd ? `حدود ${faDigits(Math.round(T6 / usd).toLocaleString('en-US'))} دلار` : fmtShort(T6)}</b></div>
      <p class="by-sub">ماهی حدود ${fmtShort(monthly)}، یعنی پولی که در ۶ ماه اخیر آخر هر ماه می‌ماند؛ با قیمت‌های امروز.</p>
    </div>`;
}

// Iran's conditions: the hand-written outlook in data/macro.json, the heaviest reading in every signal.
function macroCard(m) {
  if (!m) return '';
  const days = Math.floor((Date.now() - new Date(m.at)) / 864e5), old = days > MACRO_DAYS;
  return `<details class="ins-card macro${old ? ' old' : ''}"><summary><span class="mc-k">شرایط ایران</span><b class="mc-t">${esc(m.title)}</b>
      <small class="sec">${old ? 'به‌روز نیست؛ در سیگنال حساب نمی‌شود' : `${/T/.test(m.at) ? ago(m.at) : days ? `${faDigits(days)} روز پیش` : 'امروز'} به‌روز شد`}</small>${ICON.chevL}</summary>
    <p>${esc(m.note)}</p><p class="mc-risk">${esc(m.risk)}</p></details>`;
}

// Free money, step by step, each line with its own arithmetic.
function freeRows(f) {
  const row = (l, v, sign = '') => `<div class="fr-row"><span>${l}</span><b>${sign && v ? sgnShort(sign === '−' ? -Math.abs(v) : Math.abs(v)) : fmtShort(Math.abs(v))}</b></div>`;
  const sum = (l, v) => `<div class="fr-row fr-sum"><span>${l}</span><b class="${v < 0 ? 'red' : ''}">${v < 0 ? sgnShort(v) : fmtShort(v)}</b></div>`;
  return `<div class="fr">
    ${row('درآمد کار (با برنامهٔ «زندگی من»)', f.workNow, '+')}
    ${row('کمک خانواده', f.famE, '+')}
    ${row('خرج‌های ماه (پیش‌بینی)', f.proj, '−')}
    ${f.obl.map(o => row(`${esc(o.label)}${o.until ? ` (تا ${esc(monthName(o.until))})` : ''}`, o.amount, '−')).join('')}
    ${sum('پول اضافهٔ این ماه', f.afterOblig)}
    <div class="fr-gap"></div>
    ${row('موجودی الان', f.cash)}
    ${row('خرج ۱۰ روز که باید بماند', f.buffer, '−')}
    ${sum('نقد آزاد', f.cash - f.buffer)}
    <p class="fr-note">${f.free > 0 ? `می‌توانی بخری: کمترینِ دو عدد بالا، منهای خریدهای این ماه = ${fmtShort(f.free)}` : 'فعلاً پولی برای خرید نمی‌ماند؛ با رسیدن درآمد دوباره حساب می‌شود.'}</p>
  </div>`;
}

// Signal card: the verdict, what to do and at what price, then the six readings behind it.
function sigCard(t, sg) {
  if (!sg.checks.length) return '';
  const P = v => fmt(Math.round(v));
  // What to do, for a buyer: follows the buying moment first, then the trend.
  const below = sg.sup.find(x => x < t.last), lv = below ? P(below) : null;
  const act = sg.trendW === 'نزولی' ? `صبر تا برگشت بالای ${P(sg.wait[1])} (EMA ۵۰) یا نگه داشتن ${P(sg.wait[0])} (کف ابر)`
    : sg.buyW === 'مناسب' ? 'زمان خوبی برای خرید است؛ پله‌ای بخر.'
    : sg.buyW === 'گران' ? (lv ? `الان گران است؛ صبر تا نزدیک ${lv} (حمایت)، بعد پله‌ای بخر.` : 'الان گران است؛ صبر تا اولین اصلاح.')
    : sg.trendW === 'صعودی' ? `خرید پله‌ای؛ پلهٔ بعد نزدیک ${lv || P(sg.zone[0])}.` : (lv ? `خرید فقط نزدیک حمایت ${lv}.` : 'فعلاً خرید نکن.');
  const tone = w => ({ صعودی: 'g', مناسب: 'g', نزولی: 'r', گران: 'r' })[w] || '';
  return `<div class="sig2"><div class="sig2-top"><span class="sig-tag ${tone(sg.trendW)}">روند: ${sg.trendW}</span><span class="sig-tag ${tone(sg.buyW)}">زمان خرید: ${sg.buyW}</span></div>
    <p class="sig2-act">${act}</p>
    <details class="sig2-more"><summary>چرا؟ (جزئیات فنی)${ICON.chevL}</summary><div class="sig2-rows">${sg.checks.map(c => `<div class="sig2-r"><i class="kdot ${c.v > 0 ? 'g' : c.v < 0 ? 'r' : 'n'}"></i><span>${esc(c.n)}${c.w ? ' <small>(×۲)</small>' : ''}</span><b>${esc(c.r)}</b></div>`).join('')}</div>
    <p class="sig2-foot">روند (ایچیموکو، EMA، ایران) می‌گوید بازار به کدام سمت می‌رود؛ زمان خرید (سطح‌ها، RSI، MACD${t.prem != null ? '، حباب' : ''}) می‌گوید الان ارزان است یا گران.</p></details></div>`;
}

let mkChart = null;
function bindMarketChart() {
  const wrap = document.getElementById('mk-chart');
  if (mkChart) { try { mkChart.remove(); } catch {} mkChart = null; }
  if (!wrap || !S.market) return;
  const days = { '3m': 92, '6m': 183, '1y': 366 }[S.mk.f], H = Object.fromEntries(MARKET_KINDS.map(x => [x, liveHist(S.market, x)])), k = S.mk.k, all = S.mk.all;
  const cut = arr => (arr || []).slice(-days);
  const ink = a => isGlass() ? `rgba(29,27,25,${a})` : `rgba(235,235,245,${a})`;
  const COL = { usd: '#2e7d4f', eur: '#3d5afe', gold: '#d4a017', silver: '#8a8f98' };
  // Canvas text has no bidi isolation, so the axis shows bare numbers (thousands or millions); units live in the legend.
  const big = !all && (H[k] || []).some(r => r[1] >= 1e7), div = big ? 1e6 : 1e3;
  const fmtP = all ? v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${faDigits(Math.abs(Math.round(v)))}٪` : v => faDigits(String(Math.round(v / div * 10) / 10).replace('.', '٫'));
  mkChart = createChart(wrap, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: ink(.6), fontFamily: 'Estedad, system-ui, sans-serif', fontSize: 11, attributionLogo: true },
    grid: { vertLines: { color: ink(.04) }, horzLines: { color: ink(.07) } },
    rightPriceScale: { borderColor: ink(.14), scaleMargins: { top: .2, bottom: .08 } },
    timeScale: { borderColor: ink(.14), fixLeftEdge: true, fixRightEdge: true, tickMarkFormatter: t => { const d = typeof t === 'string' ? new Date(t + 'T12:00') : t.year ? new Date(t.year, t.month - 1, t.day, 12) : new Date(t * 1000); return monthLabel(monthKey(d)).split(' ')[0]; } },
    crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: ink(.45), labelBackgroundColor: isGlass() ? '#1d1b19' : '#e9e9ee' }, horzLine: { color: ink(.45) } },
    localization: { timeFormatter: t => formatJalali(typeof t === 'string' ? new Date(t + 'T12:00') : new Date(t.year, t.month - 1, t.day, 12)) },
    handleScroll: { vertTouchDrag: false },
  });
  const legend = document.getElementById('mk-legend');
  const kinds = all ? MARKET_KINDS : [k];
  const series = kinds.map(kk => {
    const pts = cut(H[kk]), b = pts.length ? pts[0][1] : 1;
    const data = pts.map(([d, v]) => ({ time: d, value: all ? (v / b - 1) * 100 : v }));
    const se = all ? mkChart.addSeries(LineSeries, { color: COL[kk], lineWidth: 2, priceFormat: { type: 'custom', formatter: fmtP } })
      : mkChart.addSeries(AreaSeries, { lineColor: COL[kk], topColor: COL[kk] + '55', bottomColor: COL[kk] + '00', lineWidth: 2, priceFormat: { type: 'custom', formatter: fmtP }, lastPriceAnimation: LastPriceAnimationMode.Continuous });
    se.setData(data);
    if (!all) {
      const full = H[kk] || [], from = pts.length ? pts[0][0] : '';
      const line = (arr, opt) => mkChart.addSeries(LineSeries, { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: { type: 'custom', formatter: fmtP }, ...opt }).setData(arr.filter(r => r[0] >= from).map(([d, v]) => ({ time: d, value: v })));
      line(emaSeries(full, 20), { color: ink(.55) });
      line(emaSeries(full, 50), { color: ink(.4), lineStyle: LineStyle.Dashed });
      const st = mstats(S.market, kk);
      if (st) { for (const v of st.lv.sup) se.createPriceLine({ price: v, color: 'rgba(30,158,87,.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false });
        for (const v of st.lv.res) se.createPriceLine({ price: v, color: 'rgba(224,69,58,.5)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false }); }
      const rsi = rsiSeries(full).filter(r => r[0] >= from);
      const rs = mkChart.addSeries(LineSeries, { color: COL[kk], lineWidth: 1, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'custom', formatter: v => faDigits(Math.round(v)) } }, 1);
      rs.setData(rsi.map(([d, v]) => ({ time: d, value: v })));
      rs.createPriceLine({ price: 70, color: 'rgba(224,69,58,.5)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
      rs.createPriceLine({ price: 35, color: 'rgba(30,158,87,.6)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
      // Buy days: RSI first dips under 35, or price pulls back under EMA 50 while EMA 50 is over EMA 200 (a dip in an uptrend).
      const e50 = Object.fromEntries(emaSeries(full, 50)), e200 = Object.fromEntries(emaSeries(full, 200)), px = Object.fromEntries(full);
      let was = false, lastAt = 0; const marks = [];
      // At most one mark per 10 days, so a price hovering around EMA 50 does not fill the chart.
      for (const [d, r] of rsi) { const buy = r < 35 || (px[d] < e50[d] && e50[d] > e200[d]), t = Date.parse(d); if (buy && !was && t - lastAt >= 10 * 864e5) { marks.push({ time: d, position: 'belowBar', shape: 'arrowUp', color: '#1e9e57', size: 1 }); lastAt = t; } was = buy; }
      if (marks.length) createSeriesMarkers(se, marks);
      try { mkChart.panes()[1].setHeight(70); } catch {}
    }
    return { kk, data };
  });
  mkChart.timeScale().fitContent();
  const show = i => {
    legend.innerHTML = series.map(({ kk, data }) => { const d = data[i == null ? data.length - 1 : Math.min(i, data.length - 1)]; return d ? `<span class="tv-cmp"><i style="background:${COL[kk]}"></i>${MK[kk].label}: <b>${all ? iso(fmtP(d.value)) : fmt(d.value) + ' تومان'}</b></span>` : ''; }).join('') +
      `<span class="sec">${(() => { const d = series[0].data[i == null ? series[0].data.length - 1 : i]; return d ? formatJalali(new Date(d.time + 'T12:00')) : ''; })()}</span>`;
  };
  show(null);
  mkChart.subscribeCrosshairMove(p => { if (!p || !p.time) return show(null); const t = typeof p.time === 'string' ? p.time : `${p.time.year}-${String(p.time.month).padStart(2, '0')}-${String(p.time.day).padStart(2, '0')}`; const i = series[0].data.findIndex(d => d.time === t); show(i >= 0 ? i : null); });
}

function assetSheet(id) {
  const A = assetsState(), it = id ? A.items.find(x => x.id === id) : { id: newId(), kind: 'usd', label: '', qty: 0 };
  let kind = it.kind;
  const html = () => `<div class="sheet-nav"><button class="link" data-close>لغو</button><b>${id ? 'ویرایش دارایی' : 'دارایی جدید'}</b><button class="link strong" data-act="save">ذخیره</button></div>
    <div class="cats">${Object.entries(ASSET_KINDS).map(([k, v]) => `<button data-act="kind" data-v="${k}" class="${kind === k ? 'on' : ''}">${v.label}</button>`).join('')}</div>
    <div class="group">
      <div class="cell"><span>اسم</span><input class="bare end" id="as-label" value="${esc(it.label || '')}" placeholder="${ASSET_KINDS[kind].label}"></div>
      <div class="cell"><span>مقدار (${ASSET_KINDS[kind].unit})</span><input class="bare end" id="as-qty" inputmode="decimal" value="${it.qty ? faDigits(String(it.qty).replace('.', '٫')) : ''}" placeholder="۰"></div>
    </div>
    ${kind === 'box' ? '<p class="foot">موجودی الان؛ رندها خودکار اضافه می‌شوند.</p>' : ''}
    ${id ? '<div class="group"><button class="cell danger" data-act="del">حذف</button></div>' : ''}`;
  const qtyOf = () => Number(toAscii(document.getElementById('as-qty').value).replace(/[٫,]/g, m => m === '٫' ? '.' : '').replace(/[^\d.]/g, '')) || 0;
  const actions = {
    kind: v => { it.label = document.getElementById('as-label').value; it.qty = qtyOf(); kind = v; document.querySelector('.sheet').innerHTML = '<div class="grab"></div>' + html(); document.querySelectorAll('.sheet [data-close]').forEach(el => { el.onclick = closeSheet; }); },
    save: async () => {
      Object.assign(it, { kind, label: document.getElementById('as-label').value.trim(), qty: qtyOf() });
      if (kind === 'box') it.since = new Date().toISOString();
      if (!A.items.includes(it)) A.items.push(it);
      await saveSettings(); closeSheet(); render(); toast('ذخیره شد');
    },
    del: async () => { A.items = A.items.filter(x => x.id !== it.id); await saveSettings(); closeSheet(); render(); },
  };
  openSheet(html(), actions);
}

function pricesSheet() {
  const A = assetsState(), used = [...new Set(['usd', ...A.items.map(it => ASSET_KINDS[it.kind].price).filter(Boolean)])];
  openSheet(`<div class="sheet-nav"><button class="link" data-close>لغو</button><b>قیمت‌های امروز</b><button class="link strong" data-act="save">ذخیره</button></div>
    <p class="foot det-note">به تومان.</p>
    <div class="group">${used.map(p => `<div class="cell"><span>${PRICE_LABELS[p]}</span><input class="bare end" data-p="${p}" inputmode="numeric" value="${A.prices[p] ? fmt(A.prices[p]) : ''}" placeholder="تومان"></div>`).join('')}</div>`,
    { save: async () => {
      document.querySelectorAll('.sheet [data-p]').forEach(i => { const v = parseAmount(i.value); if (v) A.prices[i.dataset.p] = v; });
      A.pricesAt = new Date().toISOString(); await saveSettings(); closeSheet(); render(); toast('قیمت‌ها به‌روز شد');
    } }, root => root.querySelectorAll('[data-p]').forEach(i => i.addEventListener('input', () => { const v = parseAmount(i.value); i.value = v ? fmt(v) : ''; })));
}

// ----- Settings -----
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { prompt('کد را کپی کنید:', text); }
}

function syncSection() {
  const s = sync.state, pending = sync.pending();
  const when = s.lastSync ? new Date(s.lastSync).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }) : '';
  const status = { off: 'خاموش', idle: when ? `به‌روز، ${when}` : 'آماده', syncing: 'در حال همگام‌سازی…', error: 'خطا', offline: 'بدون اینترنت؛ بعداً ارسال می‌شود' }[s.status];
  const err = s.error ? `<span class="red">${esc(s.error)}</span><br>` : '';
  if (!s.key) return `<div class="section-title">همگام‌سازی آیفون، آیپد و «زندگی من»</div>
    <div class="group">
      <button class="cell" data-act="sync-new"><span class="tint">روشن کردن همگام‌سازی</span><span class="sec">نخستین دستگاه</span></button>
    </div>
    <div class="group">
      <div class="cell"><input class="bare" id="sync-code" dir="ltr" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="کدِ دستگاه دیگر"></div>
      <button class="cell" data-act="sync-paste"><span class="tint">چسباندن کد و اتصال</span></button>
    </div>
    <p class="foot">${err}این‌جا «روشن کردن»، دستگاه دیگر «چسباندن کد».</p>`;
  return `<div class="section-title">همگام‌سازی آیفون، آیپد و «زندگی من»</div>
    <div class="group">
      <div class="cell"><span>وضعیت</span><span class="sec ${s.status === 'error' ? 'red' : ''}">${status}</span></div>
      <button class="cell" data-act="sync-copy"><span class="tint">کپی کد برای دستگاه دیگر</span><span class="sec" dir="ltr">${esc(s.key.slice(0, 5))}-•••••</span></button>
      <button class="cell" data-act="sync-now"><span class="tint">همگام‌سازی اکنون</span>${pending ? `<span class="sec">${faDigits(pending)} مورد در انتظار</span>` : ''}</button>
      <button class="cell" data-act="sync-out"><span class="tint">خاموش کردن روی این دستگاه</span></button>
    </div>
    <p class="foot">${err}کد را مثل رمز نگه دار.</p>`;
}

// ----- Blu SMS: the Shortcut's key and the step-by-step guide -----
const SMS_URL = 'https://paclucymaqgellnlctbv.supabase.co/functions/v1/sms-in';
const dropKey = () => LS('dropKey');
// Shown only in Settings: the app's balance against the balance in the latest Blu SMS.
function smsGapCell() {
  const g = S.settings.smsGap;
  if (!g) return '<div class="cell"><span>موجودی با بلو</span><span class="sec">یکی است</span></div>';
  const [d, t] = g.at.split(' ');
  return `<div class="cell col"><span class="li-txt"><b>موجودی اپ با بلو ${iso(fmt(Math.abs(g.gap)))} تومان فرق دارد</b>
      <small>پیامک ${faDigits(d.slice(5).replace('-', '/'))}، ساعت ${faDigits(t)}: بلو ${iso(fmt(g.bal))}، اپ ${iso(fmt(g.bal + g.gap))}. ${g.gap > 0 ? 'اپ بیشتر است؛ احتمالاً یک برداشت ثبت نشده.' : 'اپ کمتر است؛ احتمالاً یک واریز ثبت نشده یا چیزی دو بار ثبت شده.'}</small></span></div>`;
}
function smsSection() {
  if (!canEdit()) return '';
  const k = dropKey(), L = sync.smsList(), last = L[L.length - 1];
  const body = !sync.state.key ? '<div class="cell"><span class="sec">اول همگام‌سازی را روشن کن.</span></div>'
    : !k ? '<button class="cell" data-act="sms-key"><span class="tint">ساختن کلید پیامک</span></button>'
    : `<div class="cell"><span>آخرین پیامک</span><span class="sec">${last ? `${faDigits(last.date.slice(5).replace('-', '/'))}، ${faDigits(last.time)}، ${fmtShort(last.amount)}` : 'هنوز نرسیده'}</span></div>
      ${last ? smsGapCell() : ''}
      <button class="cell" data-act="sms-guide"><span class="tint">راهنمای ساختن میانبر</span></button>
      <button class="cell" data-act="sms-copy" data-v="url"><span class="tint">کپی نشانی</span><span class="sec" dir="ltr">…/sms-in</span></button>
      <button class="cell" data-act="sms-copy" data-v="key"><span class="tint">کپی کلید</span><span class="sec" dir="ltr">${esc(k.slice(0, 4))}•••</span></button>
      <button class="cell" data-act="sms-key"><span>کلید تازه</span><span class="sec">کلید قبلی از کار می‌افتد</span></button>`;
  return `<div class="section-title">پیامک بلو</div>
    <div class="group">${body}</div>
    <p class="foot">هر پیامک بلو خودش ثبت می‌شود و موجودی با بلو چک می‌شود. از پیامک فقط مبلغ، نوع، موجودی و زمان نگه داشته می‌شود.</p>`;
}
async function newDropKey() {
  if (dropKey() && !confirm('کلید تازه ساخته شود؟ میانبر باید کلید تازه را بگیرد.')) return;
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', k = [...crypto.getRandomValues(new Uint8Array(32))].map(b => A[b % 32]).join('');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)))].map(b => b.toString(16).padStart(2, '0')).join('');
  try { await sync.setDropKey(hash); } catch (e) { return toast(e.message); }
  try { localStorage.setItem('dropKey', k); } catch {}
  render();
  smsGuide();
}
function smsGuide() {
  const step = (n, html) => `<div class="cell col guide-step"><b class="g-n">${faDigits(n)}</b><span>${html}</span></div>`;
  openSheet(`<div class="sheet-nav"><span></span><b>میانبر پیامک بلو</b><button class="link" data-close>بستن</button></div>
    <p class="foot">یک بار، حدود دو دقیقه. نام دکمه‌ها مثل آیفون تو انگلیسی است.</p>
    <div class="group">
      ${step(1, 'برنامهٔ <b>Shortcuts</b> را باز کن، پایین صفحه <b>Automation</b>، بعد <b>+</b> و <b>Message</b>.')}
      ${step(2, '<b>Sender</b>: <b>Blue Bank</b> را انتخاب کن. <b>Message Contains</b>: بنویس <b>بلو</b>. پایین <b>Run Immediately</b> را بزن، بعد <b>Next</b>.')}
      ${step(3, '<b>New Blank Automation</b>، بعد <b>Add Action</b> و جستجو کن <b>Get Contents of URL</b>.')}
      ${step(4, 'جای <b>URL</b> نشانی را بچسبان. <button class="chip" data-act="sms-copy" data-v="url">کپی نشانی</button>')}
      ${step(5, 'روی فلش کنار آن بزن: <b>Method</b> را <b>POST</b> کن و <b>Request Body</b> را <b>JSON</b>.')}
      ${step(6, '<b>Add new field</b>، <b>Text</b>: کلید <b dir="ltr">k</b> و مقدار را بچسبان. <button class="chip" data-act="sms-copy" data-v="key">کپی کلید</button>')}
      ${step(7, 'دوباره <b>Add new field</b>، <b>Text</b>: کلید <b dir="ltr">t</b>. برای مقدار، از بالای کیبورد <b>Shortcut Input</b> را بزن. اگر پرسید، <b>Content</b> را انتخاب کن.')}
      ${step(8, '<b>Done</b>. از پیامک بعدی بلو، ثبت خودکار شروع می‌شود و این‌جا «آخرین پیامک» پر می‌شود.')}
    </div>`, {});
}

function viewSettings() {
  const st = S.settings;
  const last = st.lastBackup ? formatJalali(new Date(st.lastBackup)) : 'هرگز';
  const stale = !st.lastBackup || Date.now() - new Date(st.lastBackup) > 7 * 864e5;
  const toggle = (k, label) => `<button class="cell" data-act="toggle" data-v="${k}"><span>${label}</span><i class="switch ${st[k] ? 'on' : ''}"></i></button>`;
  return `<div class="view">
    ${pageHead('تنظیمات')}
    ${syncSection()}
    ${smsSection()}
    <div class="section-title">پشتیبان</div>
    <div class="group">
${canEdit() ? `      <button class="cell" data-act="export"><span class="tint">ذخیرهٔ پشتیبان</span><span class="sec ${stale ? 'red' : ''}">${esc(last)}</span></button>` : ''}
      <button class="cell" data-act="pick-json"><span class="tint">وارد کردن فایل پشتیبان</span></button>
    </div>
    <p class="foot">${sync.state.key ? 'هفته‌ای یک بار، برای احتیاط.' : 'هفته‌ای یک بار؛ برای آیپد با AirDrop.'}</p>

    ${canEdit() ? `    <div class="section-title">بانک</div>
    <div class="group">
      <button class="cell" data-act="pick-xlsx"><span class="tint">وارد کردن صورت‌حساب بلو</span></button>
      <div class="cell"><span>موجودی واقعی بلو</span><input class="bare end" id="bank-bal" inputmode="numeric" placeholder="مبلغ"></div>
      <button class="cell" data-act="check"><span class="tint">مقایسه با موجودی اپ</span><span class="sec" id="check-res">${fmt(balanceAt(S.tx, S.settings))}</span></button>
      ${toggle('roundUp', 'رند بلو (تا ۱۰۰ هزار تومان)')}
    </div>
    <p class="foot">${st.roundUp ? 'رند هر خرج به باکس می‌رود، مثل بلو.' : 'اگر رند بلو روشن است، روشنش کن.'}</p>` : ''}

    <div class="section-title">این دستگاه</div>
    <div class="group">
      <button class="cell" data-act="device" data-v="role"><span>نقش این دستگاه</span><span class="sec">${isTablet() ? 'آیپد: فقط تحلیل و گزارش' : 'گوشی: ثبت و همه‌چیز'}</span></button>
      ${isTablet() ? `<button class="cell" data-act="device" data-v="edit"><span>ویرایش روی این دستگاه</span><i class="switch ${canEdit() ? 'on' : ''}"></i></button>` : ''}
    </div>
    <p class="foot">${isTablet() ? `آیپد فقط برای دیدن است.` : ''}</p>

    <div class="section-title">نمایش</div>
    <div class="group">
      <div class="cell"><span class="grow">ظاهر</span><div class="segmented sm">${[['glass', 'شیشه‌ای'], ['dark', 'تیره']].map(([k, l]) => `<button data-act="theme" data-v="${k}" class="${(LS('theme') === 'dark' ? 'dark' : 'glass') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${toggle('showHistory', 'نشان دادن ثبت‌های آزمایشی قبل از شروع')}
    </div>

    <div class="section-title">حساب</div>
    <div class="group">
      <div class="cell"><span>شروع</span><span class="sec">${st.startDate ? formatJalali(new Date(st.startDate)) : '—'}</span></div>
      <div class="cell"><span>تعداد تراکنش‌ها</span><span class="sec">${faDigits(scoped().length)}</span></div>
      <button class="cell danger" data-act="wipe">پاک کردن همهٔ اطلاعات</button>
    </div>
    <p class="foot">${sync.state.key ? 'روی دستگاه و همگام‌سازی؛ بدون اینترنت هم کار می‌کند.' : 'فقط روی همین دستگاه؛ بدون اینترنت هم کار می‌کند.'}</p>
    <input type="file" id="file-json" accept="application/json,.json" hidden>
    <input type="file" id="file-xlsx" accept=".xlsx,.xls" hidden>
  </div>`;
}

async function exportBackup() {
  const data = { app: 'finance-os', version: 1, exported: new Date().toISOString(), settings: S.settings, rules: S.rules, history: S.history, tx: S.tx };
  const j = toJalali(new Date());
  const name = `hesab-${j.jy}-${String(j.jm).padStart(2, '0')}-${String(j.jd).padStart(2, '0')}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  let done = false;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); done = true; } catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!done) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  S.settings.lastBackup = new Date().toISOString();
  await saveSettings();
  render();
  toast('پشتیبان ذخیره شد');
}

async function importBackup(file) {
  return importBackupData(JSON.parse(await file.text()));
}

// Encrypted bundle of past monthly totals shipped with the app (AES-GCM, PBKDF2 key).
async function loadBundle(pw) {
  const b = await (await fetch('data/hesab.enc.json', { cache: 'no-cache' })).json();
  const bin = x => Uint8Array.from(atob(x), ch => ch.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bin(b.salt), iterations: b.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let plain;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bin(b.iv) }, key, bin(b.ct)); }
  catch { throw new Error('رمز درست نیست'); }
  return JSON.parse(new TextDecoder().decode(plain));
}

async function importBackupData(data) {
  if (data.app !== 'finance-os' || !Array.isArray(data.tx)) throw new Error('این فایل پشتیبان این اپ نیست');
  const byId = new Map(S.tx.map(t => [t.id, t]));
  const bankKeys = new Set(S.tx.filter(t => t.bank).map(t => t.bank.key));
  const add = [];
  for (const t of data.tx) {
    const cur = byId.get(t.id);
    if (cur) { if ((t.updated || '') > (cur.updated || '')) add.push(t); continue; }
    if (t.bank && bankKeys.has(t.bank.key)) continue;
    add.push(t);
  }
  if (data.settings) {
    if (isTablet() && !canEdit()) {
      // A read-only tablet mirrors the phone: balance, start, assets, goals, round-up, one-off fixes.
      const keep = { lastBackup: S.settings.lastBackup };
      S.settings = { ...data.settings, ...keep };
    } else {
      for (const k of ['openingBalance', 'openingDate', 'startDate']) if (S.settings[k] == null && data.settings[k] != null) S.settings[k] = data.settings[k];
      for (const k of ['assets', 'goals', 'roundUp', 'roundSince', 'szForgive']) if (S.settings[k] == null && data.settings[k] != null) S.settings[k] = data.settings[k];
    }
    await saveSettings();
  }
  if (data.rules) {
    S.rules.parties = { ...(data.rules.parties || {}), ...(S.rules.parties || {}) };
    const keys = new Set((S.rules.overrides || []).map(o => o.key));
    S.rules.overrides = [...(S.rules.overrides || []), ...(data.rules.overrides || []).filter(o => !keys.has(o.key))];
    await saveRules();
  }
  if (data.history && data.history.months) { S.history = data.history; await db.set('history', S.history); }
  if (add.length) {
    for (const t of add) { const i = S.tx.findIndex(x => x.id === t.id); if (i >= 0) S.tx[i] = t; else S.tx.push(t); }
    await db.putManyTx(add);
    refresh();
  }
  return add.length;
}

let importingStatement = false;
async function importXlsx(file) {
  if (importingStatement) throw Error('یک صورت‌حساب در حال بررسی است');
  importingStatement = true;
  try {
    if (!window.XLSX) throw Error('لحظه‌ای صبر کن و دوباره امتحان کن');
    if (!canEdit()) throw Error('ثبت صورت‌حساب فقط روی دستگاه قابل ویرایش انجام می‌شود');
    if (file.size > 2 * 1024 * 1024) throw Error('فایل صورت‌حساب بزرگ است');
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true });
    const st = parseStatement(rows, { strict: true });
    const statementCheck = checkStatementBalances(st.rows, st.opening);
    if (statementCheck.mismatches.length) throw Error(
      `صورت‌حساب ماندهٔ ناسازگار دارد؛ ردیف‌های فایل: ${statementCheck.mismatches.slice(0,12).map(faDigits).join('، ')}. هیچ تغییری ثبت نشد`);
    const stored = await Promise.all([db.allTx(), db.get('settings'), db.get('rules')]);
    const [records, settings, rules] = stored;
    if (!settings?.startDate) throw Error('ابتدا تاریخ شروع دفتر را تنظیم کن');
    const snapshot = JSON.stringify(stored.map(v=>v??null));
    const newRows = st.rows.filter(r => r.ts >= settings.startDate);
    const plan = planStatementImport(newRows, records, rules || {});
    if (plan.blocked.length) throw Error(
      `ثبت انجام نشد؛ ردیف‌های فایل ${plan.blocked.slice(0,12).map(faDigits).join('، ')} به تطبیق دستی نیاز دارند`);
    const { linked, created, skipped, reviewLinks } = plan;
    if (!created.length && !linked.length) return { skipped, linked: 0, created: 0, pending: 0 };
    if (reviewLinks.length > 12) throw Error('تطبیق زمانیِ بیش از ۱۲ ردیف نیازمند مرور است. لطفاً صورت‌حساب بازهٔ کوتاه‌تری را وارد کن');
    const incoming = created.filter(t=>t.dir==='in').reduce((a,t)=>a+Math.round(t.amount*10),0)/10;
    const outgoing = created.filter(t=>t.dir==='out').reduce((a,t)=>a+Math.round(t.amount*10),0)/10;
    const pending = created.filter(t=>t.status==='pending').length;
    const categories = new Map();
    for (const t of created) {
      const label = CATEGORIES[t.cat]?.label || TYPES[t.type]?.label || 'نیازمند بررسی';
      categories.set(label,(categories.get(label)||0)+1);
    }
    const exactMoney = n => fmt(Math.trunc(n)) + (Math.round(Math.abs(n*10)) % 10 ? '٫'+faDigits(Math.round(Math.abs(n*10)) % 10) : '');
    if (!confirm([
      'پیش‌نمایش صورت‌حساب بلو',
      `تراکنش تازه: ${faDigits(created.length)}، پیوند به ثبت موجود: ${faDigits(linked.length)}`,
      `ورودی تازه: ${exactMoney(incoming)} تومان، خروجی تازه: ${exactMoney(outgoing)} تومان`,
      `تکراری: ${faDigits(skipped)}، پیش از شروع دفتر: ${faDigits(st.rows.length-newRows.length)}، نیازمند دسته‌بندی: ${faDigits(pending)}`,
      statementCheck.verified ? 'مانده‌های صورت‌حساب با ماندهٔ آغازین سازگارند' : 'ماندهٔ آغازین در فایل نیست؛ تطبیق زنجیره تأیید نشده',
      [...categories].map(([label,count])=>`${label} ${faDigits(count)}`).join('، '),
      ...(reviewLinks.length ? ['پیوندهای نیازمند بررسی (هیچ مبلغ یا دسته‌ای تغییر نمی‌کند):', ...reviewLinks.map(({row,tx,bank}) =>
        `ردیف ${faDigits(row)}: ${tx.desc||'بدون توضیح'}، ${exactMoney(tx.amount)} تومان؛ ثبت ${formatJalali(new Date(tx.ts))} ${hhmm(new Date(tx.ts))} / بانک ${formatJalali(new Date(bank.ts))} ${hhmm(new Date(bank.ts))}`)] : []),
      'همهٔ این پیوندها و ثبت‌های جدید تأیید می‌شوند؟',
    ].filter(Boolean).join('\n'))) return { cancelled: true };
    await Promise.all(created.map(async t => { t.id = await bankId(t.bank.key); }));
    const ids = new Set(records.map(t=>t.id));
    if (created.some(t=>ids.has(t.id))) throw Error('شناسهٔ یک ثبت جدید از قبل وجود دارد؛ دوباره بررسی کن');
    const now = new Date().toISOString();
    const writes = [...linked,...created].map(t=>({...t,updated:now}));
    await db.commitStatement(snapshot, writes, {...settings,lastBankImport:now});
    // Read committed data; unlike putTx, imports never synthesize companion fees or change settlements.
    [S.tx,S.settings,S.rules] = await Promise.all([db.allTx(),db.get('settings'),db.get('rules')]);
    S.rules ||= {};
    refresh();
    render();
    return { skipped, linked: linked.length, created: created.length, pending };
  } finally { importingStatement = false; }
}

// ---------- events ----------
document.addEventListener('click', async e => {
  if (e.target.closest('#overlay')) return;
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  try {
    if (a === 'tab') { S.view = b.dataset.v; render(); window.scrollTo(0, 0); }
    else if (a === 'go-settings') { S.view = 'settings'; render(); }
    else if (a === 'start') {
      const v = parseAmount(document.getElementById('start-bal').value);
      if (!v) return toast('موجودی بلو را وارد کن');
      const dm = toAscii(document.getElementById('start-date').value).match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
      if (!dm) return toast('تاریخ را مثل ۱۴۰۵/۰۸/۰۱ بنویس');
      // Today means "from this moment"; an earlier day starts at its first minute.
      const day = fromJalali(+dm[1], +dm[2], +dm[3]);
      if (day > new Date()) return toast('تاریخ شروع نمی‌تواند در آینده باشد');
      const d = (formatJalali(day) === formatJalali(new Date()) ? startDay() : day).toISOString();
      const pw = toAscii(document.getElementById('start-pw').value).toLowerCase().replace(/\s/g, '');
      if (pw) { await importBackupData(await loadBundle(pw)); await forgiveSeenzhin(); }
      Object.assign(S.settings, { startDate: d, openingBalance: v, openingDate: d });
      S.month = monthKey(new Date(Math.max(Date.now(), new Date(d))));
      await saveSettings();
      render();
    }
    else if (a === 'clear') { if (S.amount) { S.amount = ''; render(); } }
    else if (!canEdit() && ['go-entry', 'edit', 'as-add', 'as-edit', 'as-prices', 'goals', 'pick-xlsx', 'bill-pay', 'bill-more', 'sale-pay', 'sale-more', 'mix-pick', 'mix-keep'].includes(a)) readOnlyToast();
    else if (a === 'bill-pay') { b.disabled = true; await receiveBill(b.dataset.v); }
    else if (a === 'bill-more') billOptions(b.dataset.v);
    else if (a === 'sale-pay') { b.disabled = true; await receiveSale(b.dataset.v); }
    else if (a === 'sale-more') saleOptions(b.dataset.v);
    else if (a === 'device') {
      try {
        if (b.dataset.v === 'role') localStorage.setItem('deviceRole', isTablet() ? 'phone' : 'tablet');
        else localStorage.setItem('editHere', canEdit() ? '0' : '1');
      } catch {}
      if (!canEdit() && S.view === 'entry') S.view = 'dash';
      render();
    }
    else if (a === 'go-entry') { S.view = 'entry'; S.step = 'amount'; render(); window.scrollTo(0, 0); }
    else if (a === 'next') goWhat(b.dataset.dir);
    else if (a === 'back') { S.step = 'amount'; render(); }
    else if (a === 'flip-dir') { S.dir = guess(S.what, S.dir).dir === 'in' ? 'out' : 'in'; render(); }
    else if (a === 'save-what') await saveWhat();
    else if (a === 'part') { S.part = Number(b.dataset.v); document.getElementById('what-chips').innerHTML = whatChips(); }
    else if (a === 'c2c') { S.c2c = !curC2c(guess(S.what, S.dir)); document.getElementById('what-chips').innerHTML = whatChips(); }
    else if (a === 'mix-pick') await settleMix(b.dataset.v, b.dataset.c);
    else if (a === 'mix-keep') await settleMix(b.dataset.v, null);
    else if (a === 'pk') { const v = b.dataset.v, cur = pkPicked(S.pkPick, S.what); S.pkPick = cur === v ? 'none' : v; document.getElementById('what-pk').innerHTML = pkBoxHtml(S.what, S.pkPick, Number(S.amount || 0), 'data-act="pk"'); document.getElementById('what-guess').innerHTML = guessHtml(); }
    else if (a === 'pick-what') { const m = S.tpl.find(t => t.key === b.dataset.key); if (m) await saveWhat(m); }
    else if (a === 'day') { S.dayBack = (S.dayBack + 1) % 7; render(); }
    else if (a === 'use') await useTemplate(b.dataset.key, Number(S.amount), entryDate());
    else if (a === 'manual') openTxSheet({ dir: b.dataset.dir, amount: Number(S.amount || 0) });
    else if (a === 'edit') { const t = S.tx.find(x => x.id === b.dataset.id); if (t) openTxSheet({ ...t }); }
    else if (a === 'lf') { S.listFilter = b.dataset.v; S.listLimit = 60; render(); }
    else if (a === 'more') { S.listLimit += 100; document.getElementById('list-body').innerHTML = listBody(); }
    else if (a === 'an-month') monthCompareSheet(b.dataset.v);
    else if (a === 'an-tab') { S.anTab = b.dataset.v; render(); }
    else if (a === 'an-open') { S.month = b.dataset.v; S.view = 'dash'; render(); window.scrollTo(0, 0); }
    else if (a === 'an-load') {
      const pw = toAscii(document.getElementById('an-pw').value).toLowerCase().replace(/\s/g, '');
      if (!pw) return toast('رمز را بنویس');
      await importBackupData(await loadBundle(pw));
      await forgiveSeenzhin();
      toast('تاریخچه بارگذاری شد'); render();
    }
    else if (a === 'mon') { S.month = shiftMonth(S.month, +b.dataset.v); S.tr.hover = null; render(); }
    else if (a === 'tr-pick') openSheet(`<div class="sheet-nav"><span></span><b>نمودارِ چه چیزی؟</b><button class="link" data-close>بستن</button></div>
      <div class="group">${TR_FIELDS.map(([k, l]) => `<button class="cell" data-act="pick" data-v="${k}"><i class="dot" style="background:${trColor(k)}"></i><span class="grow">${l}</span>${S.tr.field === k ? ICON.ok : ''}</button>`).join('')}</div>`,
      { pick: v => { closeSheet(); Object.assign(S.tr, { field: v, hover: null, cmps: S.tr.cmps.filter(x => x !== v) }); redrawTrend(); } });
    else if (a === 'month-pick') openMonthPicker();
    else if (a === 'story-more' && S.storyArgs) storyMore();
    else if (a === 'goals') goalsSheet();
    else if (a === 'an-view') { S.anView = b.dataset.v; render(); }
    else if (a === 'go-assets') { S.view = 'assets'; render(); window.scrollTo(0, 0); }
    else if (a === 'as-add') assetSheet(null);
    else if (a === 'as-edit') assetSheet(b.dataset.v);
    else if (a === 'as-prices') pricesSheet();
    else if (a === 'detail') openDetail(b.dataset.k, b.dataset.v);
    else if (a === 'kpi') kpiSheet(b.dataset.v);
    else if (a === 'kpi-all') openSheet(`<div class="sheet-nav"><span></span><b>شاخص‌ها</b><button class="link" data-close>بستن</button></div>${kpiList(kpis(monthsSeries(S.history, scoped(), S.settings.startDate), balanceAt(S.tx, S.settings), assetsTotal().held))}`, { kpi: v => { closeSheet(); kpiSheet(v); } });
    else if (a === 'tr-field') { Object.assign(S.tr, { field: b.dataset.v, hover: null, cmps: S.tr.cmps.filter(x => x !== b.dataset.v) }); redrawTrend(); }
    else if (a === 'tr-frame') { Object.assign(S.tr, { frame: b.dataset.v, hover: null }); redrawTrend(); }
    else if (a === 'tr-cmp') { S.tr.picking = !S.tr.picking; redrawTrend(); }
    else if (a === 'tr-cmpf') { const v = b.dataset.v, c = S.tr.cmps; S.tr.cmps = c.includes(v) ? c.filter(x => x !== v) : [...c, v].slice(-3); S.tr.picking = false; redrawTrend(); }
    else if (a === 'tr-cmpx') { S.tr.cmps = S.tr.cmps.filter(x => x !== b.dataset.v); if (!S.tr.cmps.length) S.tr.pct = false; redrawTrend(); }
    else if (a === 'challenge') challengeSheet();
    else if (a === 'line') lineSheet(b.dataset.v);
    else if (a === 'mk-pick') { S.mk.k = b.dataset.v; S.mk.all = false; render(); }
    else if (a === 'mk-frame') { S.mk.f = b.dataset.v; bindMarketChart(); document.querySelectorAll('[data-act="mk-frame"]').forEach(x => x.classList.toggle('on', x === b)); }
    else if (a === 'mk-all') { S.mk.all = !S.mk.all; render(); }
    else if (a === 'theme') { try { localStorage.setItem('theme', b.dataset.v); } catch {} document.documentElement.classList.toggle('glass', b.dataset.v !== 'dark'); render(); }
    else if (a === 'tr-pct') { S.tr.pct = !S.tr.pct; redrawTrend(); }
    else if (a === 'toggle') {
      const k = b.dataset.v;
      S.settings[k] = !S.settings[k];
      if (k === 'roundUp' && S.settings.roundUp) S.settings.roundSince = new Date().toISOString();
      await saveSettings(); render();
    }
    else if (a === 'pack' || a === 'report') {
      const text = analysisReport();
      if (navigator.share) { try { await navigator.share({ text }); return; } catch (err) { if (err.name === 'AbortError') return; } }
      try { await navigator.clipboard.writeText(text); toast('کپی شد'); }
      catch { openSheet(`<div class="sheet-nav"><span></span><b>گزارش</b><button class="link" data-close>بستن</button></div><textarea class="field" rows="14" readonly>${esc(text)}</textarea>`); }
    }
    else if (a === 'export') await exportBackup();
    else if (a === 'sync-new') {
      b.disabled = true;
      try { const code = await sync.create(); await copyText(code); toast('همگام‌سازی روشن شد و کد کپی شد'); }
      catch (err) { sync.state.error = err.message; } finally { b.disabled = false; render(); }
    }
    else if (a === 'sync-paste') {
      const box = document.getElementById('sync-code');
      // An empty box reads the clipboard (iOS shows its «Paste» bubble); a typed code is used as is.
      if (!box.value.trim()) { try { box.value = await navigator.clipboard.readText(); } catch { return toast('کد را در کادر بچسبانید و دوباره بزنید'); } }
      b.disabled = true;
      try { await sync.join(box.value); toast('به همگام‌سازی وصل شد'); }
      catch (err) { sync.state.error = err.message; } finally { b.disabled = false; render(); }
    }
    else if (a === 'sync-copy') { await copyText(sync.state.key); toast('کد کپی شد'); }
    else if (a === 'sync-now') { await sync.run(); render(); }
    else if (a === 'refresh') refreshAll(b);
    else if (a === 'sms-key') await newDropKey();
    else if (a === 'sms-guide') smsGuide();
    else if (a === 'sms-copy') { const v = b.dataset.v === 'url' ? SMS_URL : dropKey(); if (v) { await copyText(v); toast(b.dataset.v === 'url' ? 'نشانی کپی شد' : 'کلید کپی شد'); } }
    else if (a === 'sync-out') { if (!confirm('همگام‌سازی روی این دستگاه خاموش شود؟ داده‌های این دستگاه می‌مانند.')) return; await sync.signOut(); render(); }
    else if (a === 'pick-json') document.getElementById('file-json').click();
    else if (a === 'pick-xlsx') document.getElementById('file-xlsx').click();
    else if (a === 'check') {
      const v = parseAmount(document.getElementById('bank-bal').value);
      if (!v) return toast('موجودی واقعی بلو را وارد کن');
      const diff = balanceAt(S.tx, S.settings) - v;
      document.getElementById('check-res').textContent = Math.abs(diff) < 1000 ? 'یکی است' : `${fmt(Math.abs(diff))} ${diff > 0 ? 'کمتر در بانک' : 'بیشتر در بانک'}`;
    }
    else if (a === 'wipe') {
      if (!confirm('همهٔ اطلاعات از این دستگاه پاک شود؟ نسخهٔ روی سرور و دستگاه‌های دیگر دست نمی‌خورد.')) return;
      // Leave sync first so the wipe stays on this device.
      await sync.signOut();
      await db.clearTx();
      await db.set('settings', {}); await db.set('rules', { parties: {}, overrides: [] }); await db.set('history', null);
      Object.assign(S, { tx: [], settings: {}, rules: { parties: {}, overrides: [] }, history: null });
      refresh();
      render();
    }
  } catch (err) {
    toast(err.message || String(err));
  }
});

document.addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  try {
    if (e.target.id === 'file-json') {
      const n = await importBackup(f);
      render();
      toast(n ? `${faDigits(n)} مورد وارد شد` : S.history ? 'خلاصهٔ ماه‌های قبل وارد شد' : 'چیز جدیدی نبود');
    } else if (e.target.id === 'file-xlsx') {
      const r = await importXlsx(f);
      if (r.cancelled) { e.target.value = ''; return; }
      if (r.pending) { S.view = 'list'; S.listFilter = 'pending'; }
      render();
      toast(r.created || r.linked ? `${faDigits(r.linked + r.created)} ردیف بانک بررسی شد` : 'مورد جدیدی نبود');
    }
  } catch (err) {
    toast(err.message || String(err));
  }
  e.target.value = '';
});

boot();
