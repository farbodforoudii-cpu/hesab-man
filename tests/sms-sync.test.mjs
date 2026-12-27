import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('finance inbox recovers skipped SMS and retries intake independently of Life failure', async () => {
  const saved = new Map([
    ['syncKey','synthetic-test-key'], ['syncCursor','2026-01-02T00:00:00Z'],
    ['syncMeta',{at:{'h:sms:fixture':'2026-01-01T00:00:00Z'},dirty:{},gone:{}}]
  ]);
  const fixture = {id:'fixture',dir:'out',amount:1234.5,bal:9999,date:'1405-10-01',time:'08:15'};
  const record={data:{id:'h:sms:fixture',kind:'sms',key:'fixture',value:fixture,updatedAt:'2026-01-01T00:00:00Z'},server_updated_at:'2026-01-01T00:00:00Z'};
  const names=['navigator','document','addEventListener','setInterval','fetch','__smsTest'];
  const old=Object.fromEntries(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const set=(k,v)=>Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v});
  let pulls=0, callbacks=0;
  try {
    set('navigator',{onLine:true});set('document',{addEventListener(){},hidden:false});
    set('addEventListener',()=>{});set('setInterval',()=>1);
    set('__smsTest',{db:{get:async k=>saved.get(k),allTx:async()=>[]},raw:{set:async(k,v)=>saved.set(k,v),putManyTx:async()=>{},deleteManyTx:async()=>{}},changes:{}});
    set('fetch',async (_url,opts)=>{
      const args=JSON.parse(opts.body);
      if(args.p_app==='life') return new Response(JSON.stringify({message:'synthetic mirror failure'}),{status:500});
      if(args.p_app==='hesab') {pulls++; return new Response(JSON.stringify(args.p_after===null?[record]:[]));}
      throw Error('unexpected RPC');
    });
    let src=await readFile(new URL('../js/sync.js',import.meta.url),'utf8');
    src=src.replace("import { SUPABASE_URL, SUPABASE_KEY } from './config.js';","const SUPABASE_URL='https://example.invalid', SUPABASE_KEY='synthetic';")
      .replace("import { db, raw, changes } from './db.js';","const {db,raw,changes}=globalThis.__smsTest;");
    const {sync}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
    await sync.init();
    sync.onRemote=async()=>{callbacks++;assert.equal(sync.smsList().length,1);};
    sync.onInbox=async()=>{callbacks++;assert.equal(sync.smsList().length,1);};
    await sync.run();
    assert.equal(sync.state.status,'error');assert.equal(saved.get('smsInboxRepairV1'),true);
    assert.deepEqual(saved.get('smsBox').fixture,fixture);
    await sync.run();
    assert.equal(pulls,2);assert.equal(callbacks,2);
  } finally {for(const k of names) if(old[k]) Object.defineProperty(globalThis,k,old[k]);else delete globalThis[k];}
});
