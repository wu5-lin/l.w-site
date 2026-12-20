function splitRow(raw:string){
  const line=raw.trim().replace(/^\|/,'').replace(/(?<!\\)\|$/,'');
  const fields:string[]=[];
  let part='';
  for(let i=0;i<line.length;i++){
    if(line[i]==='\\'&&line[i+1]==='|'){part+='|';i++}
    else if(line[i]==='|'){fields.push(part.trim());part=''}
    else part+=line[i];
  }
  fields.push(part.trim());
  return fields;
}

export function parseTable(raw:string){
  const lines=raw.replace(/\r\n?/g,'\n').split('\n');
  const separator=(s:string,i:number)=>i>0&&s.includes('|')&&splitRow(s).length>1&&splitRow(s).every(c=>/^:?-{2,}:?$/.test(c));
  const start=lines.findIndex(separator);
  const rows:string[][]=[];
  if(start<0&&raw.includes('\t')){
    for(const line of raw.replace(/\r\n?/g,'\n').replace(/\n+$/,'').split('\n'))rows.push(line.split('\t'));
  }else{
    if(start<1)throw Error('请粘贴含表头和分隔行的 Markdown 表格，或从电子表格直接复制。');
    if(lines.slice(start+1).some((s,i)=>separator(s,i+1)))throw Error('检测到多张表，请分开处理。');
    const header=splitRow(lines[start-1]);
    if(header.length!==splitRow(lines[start]).length)throw Error('表头和分隔行的列数不一致。');
    rows.push(header);
    for(const line of lines.slice(start+1)){
      if(!line.includes('|'))break;
      const row=splitRow(line);
      rows.push(row);
    }
  }
  if(rows.length<2||rows[0].length<2)throw Error('需要表头和至少一行数据，至少两列。');
  const width=rows[0].length;
  if(width>128||rows.length>10001)throw Error('每份最多 128 列、10,000 行数据，请分批处理。');
  const seen=new Set<string>(), duplicates=new Set<number>();
  let blank=0,unsafe=false;
  rows.forEach((cells,i)=>{
    if(cells.length!==width)throw Error('第 '+(i+1)+' 行有 '+cells.length+' 列，表头有 '+width+' 列。请核对分隔符。');
    for(const cell of cells){
      if(cell.length>32767)throw Error('第 '+(i+1)+' 行含超长单元格，请拆分后再导出。');
      if(!cell.trim())blank++;
      if(/^[=+@＝＋＠－]/.test(cell.trimStart())||(/^-/u.test(cell.trimStart())&&!/^-\d+(\.\d+)?$/.test(cell.trim()))||cell.includes('\t'))unsafe=true;
    }
    if(!i)return;
    const id=JSON.stringify(cells);
    if(seen.has(id))duplicates.add(i);
    seen.add(id);
  });
  return {rows,duplicates,blank,unsafe};
}

export function redact(raw:string,custom=''){
  const hits=new Map<string,number>();
  const replace=(kind:string)=>{
    hits.set(kind,(hits.get(kind)||0)+1);
    return '【'+kind+'】';
  };
  let text=raw;
  const names=[...new Set(custom.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean))].sort((a,b)=>b.length-a.length);
  if(names.length>50||custom.length>800)throw Error('自定义词最多 50 个、合计 800 字。');
  const rules:[string,RegExp][]=[
    ['邮箱',/[a-z0-9.!#$%&'*+/=?^_{}~-]{1,64}@[a-z0-9.-]+\.[a-z]{2,63}\b/gi],
    ['身份证号',/(?<!\d)\d{17}[\dXx](?!\d)/g],
    ['手机号',/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g],
    ['文件路径',/(?:\b[a-z]:[\\/]|\/(?:home|Users)\/)[^\r\n\t，。；：、<>"|?*]+/gi]
  ];
  for(const [label,re] of rules)text=text.replace(re,()=>replace(label));
  if(names.length){
    const literal=names.map(s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')).join('|');
    text=text.replace(new RegExp(literal,'gu'),()=>replace('自定义'));
  }
  return {text,hits};
}

export function plainText(raw:string){
  let code=false;
  return raw.split(/\r?\n/).map(line=>{
    if(/^\s*(\x60{3}|~~~)/.test(line)){code=!code;return ''}
    if(code)return line;
    return line.replace(/^\s{0,3}(?:#{1,6}|>)\s+/,'')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g,'$1 ($2)')
      .replace(/(\*\*|__|~~|\x60)(.+?)\1/g,'$2').trimEnd();
  }).join('\n').replace(/\n{3,}/g,'\n\n').trim();
}

// Bound the LCS matrix for long inputs.
export function compareLines(left:string,right:string){
  const lines=(s:string)=>s?s.split(/\r?\n/):[];
  const a=lines(left),b=lines(right);
  if(a.length>800||b.length>800)throw Error('逐行对比每侧最多支持 800 行，请分段粘贴。');
  const score=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--){
    score[i][j]=a[i]===b[j]?1+score[i+1][j+1]:Math.max(score[i+1][j],score[i][j+1]);
  }
  const result:{kind:string,line:string}[]=[];
  for(let i=0,j=0;i<a.length||j<b.length;){
    if(i<a.length&&j<b.length&&a[i]===b[j]){result.push({kind:'=',line:a[i++]});j++}
    else if(j===b.length||(i<a.length&&score[i+1][j]>=score[i][j+1]))result.push({kind:'-',line:a[i++]});
    else result.push({kind:'+',line:b[j++]});
  }
  return result;
}
