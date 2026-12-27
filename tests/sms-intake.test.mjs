import test from 'node:test';
import assert from 'node:assert/strict';
import { smsTimestamp, validSms, smsEvidence, bankSmsClassification, planSmsIntake, smsBalanceStatus, latestSmsCheckpoint, manualSmsCandidates, rial } from '../js/sms-intake.js';

const sms = (id, patch={}) => ({id,dir:'out',amount:4200,bal:95800,date:'1405-07-04',time:'08:15',...patch});
const tx = (id, patch={}) => ({id,dir:'out',amount:4200,ts:smsTimestamp(sms('x')).toISOString(),status:'ok',src:'manual',...patch});
const book = {openingBalance:100000,openingDate:'2026-09-01T00:00:00Z'};

test('Tehran bank timestamp is stable in every device timezone',()=>{
  assert.equal(smsTimestamp(sms('a')).toISOString(),'2026-09-26T04:45:00.000Z');
});
test('reject invalid dates, time, direction, amount and fractional rial',()=>{
  for(const s of [sms('x',{date:'1405-07-31'}),sms('x',{time:'24:00'}),sms('x',{dir:'credit'}),sms('x',{amount:0}),sms('x',{amount:0.01}),sms('x',{bal:NaN}),sms('x',{date:'1405-00-01'})]) assert.equal(validSms(s),false);
  assert.equal(rial(.1),1); assert.equal(validSms(sms('x',{amount:4200.5,bal:null})),true);
});
test('replays are idempotent and existing evidence is authoritative',()=>{
  const a=sms('a'); assert.equal(planSmsIntake([a,a],[]).actions.length,1);
  assert.equal(planSmsIntake([a],[tx('sms-a',{sms:'a'})]).actions.length,0);
  assert.equal(planSmsIntake([a],[],{a:'sms-a'}).actions.length,0);
});
test('equal amounts in same minute with different balance remain separate observed movements',()=>{
  const a=sms('a'),b=sms('b',{bal:91600});
  assert.deepEqual(planSmsIntake([a,b],[]).actions.map(x=>x.kind),['new','new']);
});
test('exact bank balance identity can be linked only once',()=>{
  const a=sms('a'), t=tx('bank',{bank:{key:'synthetic-key',balance:a.bal}});
  const p=planSmsIntake([a],[t]); assert.equal(p.actions[0].kind,'link'); assert.equal(p.actions[0].tx.id,'bank');
});
test('an amount-only match is not automatically attributed even at same minute',()=>{
  assert.equal(planSmsIntake([sms('a')],[tx('manual')]).actions[0].kind,'review');
});
test('two messages competing for one candidate remain unresolved without duplicates',()=>{
  const a=sms('a'),b=sms('b',{bal:91600});
  assert.deepEqual(planSmsIntake([a,b],[tx('manual')]).actions.map(x=>x.kind),['review','review']);
});
test('different verified balance at other moment does not eat a legitimate same amount payment',()=>{
  const a=sms('a'), t=tx('bank',{ts:'2026-09-26T02:45:00Z',bank:{key:'other',balance:100000}});
  assert.equal(planSmsIntake([a],[t]).actions[0].kind,'new');
});
test('manual booking discovers SMS candidates for explicit linkage, not silent replacement',()=>{
  const a=tx('observed',{sms:'a',smsAuto:true,status:'pending'}), b=tx('observed2',{sms:'b',smsAuto:true,status:'pending'});
  assert.deepEqual(manualSmsCandidates(tx('manual'),[a,b]).map(x=>x.id),['observed','observed2']);
});
test('earlier than ledger start and malformed inbox item cannot create transactions',()=>{
  const p=planSmsIntake([sms('a'),sms('bad',{time:'invalid'})],[],{},'2026-10-01T00:00:00Z');
  assert.deepEqual(p.old,['a']); assert.deepEqual(p.invalid,['bad']); assert.equal(p.actions.length,0);
});
test('same-minute SMS balance chain is order independent',()=>{
  const a=sms('a'), b=sms('b',{bal:91600});
  assert.equal(latestSmsCheckpoint([b,a]).bal,91600);
  assert.equal(latestSmsCheckpoint([a,b]).bal,91600);
});
test('an ambiguous same-minute balance is never silently selected',()=>{
  assert.equal(latestSmsCheckpoint([sms('a'),sms('b',{bal:85000})]).ambiguous,true);
});
test('balance gap is diagnostic, preserves integer rial, and never mutates ledger',()=>{
  const a=sms('a',{bal:95799.5}), ledger=[tx('a')]; const saved=JSON.stringify(ledger);
  assert.equal(smsBalanceStatus([a],ledger,book).gap,.5);
  assert.equal(JSON.stringify(ledger),saved); assert.equal(ledger.length,1);
});
test('latest complete SMS is compared as of its own minute, not a future transaction',()=>{
  const a=sms('a'), b=sms('b',{time:'08:30',bal:null}), ledger=[tx('a'),tx('later',{ts:'2026-09-26T05:10:00Z'})];
  const c=smsBalanceStatus([a,b],ledger,book); assert.equal(c.gap,0); assert.equal(c.at,'1405-07-04 08:15');
});
test('no balance checkpoint does not report a match',()=>{
  assert.equal(smsBalanceStatus([sms('a',{bal:null})],[],book),null);
});

test('same minute with a missing balance is ambiguous',()=>{
  assert.equal(latestSmsCheckpoint([sms('a'),sms('b',{bal:null})]).ambiguous,true);
});
test('confirmed SMS at same time is still offered as a possible repeated manual entry',()=>{
  const a=tx('confirmed',{sms:'a',smsAuto:false,status:'ok'}); assert.equal(manualSmsCandidates(tx('x'),[a]).length,1);
});

test('cash month follows Tehran SMS day unless an explicit earned period is present',async()=>{
  const {txMonth}=await import('../js/stats.js');
  const a=tx('x',{ts:'2026-09-22T21:00:00Z',smsObserved:{date:'1405-07-01'}});
  assert.equal(txMonth(a),'1405-07');
  assert.equal(txMonth({...a,period:'1405-06'}),'1405-06');
});

test('explicit bank settlement is classified separately from guessed spending', () => {
  const a = sms('loan',{bankIntent:'loan_pay'});
  assert.equal(bankSmsClassification(a).type,'loan_pay');
  assert.equal(bankSmsClassification(a).status,'ok');
  assert.equal(smsEvidence(a).bankIntent,'loan_pay');
  assert.equal(bankSmsClassification(sms('ordinary')),null);
  assert.equal(validSms(sms('bad',{bankIntent:'loan_pay',dir:'in'})),false);
  assert.equal(validSms(sms('bad',{bankIntent:'unknown'})),false);
  assert.equal(planSmsIntake([a],[tx('bank',{type:'loan_pay',bank:{key:'synthetic',balance:a.bal}})]).actions[0].kind,'link');
});

test('fractional toman manually rounded nearby requires review and never makes a duplicate',()=>{
  const a=sms('fraction',{amount:4200.5});
  const t=tx('manual-rounded',{amount:4200,ts:new Date(+smsTimestamp(a)+11*60000).toISOString()});
  assert.equal(planSmsIntake([a],[t]).actions[0].kind,'review');
  assert.equal(planSmsIntake([a],[{...t,ts:new Date(+smsTimestamp(a)+31*60000).toISOString()}]).actions[0].kind,'new');
});
