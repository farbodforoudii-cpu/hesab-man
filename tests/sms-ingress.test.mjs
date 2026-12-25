import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, hex, fingerprint, createSmsHandler } from '../supabase/functions/sms-in/ingress.mjs';

// Invented fixtures only; no customer text, key, account or amount data.
const synthetic = 'بلو\nواریز: ۱۲۳٬۴۵۶ ریال\nموجودی: ۹۸۷٬۶۵۴ ریال\n۱۴۰۵/۰۹/۰۱ ۰۷:۰۴';
const expected = { dir: 'in', amount: 12345.6, bal: 98765.4, date: '1405-09-01', time: '07:04' };
test('parses Persian digits and grouped integer rial exactly once', () => assert.deepEqual(parse(synthetic), expected));
test('Arabic digits, bidi marks, decimal toman and negative balance', () => {
  assert.deepEqual(parse('برداشت: \u200f١٢٣٤٥ ريـال'.replace('ريـال','ریال')+'\nموجودی: -١٢٣\n١٤٠٥.٩.١ ٧:٠٤:٣٠'), {
    dir:'out',amount:1234.5,bal:-12.3,date:'1405-09-01',time:'07:04'
  });
});
test('balance field cannot be mistaken for incoming amount or direction', () => {
  assert.deepEqual(parse('موجودی قابل برداشت: 987654 ریال\nواریز: 123456 ریال\n1405-09-01 07:04'), expected);
});
test('supports absent balance without inventing balance', () => assert.deepEqual(parse('واریز ۱۰ ریال 1405/12/29 23:59'), {
 dir:'in',amount:1,bal:null,date:'1405-12-29',time:'23:59'
}));
test('leap year date agrees with app Jalali range', () => {
 assert.ok(parse('واریز 10 ریال 1403/12/30 00:00'));
 assert.equal(parse('واریز 10 ریال 1404/12/30 00:00'), null);
});
for (const [label, msg] of [
 ['both directions','واریز برداشت 10 ریال 1405/1/1 00:00'],
 ['only balance','واریز موجودی: 100 ریال 1405/1/1 00:00'],
 ['two monetary clauses','واریز 100 ریال 20 ریال 1405/1/1 00:00'],
 ['zero amount','واریز 0 ریال 1405/1/1 00:00'],
 ['negative amount','واریز -10 ریال 1405/1/1 00:00'],
 ['unsafe integer','واریز 9007199254740992 ریال 1405/1/1 00:00'],
 ['bad comma grouping','واریز 12,34 ریال 1405/1/1 00:00'],
 ['space grouping cannot silently pick suffix','واریز 1 234 ریال 1405/1/1 00:00'],
 ['decimal rial','واریز 12.34 ریال 1405/1/1 00:00'],
 ['missing rial unit','واریز 12 تومان 1405/1/1 00:00'],
 ['invalid balance','واریز 10 ریال موجودی: xxxx 1405/1/1 00:00'],
 ['bad balance grouping','واریز 10 ریال موجودی: 12,23 1405/1/1 00:00'],
 ['missing date','واریز 10 ریال 00:00'],
 ['missing time','واریز 10 ریال 1405/1/1'],
 ['invalid day','واریز 10 ریال 1405/07/31 00:00'],
 ['invalid month','واریز 10 ریال 1405/13/01 00:00'],
 ['invalid zero day','واریز 10 ریال 1405/01/00 00:00'],
 ['invalid hour','واریز 10 ریال 1405/01/01 24:00'],
 ['invalid minute','واریز 10 ریال 1405/01/01 23:60'],
 ['invalid seconds','واریز 10 ریال 1405/01/01 23:59:60'],
 ['ambiguous time','واریز 10 ریال 1405/01/01 23:59 09:00'],
 ['failed movement','واریز ناموفق 10 ریال 1405/01/01 23:59'],
]) test('rejects ' + label, () => assert.equal(parse(msg), null));
test('legacy fingerprint on valid messages is unchanged', async () => {
 const p = parse(synthetic);
 assert.equal(await fingerprint(p), (await hex(`${p.dir}|${p.amount}|${p.bal}|${p.date}|${p.time}`)).slice(0,20));
 assert.equal(await fingerprint(p), await fingerprint(parse('واریز:123456 ریال موجودی:987654 1405-9-1 7:04')));
});
const key = 'synthetic-only-fake-drop-key-0000';
const request = obj => new Request('https://example.invalid/sms-in', { method:'POST', body:JSON.stringify(obj) });
const setup = (scope = [{ space_id:'synthetic-space',app:'hesab' }]) => {
 const records = new Map(), hashes = [];
 const handler = createSmsHandler({
   lookup: async hash => (hashes.push(hash), scope),
   insert: async (s, rec) => {
     assert.equal(s,'synthetic-space'); assert.equal(rec.app,'hesab');
     if (records.has(rec.id)) return false;
     records.set(rec.id,rec); return true;
   },
   now: () => '2025-01-01T00:00:00.000Z',
 });
 return {records,hashes,handler};
};
test('existing Shortcut request accepted; no raw message or key retained; retry no new record', async () => {
 const {handler,records,hashes} = setup();
 let r = await handler(request({k:key,t:synthetic}));
 assert.equal(r.status,200); assert.deepEqual(await r.json(), {ok:true,status:'accepted',amount:expected.amount,dir:expected.dir});
 r = await handler(request({k:key,t:synthetic}));
 assert.deepEqual(await r.json(),{ok:true,status:'duplicate',amount:expected.amount,dir:expected.dir});
 assert.equal(records.size,1);
 const rec = [...records.values()][0];
 assert.deepEqual(Object.keys(rec.value).sort(), ['amount','bal','date','dir','got','id','time'].sort());
 assert.equal(hashes[0],await hex(key));
 assert.ok(!JSON.stringify(rec).includes(key));
 assert.ok(!JSON.stringify(rec).includes(synthetic));
 assert.equal(r.headers.get('cache-control'),'no-store');
});
test('rejects ambiguous key or non-finance scope', async () => {
 for (const scope of [[],[{space_id:'synthetic-space',app:'life'}],[{space_id:'synthetic-space',app:'hesab'},{space_id:'second-space',app:'hesab'}]]) {
   const {handler,records} = setup(scope),r = await handler(request({k:key,t:synthetic}));
   assert.equal(r.status,403); assert.equal(records.size,0);
 }
});
test('invalid message is visible to Shortcut and never written; blank editor test still works', async () => {
 const {handler,records} = setup();
 let r = await handler(request({k:key,t:'واریز 123 ریال'}));
 assert.equal(r.status,422); assert.equal((await r.json()).ok,false);
 r = await handler(request({k:key}));
 assert.deepEqual(await r.json(),{ok:true,test:true}); assert.equal(records.size,0);
});
test('rejects malformed types, oversized body and non-POST', async () => {
 const {handler,records} = setup();
 assert.equal((await handler(request({k:{},t:synthetic}))).status,400);
 assert.equal((await handler(request({k:key,t:{}}))).status,400);
 assert.equal((await handler(request({k:key,t:'x'.repeat(17000)}))).status,413);
 assert.equal((await handler(new Request('https://example.invalid/sms-in'))).status,405);
 assert.equal(records.size,0);
});
test('database error is retryable without exposing secrets or raw data', async () => {
 const handler = createSmsHandler({lookup:async()=>{throw new Error(key+synthetic);},insert:async()=>true});
 const r = await handler(request({k:key,t:synthetic}));
 assert.equal(r.status,503); assert.deepEqual(await r.json(),{ok:false,error:'temporarily unavailable'});
});

