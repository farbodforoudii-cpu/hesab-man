import test from 'node:test';
import assert from 'node:assert/strict';
import { planStatementImport, parseStatement, checkStatementBalances, bankId } from '../js/bank.js';
const row = { key:'synthetic', doc:'s1', amount:1200, ts:'2026-12-10T10:00:00.000Z', dir:'in', desc:'', ttype:'' };
const tx = { id:'manual', amount:1200, dir:'in', ts:row.ts, period:'1405-08', type:'income_work', status:'ok', life:'session' };
test('file repeats skip and an existing bank reference creates no new transaction',()=>{
 const first=planStatementImport([row,row],[]);
 assert.equal(first.created.length,1);
 assert.equal(first.skipped,1);
 assert.equal(planStatementImport([row],first.created).created.length,0);
});
test('unique manual link does not mutate historical money, period, allocation or category',()=>{
 const copy=structuredClone(tx), p=planStatementImport([row],[tx]);
 assert.deepEqual(tx,copy);
 assert.equal(p.linked.length,1);
 const {bank,...unchanged}=p.linked[0];
 assert.equal(bank.key,row.key);
 assert.deepEqual(unchanged,tx);
});
test('ambiguous matching, changed key and competition for one manual receipt block the whole batch',()=>{
 for(const p of [
   planStatementImport([row],[tx,{...tx,id:'other'}]),
   planStatementImport([row,{...row,key:'second',doc:'s2'}],[tx]),
   planStatementImport([row,{...row,amount:1201}],[]),
   planStatementImport([row],[{...tx,amount:1199}]),
   planStatementImport([{...row,doc:''}],[]),
 ]){
   assert(p.blocked.length>0);
   assert.deepEqual(p.created,[]);
   assert.deepEqual(p.linked,[]);
 }
});
test('strict statement preview never accepts two directions or silently drops a broken financial line',()=>{
 const header=['تاریخ','واریز','برداشت','شماره سند','مانده'];
 assert.equal(parseStatement([header,['1405/09/12 07:30:01',1000,0,'fixture',1000]], {strict:true}).rows.length,1);
 assert.throws(()=>parseStatement([header,['1405/09/12 07:30:01',1000,1000,'fixture',1000]], {strict:true}));
 assert.throws(()=>parseStatement([header,['1405/13/12 07:30:01',1000,0,'fixture',1000]], {strict:true}));
});

test('Persian/Arabic digits, half-toman, invalid document or balance and exact Tehran time',()=>{
 const header=['تاریخ','واریز','برداشت','شماره سند','مانده'];
 const p=parseStatement([header,['۱۴۰۵/۰۹/۱۲ ۰۷:۳۰:۰۱','١٠٠٥',0,'fixture','1,005']], {strict:true});
 assert.equal(p.rows[0].amount,100.5);
 assert.equal(p.rows[0].balance,100.5);
 assert.equal(p.rows[0].ts.slice(11,19),'04:00:01');
 for (const bad of [[ '1405/09/12 07:30:01',1000,0,'fixture','broken'],['1405/09/12 07:30:01',1000,0,1e18,1000],['1405/09/31 07:30:01',1000,0,'fixture',1000],['1405/09/12 25:30:01',1000,0,'fixture',1000],['1405/09/12 07:30:01','1,00',0,'fixture',1000]]) {
   assert.throws(()=>parseStatement([header,bad],{strict:true}));
 }
});
test('same-time bank movements validate terminal balance without inferred entries',()=>{
 const rows=[{key:'a',ts:row.ts,amount:12.5,balance:112.5,dir:'in',fileRow:2},{key:'b',ts:row.ts,amount:0.5,balance:112,dir:'out',fileRow:3}];
 assert.deepEqual(checkStatementBalances(rows,100),{verified:true,mismatches:[],closing:112});
 assert.deepEqual(checkStatementBalances([rows[1],rows[0]],100),{verified:true,mismatches:[],closing:112});
 assert.equal(checkStatementBalances([...rows,rows[0]],100).closing,112);
 assert.deepEqual(checkStatementBalances(rows,99).mismatches,[3]);
});
test('existing bank source with conflicting observed balance is never silently accepted',()=>{
 const source={...row,balance:75}, existing={...tx,bank:{key:row.key,balance:74}};
 assert.deepEqual(planStatementImport([source],[existing]).blocked,[1]);
});
test('unique weak link goes to review; companion fee is not imported a second time',()=>{
 const weak=planStatementImport([row],[{...tx,ts:'2026-12-10T09:00:00Z'}]);
 assert.equal(weak.reviewLinks.length,1);
 const existingFee={...tx,id:'fee',feeOf:'parent',type:'expense'};
 const p=planStatementImport([row],[existingFee]);
 assert.equal(p.linked.length,1);
 assert.equal(p.created.length,0);
 assert.equal(p.linked[0].feeOf,'parent');
});
test('stable bank IDs hide document details and are deterministic',async()=>{
 const one=await bankId('synthetic'), two=await bankId('synthetic');
 assert.equal(one,two);
 assert.notEqual(one,await bankId('other'));
 assert.match(one,/^bank-[a-f0-9]{64}$/);
});

test('unique timestamp-backed candidate resolves competing weak amount matches',()=>{
 const fixture={...tx,sms:'fixture-sms'};
 const p=planStatementImport([row],[fixture,{...tx,id:'other',ts:'2026-12-10T11:00:00Z'}]);
 assert.equal(p.linked.length,1);
 assert.equal(p.linked[0].id,fixture.id);
 assert.equal(p.reviewLinks.length,0);
 const q=planStatementImport([row],[fixture,{...fixture,id:'duplicate'}]);
 assert.equal(q.blocked.length,1);
});
