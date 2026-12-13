import test from 'node:test';
import assert from 'node:assert/strict';
import { createReceiptQueue } from '../js/receipt-queue.js';
test('offline queue survives reload and lost acknowledgement without a second effect', async () => {
  let saved=[], offline=true, lose=true;
  const committed = new Set();
  const open=()=>createReceiptQueue({
    load:async()=>structuredClone(saved),save:async rows=>{saved=structuredClone(rows)},
    send:async row=>{
      if(offline) throw Error('offline');
      committed.add(row.series);
      if(lose) throw Error('response lost');
    },
  });
  const row={ series:'sample', existing:null, undo:false, space:'synthetic' };
  const a=open();
  await Promise.all([a.add(row),a.add(row)]);
  await assert.rejects(a.add({...row,existing:'different'}));
  await assert.rejects(a.flush());
  assert.equal(saved.length,1);
  offline=false;
  await assert.rejects(open().flush());
  assert.equal(committed.size,1);
  assert.equal(saved.length,1);
  lose=false;
  await open().flush();
  assert.equal(committed.size,1);
  assert.equal(saved.length,0);
});

test('confirmed conflicts are kept for review while independent receipts continue', async () => {
  let saved=[];
  const seen=[];
  const queue=createReceiptQueue({
    load:async()=>structuredClone(saved),save:async rows=>{saved=structuredClone(rows)},
    permanent:e=>e.code==='23514',
    send:async row=>{
      if(row.series==='conflict')throw Object.assign(Error('stale'),{code:'23514'});
      seen.push(row.series);
    },
  });
  await queue.add({series:'conflict'});
  await queue.add({series:'other'});
  await queue.flush();
  assert.deepEqual(seen,['other']);
  assert.equal(await queue.reviewCount(),1);
  assert.equal(await queue.pending(),1);
  await queue.clearReview();
  assert.equal(await queue.pending(),0);
});
