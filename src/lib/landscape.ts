// One deterministic painting at any resolution, shared by the homepage, clock and exports.
const palettes = [
  { name:'星夜灯塔', sky:['#0b1739','#374b94','#a288bf','#ffb597'], sun:'#fff8da',
    mountains:['#947aaa','#635c99','#37457b','#1c2e55'], water:'#141f48', ink:'#101a38' },
  { name:'日落松林', sky:['#6b4460','#d76c54','#ffac61','#ffe298'], sun:'#fffad1',
    mountains:['#ea9556','#cf6351','#91404a','#4d2d40'], water:'#571f39', ink:'#241932' },
  { name:'云水青山', sky:['#124456','#388899','#98cebe','#fff1c6'], sun:'#fffbe6',
    mountains:['#87b3a2','#589890','#236575','#164450'], water:'#0e4652', ink:'#0b2938' },
  { name:'极光雪夜', sky:['#080e2d','#173869','#29768c','#a2dcce'], sun:'#f8fcff',
    mountains:['#5e82a2','#385677','#1b3356','#0c213d'], water:'#092043', ink:'#07152c' },
  { name:'晨风漫游', sky:['#435792','#a69ac8','#ffb390','#ffe9b6'], sun:'#fff5c4',
    mountains:['#db91a0','#ad729a','#67568c','#323962'], water:'#252a58', ink:'#161d42' },
];
// Foreground shoreline heights above the water line, left to right, in units of `u`.
const COAST=[.02,-.01,-.05,-.07,-.14,-.14,-.15,-.08,-.055,-.046,-.02,.032,.048,.035,.096];
// Open water on a non-portrait canvas: from the horizon down to the near shore at fraction `x`.
export function water(x:number,w:number,h:number){
  const t=Math.min(1,Math.max(0,x))*(COAST.length-1),i=Math.min(COAST.length-2,Math.floor(t));
  const depth=-(COAST[i]+(COAST[i+1]-COAST[i])*(t-i))-.025;
  const top=h*.742;
  return {top,bottom:Math.min(h,top+Math.max(0,depth)*Math.min(w,h*1.95))};
}
export const sceneNames=palettes.map(p=>p.name);
// Without a manual choice the painting follows the visitor's season and time of day.
export function autoScene(month:number,hour:number){
  if(hour>=6&&hour<10) return 4;
  if(hour>=16&&hour<19) return 1; // dusk
  if(hour>=19||hour<6) return month===12||month<=2 ? 3 : 0;
  return month>=9&&month<=11 ? 1 : 2;
}
export function greeting(month:number,hour:number){
  if(hour>=23||hour<5) return '夜深了，忙完就早点休息吧。';
  const hello=hour<11?'早上好':hour<14?'中午好':hour<18?'下午好':'晚上好';
  const care=month>=3&&month<=5?'春天来了，有空出去走走。':month>=6&&month<=8?'天热，记得多喝水。':
    month>=9&&month<=11?'天转凉了，添件衣服。':'天冷，注意保暖。';
  return hello+'。'+care;
}
export function savedScene(){
  try {
    const saved=localStorage.getItem('lw.landscape');
    if(saved && sceneNames[Number(saved)]) return Number(saved);
  } catch {}
}
export function sceneIndex(){
  const now=new Date();
  return savedScene() ?? autoScene(now.getMonth()+1,now.getHours());
}
export function saveScene(i?:number){
  try {
    if(i===undefined) localStorage.removeItem('lw.landscape');
    else localStorage.setItem('lw.landscape',String(i));
  } catch {}
}

