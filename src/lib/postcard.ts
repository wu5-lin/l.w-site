import {paint} from './landscape';

type Quote = {original:string; translation:string; author:string; source:string};

// Break Latin text at spaces and CJK text between characters, keeping punctuation attached.
function lines(c:CanvasRenderingContext2D,text:string,width:number){
  const result:string[]=[];
  let line='';
  for(const token of text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|\s+|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\s]+/gu)||[]){
    if(line && c.measureText(line+token).width>width && !/^[，。？！；、”》]/.test(token)){
      result.push(line.trim());
      line='';
    }
    if(c.measureText(token).width>width){
      for(const char of token){
        if(c.measureText(line+char).width>width){
          result.push(line);
          line='';
        }
        line+=char;
      }
    }else if(line || token.trim()) line+=token;
  }
  if(line) result.push(line.trim());
  return result;
}

export function postcard(canvas:HTMLCanvasElement,scene:number,portrait:boolean,quote?:Quote){
  const w=canvas.width=portrait?1440:2560;
  const h=canvas.height=portrait?3120:1440;
  paint(canvas,scene);
  if(!quote) return;
  const c=canvas.getContext('2d')!;
  const shade=portrait?c.createLinearGradient(0,0,0,h):c.createLinearGradient(0,0,w,0);
  shade.addColorStop(0,'#08152b99');
  shade.addColorStop(.44,'#08152b66');
  shade.addColorStop(portrait ? .63:.71,'#08152b00');
  c.fillStyle=shade;
  c.fillRect(0,0,w,h);
  c.textAlign=portrait?'center':'left';
  c.textBaseline='middle';
  const x=w*(portrait ? .5:.085),width=w*(portrait ? .8:.49);
  const sans='"Microsoft YaHei", "PingFang SC", sans-serif';
  const credit=[quote.author,quote.source].filter(Boolean).join(' · ');
  const parts=[
    {text:quote.original,font:/[\p{Script=Han}\p{Script=Hiragana}]/u.test(quote.original)?'1em "Songti SC", SimSun, serif':'italic 1em Georgia, serif',ratio:1,gap:.32},
    {text:quote.translation,font:'1em '+sans,ratio:.62,gap:.62},
    {text:credit?'— '+credit:'',font:'1em '+sans,ratio:.46,gap:0}
  ].filter(part=>part.text);
  for(let size=portrait?82:86;size>0;size-=2){
    const blocks=parts.map(part=>{
      const font=c.font=part.font.replace('1em',size*part.ratio+'px');
      const rows=lines(c,part.text,width);
      return {...part,font,rows,advance:size*part.ratio*1.42,
        fits:rows.every(row=>c.measureText(row).width<=width*1.04)};
    });
    const height=blocks.reduce((sum,b)=>sum+b.rows.length*b.advance+b.gap*size,0);
    if(height>h*(portrait ? .294:.56)||blocks.some(b=>!b.fits)) continue;
    let y=h*(portrait ? .397:.44)-height/2;
    c.shadowColor='#08152b88';
    c.shadowBlur=12;
    for(const block of blocks){
      c.font=block.font;
      c.fillStyle=block===blocks[0]?'#fffdf5':'#f7f5ed';
      for(const row of block.rows){
        c.fillText(row,x,y+block.advance/2);
        y+=block.advance;
      }
      y+=block.gap*size;
    }
    break;
  }
}
