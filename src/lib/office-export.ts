// Minimal Open XML packages. No external relationships, macros or formulas.
const ns='http://schemas.openxmlformats.org/';
const types='application/vnd.openxmlformats-officedocument.';
const rel=ns+'officeDocument/2006/relationships';
function xml(s:string){
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(s))throw Error('含文档不支持的控制字符，请清理后重试。');
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function relation(type:string,path:string){
  return '<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+path+'"/></Relationships>';
}
async function pack(path:string,entries:Record<string,[string,string]>){
  const {zipSync}=await import('fflate');
  const enc=new TextEncoder(),files:Record<string,Uint8Array>={};
  let manifest='<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';
  files['_rels/.rels']=enc.encode(relation('officeDocument',path));
  for(const [name,[type,body]] of Object.entries(entries)){
    if(type)manifest+='<Override PartName="/'+name+'" ContentType="'+types+type+'+xml"/>';
    files[name]=enc.encode(body);
  }
  files['[Content_Types].xml']=enc.encode(manifest+'</Types>');
  return new Uint8Array(zipSync(files));
}

function column(n:number){
  let label='';
  for(n++;n>0;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;
  return label;
}
export function workbook(rows:string[][]){
  const base='<workbook xmlns="'+ns+'spreadsheetml/2006/main" xmlns:r="'+rel+'"><sheets><sheet name="整理结果" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const body=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((value,k)=>{
    const ref=column(k)+(i+1);
    if(!value)return '';
    // Keep IDs, decimal precision and formula-like strings intact as explicit text.
    if(i&&/^-?(0|[1-9]\d{0,14})$/.test(value)&&value!=='-0')return '<c r="'+ref+'"><v>'+value+'</v></c>';
    const safe=xml(value).replace(/_x([0-9a-f]{4})_/gi,'_x005F_x$1_');
    return '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+safe+'</t></is></c>';
  }).join('')+'</row>').join('');
  const sheet='<worksheet xmlns="'+ns+'spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="'+rows[0].length+'" width="22" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>';
  return pack('xl/workbook.xml',{
    'xl/workbook.xml':['spreadsheetml.sheet.main',base],
    'xl/_rels/workbook.xml.rels':['',relation('worksheet','worksheets/sheet1.xml')],
    'xl/worksheets/sheet1.xml':['spreadsheetml.worksheet',sheet]
  });
}
export function wordFile(text:string){
  const body=text.split('\n').map(line=>'<w:p><w:r><w:t xml:space="preserve">'+xml(line).replace(/\t/g,'</w:t><w:tab/><w:t xml:space="preserve">')+'</w:t></w:r></w:p>').join('');
  return pack('word/document.xml',{'word/document.xml':['wordprocessingml.document.main','<w:document xmlns:w="'+ns+'wordprocessingml/2006/main"><w:body>'+body+'<w:sectPr/></w:body></w:document>']});
}
