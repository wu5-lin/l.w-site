function spans(raw:string, count:number) {
  if (!raw.trim()) return count ? [[1,count]] : [];
  const ranges:number[][]=[];
  for(const part of raw.split(/[,，]/)){
    const m=/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if(!m) throw Error('页码格式有误，请用逗号分隔页码或范围。');
    const start=Number(m[1]), end=Number(m[2]??m[1]);
    if(Math.min(start,end)<1 || Math.max(start,end)>count) throw Error('页码应在 1 到 '+count+' 之间。');
    ranges.push([start,end]);
  }
  return ranges;
}

// Live validation counts ranges without expanding every page on each keystroke.
export function pageCount(raw:string,count:number){
  return spans(raw,count).reduce((n,[a,b])=>n+Math.abs(a-b)+1,0);
}

export function pageRange(raw:string,count:number){
  const pages:number[]=[];
  for(const [start,end] of spans(raw,count)){
    for(let n=start;;n+=start<end?1:-1){
      pages.push(n-1);
      if(n===end) break;
    }
  }
  return pages;
}

export function compact(pages:number[]){
  const parts:string[]=[];
  for(let i=0;i<pages.length;i++){
    const first=pages[i];
    const step=pages[i+1]-first;
    if(Math.abs(step)===1)while(pages[i+1]-pages[i]===step)i++;
    parts.push(String(first+1)+(pages[i]===first?'':'-'+(pages[i]+1)));
  }
  return parts.join(',');
}
