/** WebGPU 设备单例与能力检测 */

let devicePromise: Promise<GPUDevice> | null = null;

export function isWebGpuSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.gpu;
}

export async function getGpuDevice(): Promise<GPUDevice> {
  if (!devicePromise) {
    if (!navigator.gpu) throw new Error('当前浏览器不支持 WebGPU, 请使用最新版 Chrome/Edge');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('未找到可用的 GPU 适配器');
    devicePromise = adapter.requestDevice();
  }
  return devicePromise;
}
