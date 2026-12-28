import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ledgerRecord,receiveAndPost} from '../supabase/functions/sms-in/posting.mjs';
const rec = {id:'h:sms:fixture',kind:'sms',key:'fixture',app:'hesab',updatedAt:'2026-12-29T05:30:01Z',
  value:{id:'fixture',dir:'out',amount:1234.5,bal:9000,date:'1405-10-08',time:'09:00'}};
const settings={startDate:'2026-10-01T00:00:00Z'};
test('valid bank evidence becomes a pending cash movement with stable id and exact Tehran timestamp',()=>{
  const t=ledgerRecord(rec,settings,[]);
  assert.equal(t.id,'h:tx:sms-fixture'); assert.equal(t.value.amount,1234.5);
  assert.equal(t.value.ts,'2026-12-29T05:30:00.000Z'); assert.equal(t.value.status,'pending');
  assert.equal(t.value.type,null); assert.equal(t.value.sms,'fixture');
});
test('existing linked SMS, rounded manual copy, exact manual match, processed and historical facts never create another debit',()=>{
  const base={dir:'out',amount:1234.5,ts:'2026-12-29T05:30:00Z',status:'ok',src:'manual'};
  for(const tx of [{...base,id:'another',sms:'fixture'},{...base,id:'sms-fixture'},{...base,id:'manual'},{...base,id:'rounded',amount:1234}])
    assert.equal(ledgerRecord(rec,settings,[tx]),null);
  assert.equal(ledgerRecord(rec,{...settings,smsDone:{fixture:'old'}},[]),null);
  assert.equal(ledgerRecord(rec,{startDate:'2026-12-30T00:00:00Z'},[]),null);
  assert.equal(ledgerRecord(rec,{},[]),null);
  assert.equal(ledgerRecord({...rec,updatedAt:'2026-12-29T04:30:00Z'},settings,[]),null);
});
test('an unrelated equal-amount old transaction does not eat a legitimate receipt',()=>{
  assert.ok(ledgerRecord(rec,settings,[{id:'old',src:'manual',dir:'out',amount:1234.5,ts:'2026-12-20T05:30:00Z'}]));
});
test('adapter inserts atomically eligible records once, duplicate delivery cannot post again',async()=>{
  let posts=0, inbox=false;
  const ops={insertInbox:async()=>{if(inbox)return false;inbox=true;return true;},settings:async()=>settings,transactions:async()=>[],insertLedger:async t=>{posts++;assert.equal(t.key,'sms-fixture')}};
  assert.equal(await receiveAndPost(rec,ops),true); assert.equal(await receiveAndPost(rec,ops),false);assert.equal(posts,1);
});
test('ambiguous and unconfigured receipts remain available in the inbox',async()=>{
  let posts=0; const ops={insertInbox:async()=>true,settings:async()=>null,transactions:async()=>[],insertLedger:async()=>{posts++}};
  assert.equal(await receiveAndPost(rec,ops),true);assert.equal(posts,0);
});
