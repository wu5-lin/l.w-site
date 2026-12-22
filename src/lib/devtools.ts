// Pure text helpers for /tools/dev/.

// Re-indent tokens instead of JSON.stringify, so long integers and decimals keep their digits.
export function formatJson(text:string,indent=2){
  JSON.parse(text);
  const tokens=text.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)!;
  if(!indent) return tokens.join('');
  let depth=0,out='';
  const line=()=>'\n'+' '.repeat(depth*indent);
  tokens.forEach((t,i)=>{
    if(t==='{'||t==='['){
      out+=t;
      depth++;
      if(tokens[i+1]!=='}'&&tokens[i+1]!==']') out+=line();
    }else if(t==='}'||t===']'){
      depth--;
      if(tokens[i-1]!=='{'&&tokens[i-1]!=='[') out+=line();
      out+=t;
    }else out+=t===','?t+line():t===':'?': ':t;
  });
  return out;
}

export function toBase64(text:string){
  return btoa(Array.from(new TextEncoder().encode(text),b=>String.fromCharCode(b)).join(''));
}

export function fromBase64(text:string){
  const bytes=Uint8Array.from(atob(text.replace(/\s+/g,'').replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}

// 10 digits or fewer are seconds, longer numbers are milliseconds.
export function toDate(text:string){
  const s=text.trim();
  const date=/^-?\d+$/.test(s)?new Date(Number(s)*(s.replace('-','').length<=10?1000:1)):new Date(s);
  if(!s||Number.isNaN(date.getTime())) throw Error('无法识别这个时间');
  return date;
}

export function password(length:number){
  const chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%^&*-_=+';
  const limit=256-256%chars.length; // reject the tail so every character is equally likely
  let out='';
  while(out.length<length){
    for(const b of crypto.getRandomValues(new Uint8Array(length))){
      if(b<limit&&out.length<length) out+=chars[b%chars.length];
    }
  }
  return out;
}
