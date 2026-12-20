import {parseTable,redact,plainText,compareLines} from './workbench';
import {workbook,wordFile} from './office-export';
import {mountMask} from './mask';

const get=(id:string)=>document.getElementById(id)!;
const input=(id:string)=>get(id) as HTMLInputElement;
const draft=input('draft'),other=input('other'),custom=input('custom');
const summary=get('summary'),preview=get('preview'),feedback=get('feedback');
const office=input('export-office'),copy=input('copy-output'),print=input('print-text');
const configs={
  table:['粘贴 Markdown 表格或制表符分列的数据，检查空值和重复行，再导出 Excel。','默认第一行是表头。保留空值和重复行，长编号、小数及公式样式的内容按文本导出。','粘贴表格，或试用示例…','表格预览'],
  text:['清理常见 Markdown 标记和多余空行，保留正文与网址。','导出为纯正文 Word 文档，复杂排版、公式和图片请另行核对。','粘贴需要整理的 Markdown 或纯文本…','正文预览'],
  compare:['对照两个版本，按行查看删减和新增的内容。','对比原文字面差异，不判断哪份回答更准确。','粘贴第一份回答…','逐行对比'],
  math:['粘贴一条 LaTeX 数学公式，在本机转换为 MathML。','支持常用 KaTeX 语法。按原公式核对显示效果，复制或下载 MathML 用于支持该格式的编辑器。','例如  x^2 + y^2 = r^2','公式预览'],
  refs:['粘贴或导入 BibTeX、RIS 记录，选择引用格式并核对条目。','只使用输入的文献元数据，未联网核实文献。缺失字段请对照原文补充。','粘贴 BibTeX 或 RIS，也可导入 .bib 或 .ris…','参考文献'],
  privacy:['识别常见邮箱、中国大陆手机号、18 位身份证号和常见本机路径，分享前逐项核对。','规则可能漏识别或误替换。请补充姓名、单位等自定义词，并检查完整结果。','粘贴需要匿名处理的文本…','替换预览'],
  mask:['在图上拖出实心遮挡块，可重复添加。核对后下载新图片。','仅检查部分常见元数据标记。导出会把遮挡写入像素，不复制原图的 EXIF。','','']
};
type Mode=keyof typeof configs;
let mode:Mode='table';
let output='',rows:string[][]=[],generation=0;
const examples={
  table:'| 运营商 | 成功次数 | 测试次数 |\n| --- | --- | --- |\n| 中国电信 | 6 | 8 |\n| 中国联通 | 8 | 8 |\n| 中国移动 | 0 | 6 |',
  text:'# 会议记录\n\n**整理步骤**\n\n- 核对原文与出处\n- 标注缺失信息\n\n[查看原始资料](https://example.org/)',
  compare:'请整理今天的笔记。\n输出为 Markdown。\n保留原始链接。',
  privacy:'示例联系人 user@example.org\n文档路径 C:\\Users\\Example\\Documents\\sample.txt',
  math:String.raw`x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}`,
  refs:'@misc{lwMarkdown,\n  author = {{lw}},\n  title = {Markdown 速查},\n  year = {2026},\n  url = {https://lw.jalen.ccwu.cc/blog/markdown-cheatsheet/}\n}',
  mask:''
};
const make=(tag:string,text:string)=>{const el=document.createElement(tag);el.textContent=text;return el};
function download(data:BlobPart,name:string,type:string){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([data],{type}));
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
let pending:number;
async function convertAcademic(id:number){
  try{
    const raw=draft.value.trim();
    if(mode==='math'){
      const latex=raw.replace(/^\$\$([\s\S]*)\$\$$|^\$([^$]*)\$$|^\\\[([\s\S]*)\\\]$|^\\\(([\s\S]*)\\\)$/,'$1$2$3$4');
      if(latex.length>5000)throw Error('一条公式最多 5000 个字符。');
      const {default:katex}=await import('katex');
      if(id!==generation)return;
      const formula=make('div','');
      formula.className='formula';
      katex.render(latex,formula,{displayMode:true,output:'mathml',throwOnError:true,trust:false,maxExpand:400,maxSize:12});
      const math=formula.querySelector('math');
      if(!math)throw Error('请检查公式语法。');
      output=new XMLSerializer().serializeToString(math);
      const code=make('code',output);
      preview.append(formula,code);
      summary.textContent='LaTeX → MathML';
    }else{
      const {bibliography}=await import('./references');
      if(id!==generation)return;
      const result=bibliography(raw,input('cite-format').value);
      output=result.text;
      summary.textContent=result.info;
      preview.append(make('div',output));
    }
    get('exports').hidden=false;
  }catch(error){
    if(id!==generation)return;
    summary.textContent='未能转换';
    const msg=String((error as Error).message);
    preview.replaceChildren(make('p',/^[\u4e00-\u9fa5]/.test(msg)?msg:'转换失败，请核对内容格式或检查离线包是否已更新。'));
  }
}

