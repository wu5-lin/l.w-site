import test from 'node:test';
import assert from 'node:assert/strict';
import * as vault from '../src/lib/vault.ts';
test('backup is encrypted, portable and excludes location and unrelated storage',async()=>{
 const map=new Map([['lw.plan.v1',JSON.stringify({items:[{id:'1',title:'保密任务',done:''}],active:'1'})],['lw.outside.v1','position'],['other','private']]);
 const data=vault.snapshot({getItem:k=>map.get(k)??null});
 assert.deepEqual(Object.keys(data),['lw.plan.v1']);
 const file=await vault.seal(data,'correct-test-password');
 assert.ok(!file.includes('保密任务'));
 await assert.rejects(vault.openBackup(file,'wrong-passphrase'));
 assert.deepEqual((await vault.openBackup(file,'correct-test-password')).data,data);
});

test('restore rejects unknown and invalid data and rolls back a partial quota failure',()=>{
 const values=new Map([['lw-theme','dark'],['other','keep']]);
 const store={getItem:k=>values.get(k)??null,removeItem:k=>values.delete(k),setItem(k,v){
   if(k==='lw.read')throw Error('quota');
   values.set(k,v);
 }};
 assert.throws(()=>vault.restore(store,{'other':'overwrite'}),/无效/);
 assert.throws(()=>vault.restore(store,{'lw.plan.v1':'{}'}),/无效/);
 assert.throws(()=>vault.restore(store,{'lw-theme':'light','lw.read':'[]'}),/quota/);
 assert.equal(values.get('lw-theme'),'dark');
 vault.restore(store,{'lw-theme':'light'});
 assert.deepEqual([...values],[['lw-theme','light'],['other','keep']]);
});
