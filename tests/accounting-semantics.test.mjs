import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceAt, balances, summarize, txMonth } from '../js/stats.js';
const paidLate={dir:'in',type:'income_work',amount:3000,ts:'2026-12-10T09:00:00.000Z',period:'1405-08'};
const advance={...paidLate,amount:1000,ts:'2026-12-11T09:00:00.000Z',part:'synthetic-package'};
test('late and partial coaching payments belong to the selected work period and count once in cash',()=>{
  const rows=[paidLate,advance];
  assert.equal(txMonth(paidLate),'1405-08');
  assert.equal(summarize(rows).work,4000);
  assert.equal(balanceAt(rows,{openingBalance:1000,openingDate:'2026-12-01'},new Date('2026-12-09')),1000);
  assert.equal(balanceAt(rows,{openingBalance:1000,openingDate:'2026-12-01'},new Date('2026-12-12')),5000);
});
test('loan principal and asset movement affect cash but neither is coaching income nor living cost',()=>{
  const rows=[
    {...paidLate,dir:'in',type:'loan_in',amount:6000},
    {...paidLate,dir:'out',type:'loan_pay',amount:2000},
    {...paidLate,dir:'out',type:'asset',amount:1500},
    {...paidLate,dir:'out',type:'expense',amount:500},
  ];
  assert.equal(balanceAt(rows,{openingBalance:0}),2000);
  assert.equal(summarize(rows).work,0);
  assert.equal(summarize(rows).expense,500);
  assert.equal(balances(rows).loan,4000);
});
