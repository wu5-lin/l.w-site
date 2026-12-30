import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../public/tools/particle/app.js',import.meta.url),'utf8');
const core=readFileSync(new URL('../public/tools/particle/sem-core.js',import.meta.url),'utf8');
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
const {tCrit975,computeStats,fillLabelZeros}=runInNewContext([
  section('function percentile(', 'function lognormalFit('),
  section('let lastDf', 'function renderStats('),
  core.slice(core.indexOf('function fillLabelZeros('),core.indexOf('function grainSegment(')),
  '({tCrit975,computeStats,fillLabelZeros})',
].join('\n'));

test('two-sided Student critical values agree with SciPy 1.17.1 t.ppf(.975, df)',()=>{
  for(const [df,value] of [[1,12.706204736174694],[2,4.302652729749462],
    [30,2.0422724563012378],[31,2.0395134463964086],[89,1.986978699506281],
    [335,1.9670706096623631],[1000,1.9623390808264083]]){
    assert.ok(Math.abs(tCrit975(df)-value)<1e-10);
  }
  assert.ok(Number.isNaN(tCrit975(0)));
  const s=computeStats([3,1,2]);
  assert.equal(s.std,1);
  assert.equal(s.d50,2);
  assert.equal(s.d10,1.2);
  assert.equal(s.d90,2.8);
  assert.ok(Math.abs(s.ci95-4.302652729749462/Math.sqrt(3))<1e-10);
  assert.equal(computeStats([]),null);
});

test('watershed label filling is simultaneous, including edges and competing labels',()=>{
  for(const [cols,rows] of [[1,9],[8,1],[17,13],[61,49]]){
    const initial=Int32Array.from({length:cols*rows},(_,i)=>i%11===0?1+i%7:i%2-1);
    const expected=initial.slice();
    for(let round=0;round<3;round++){
      const prev=expected.slice();
      for(let i=0;i<prev.length;i++){
        if(prev[i]>0)continue;
        const x=i%cols,y=Math.floor(i/cols);
        for(let j=Math.max(0,y-1);j<=Math.min(y+1,rows-1);j++){
          for(let k=Math.max(0,x-1);k<=Math.min(x+1,cols-1);k++){
            const label=prev[j*cols+k];
            if(label>0)expected[i]=Math.max(expected[i],label);
          }
        }
      }
    }
    fillLabelZeros({cols,rows,data32S:initial},3);
    assert.deepEqual(initial,expected);
  }
});

test('SEM worker serializes replacements and recovers after a failed measurement',async()=>{
  const worker=readFileSync(new URL('../public/tools/particle/sem-worker.js',import.meta.url),'utf8');
  const messages=[];
  const self={cv:{},postMessage:m=>messages.push(m)};
  let image;
  const context={self,importScripts(){},createSemEngine:()=>({
    prepare(value){image=value;return null},
    async measure(fail){
      await Promise.resolve();
      if(fail)throw Error('invalid measurement');
      return image;
    }
  })};
  runInNewContext(worker,context);
  for(const [id,action,arg] of [[1,'prepare','first'],[2,'measure',false],[3,'measure',true],
    [4,'prepare','second'],[5,'measure',false]]){
    self.onmessage({data:{id,action,args:[arg]}});
  }
  await runInNewContext('queue',context);
  assert.deepEqual(messages.map(m=>m.id),[1,2,3,4,5]);
  assert.equal(messages[1].result,'first');
  assert.equal(messages[2].error,'invalid measurement');
  assert.equal(messages[4].result,'second');
});
