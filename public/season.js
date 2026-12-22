// A single canvas for seasonal and live weather effects. ?season=... previews a season.
(()=>{
  const names=['spring','summer','autumn','winter'];
  const asked=new URLSearchParams(location.search).get('season');
  const localSeason=()=>names.includes(asked)?asked:names[Math.floor((new Date().getMonth()+10)%12/3)];
  const colors={
    spring:['#f7a8c0','#ffc4d4','#ee8fae'],summer:['#e9b949','#b8cc3a'],
    autumn:['#e8862e','#c9512c','#d9a62e'],winter:['#8db8e8','#b4d2f4','#d8e8fb'],
    snow:['#a7c7ea','#d0e4ff','#f2faff'],rain:['#659ac9','#94bde4','#aaccf5'],
  };
  const labels={spring:'落花',summer:'萤火',autumn:'落叶',winter:'飘雪',snow:'飘雪',rain:'雨丝'};
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const canvas=document.createElement('canvas');
  canvas.id='lw-season';
  canvas.setAttribute('aria-hidden','true');
  Object.assign(canvas.style,{position:'fixed',inset:'0',width:'100%',height:'100%',pointerEvents:'none',zIndex:'25'});
  const c=canvas.getContext('2d');
  if(!c)return;
  const button=document.querySelector('#season-toggle');
  let flakes=[],W=0,H=0,frame=0,last=0,off=false;
  let weather,mode,level,snow,expiry;
  function restore(){
    try{off=localStorage.getItem('lw.season')==='off'}catch{}
    try{weather=JSON.parse(sessionStorage.getItem('lw.outside.v1')||'null')}catch{}
    sync();
  }
  const random=(a,b)=>a+Math.random()*(b-a);
  function make(){
    const rain=mode==='rain',summer=mode==='summer';
    const depth=random(.55,1);
    return {x:random(0,W),y:random(0,H),r:rain?depth*(10+3*level):snow?random(1.5,4):summer?random(1.5,2.8):random(5,9),
      v:rain?depth*(360+75*level):summer?random(-14,-5):snow?random(20,48):random(26,55),
      sway:random(8,30),phase:random(0,6.28),spin:random(-1.4,1.4),color:colors[mode][Math.floor(random(0,colors[mode].length))]};
  }
  function size(){
    const ratio=Math.min(devicePixelRatio||1,2);
    W=innerWidth;H=innerHeight;
    canvas.width=W*ratio;canvas.height=H*ratio;
    c.setTransform(ratio,0,0,ratio,0,0);
    const count=mode==='rain'?Math.min(175,Math.round(W*(.048+level*.032))):
      snow?Math.min(110,Math.round(W*(.03+level*.02))):Math.min(28,Math.round(W/45));
    flakes=Array.from({length:count},make);
  }
  function draw(f,t){
    c.save();
    if(mode==='rain'){
      // Each streak's tilt follows its velocity so it travels along the same diagonal.
      c.strokeStyle=f.color;
      c.globalAlpha=.24+level*.055;
      c.lineWidth=f.r/15;
      c.beginPath();
      c.moveTo(f.x,f.y);
      c.lineTo(f.x+f.r*.16,f.y-f.r);
      c.stroke();
      c.restore();
      return;
    }
    c.translate(f.x+Math.sin(t*.8+f.phase)*f.sway,f.y);
    c.fillStyle=f.color;
    c.beginPath();
    if(snow){
      c.globalAlpha=.85;
      c.arc(0,0,f.r,0,6.29);
    }else if(mode==='summer'){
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
      c.scale(1,.35+.65*Math.abs(Math.cos(t*f.spin+f.phase)));
      const r=f.r;
      c.moveTo(0,-r);
      c.quadraticCurveTo(r,-r*.3,0,r);
      c.quadraticCurveTo(-r,-r*.3,0,-r);
      if(mode==='spring') c.quadraticCurveTo(0,-r*.5,0,-r);
    }
    c.fill();
    c.restore();
  }
  function tick(now){
    frame=requestAnimationFrame(tick);
    if(now-last<32)return;
    const step=Math.min(now-last,100)/1000;
    last=now;
    c.clearRect(0,0,W,H);
    for(const f of flakes){
      f.y+=f.v*step;
      if(mode==='rain'){
        f.x-=.16*f.v*step;
        if(f.x<-5)f.x=W+5;
      }
      if(f.y>H+20){f.y=-12;f.x=random(0,W)}
      if(f.y<-12){f.y=H+12;f.x=random(0,W)}
      draw(f,now/1000);
    }
  }
  function sync(){
    cancelAnimationFrame(frame);
    clearTimeout(expiry);
    const remaining=weather?.expires-Date.now();
    if(remaining>0&&remaining<=1800000){
      expiry=setTimeout(sync,remaining+10);
    }else if(weather){
      weather=null;
      try{sessionStorage.removeItem('lw.outside.v1')}catch{}
    }
    const season=localSeason();
    mode=weather?(['snow','rain'].includes(weather.sky)?weather.sky:'dry'):season;
    level=[1,2,3].includes(weather?.level)?weather.level:1;
    snow=mode==='winter'||mode==='snow';
    canvas.dataset.season=season;
    canvas.dataset.effect=mode;
    if(button){
      button.textContent=(off?'开启':'关闭')+(labels[mode]||'动画');
      button.hidden=reduced.matches||mode==='dry';
    }
    const run=!off&&!reduced.matches&&!document.hidden&&mode!=='dry';
    canvas.style.display=run?'':'none';
    if(run){size();frame=requestAnimationFrame(tick)}
  }
  document.body.append(canvas);
  if(button)button.onclick=()=>{
    off=!off;
    try{localStorage.setItem('lw.season',off?'off':'on')}catch{}
    sync();
  };
  let timer=0;
  addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(sync,200)});
  addEventListener('lw:weather',e=>{weather=e.detail;sync()});
  addEventListener('pageshow',e=>{if(e.persisted)restore()});
  addEventListener('storage',e=>{
    if(!e.key||e.key==='lw.season'){off=e.newValue==='off';sync()}
  });
  document.addEventListener('visibilitychange',sync);
  reduced.addEventListener('change',sync);
  restore();
})();