const loanMessage = 'بلو\nکاربر عزیز،12,340,500 ریال بابت تسویه وام نقدی بلو، از حساب شما پرید.\nموجودی: 45,678,901\nریال\n۰۹:۲۴\n۱۴۰۵.۱۰.۰۵';
test('Blu loan settlement without withdrawal heading, multiline balance and adjacent Persian comma', () => {
  assert.deepEqual(parse(loanMessage), {dir:'out',amount:1234050,bal:4567890.1,date:'1405-10-05',time:'09:24',bankIntent:'loan_pay'});
});
test('Blu normal withdrawal and semantic debit without heading', () => {
  const ordinary = 'بلو\nبرداشت پول\nکاربر عزیز،\n1,234,560 ریال از حساب شما پرید.\nموجودی: 9,876,540\nریال\n۱۳:۱۳\n۱۴۰۵.۱۰.۰۵';
  const expected = {dir:'out',amount:123456,bal:987654,date:'1405-10-05',time:'13:13'};
  assert.deepEqual(parse(ordinary),expected);
  assert.deepEqual(parse(ordinary.replace('برداشت پول\n','')),expected);
});
test('ambiguous direction and failed settlement are rejected', () => {
  assert.equal(parse(loanMessage.replace('بابت','واریز بابت')),null);
  assert.equal(parse(loanMessage+'\nانجام نشد'),null);
});
test('bank intent is safe metadata, replay cannot duplicate movement', async () => {
  const {handler,records} = setup();
  const first = await handler(request({k:key,t:loanMessage}));
  assert.equal((await first.json()).status,'accepted');
  const second = await handler(request({k:key,t:loanMessage}));
  assert.equal((await second.json()).status,'duplicate');
  assert.equal(records.size,1);
  const rec = [...records.values()][0];
  assert.equal(rec.value.bankIntent,'loan_pay');
  assert.ok(!JSON.stringify(rec).includes('کاربر عزیز'));
  assert.equal(await fingerprint(parse(loanMessage)),await fingerprint({...parse(loanMessage),bankIntent:undefined}));
});
