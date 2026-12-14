// One deterministic painting at any resolution, shared by the homepage, clock and exports.
const palettes = [
  { name:'星夜灯塔', sky:['#0b1739','#374b94','#a288bf','#ffb597'], sun:'#fff8da',
    mountains:['#947aaa','#635c99','#37457b','#1c2e55'], water:'#141f48', ink:'#101a38' },
  { name:'日落松林', sky:['#6b4460','#d76c54','#ffac61','#ffe298'], sun:'#fffad1',
    mountains:['#ea9556','#cf6351','#91404a','#4d2d40'], water:'#571f39', ink:'#241932' },
  { name:'云水青山', sky:['#124456','#388899','#98cebe','#fff1c6'], sun:'#fffbe6',
    mountains:['#87b3a2','#589890','#236575','#164450'], water:'#0e4652', ink:'#0b2938' },
];
export const sceneNames=palettes.map(p=>p.name);
export function sceneIndex(){
  try {
    const saved=localStorage.getItem('lw.landscape');
    if(saved && sceneNames[Number(saved)]) return Number(saved);
  } catch {}
  return 0;
}
export function saveScene(i:number){
  try { localStorage.setItem('lw.landscape',String(i)) } catch {}
}

export function paint(canvas:HTMLCanvasElement, index:number) {
  const {width:w,height:h}=canvas;
  const c=canvas.getContext('2d')!;
  const p=palettes[index];
  const portrait=h>w*1.5, night=index===0, forest=index===1;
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
  const sx=w*(portrait ? .63:w<h*1.55 ? .82:.746), sy=portrait ? sea-u*.39 : h*(forest ? .42:.278);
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
  disc(sx,sy,radius,p.sun);
  // Fine, wind-stretched wisps, with breaks that let the sun shine through.
  for(let i=0;i<21;i++){
    const x=w*random(),y=sea-u*(.07+random()*.29),len=u*(.04+random()*.23);
    for(let j=0;j<14;j++){
      const start=x+random()*len*.72,dy=random()*len*.05;
      shape(night?'#ffd0ed16':'#fff9cc25',start,y+dy,x+len,y,start+len*.2,y+dy-len*.009);
    }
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
    land(a,gradient(sea-u*.085,sea,[color,color+'a8']),sea);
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
    c.globalAlpha=random()*(highlight ? .86:.26)*(1-t*.7);
    c.fillStyle=highlight?p.sun:i%2?p.ink:'#ffd8c3';
    c.fillRect(x,y,u*(.002+random()*.033),u*(.0004+random()*.002));
  }
  c.globalAlpha=1;
  const shore=night ? .866:forest ? .925:.95;
  const coast=ridge([.02,-.01,-.05,-.07,-.14,-.14,-.15,-.08,-.055,-.046,-.02,.032,.048,.035,.096].map(v=>sea-u*v),.021*u);
  land(coast,p.ink,h);
  coast.forEach((y,i)=>{
    const x=i/(coast.length-1);
    if(x>.925||x<.09) tree(w*x,y+u*.01,u*(.015+random()*.12)*(forest?1.42:.75),p.ink);
  });
  if(night){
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
    c.translate(w*.739,sea+u*.05);
    c.scale(.07*u,.07*u);
    shape(p.ink,-.5,-.09,.46,-.09,.31,.014,-.38,.014);
    shape('#fff3cd',-.39,-.13,-.066,-.91,-.066,-.13);
    shape('#ffbb73',-.03,-.14,-.03,-1,.364,-.14);
    c.restore();
  }
  if(!night) for(const [dx,dy,size] of [[-.114,-.039,.014],[-.076,-.065,.009],[-.14,-.078,.008],[-.17,-.057,.006]]){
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

export function backdrop(canvas:HTMLCanvasElement){
  let current=sceneIndex();
  function draw(){
    const scale=Math.min(2,devicePixelRatio,2560/Math.max(canvas.offsetWidth,canvas.offsetHeight));
    if(!canvas.offsetWidth||!canvas.offsetHeight) return;
    canvas.width=Math.round(canvas.offsetWidth*scale);
    canvas.height=Math.round(canvas.offsetHeight*scale);
    paint(canvas,current);
  }
  new ResizeObserver(draw).observe(canvas);
  return (i:number)=>{current=i;draw()};
}
