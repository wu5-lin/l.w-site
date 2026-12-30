// Consume the exact display-canvas snapshot, without running any PDF operators.
self.onmessage=async({data}:MessageEvent<ImageBitmap>)=>{
  try{
    const surface=new OffscreenCanvas(data.width,data.height);
    surface.getContext('bitmaprenderer')!.transferFromImageBitmap(data);
    self.postMessage(await surface.convertToBlob({type:'image/png'}));
  }catch{
    self.postMessage(null);
  }finally{data.close()}
};