export function paint(canvas:HTMLCanvasElement, index:number, sky?:string) {
  const {width:w,height:h}=canvas;
  const c=canvas.getContext('2d')!;
  const p=palettes[index];
  const portrait=h>w*1.5, aurora=index===3, night=index===0||aurora, forest=index===1;
  const u=Math.min(w,h*1.95), sea=h*(portrait ? .79:.742);
  let seed=97236+index;
  function random(){
    seed=seed*16807%2147483647;
    return seed/2147483647;
  }
  function gradient(top:number,bottom:number,colors:string[]){
    const g=c.createLinearGradient(0,top,0,bottom);
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color));
    return g;
  }
  function disc(x:number,y:number,r:number,color:string|CanvasGradient){
    c.fillStyle=color;
    c.beginPath();
    c.arc(x,y,r,0,Math.PI*2);
    c.fill();
  }
  function glow(x:number,y:number,r:number,color:string){
    const g=c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);
    g.addColorStop(1,color.slice(0,7)+'00');
    disc(x,y,r,g);
  }
  function shape(fill:string|CanvasGradient, ...points:number[]){
    c.fillStyle=fill;
    c.beginPath();
    for(let i=0;i<points.length;i+=2) c.lineTo(points[i],points[i+1]);
    c.closePath();
    c.fill();
  }
  c.fillStyle=gradient(0,sea,p.sky);
  c.fillRect(0,0,w,h);
  const covered=sky==='rain'||sky==='snow'||sky==='fog'||sky==='cloud';
  const sx=w*(portrait ? .63 : w<h*1.55 ? .84 : .793);
  const sy=portrait ? sea-u*.39 : h*(w<h*1.55 ? .50 : forest ? .42 : .355);
  if(aurora){
    // A folded curtain of light. The color and length of each ray depend on its position.
    const rays=960;
    c.save();
    c.globalCompositeOperation='screen';
    for(let band=0;band<3;band++){
      const glow=gradient(-1,0,band===1?
        ['#7045ff00','#916cff23','#9d7dff50','#61e7ff96','#4d9fff00']:
        ['#124bfc00','#28a0ff14','#26ebcd37','#56fac4a1','#51fdc900']);
      c.fillStyle=glow;
      for(let i=0;i<rays;i++){
        const t=i/rays,curve=(t-.74)*10+band*1.75;
        const wave=.11*Math.sin(curve)+.05*Math.sin(curve*1.93)+.016*Math.sin(curve*4.1);
        const y=sea-u*(.13+band*.079+wave+Math.pow(t-.64,2)*.48);
        const hRay=u*(.14+.12*random()+.10*Math.sin(t*20+band)**2);
        c.globalAlpha=(band===2?.32:1)*(.36+.32*Math.cos(t*38+band)**2+.3*random());
        c.setTransform(1,0,hRay*(.16*Math.sin(curve)-.28),hRay,w*t,y);
        c.fillRect(0,-1,w/rays*1.38,1);
      }
    }
    c.restore();
  }
  glow(sx,sy,u*.34,night?'#a1d7ff52':'#ffdb7ab8');
  if(night){
    for(let i=0;i<460;i++){
      const x=w*random(),y=sea*random()*.78;
      const r=u*(.00035+.0014*Math.pow(random(),5));
      c.globalAlpha=(1-y/sea)*(.2+.8*random());
      disc(x,y,r,'#ffffff');
      if(i%39===0){
        glow(x,y,u*.014,'#bbdfff88');
        shape('#ffffff',x,y-r*5,x+r*.6,y,x,y+r*5,x-r*.6,y);
        shape('#ffffff',x-r*4,y,x,y+r*.5,x+r*4,y,x,y-r*.5);
      }
    }
    c.globalAlpha=1;
  }
  const radius=u*(night ? .044:.069);
  glow(sx,sy,radius*2.6,night?'#fff8df88':'#fff681cc');
  if(aurora){
    c.fillStyle=p.sun;
    c.beginPath();
    c.arc(sx,sy,radius*.71,-.66,Math.PI*.97);
    c.bezierCurveTo(sx-radius*.25,sy+radius*.15,sx+radius*.37,sy-radius*.05,sx+Math.cos(-.66)*radius*.71,sy+Math.sin(-.66)*radius*.71);
    c.fill();
  }else disc(sx,sy,radius,p.sun);
  // Fine, wind-stretched wisps, with breaks that let the sun shine through.
  for(let i=0;i<21;i++){
    const x=w*random(),y=sea-u*(.07+random()*.29),len=u*(.04+random()*.23);
    for(let j=0;j<14;j++){
      const start=x+random()*len*.72,dy=random()*len*.05;
      shape(night?'#ffd0ed16':'#fff9cc25',start,y+dy,x+len,y,start+len*.2,y+dy-len*.009);
    }
  }
  // Paint clouds before the ridges so the lake reflects the same overcast sky.
  // Keep their contours independent of the terrain's random seed.
  if(covered){
    const heavy=sky==='rain';
    c.save();
    c.globalAlpha=sky==='cloud' ? .68 : .94;
    c.fillStyle=gradient(0,sea,night?['#142747','#406284','#9db9d0']:
      heavy?['#354b68','#6484a1','#bdccda']:['#627f9d','#9db7c9','#edf5f8']);
    c.fillRect(0,0,w,sea);
    for(let layer=0;layer<4;layer++){
      const base=sea*(.31+layer*.098);
      c.beginPath();
      c.moveTo(0,0);
      for(let i=0;i<=140;i++){
        const x=i/140;
        const wave=Math.sin(9*x+layer*3)+.36*Math.sin(23*x+layer)+.15*Math.sin(50*x-layer*2);
        c.lineTo(x*w,base+wave*sea*.057);
      }
      c.lineTo(w,0);
      c.closePath();
      c.fillStyle=gradient(base-sea*.33,base+sea*.08,['#24385200',heavy?'#18284069':'#364d683e']);
      c.fill();
    }
    c.restore();
  }
  // Subdivide each ridge to give the rock faces a natural, irregular silhouette.
  function ridge(anchors:number[],roughness:number){
    let a=anchors;
    for(let k=0;k<6;k++){
      const b=[a[0]];
      for(let i=1;i<a.length;i++) b.push((a[i]+a[i-1])/2+roughness*(random()-.5),a[i]);
      roughness*=.58;
      a=b;
    }
    return a;
  }
  function land(a:number[],fill:string|CanvasGradient,bottom:number){
    c.beginPath();
    c.moveTo(0,bottom);
    a.forEach((v,i)=>c.lineTo(i*w/(a.length-1),v));
    c.lineTo(w,bottom);
    c.fillStyle=fill;
    c.fill();
  }
  function tree(x:number,y:number,s:number,color:string){
    c.fillStyle=color;
    c.fillRect(x-s*.018,y-s,s*.036,s*1.02);
    for(let i=1;i<9;i++){
      const r=s*(.035+i*.016)*(.8+.4*random()),base=y-s*(1.05-i*.107);
      shape(color,x,base-s*.22,x-r,base+r*.36,x,base,x+r,base+r*.4);
    }
  }
  const slopes=[
    [18,16,21,15,25,16,19,11,17,10,12,21,19],
    [13,19,13,10,16,10,8,14,10,7,10,17,14],
    [9,8,11,13,8,6,9,5,4,6,3,9,13],
    [8,5,4,7,6,3,2,1,-2,-4,1,4,6]
  ];
  slopes.forEach((values,i)=>{
    const color=p.mountains[i];
    const a=ridge(values.map(v=>sea-u*(v*(forest ? .009:.007)+random()*.026)),u*.038);
    if(aurora&&i<2){
      land(a.map(y=>y-u*.027),gradient(sea-u*.21,sea,[i?'#91aed1':'#b9d3e8',color]),sea);
      const faces=a.map((y,k)=>y+u*(.02*Math.sin(k*.078)+.012*Math.sin(k*.21)-.007));
      land(faces,gradient(sea-u*.15,sea,[color,'#183852']),sea);
    }else land(a,gradient(sea-u*.085,sea,[color,color+'a8']),sea);
    if(i>=2) a.forEach((y,j)=>{
      if(y<sea) tree(w*j/(a.length-1),y+u*.003,u*(.002+random()*.01),color);
    });
  });
  // Mirror a broken strip of the skyline in the water.
  c.fillStyle=gradient(sea,h,[p.sky[3],p.mountains[2],p.water]);
  c.fillRect(0,sea,w,h-sea);
  const strip=Math.max(1,Math.round(u/900));
  c.globalAlpha=.5;
  for(let y=0;y<h-sea;y+=strip){
    c.drawImage(canvas,0,sea-y*.64-strip,w,strip,(random()-.5)*u*.024,sea+y,w,strip);
  }
  for(let i=0;i<1750;i++){
    const t=random(),y=sea+(h-sea)*t;
    const highlight=i%3===0;
    const x=highlight?sx+(random()+random()-1)*u*(.045+t*.14):w*random();
    c.globalAlpha=random()*(highlight ? (covered ? .14 : .86):.26)*(1-t*.7);
    c.fillStyle=highlight?p.sun:i%2?p.ink:'#ffd8c3';
    c.fillRect(x,y,u*(.002+random()*.033),u*(.0004+random()*.002));
  }
  c.globalAlpha=1;
  const shore=.866;
  if(aurora){
    for(let i=0;i<320;i++){
      const depth=random(),x=w*.846+u*(random()+random()-1)*(.019+.094*depth);
      c.fillStyle=i%4?'#ffbc6055':'#ffec9e88';
      c.fillRect(x,sea+depth*u*.064,u*(.002+.023*random()),u*.0015);
    }
  }
  const coast=ridge(COAST.map(v=>sea-u*v),.021*u);
  land(coast,p.ink,h);
  coast.forEach((y,i)=>{
    const x=i/(coast.length-1);
    if(x>.925||x<.09) tree(w*x,y+u*.01,u*(.015+random()*.12)*(forest?1.42:.75),p.ink);
  });
  if(aurora){
    const x=w*.845,y=coast[Math.round(.845*(coast.length-1))]+u*.008;
    c.save();
    c.translate(x,y);
    c.scale(u*.112,u*.112);
    for(const [dx,dy,size] of [[.47,.08,.98],[.7,.2,1.4],[-.68,.09,.7],[-.86,.1,.53],[-.52,.08,.78]]){
      tree(dx,dy,size,p.ink);
    }
    shape('#132037',-.46,0,-.46,-.427,-.17,-.743,.5,-.32,.5,0);
    shape('#552f32',.053,0,.053,-.35,.5,-.33,.5,-.03);
    c.fillStyle='#132037';
    c.fillRect(.24,-.81,.076,.32);
    shape('#3c577b',-.187,-.762,.29,-.74,.58,-.345,.062,-.34);
    shape('#bbd8e3',-.50,-.368,-.19,-.78,.31,-.77,.58,-.37,.049,-.395,-.19,-.704);
    shape('#07172f',-.242,-.726,-.19,-.78,.105,-.364,.045,-.35,-.19,-.668,-.49,-.315,-.54,-.31);
    for(const [x,y] of [[-.34,-.32],[-.168,-.32],[.122,-.26],[.296,-.26]]){
      glow(x+.06,y+.084,.34,'#ff882788');
      c.fillStyle='#ffdd87';
      c.fillRect(x,y,.114,.157);
      c.fillStyle='#61302a';
      c.fillRect(x+.051,y,.012,.16);
      c.fillRect(x,y+.07,.115,.013);
    }
    glow(-.21,-.46,.21,'#ff9b4388');
    disc(-.21,-.46,.05,'#ffdd87');
    shape('#bcd5e5',-.68,.055,-.22,.003,.53,-.056,.79,-.09,.52,-.01,.29,.02,-.03,.028);
    c.restore();
  }else if(night){
    const x=w*shore,y=coast[Math.round(shore*(coast.length-1))]+u*.009;
    c.save();
    c.translate(x,y);
    c.scale(u*.12,u*.12);
    shape('#141932',-.137,0,-.072,-.79,.072,-.79,.137,0);
    shape('#f9cab1',-.111,-.08,-.061,-.78,.008,-.78,-.032,-.08);
    shape('#b44842',-.09,-.38,-.081,-.53,-.007,-.51,-.016,-.36);
    c.fillStyle='#161731';
    c.fillRect(-.104,-.957,.208,.19);
    c.fillRect(-.135,-.814,.27,.05);
    shape('#1b1832',-.133,-.945,0,-1.071,.133,-.945);
    c.fillRect(-.009,-1.14,.018,.14);
    c.fillStyle='#ffe593';
    c.fillRect(-.083,-.936,.115,.112);
    c.fillRect(-.012,-.62,.021,.055);
    const beam=c.createLinearGradient(0,0,-2.7,0);
    beam.addColorStop(0,'#ffe790a8');
    beam.addColorStop(1,'#ffe79000');
    shape(beam,-.04,-.85,-2.7,-.67,-2.7,-1.32,-.04,-.92);
    glow(-.062,-.89,.37,'#ffb13abb');
    disc(-.06,-.89,.046,'#fffacd');
    c.restore();
  }else if(forest){
    const x=w*.846,y=coast[Math.round(.846*(coast.length-1))];
    for(let i=0;i<9;i++) tree(x+i*u*.009,y+u*.024,u*(.08+random()*.14),p.ink);
  }else{
    c.save();
    c.translate(w*(w>h*1.9 ? .673 : .739),sea+u*.033);
    c.scale(.07*u,.07*u);
    shape(p.ink,-.5,-.09,.46,-.09,.31,.014,-.38,.014);
    shape('#fff3cd',-.39,-.13,-.066,-.91,-.066,-.13);
    shape('#ffbb73',-.03,-.14,-.03,-1,.364,-.14);
    c.restore();
  }
  // Tapered fabric panels follow the envelope, then converge above the basket.
  if(index===4&&!covered){
    const balloon=(x:number,y:number,r:number,colors:string[])=>{
      c.save();
      c.translate(x,y);
      c.scale(r,r);
      c.lineWidth=.018;
      c.strokeStyle='#62354d';
      for(const sign of [-1,1]){
        c.beginPath();c.moveTo(sign*.23,1.17);c.lineTo(sign*.12,1.53);c.stroke();
      }
      shape('#432443',-.154,1.47,.154,1.47,.12,1.68,-.12,1.68);
      c.fillStyle='#f09a5e';c.fillRect(.025,1.49,.095,.13);
      for(let i=0;i<9;i++){
        const a=Math.cos(Math.PI*i/9),b=Math.cos(Math.PI*(i+1)/9);
        c.beginPath();c.moveTo(0,-1);
        c.bezierCurveTo(1.25*a,-1,1.29*a,.31,.23*a,1.18);
        c.lineTo(.23*b,1.18);
        c.bezierCurveTo(1.29*b,.31,1.25*b,-1,0,-1);
        c.fillStyle=colors[i%colors.length];c.fill();
        c.strokeStyle='#7c334332';c.lineWidth=.012;c.stroke();
      }
      const shade=c.createLinearGradient(-1,0,1,0);
      shade.addColorStop(0,'#28183ca6');shade.addColorStop(.6,'#7b315010');shade.addColorStop(1,'#fff7b466');
      c.beginPath();c.moveTo(0,-1);c.bezierCurveTo(1.25,-1,1.29,.31,.23,1.18);
      c.lineTo(-.23,1.18);c.bezierCurveTo(-1.29,.31,-1.25,-1,0,-1);c.fillStyle=shade;c.fill();
      c.fillStyle='#6c354b';c.fillRect(-.23,1.13,.46,.07);
      c.restore();
    };
    const narrow=w<h*1.55;
    balloon(w*(narrow ? .79 : .65),h*(portrait ? .46 : narrow ? .245 : .30),u*.055,['#d74342','#ffbf5f','#fff1c5','#e85640']);
    if(!narrow)balloon(w*.905,h*.46,u*.024,['#3c4488','#ffe4ad','#db6560']);
  }
  if(!night&&!covered&&index!==4) for(const [dx,dy,size] of [[-.114,-.039,.014],[-.076,-.065,.009],[-.14,-.078,.008],[-.17,-.057,.006]]){
    const x=sx+u*dx,y=sy+u*dy,s=u*size;
    shape(p.ink,x-s,y-s*.38,x-s*.37,y-s*.38,x,y,x+s*.56,y-s*.47,x+s,y-s*.39,x,y+s*.24);
  }
  // Small repeating grain softens gradient banding without a pixel pass over the full export.
  const tile=document.createElement('canvas');
  tile.width=tile.height=160;
  const ctx=tile.getContext('2d')!,noise=ctx.createImageData(160,160);
  for(let i=0;i<noise.data.length;i+=4){
    noise.data[i]=noise.data[i+1]=noise.data[i+2]=random()>.5?255:0;
    noise.data[i+3]=random()*14;
  }
  ctx.putImageData(noise,0,0);
  c.fillStyle=c.createPattern(tile,'repeat')!;
  c.fillRect(0,0,w,h);
}

export function backdrop(canvas:HTMLCanvasElement, sky?:()=>string|undefined){
  let current=sceneIndex();
  let drawn='';
  function draw(){
    const scale=Math.min(2,devicePixelRatio,2560/Math.max(canvas.offsetWidth,canvas.offsetHeight));
    if(!canvas.offsetWidth||!canvas.offsetHeight) return;
    const width=Math.round(canvas.offsetWidth*scale),height=Math.round(canvas.offsetHeight*scale);
    const conditions=sky?.();
    const key=[width,height,current,conditions].join('/');
    if(key===drawn)return;
    canvas.width=width;
    canvas.height=height;
    paint(canvas,current,conditions);
    drawn=key;
  }
  const observer = new ResizeObserver(draw);
  observer.observe(canvas);
  // Keep the observer alive: a short-lived one is collected and stops redrawing.
  (canvas as HTMLCanvasElement & {lwObserver?: ResizeObserver}).lwObserver = observer;
  requestAnimationFrame(draw);

  return (i:number)=>{current=i;draw()}
}
