/**
 * 共享表盘画布: 封装 LumeRenderer 的初始化、渲染循环、拖拽旋转与读数 HUD。
 * 暗处预览页与质检页共用同一组件, 因此两页看到的亮度/画面完全同源。
 */
import { el } from './dom';
import { LumeRenderer, type SceneParams } from '../gpu/LumeRenderer';
import type { RenderContext } from '../gpu/LumeRenderer';
import type { Dial } from '../core/types';
import { isWebGpuSupported } from '../gpu/device';
import { formatLuminance, formatMinutes, nominalLuminance } from '../core/physics';

export interface DialCanvasHandle {
  root: HTMLElement;
  setParams: (p: Partial<SceneParams>) => void;
  setDial: (d: Dial) => void;
  setContext: (c: RenderContext) => void;
  setQcFailures: (ids: string[]) => void;
  destroy: () => void;
  getParams: () => SceneParams;
}

export function createDialCanvas(opts: {
  dial: Dial;
  context: RenderContext;
  initial?: Partial<SceneParams>;
  showReadout?: boolean;
  autoSpin?: boolean;
}): DialCanvasHandle {
  const canvas = el('canvas', { class: 'webgpu' }) as HTMLCanvasElement;
  const fpsPill = el('span', { class: 'pill' }, 'FPS: ', el('b', { id: 'fps-v' }, '–'));
  const hud = el('div', { class: 'stage-hud' }, fpsPill);

  const params: SceneParams = {
    timeMin: 0,
    adaptMin: 0,
    dialRotation: 0,
    handAngleMin: Math.PI / 3, // 10:10
    bloom: 0.9,
    qcHighlight: 0,
    ambient: 0.06,
    ...opts.initial,
  };

  const readout = el('div', { class: 'readout', hidden: !opts.showReadout });
  const stage = el('div', { class: 'stage' }, hud, canvas, readout);

  let renderer: LumeRenderer | null = null;
  let raf = 0;
  let destroyed = false;
  let spinning = !!opts.autoSpin;
  let lastTs = 0;
  let context = opts.context;
  let dial = opts.dial;

  function refreshReadout() {
    if (!opts.showReadout) return;
    const lum = nominalLuminance(
      { phosphor: context.phosphor, process: context.process, charge: context.charge },
      params.timeMin,
    );
    readout.replaceChildren(
      el('div', {}, el('span', { class: 'k' }, '关灯后'), el('span', { class: 'v' }, formatMinutes(params.timeMin))),
      el('div', {}, el('span', { class: 'k' }, '名义亮度'), el('span', { class: 'v' }, formatLuminance(lum))),
      el('div', {}, el('span', { class: 'k' }, '暗适应'), el('span', { class: 'v' }, formatMinutes(params.adaptMin))),
      el('div', {}, el('span', { class: 'k' }, '夜光粉'), el('span', { class: 'v' }, context.phosphor.name)),
    );
  }

  if (!isWebGpuSupported()) {
    stage.replaceChildren(el('div', { class: 'stage-nogpu' }, '当前浏览器不支持 WebGPU。', el('br'), '请使用最新版 Chrome / Edge 并开启硬件加速。'));
  } else {
    renderer = new LumeRenderer(canvas);
    renderer.init().then(() => {
      if (destroyed || !renderer) return;
      renderer.setDial(dial);
      renderer.setContext(context);
      refreshReadout();
      loop(0);
    }).catch((err: Error) => {
      stage.replaceChildren(el('div', { class: 'stage-nogpu' }, `WebGPU 初始化失败: ${err.message}`));
    });
  }

  function loop(ts: number) {
    if (destroyed || !renderer) return;
    const dt = lastTs ? (ts - lastTs) / 1000 : 0;
    lastTs = ts;
    if (spinning) params.dialRotation += dt * 0.5; // ~0.5 rad/s
    renderer.render(params);
    const fpsEl = fpsPill.querySelector('b');
    if (fpsEl) {
      fpsEl.textContent = String(renderer.fps || '–');
      fpsEl.className = (renderer.fps || 60) >= 50 ? 'fps-good' : 'fps-bad';
    }
    raf = requestAnimationFrame(loop);
  }

  // 拖拽旋转
  let dragging = false;
  let lastX = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    spinning = false;
    lastX = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    params.dialRotation += ((e.clientX - lastX) / 180) * Math.PI;
    lastX = e.clientX;
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('pointercancel', () => { dragging = false; });
  canvas.addEventListener('dblclick', () => { spinning = !spinning; });

  return {
    root: stage,
    setParams: (p) => {
      Object.assign(params, p);
      refreshReadout();
    },
    getParams: () => ({ ...params }),
    setDial: (d) => {
      dial = d;
      renderer?.setDial(d);
      renderer?.setContext(context);
    },
    setContext: (c) => {
      context = c;
      renderer?.setContext(c);
      refreshReadout();
    },
    setQcFailures: (ids) => renderer?.setQcFailures(ids),
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(raf);
    },
  };
}
