import test from 'node:test';
import assert from 'node:assert/strict';
import { currentPlan,today } from '../src/lib/plan.ts';

test('unfinished tasks and active focus carry into a new local day',()=>{
  const now=new Date();
  const next=new Date(now);
  next.setDate(now.getDate()+1);
  const pending={id:'a',title:'复习子网掩码',done:''};
  const done={id:'b',title:'主库练习',done:today(now)};
  const plan={items:[pending,done],active:pending.id};
  assert.deepEqual(currentPlan(plan,today(now)),plan);
  assert.deepEqual(currentPlan(plan,today(next)),{items:[pending],active:pending.id});
  assert.equal(currentPlan({...plan,active:done.id},today(now)).active,'');
  assert.deepEqual(currentPlan(null,today()),{items:[],active:''});
});
