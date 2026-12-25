import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const require=createRequire(import.meta.url);
const { chromium }=require('playwright');
const root=new URL('../../',import.meta.url);
test('real IndexedDB keeps a guarded statement commit all-or-nothing and preserves metadata',async()=>{
 const server=createServer(async (req,res)=>{
   if(req.url==='/'){res.setHeader('content-type','text/html'); return res.end('<!doctype html><title>Bank import fixture</title>');}
   if(req.url==='/js/db.js'){res.setHeader('content-type','text/javascript');return res.end(await readFile(new URL('js/db.js',root)));}
   res.statusCode=404;res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:['--no-sandbox']});
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port);
  const check=await page.evaluate(async()=>{
    const {db,changes}=await import('/js/db.js');
    const before={id:'fixture',amount:12.5,dir:'in',type:'income_work',period:'1405-08',ts:'2026-12-10T10:00:00.000Z'};
    const settings={startDate:'2026-11-01T00:00:00Z',flag:'retained'};
    await db.putTx(before);await db.set('settings',settings);await db.set('rules',{});
    const snapshot=async()=>JSON.stringify([await db.allTx(),await db.get('settings'),await db.get('rules')].map(v=>v??null));
    let calls=[]; changes.onWrite=(kind,ids)=>calls.push({kind,ids});
    const original=await snapshot();
    let failure=false;try{await db.commitStatement(original,[{...before,amount:99},{}],{...settings,lastBankImport:'invalid'});}catch{failure=true;}
    const rollback=await snapshot()===original && calls.length===0;
    await db.set('settings',{...settings,flag:'newer'});
    calls=[];let stale=false;try{await db.commitStatement(original,[{...before,amount:99}],settings);}catch{stale=true;}
    const fresh=await snapshot();
    const beforeReview=await db.get('settings');
    const guarded=stale&&calls.length===0&&beforeReview.flag==='newer'&&(await db.allTx())[0].amount===12.5;
    const link={...before,bank:{key:'fixture-bank'}};
    await db.commitStatement(fresh,[link,{id:'fresh',amount:.5,dir:'out'}],{...beforeReview,lastBankImport:'done'});
    const rows=await db.allTx(), finalSettings=await db.get('settings');
    return {failure,rollback,guarded,rows,finalSettings,calls};
  });
  assert.equal(check.failure,true);
  assert.equal(check.rollback,true);
  assert.equal(check.guarded,true);
  assert.equal(check.rows.length,2);
  assert.equal(check.rows.find(x=>x.id==='fixture').period,'1405-08');
  assert.equal(check.rows.find(x=>x.id==='fixture').amount,12.5);
  assert.equal(check.finalSettings.flag,'newer');
  assert.equal(check.finalSettings.lastBankImport,'done');
  assert.equal(check.calls.length,2);
 }finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
 }
});
