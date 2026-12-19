import test from 'node:test';
import assert from 'node:assert/strict';
import { planStatementImport, parseStatement } from '../js/bank.js';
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
 assert.equal(parseStatement([header,['1405/09/12',1000,0,'fixture',1000]], {strict:true}).rows.length,1);
 assert.throws(()=>parseStatement([header,['1405/09/12',1000,1000,'fixture',1000]], {strict:true}));
 assert.throws(()=>parseStatement([header,['1405/13/12',1000,0,'fixture',1000]], {strict:true}));
});
