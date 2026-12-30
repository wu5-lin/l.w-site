import {zipSync} from 'fflate';
export type Part={name:string,blob:Blob};
export async function archive(files:Part[]){
  const parts:Record<string,Uint8Array>={};
  for(const {name,blob} of files)parts[name]=new Uint8Array(await blob.arrayBuffer());
  const bytes=zipSync(parts,{level:0});
  return new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'application/zip'});
}
