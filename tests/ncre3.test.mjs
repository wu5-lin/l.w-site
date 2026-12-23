import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

const read = name => readFileSync(new URL('../public/tools/ncre3/' + name, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const source = read('quiz.html');
function part(from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return source.slice(start, end);
}

// Use the real question bank, answer normalization, recording and scoring code.
function round(){
  const ctx = vm.createContext({
    location: { pathname: '/tools/ncre3/quiz.html' },
    document: { getElementById: () => ({open: false}) },
    state: {done:{},wrong:[]}, save(){}, bumpDaily(){}, bumpReview(){},
    session: { right:0, wrong:0, sessionWrong:[], isExam:true, skipped:[], picks:[],
      sec:{sel:{r:0,t:0},blank:{r:0,t:0},apply:{r:0,t:0}} },
  });
  vm.runInContext([
    part('var BANK =', 'var APPLY ='), part('var APPLY =', '\n];') + '\n];',
    part('function normAns(', '/* 判分容错说明'), part('function secOf(', 'function pickCh('),
    part('function recordAnswer(', 'function grade('), part('function examScore(', 'function saveExamRecord('),
    read('practice.js'), 'globalThis.gradeExam=practice.scoreExam;',
  ].join('\n'), ctx);
  return ctx;
}

test('an incomplete IP or an extra digit must not pass a fill-in question', () => {
  const { BLANK,matchAns }=round();
  const ip=BLANK.find(q=>q.id==='F01');
  assert.equal(matchAns(ip.ans,ip),true);
  assert.equal(matchAns(ip.ans.slice(0,-1),ip),false);
  assert.equal(matchAns(ip.ans+'0',ip),false);
});

test('final picks are recorded once and unanswered questions retain their exam weight', () => {
  const { session,state,BANK,BLANK,APPLY,gradeExam,examScore }=round();
  session.list=[BANK[0],BANK[1],BLANK[0],APPLY[0]];
  session.picks[0]=(BANK[0].a+1)%BANK[0].o.length;
  session.picks[0]=BANK[0].a;
  session.picks[2]=BLANK[0].ans;
  session.picks[3]='  ';
  gradeExam();
  assert.deepEqual([session.right,session.wrong,session.skipped.length],[2,0,2]);
  assert.deepEqual(Object.keys(state.done),[BANK[0].id,BLANK[0].id]);
  assert.equal(examScore().score,60);
});
