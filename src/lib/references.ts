// Only offline input plugins are registered. No resolving identifiers online.
import {Cite} from '@citation-js/core';
import '@citation-js/plugin-bibtex';
import '@citation-js/plugin-ris';
import '@citation-js/plugin-csl';

export function bibliography(raw:string,style:string){
  const input=raw.trim();
  const ris=/^TY  - /m.test(input);
  const count=ris?input.match(/^TY  - /gm)?.length:input.match(/^\s*@(?!comment\b|string\b|preamble\b)\w+\s*[{(]/gim)?.length;
  if(!count)throw Error('请粘贴 BibTeX 或 RIS 条目，也可导入 .bib 或 .ris 文件。');
  if(count>100||input.length>150000)throw Error('每次最多 100 条、15 万字符，请分批处理。');
  if(ris&&input.match(/^ER  -/gm)?.length!==count)throw Error('RIS 条目缺少结束标记 ER  -，请检查文件。');
  const cite=new Cite(input);
  if(cite.data.length!==count)throw Error('识别到的条目数不一致，请检查格式与重复编号。');
  const missing=cite.data.filter((item:{title?:string,issued?:unknown,author?:unknown[]})=>!item.title||!item.author?.length||!item.issued).length;
  const text=cite.format('bibliography',{format:'text',template:style,lang:'en-US'}).trim();
  if(!text)throw Error('没有可导出的条目。');
  return {text,info:count+' 条'+(missing?' · '+missing+' 条缺少作者、题名或日期':'')};
}
