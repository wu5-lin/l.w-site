// One OpenCV runtime per workspace. Serialize commands so an image replacement
// cannot release the current grayscale Mat midway through a measurement.
importScripts('/tools/particle/sem-core.js?v=1', '/vendor/opencv/4.11.0-release.1/opencv.js');
let queue = Promise.resolve();
let engine;
self.onmessage = ({data:{id, action, args}}) => {
  queue = queue.then(async () => {
    try {
      engine ??= createSemEngine(await self.cv);
      const result = await engine[action](...args);
      self.postMessage({id, result}, result?.overlay ? [result.overlay.data.buffer] : []);
    } catch (error) {
      self.postMessage({id, error: String(error?.message || error)});
    }
  });
};
