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
