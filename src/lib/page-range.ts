export function pageRange(raw:string, count:number) {
  if (!raw.trim()) return Array.from({length:count},(_,i)=>i);
  const pages:number[]=[];
  for(const part of raw.split(/[,，]/)){
    const m=/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if(!m) throw Error('页码格式有误，请用逗号分隔页码或范围。');
    const start=Number(m[1]), end=Number(m[2]??m[1]);
    if(Math.min(start,end)<1 || Math.max(start,end)>count) throw Error('页码应在 1 到 '+count+' 之间。');
    for(let n=start;;n+=start<end?1:-1){
      pages.push(n-1);
      if(n===end) break;
    }
  }
  return pages;
}
