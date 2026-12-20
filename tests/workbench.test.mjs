// Run with node --test tests/workbench.test.mjs (Node 22.18+).
import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { parseTable, redact, plainText, compareLines } from '../src/lib/workbench.ts';
import { workbook, wordFile } from '../src/lib/office-export.ts';
import { pageRange } from '../src/lib/page-range.ts';
import { bibliography } from '../src/lib/references.ts';

test('Markdown preserves escaped pipes, zeros, blanks, precision and duplicate records', () => {
  const t = parseTable('| ID | Count | Note |\r\n| --- | :--- | ---: |\r\n| 001 | 0 | A\\|B |\r\n| 002 | | 0.0100 |\r\n| 002 | | 0.0100 |');
  assert.equal(t.blank, 2);
  assert.deepEqual(t.rows[1], ['001','0','A|B']);
  assert.deepEqual(t.rows[2], ['002','','0.0100']);
  assert.deepEqual([...t.duplicates], [3]);
  assert.equal(t.rows.length,4);
});

test('Invalid structure is rejected instead of dropping or shifting cells', () => {
  assert.throws(() => parseTable('X|Y\n---|---\n1|2|3'),/列/);
  assert.throws(() => parseTable('a\tb\n1'),/列/);
  assert.throws(() => parseTable('X|Y\n---|---\n1|2\n\nX|Y\n---|---\n3|4'),/多张/);
  assert.equal(parseTable('A\tB\n0\t\n').blank,1);
});

test('Excel exports retain identifiers and never evaluate user text as formulas',async () => {
  const t=parseTable('ID\tLarge\tValue\tZero\tMissing\tLabel\n001\t123456789012345678\t=2+2\t0\t\t<&>');
  assert.ok(t.unsafe);
  const data=unzipSync(await workbook(t.rows));
  const xml=strFromU8(data['xl/worksheets/sheet1.xml']);
  assert.doesNotMatch(xml,/<f>|<f /);
  assert.match(xml,/001<\/t>/);
  assert.match(xml,/123456789012345678<\/t>/);
  assert.match(xml,/=2\+2<\/t>/);
  assert.match(xml,/<c r="D2"><v>0<\/v>/);
  assert.doesNotMatch(xml,/r="E2"/);
  assert.match(xml,/&lt;&amp;&gt;/);
  const wide=Array.from({length:27},(_,i)=>String(i));
  assert.match(strFromU8(unzipSync(await workbook([wide,wide]))['xl/worksheets/sheet1.xml']),/r="AA2"/);
});

test('Plain text and docx keep link destinations and XML characters',async () => {
  const clean=plainText('# 标题\n\n**A & B** <p>\n[网址](https://example.org/)');
  assert.equal(clean,'标题\n\nA & B <p>\n网址 (https://example.org/)');
  const xml=strFromU8(unzipSync(await wordFile(clean))['word/document.xml']);
  assert.match(xml,/A &amp; B &lt;p&gt;/);
  assert.match(xml,/https:\/\/example.org/);
});

test('Redaction uses literal user terms, including regex characters',()=>{
  const r=redact('user@example.org，C:\\Users\\Sample\\file.txt，/home/demo/a.txt，项目(A)+，项目，138 0000 0000，12345678901234567X','项目,项目(A)+');
  assert.equal(r.text,'【邮箱】，【文件路径】，【文件路径】，【自定义】，【自定义】，【手机号】，【身份证号】');
  assert.equal(r.hits.get('文件路径'),2);
  assert.equal(redact('13800000000').text,'【手机号】');
});

test('Line comparison keeps context for inserted and removed lines',()=>{
  assert.deepEqual(compareLines('A\nB\nD','A\nC\nD').map(r=>r.kind+r.line),['=A','-B','+C','=D']);
  assert.throws(()=>compareLines('A\n'.repeat(801),'B'),/800/);
});

test('PDF page ranges select exactly the given pages',()=>{
  assert.deepEqual(pageRange('3-8',9),[2,3,4,5,6,7]);
  assert.deepEqual(pageRange('3-1,5',5),[2,1,0,4]);
  assert.throws(()=>pageRange('4-9',8));
});

test('Local bibliography conversion does not require a DOI or fill in missing authors',()=>{
  const bib=bibliography('@misc{lwMarkdown, title={Markdown 速查}, year={2026}}','apa');
  assert.match(bib.info,/1 条缺少/);
  assert.match(bib.text,/Markdown 速查/);
  const ris='TY  - JOUR\nTI  - Markdown 速查\nAU  - lw\nPY  - 2026\nER  - ';
  assert.match(bibliography(ris,'vancouver').text,/Markdown 速查/);
  assert.throws(()=>bibliography(ris.split('ER')[0],'apa'),/缺少结束/);
  assert.throws(()=>bibliography('https://example.org','apa'),/BibTeX/);
});
