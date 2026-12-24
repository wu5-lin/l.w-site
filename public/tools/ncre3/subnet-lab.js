// One renderer for the study dashboard and an answer's worked example.
const subnetLab = (() => {
  const dotted = value => [24,16,8,0].map(shift => (value >>> shift) & 255).join('.');
  function calculate(address,prefix) {
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return;
    const parts = address.split('.');
    if (parts.length !== 4 || parts.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part)>255)) return;
    const value = parts.reduce((n,x)=>n*256+Number(x),0);
    const size = 2**(32-prefix);
    const first = Math.floor(value/size)*size;
    const last = first+size-1;
    const hosts = prefix<31 ? size-2 : size;
    return {
      value,first,last,size,hosts, mask:dotted(2**32-size),
      network:dotted(first),end:dotted(last),
      low:dotted(first+Number(prefix<31)),high:dotted(last-Number(prefix<31)),
    };
  }
  function mount(root,address,prefix){
    root.classList.add('subnet-lab');
    root.innerHTML='<div class="bit-console">'+
      '<div class="bit-head"><label>IPv4 <input class="bit-address" aria-label="IPv4 地址，可粘贴 CIDR" autocomplete="off" spellcheck="false" maxlength="18"></label>'+
      '<button class="bit-reset">还原</button><output class="bit-prefix"></output></div>'+
      '<div class="bit-error" role="status" hidden>请输入完整的 IPv4 地址，前缀范围为 0 至 32。</div>'+
      '<div class="bit-graph" aria-label="IP 地址的二进制表示"></div>'+
      '<div class="bit-scale"><button aria-label="减少一位前缀">−</button><input aria-label="网络前缀长度" type="range" min="0" max="32"><button aria-label="增加一位前缀">＋</button></div>'+
      '<div class="bit-legend"><span></span><span></span></div></div>'+
      '<div class="bit-results" aria-live="polite" aria-atomic="true"><dl></dl><p></p></div>';
    const get = selector => root.querySelector(selector);
    const field=get('.bit-address'),range=get('input[type=range]');
    const graph=get('.bit-graph'), readout=get('dl');
    const cells=[];
    for(let group=0;group<4;group++){
      const octet=document.createElement('div');
      for(let i=0;i<8;i++){
        const bit=document.createElement('span');
        octet.append(bit);
        cells.push(bit);
      }
      graph.append(octet);
    }
    function refresh(){
      const p=Number(range.value);
      const result=calculate(field.value.trim(),p);
      const invalid=!result;
      field.setAttribute('aria-invalid',String(invalid));
      root.classList.toggle('invalid',invalid);
      get('.bit-error').hidden=!invalid;
      get('.bit-prefix').textContent='/'+p;
      range.style.setProperty('--cut',p/32*100+'%');
      get('.bit-scale button:first-child').disabled=p===0;
      get('.bit-scale button:last-child').disabled=p===32;
      get('.bit-legend span').textContent='网络位 '+p;
      get('.bit-legend span:last-child').textContent='主机位 '+(32-p);
      const digits=invalid?'·'.repeat(32):result.value.toString(2).padStart(32,'0');
      cells.forEach((bit,i)=>{
        bit.classList.toggle('host',i>=p);
        bit.textContent=digits[i];
      });
      readout.replaceChildren();
      const caption=get('.bit-results p');
      caption.textContent='';
      if(invalid)return;
      const {network,mask,end,low,high,hosts,size}=result;
      const pairs=[
        [p===32?'主机地址':'网络地址',network],
        ['子网掩码',mask],
        [p<31?'广播地址':p===31?'末地址':'广播地址',p<31?end:p===31?high:'无'],
        [p===31?'点对点地址数':p===32?'地址数':'可用主机数',hosts.toLocaleString('zh-CN')],
      ];
      for(const [name,value] of pairs){
        const item=document.createElement('div');
        item.innerHTML='<dt></dt><dd></dd>';
        item.firstChild.textContent=name;
        item.lastChild.textContent=value;
        readout.append(item);
      }
      caption.textContent=p===32?'单个主机地址，没有主机位。':
        p===31?'点对点链路可使用 '+low+' 和 '+high+'，不留广播地址。':
        '可用范围　'+low+' – '+high+'。主机位全 0 得网络地址，全 1 得广播地址。共 2^'+(32-p)+' = '+size.toLocaleString('zh-CN')+' 个地址。';
    }
    field.oninput=()=>{
      const value=field.value.trim().match(/^([\d.]+)\/(\d{1,2})$/);
      if(value&&calculate(value[1],Number(value[2]))){
        field.value=value[1];range.value=value[2];
      }
      refresh();
    };
    range.oninput=refresh;
    get('.bit-scale button:first-child').onclick=()=>{range.stepDown();refresh()};
    get('.bit-scale button:last-child').onclick=()=>{range.stepUp();refresh()};
    function reset(){field.value=address;range.value=String(prefix);refresh()}
    get('.bit-reset').onclick=reset;
    reset();
  }
  function explain(container,q){
    const match=q.q.match(/\b((?:\d{1,3}\.){3}\d{1,3})\s*\/\s*(\d{1,2})\b/);
    if(!match||!calculate(match[1],Number(match[2])))return;
    const details=document.createElement('details');
    details.className='bit-example';
    details.innerHTML='<summary></summary><div></div>';
    details.querySelector('summary').textContent='拆开看　'+match[1]+'/'+match[2]+' 的 32 位';
    details.ontoggle=()=>{
      if(details.open&&!details.lastChild.childElementCount)mount(details.lastChild,match[1],Number(match[2]));
    };
    container.append(details);
  }
  return {calculate,mount,explain};
})();
