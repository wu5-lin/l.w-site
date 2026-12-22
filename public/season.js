// Seasonal overlay: spring petals, summer fireflies, autumn leaves, winter snow.
// Preview any season with ?season=spring|summer|autumn|winter.
(()=>{
  const names=['spring','summer','autumn','winter'];
  const asked=new URLSearchParams(location.search).get('season');
  const month=new Date().getMonth()+1; // the visitor's own season
  const season=names.includes(asked)?asked:names[Math.floor((month+9)%12/3)];
  const colors={spring:['#f7a8c0','#ffc4d4','#ee8fae'],summer:['#e9b949','#b8cc3a'],
    autumn:['#e8862e','#c9512c','#d9a62e'],winter:['#8db8e8','#b4d2f4','#d8e8fb']}[season];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const canvas=document.createElement('canvas');
  canvas.id='lw-season';
  canvas.dataset.season=season;
  canvas.setAttribute('aria-hidden','true');
  Object.assign(canvas.style,{position:'fixed',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'25'});
  const c=canvas.getContext('2d');
  let flakes=[],W=0,H=0,frame=0,last=0,off=false;
  try{off=localStorage.getItem('lw.season')==='off'}catch{}

  const random=(a,b)=>a+Math.random()*(b-a);
  function make(){
    return {x:random(0,W),y:random(0,H),r:season==='winter'?random(1.5,4):season==='summer'?random(1.5,2.8):random(5,9),
      v:season==='summer'?random(-14,-5):season==='winter'?random(20,48):random(26,55),
      sway:random(8,30),phase:random(0,6.28),spin:random(-1.4,1.4),color:colors[Math.floor(random(0,colors.length))]};
  }
  function size(){
    const ratio=Math.min(devicePixelRatio||1,2);
    W=innerWidth;H=innerHeight;
    canvas.width=W*ratio;canvas.height=H*ratio;
    c.setTransform(ratio,0,0,ratio,0,0);
    const count=Math.min(season==='winter'?60:28,Math.round(W/(season==='winter'?20:45)));
    flakes=Array.from({length:count},make);
  }
  function draw(f,t){
    c.save();
    c.translate(f.x+Math.sin(t*.8+f.phase)*f.sway,f.y);
    c.fillStyle=f.color;
    c.beginPath();
    if(season==='winter'){
      c.globalAlpha=.85;
      c.arc(0,0,f.r,0,6.29);
    }else if(season==='summer'){
      const glow=.35+.65*Math.abs(Math.sin(t*1.3+f.phase));
      c.globalAlpha=glow*.25;
      c.arc(0,0,f.r*3.5,0,6.29);
      c.fill();
      c.beginPath();
      c.globalAlpha=glow;
      c.arc(0,0,f.r,0,6.29);
    }else{
      c.globalAlpha=.8;
      c.rotate(t*f.spin+f.phase);
      c.scale(1,.35+.65*Math.abs(Math.cos(t*f.spin+f.phase))); // tumbling
      const r=f.r;
      c.moveTo(0,-r);
      c.quadraticCurveTo(r,-r*.3,0,r);
      c.quadraticCurveTo(-r,-r*.3,0,-r);
      if(season==='spring') c.quadraticCurveTo(0,-r*.5,0,-r);
    }
    c.fill();
    c.restore();
  }
  function tick(now){
    frame=requestAnimationFrame(tick);
    if(now-last<32) return; // about 30 fps is enough for drifting particles
    const step=Math.min(now-last,100)/1000;
    last=now;
    c.clearRect(0,0,W,H);
    for(const f of flakes){
      f.y+=f.v*step;
      if(f.y>H+12){f.y=-12;f.x=random(0,W)}
      if(f.y<-12){f.y=H+12;f.x=random(0,W)}
      draw(f,now/1000);
    }
  }
  function sync(){
    cancelAnimationFrame(frame);
    const run=!off&&!reduced.matches;
    canvas.style.display=run?'':'none';
    if(run){size();frame=requestAnimationFrame(tick)}
  }

  document.body.append(canvas);
  const button=document.querySelector('#season-toggle');
  if(button){
    const label=()=>{
      button.textContent=(off?'开启':'关闭')+{spring:'落花',summer:'萤火',autumn:'落叶',winter:'飘雪'}[season];
      button.hidden=reduced.matches;
    };
    button.onclick=()=>{
      off=!off;
      try{localStorage.setItem('lw.season',off?'off':'on')}catch{}
      label();sync();
    };
    label();
  }
  let timer=0;
  addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(sync,200)});
  reduced.addEventListener('change',sync);
  sync();
})();