function render(){
  generation++;
  window.clearTimeout(pending);
  preview.replaceChildren();
  output='';rows=[];
  summary.textContent='';feedback.textContent='';
  get('chars').textContent=(draft.value.length+(mode==='compare'?other.value.length:0)).toLocaleString()+' 字符';
  get('exports').hidden=true;
  copy.disabled=false;
  if(mode==='mask')return;
  if(!draft.value.trim()||(mode==='compare'&&!other.value.trim())){
    const empty=make('div',mode==='compare'?'等待两份回答':'输入后在这里预览');
    empty.className='empty-result';
    preview.append(empty);
    return;
  }
  if(mode==='math'||mode==='refs'){
    const id=generation;
    summary.textContent='本机转换中…';
    pending=window.setTimeout(()=>convertAcademic(id),240);
    return;
  }
  try{
    if(mode==='table'){
      const checked=parseTable(draft.value);
      rows=checked.rows;
      const {blank,duplicates,unsafe}=checked;
      summary.textContent=(rows.length-1)+' 行 × '+rows[0].length+' 列';
      const msg=make('div',blank+' 个空值 · '+duplicates.size+' 个重复行'+(rows.length>101?' · 仅预览前 100 行':''));
      msg.className=blank||duplicates.size?'issue':'ok';
      const table=document.createElement('table');
      const head=table.createTHead(),body=table.createTBody();
      for(const [i,row] of rows.slice(0,101).entries()){
        const tr=(i?body:head).insertRow();
        if(duplicates.has(i))tr.className='duplicate';
        for(const value of row){
          const cell=make(i?'td':'th',value.trim()?value:'空值');
          if(!value.trim())cell.className='blank';
          tr.append(cell);
        }
      }
      preview.append(msg,table);
      if(unsafe){
        preview.prepend(make('p','含疑似公式或制表符，已停用直接复制。导出 Excel 时按文本写入。'));
        copy.disabled=true;
      }
      output=rows.map(r=>r.join('\t')).join('\n');
    }else if(mode==='privacy'){
      const result=redact(draft.value,custom.value);
      output=result.text;
      summary.textContent=[...result.hits].map(([key,count])=>key+' × '+count).join(' · ')||'规则未命中，请人工核对';
      preview.append(make('div',output));
    }else if(mode==='compare'){
      const diffs=compareLines(draft.value,other.value);
      const added=diffs.filter(d=>d.kind==='+').length,removed=diffs.filter(d=>d.kind==='-').length;
      summary.textContent=added||removed?'新增 '+added+' 行 · 删除 '+removed+' 行':'内容相同';
      for(const d of diffs){
        const line=make('div',(d.kind==='='?'  ':d.kind+' ')+d.line);
        line.className=d.kind==='+'?'added':d.kind==='-'?'removed':'same';
        preview.append(line);
      }
      output=diffs.map(d=>(d.kind==='='?'  ':d.kind+' ')+d.line).join('\n');
    }else{
      output=plainText(draft.value);
      preview.append(make('div',output));
    }
    get('exports').hidden=!output;
  }catch(e){preview.append(make('p',(e as Error).message))}
}
function switchView(){
  const hash=location.hash.slice(1);
  mode=Object.hasOwn(configs,hash)?hash as Mode:'table';
  const [purpose,note,placeholder,label]=configs[mode];
  get('purpose').textContent=purpose;
  get('note').textContent=note;
  get('result-title').textContent=label;
  draft.placeholder=placeholder;
  for(const tab of document.querySelectorAll<HTMLElement>('.bench-tabs a')){
    if(tab.dataset.view===mode)tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  get('source-label').textContent=mode==='compare'?'回答 A':'原始内容';
  get('editor').hidden=mode==='mask';
  get('redactor').hidden=mode!=='mask';
  get('other-panel').hidden=mode!=='compare';
  get('custom-label').hidden=mode!=='privacy';
  get('cite-label').hidden=mode!=='refs';
  get('use-clean').hidden=mode!=='privacy';
  print.hidden=mode!=='text'&&mode!=='refs';
  office.textContent=mode==='table'?'导出 Excel':(mode==='text'||mode==='refs')?'导出 Word':mode==='math'?'下载 MathML':'下载文本';
  copy.textContent=mode==='table'?'复制到表格':mode==='math'?'复制 MathML':'复制结果';
  render();
}
const imported=input('text-file');
get('import-text').onclick=()=>imported.click();
imported.onchange=async()=>{
  const file=imported.files?.[0],id=generation;
  imported.value='';
  if(!file)return;
  if(file.size>1500000){feedback.textContent='文件过大，请分段处理。';return}
  try{
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    if(id!==generation)return;
    if(raw.length>500000)throw Error();
    if(draft.value&&!confirm('用文件内容替换当前输入？'))return;
    draft.value=raw;render();
  }catch{feedback.textContent='请使用不超过 50 万字的 UTF-8 纯文本文件。'}
};
get('example').onclick=()=>{
  if((draft.value||other.value)&&!confirm('用示例替换当前文本？'))return;
  draft.value=examples[mode];
  other.value=mode==='compare'?'请整理今天的笔记。\n导出为 Word。\n保留原始链接。':'';
  render();
  if(mode==='table')feedback.textContent='示例来源为 2026 年 12 月 17 日本站大陆 IPv4 上线后两轮复测。';
};
input('cite-format').onchange=render;
get('use-clean').onclick=()=>{
  if(!output||!confirm('用已核对的脱敏结果替换原文并进入文档整理？'))return;
  draft.value=output;other.value=custom.value='';
  location.hash='text';
};
get('clear-text').onclick=()=>{draft.value=other.value=custom.value='';render();draft.focus()};
for(const el of [draft,other,custom])el.oninput=render;
copy.onclick=async()=>{
  try{await navigator.clipboard.writeText(output);feedback.textContent='已复制结果。'}
  catch{feedback.textContent='剪贴板不可用，请手动选取预览或直接下载。'}
};
print.onclick=()=>window.print();
office.onclick=async()=>{
  const id=generation;
  office.disabled=true;
  try{
    if(mode==='table'||mode==='text'||mode==='refs'){
      const table=mode==='table';
      const file=await(table?workbook(rows):wordFile(output));
      if(id!==generation)return;
      download(file,table?'检查结果.xlsx':'整理文档.docx','application/vnd.openxmlformats-officedocument.'+(table?'spreadsheetml.sheet':'wordprocessingml.document'));
    }else if(mode==='math')download(output,'公式.mml','application/mathml+xml');
    else download(output,mode==='privacy'?'脱敏结果.txt':'文本对比.txt','text/plain;charset=utf-8');
    feedback.textContent='已请求下载，请核对导出文件。';
  }catch(e){feedback.textContent='导出失败 · '+(e as Error).message}
  finally{office.disabled=false}
};
mountMask(download);
window.addEventListener('hashchange',switchView);
switchView();
