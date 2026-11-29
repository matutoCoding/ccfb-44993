/**
 * WebGPU 表盘渲染器
 *
 * 管线: 程序化表盘底纹 pass → 实例化夜光块 pass(实例 SDF) → 可分离高斯辉光
 *       → 表镜/暗适应/色调映射合成 pass。
 * 所有亮度公式来自 wgsl/physics.wgsl.ts(与 core/physics.ts 同构)。
 */
import { getGpuDevice } from './device';
import { PHYSICS_WGSL } from './wgsl/physics.wgsl';
import type { CoatingProcess, Dial, LumeBlock, Phosphor, ChargePlan } from '../core/types';
import { hexToLinear } from '../core/color';
import { hashString32 } from '../core/physics';
import { LIGHT_SOURCE_PARAMS } from '../core/physics';

/* ------------------------------ 场景参数 ------------------------------ */

export interface SceneParams {
  /** 关灯后时间, 分钟 */
  timeMin: number;
  /** 暗适应时间, 分钟 */
  adaptMin: number;
  /** 表盘整体旋转, 弧度 */
  dialRotation: number;
  /** 分针角度(弧度, 0=12 点) */
  handAngleMin: number;
  /** 辉光强度 0-1.5 */
  bloom: number;
  /** 质检失败标记覆盖: 0 关, 1 红色描边 */
  qcHighlight: number;
  /** 环境微光(让暗处表盘轮廓可见) cd/m² 等效 */
  ambient: number;
}

export interface RenderContext {
  phosphor: Phosphor;
  process: CoatingProcess;
  charge: ChargePlan;
}

interface GpuBlock {
  block: LumeBlock;
  index: number;
  phase: number;
}

const UNIFORM_FLOATS = 48;
const INSTANCE_FLOATS = 12;

/* ------------------------------ shader 源码 ------------------------------ */

const FULLSCREEN = /* wgsl */ `
struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vsFull(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var out: VsOut;
  out.pos = vec4f(p[vi], 0.0, 1.0);
  out.uv = vec2f((p[vi].x + 1.0) * 0.5, (1.0 - p[vi].y) * 0.5);
  return out;
}
`;

const SCENE_WGSL = /* wgsl */ `
struct Scene {
  // u0 物理: 粉
  baseLum: f32, w1: f32, w2: f32, tau1: f32,
  // u1
  tau2: f32, layers: f32, layerThickness: f32, refThickness: f32,
  // u2 涂布
  satK: f32, edgePooling: f32, cv: f32, seedF: f32,
  // u3 充能与衰减
  efficacy: f32, lux: f32, chargeMin: f32, tMin: f32,
  // u4 外观
  tAdapt: f32, rot: f32, handAngle: f32, bloom: f32,
  // u5
  qcMark: f32, ambient: f32, textureKind: f32, crystalKind: f32,
  // u6-7 预留
  pad0: vec4f, pad1: vec4f,
};

struct Instance {
  pos: vec2f,       // 极坐标: 半径比例, 角度(弧度)
  size: vec2f,      // 径向尺寸, 切向尺寸(半径比例)
  rot: f32,         // 自身旋转(弧度)
  shape: f32,       // 0 rect 1 circle 2 trapezoid 3 ring 4 custom
  isHand: f32,
  phase: f32,
  color: vec3f,
  failMark: f32,
};
`;

const LUME_WGSL = /* wgsl */ `
${PHYSICS_WGSL}
${SCENE_WGSL}

@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read> hullPts: array<f32>;      // 凸包顶点(uv 对), 仅 custom 形状
@group(0) @binding(3) var<storage, read> hullMeta: array<u32>;     // 每实例: 起始索引, 点数

struct LumeVs {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) idx: u32,
};

@vertex
fn vsLume(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> LumeVs {
  let inst = instances[ii];
  // 单位四边形角点
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let local = corners[vi];

  // 指针: 底边在表盘中心, 顶端 12 点方向; 其余块按极坐标摆放
  var world: vec2f;
  if (inst.isHand > 0.5) {
    let hy = local.y * 0.5 + 0.5; // -1..1 → 0..1
    let localP = vec2f(local.x * inst.size.y * 0.5, hy * inst.size.x);
    let a = scene.handAngle;
    // 顺时针旋转: R(-a) 将 12 点方向(0,1) 转到 (sin a, cos a)
    let ca = cos(a); let sa = sin(a);
    world = vec2f(ca * localP.x + sa * localP.y, -sa * localP.x + ca * localP.y);
  } else {
    let a = inst.pos.y + inst.rot;
    let ca = cos(a); let sa = sin(a);
    let localP = vec2f(local.x * inst.size.y, local.y * inst.size.x);
    let rotated = vec2f(ca * localP.x + sa * localP.y, -sa * localP.x + ca * localP.y);
    world = rotated + inst.pos.x * vec2f(sin(inst.pos.y), cos(inst.pos.y));
  }

  // 整盘旋转
  let ra = scene.rot;
  let rca = cos(ra); let rsa = sin(ra);
  let rotated = vec2f(rca * world.x - rsa * world.y, rsa * world.x + rca * world.y);

  var out: LumeVs;
  out.pos = vec4f(rotated, 0.0, 1.0);
  out.local = local;
  out.idx = ii;
  return out;
}

fn sdfRect(p: vec2f) -> f32 {
  let d = abs(p) - vec2f(1.0);
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn sdfCircle(p: vec2f) -> f32 { return length(p) - 1.0; }
fn sdfRing(p: vec2f) -> f32 { return abs(length(p) - 0.75) - 0.25; }
fn sdfTrapezoid(p: vec2f) -> f32 {
  // 上窄下宽梯形(径向): 半宽随 y 变化
  let halfW = mix(0.7, 1.0, p.y * 0.5 + 0.5);
  let d = vec2f(abs(p.x) - halfW, abs(p.y) - 1.0);
  return length(max(d, vec2f(0.0))) + min(max(d.x, d.y), 0.0);
}
fn sdfPolygon(p: vec2f, start: u32, n: u32) -> f32 {
  var d = dot(p, p) + 1.0;
  var s = 1.0;
  for (var k = 0u; k < n; k = k + 1u) {
    let a = vec2f(hullPts[start + k * 2u], hullPts[start + k * 2u + 1u]);
    let j = (k + 1u) % n;
    let b = vec2f(hullPts[start + j * 2u], hullPts[start + j * 2u + 1u]);
    let e = b - a;
    let w = p - a;
    let dd = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-8), 0.0, 1.0);
    d = min(d, dot(dd, dd));
    let cc = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cc < 0.0) { s = -1.0; }
  }
  return s * sqrt(d);
}

@fragment
fn fsLume(in: LumeVs) -> @location(0) vec4f {
  let inst = instances[in.idx];
  var d: f32;
  if (inst.shape < 0.5) { d = sdfRect(in.local); }
  else if (inst.shape < 1.5) { d = sdfCircle(in.local); }
  else if (inst.shape < 2.5) { d = sdfTrapezoid(in.local); }
  else if (inst.shape < 3.5) { d = sdfRing(in.local); }
  else { d = sdfPolygon(in.local, hullMeta[in.idx * 2u], hullMeta[in.idx * 2u + 1u]); }

  let aa = max(fwidth(in.local.x), fwidth(in.local.y)) * 1.5;
  let coverage = 1.0 - smoothstep(-aa, aa, d);
  if (coverage <= 0.001) { discard; }

  let localF = localThicknessFactor(scene.edgePooling, scene.cv, u32(scene.seedF),
                                    u32(inst.phase), in.local.x, in.local.y);
  let coatF = coatingFactor(scene.layers, scene.layerThickness, scene.refThickness, scene.satK);
  let chg = chargeFraction(scene.efficacy, scene.lux, scene.chargeMin);
  let lum = nominalLuminance(scene.baseLum, coatF, chg, scene.w1, scene.w2, scene.tau1, scene.tau2, scene.tMin) * localF;

  let col = perceivedColor(inst.color, scene.tAdapt);
  var rgb = col * lum;
  // 质检失败红框
  if (scene.qcMark > 0.5 && inst.failMark > 0.5 && d > -0.18 && d < 0.05) {
    rgb = vec3f(1.6, 0.08, 0.05);
  }
  return vec4f(rgb * coverage, coverage);
}
`;

const BASE_WGSL = /* wgsl */ `
${SCENE_WGSL}
${FULLSCREEN}
@group(0) @binding(0) var<uniform> scene: Scene;

fn hash12(p: vec2f) -> f32 {
  var h = dot(p, vec2f(127.1, 311.7));
  return fract(sin(h) * 43758.5453);
}

@fragment fn fsBase(in: VsOut) -> @location(0) vec4f {
  let p = in.uv * 2.0 - 1.0;
  let r = length(p);
  if (r > 1.0) { discard; }

  // 整盘旋转后的采样坐标
  let ra = -scene.rot;
  let ca = cos(ra); let sa = sin(ra);
  let sp = vec2f(ca * p.x - sa * p.y, sa * p.x + ca * p.y);
  let ang = atan2(sp.y, sp.x);

  var shade = 1.0;
  // 太阳纹: 放射状细密条纹
  if (scene.textureKind > 0.5 && scene.textureKind < 1.5) {
    shade *= 0.82 + 0.18 * pow(0.5 + 0.5 * cos(ang * 220.0), 4.0);
  }
  // 日内瓦纹: 同心弧形波纹
  if (scene.textureKind > 1.5) {
    shade *= 0.85 + 0.15 * pow(0.5 + 0.5 * cos(r * 90.0), 3.0);
  }
  // 径向暗角 + 微噪声
  shade *= 1.0 - 0.25 * r * r;
  shade *= 0.97 + 0.03 * hash12(in.uv * 800.0);

  // 底色由 binding 传 uniform 颜色更稳妥, 这里用备用槽位编码
  let base = vec3f(scene.pad0.x, scene.pad0.y, scene.pad0.z);
  let ambientRgb = base * scene.ambient * shade;
  return vec4f(ambientRgb, 1.0);
}
`;

const BLUR_WGSL = /* wgsl */ `
${FULLSCREEN}
@group(0) @binding(0) var tIn: texture_2d<f32>;
@group(0) @binding(1) var sIn: sampler;
struct Dir { dir: vec2f, sigma: f32 };
@group(0) @binding(2) var<uniform> d: Dir;

fn gauss(x: f32) -> f32 { return exp(-(x * x) / (2.0 * d.sigma * d.sigma)); }

@fragment fn fsBlur(in: VsOut) -> @location(0) vec4f {
  let dims = vec2f(textureDimensions(tIn));
  var acc = vec4f(0.0);
  var wsum = 0.0;
  for (var i = -8; i <= 8; i = i + 1) {
    let fi = f32(i);
    let w = gauss(fi);
    let uv = clamp(in.uv + (d.dir * fi) / dims, vec2f(0.0), vec2f(1.0));
    acc += textureSample(tIn, sIn, uv) * w;
    wsum += w;
  }
  return acc / wsum;
}
`;

const COMPOSITE_WGSL = /* wgsl */ `
${PHYSICS_WGSL}
${SCENE_WGSL}
${FULLSCREEN}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var tSharp: texture_2d<f32>;
@group(0) @binding(2) var tBlur: texture_2d<f32>;
@group(0) @binding(3) var tBase: texture_2d<f32>;
@group(0) @binding(4) var sTex: sampler;

fn hash21(p: vec2f) -> f32 {
  var h = dot(p, vec2f(127.1, 311.7));
  return fract(sin(h) * 43758.5453);
}

@fragment fn fsComposite(in: VsOut) -> @location(0) vec4f {
  let sharp = textureSample(tSharp, sTex, in.uv);
  let blur = textureSample(tBlur, sTex, in.uv);
  let base = textureSample(tBase, sTex, in.uv);

  // 线性 HDR 叠加
  var hdr = base.rgb + sharp.rgb + blur.rgb * scene.bloom;

  // 表镜: 环境反光渐变 + 弧面高光; 蓝宝石镀膜带紫绿色偏
  let p = in.uv * 2.0 - 1.0;
  if (scene.crystalKind > 0.5) {
    let grad = pow(max(0.0, 1.0 - abs(p.y * 0.8 + p.x * 0.55 - 0.25)), 6.0);
    let streak = pow(max(0.0, 1.0 - abs(p.x + p.y * 0.7 - 0.35) * 3.0), 3.0) * 0.5;
    var refl = vec3f(0.55, 0.62, 0.7) * (grad * 0.10 + streak * 0.06);
    if (scene.crystalKind > 1.5) {
      // AR 镀膜: 反光更弱 + 紫绿色偏
      refl = vec3f(0.45, 0.25, 0.6) * (grad * 0.04 + streak * 0.025)
           + vec3f(0.2, 0.5, 0.4) * (grad * 0.03);
    }
    hdr += refl * (0.35 + scene.ambient * 4.0);
  }

  // 暗适应 + 保色相色调映射: 按亮度标量压缩, RGB 同比例缩放,
  // 避免高亮度时三通道分别削顶导致夜光粉颜色掉成纯白
  let luma = dot(max(hdr, vec3(0.0)), vec3f(0.2126, 0.7152, 0.0722));
  var mapped: vec3f;
  if (luma > 1e-6) {
    let m = toneMap(luma, scene.tAdapt) / luma;
    mapped = max(hdr, vec3(0.0)) * m;
  } else {
    mapped = vec3(0.0);
  }

  // 胶片颗粒(极弱)
  let grain = (hash21(in.uv * 1100.0 + scene.rot) - 0.5) * 0.012;
  var out8 = mapped + grain;

  // 表盘外压暗(非纯黑, 避免边缘突兀)
  let rr = length(p);
  let mask = 1.0 - smoothstep(0.995, 1.04, rr);
  out8 = out8 * mask + vec3f(0.004, 0.005, 0.008) * (1.0 - mask);

  return vec4f(
    linearToSrgb(out8.r),
    linearToSrgb(out8.g),
    linearToSrgb(out8.b), 1.0);
}
`;

/* ------------------------------ 渲染器 ------------------------------ */

const SHAPE_ID: Record<LumeBlock['shape'], number> = {
  rect: 0,
  circle: 1,
  trapezoid: 2,
  ring: 3,
  custom: 4,
};

export class LumeRenderer {
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private canvas: HTMLCanvasElement;
  private format!: GPUTextureFormat;

  private sceneBuf!: GPUBuffer;
  private instanceBuf!: GPUBuffer;
  private hullBuf!: GPUBuffer;
  private hullMetaBuf!: GPUBuffer;

  private lumePipeline!: GPURenderPipeline;
  private basePipeline!: GPURenderPipeline;
  private blurPipeline!: GPURenderPipeline;
  private compositePipeline!: GPURenderPipeline;
  private sampler!: GPUSampler;

  private blocks: GpuBlock[] = [];
  private renderCtx: RenderContext | null = null;
  private baseLinear = { r: 0.02, g: 0.03, b: 0.05 };
  private textureKind = 0;
  private crystalKind = 0;

  private target!: GPUTexture;
  private targetA!: GPUTexture;
  private targetB!: GPUTexture;
  private targetBase!: GPUTexture;
  private texW = 1;
  private texH = 1;

  private lastFrameMs = 16;
  private frameCount = 0;
  private fpsAccum = 0;
  fps = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  async init(): Promise<void> {
    this.device = await getGpuDevice();
    const ctx = this.canvas.getContext('webgpu');
    if (!ctx) throw new Error('无法获取 WebGPU canvas context');
    this.context = ctx;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });

    this.sceneBuf = this.device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.instanceBuf = this.device.createBuffer({ size: 4096 * INSTANCE_FLOATS * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.hullBuf = this.device.createBuffer({ size: 65536 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.hullMetaBuf = this.device.createBuffer({ size: 4096 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.sampler = this.device.createSampler({ addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', magFilter: 'linear', minFilter: 'linear' });

    this.buildPipelines();
    this.resize();
  }

  private buildPipelines(): void {
    const sceneLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });

    // 夜光块
    const lumeModule = this.device.createShaderModule({ code: LUME_WGSL });
    this.lumePipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({
        bindGroupLayouts: [
          this.device.createBindGroupLayout({
            entries: [
              { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
              { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
              { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
              { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
            ],
          }),
        ],
      }),
      vertex: { module: lumeModule, entryPoint: 'vsLume' },
      fragment: {
        module: lumeModule,
        entryPoint: 'fsLume',
        targets: [{ blend: { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }, alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } }, format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list' },
    });

    // 表盘底纹
    const baseModule = this.device.createShaderModule({ code: BASE_WGSL });
    this.basePipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [sceneLayout] }),
      vertex: { module: baseModule, entryPoint: 'vsFull' },
      fragment: { module: baseModule, entryPoint: 'fsBase', targets: [{ format: 'rgba16float' }] },
    });

    // 模糊
    const blurModule = this.device.createShaderModule({ code: BLUR_WGSL });
    this.blurPipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: blurModule, entryPoint: 'vsFull' },
      fragment: { module: blurModule, entryPoint: 'fsBlur', targets: [{ format: 'rgba16float' }] },
    });

    // 合成
    const compModule = this.device.createShaderModule({ code: COMPOSITE_WGSL });
    this.compositePipeline = this.device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: compModule, entryPoint: 'vsFull' },
      fragment: { module: compModule, entryPoint: 'fsComposite', targets: [{ format: this.format }] },
    });
  }

  private makeHdrTexture(): GPUTexture {
    return this.device.createTexture({
      size: [this.texW, this.texH],
      format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio ?? 1, 1.5);
    const w = Math.max(2, Math.min(1920, Math.round(this.canvas.clientWidth * dpr)));
    const h = Math.max(2, Math.min(1080, Math.round(this.canvas.clientHeight * dpr)));
    if (w === this.texW && h === this.texH && this.target) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.texW = w;
    this.texH = h;
    for (const t of [this.target, this.targetA, this.targetB, this.targetBase]) t?.destroy();
    this.target = this.makeHdrTexture();
    this.targetA = this.makeHdrTexture();
    this.targetB = this.makeHdrTexture();
    this.targetBase = this.makeHdrTexture();
  }

  /** 装载表盘: 实例缓冲 + custom 多边形缓冲 */
  setDial(dial: Dial): void {
    this.blocks = dial.lumeBlocks.map((block, index) => ({
      block,
      index,
      phase: hashString32(`b${index}`) % 1024,
    }));
    const data = new Float32Array(this.blocks.length * INSTANCE_FLOATS);
    const hullMeta = new Uint32Array(this.blocks.length * 2);
    const hull: number[] = [];
    this.blocks.forEach((gb, i) => {
      const b = gb.block;
      const o = i * INSTANCE_FLOATS;
      data[o + 0] = b.radius;
      data[o + 1] = (b.angleDeg * Math.PI) / 180;
      data[o + 2] = b.size;
      data[o + 3] = b.width;
      data[o + 4] = (b.rotationDeg * Math.PI) / 180;
      data[o + 5] = SHAPE_ID[b.shape];
      data[o + 6] = b.kind === 'hand' ? 1 : 0;
      data[o + 7] = gb.phase;
      const col = this.renderCtx ? this.renderCtx.phosphor.color : { r: 0.4, g: 0.9, b: 0.5 };
      data[o + 8] = col.r;
      data[o + 9] = col.g;
      data[o + 10] = col.b;
      data[o + 11] = 0; // failMark
      // custom 形状: 凸包顶点供片元 SDF 内外判定
      if (b.shape === 'custom' && b.polygonPoints && b.polygonPoints.length >= 6) {
        hullMeta[i * 2] = hull.length / 2;
        hullMeta[i * 2 + 1] = b.polygonPoints.length / 2;
        hull.push(...b.polygonPoints);
      }
    });
    this.device.queue.writeBuffer(this.instanceBuf, 0, data);
    this.device.queue.writeBuffer(this.hullMetaBuf, 0, hullMeta);
    if (hull.length) this.device.queue.writeBuffer(this.hullBuf, 0, new Float32Array(hull));

    this.baseLinear = hexToLinear(dial.baseColor);
    this.textureKind = dial.texture === 'sunburst' ? 1 : dial.texture === 'geneve' ? 2 : 0;
    this.crystalKind = dial.crystal === 'none' ? 0 : dial.crystal === 'sapphire' ? 1 : 2;
  }

  /** 装载物理上下文(粉/工艺/充能) */
  setContext(rc: RenderContext): void {
    this.renderCtx = rc;
    // 颜色随粉变化, 重写实例颜色
    const data = new Float32Array(this.blocks.length * INSTANCE_FLOATS);
    this.blocks.forEach((gb, i) => {
      const b = gb.block;
      const o = i * INSTANCE_FLOATS;
      data[o + 0] = b.radius;
      data[o + 1] = (b.angleDeg * Math.PI) / 180;
      data[o + 2] = b.size;
      data[o + 3] = b.width;
      data[o + 4] = (b.rotationDeg * Math.PI) / 180;
      data[o + 5] = SHAPE_ID[b.shape];
      data[o + 6] = b.kind === 'hand' ? 1 : 0;
      data[o + 7] = gb.phase;
      data[o + 8] = rc.phosphor.color.r;
      data[o + 9] = rc.phosphor.color.g;
      data[o + 10] = rc.phosphor.color.b;
      data[o + 11] = this.failIds.has(b.id) ? 1 : 0;
    });
    if (this.blocks.length) this.device.queue.writeBuffer(this.instanceBuf, 0, data);
  }

  private failIds = new Set<string>();
  setQcFailures(ids: string[]): void {
    this.failIds = new Set(ids);
    if (this.renderCtx) this.setContext(this.renderCtx);
  }

  private writeScene(p: SceneParams): void {
    const rc = this.renderCtx;
    const u = new Float32Array(UNIFORM_FLOATS);
    if (rc) {
      const ph = rc.phosphor;
      const pr = rc.process;
      const ch = rc.charge;
      u[0] = ph.baseLuminance; u[1] = ph.w1; u[2] = ph.w2; u[3] = ph.tau1;
      u[4] = ph.tau2; u[5] = pr.layers; u[6] = pr.layerThicknessUm; u[7] = pr.referenceThicknessUm;
      u[8] = pr.saturationK; u[9] = pr.edgePooling; u[10] = pr.thicknessCv; u[11] = pr.seed;
      u[12] = LIGHT_SOURCE_PARAMS[ch.source].efficacy; u[13] = ch.illuminanceLux; u[14] = ch.durationMin; u[15] = p.timeMin;
      u[16] = p.adaptMin; u[17] = p.dialRotation; u[18] = p.handAngleMin; u[19] = p.bloom;
      u[20] = p.qcHighlight; u[21] = p.ambient; u[22] = this.textureKind; u[23] = this.crystalKind;
      u[24] = this.baseLinear.r; u[25] = this.baseLinear.g; u[26] = this.baseLinear.b; u[27] = 0;
    }
    this.device.queue.writeBuffer(this.sceneBuf, 0, u);
  }

  render(p: SceneParams): void {
    if (!this.renderCtx) return;
    this.resize();
    const t0 = performance.now();
    this.writeScene(p);
    const device = this.device;
    const encoder = device.createCommandEncoder();

    const view = (t: GPUTexture) => t.createView();

    // pass 1: 表盘底纹
    {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: view(this.targetBase), clearValue: { r: 0.004, g: 0.005, b: 0.008, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(this.basePipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: this.basePipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.sceneBuf } }] }));
      pass.draw(3);
      pass.end();
    }

    // pass 2: 夜光块(加法混合到 target)
    {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: view(this.target), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(this.lumePipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this.lumePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.sceneBuf } },
          { binding: 1, resource: { buffer: this.instanceBuf } },
          { binding: 2, resource: { buffer: this.hullBuf } },
          { binding: 3, resource: { buffer: this.hullMetaBuf } },
        ],
      }));
      pass.draw(6, this.blocks.length);
      pass.end();
    }

    // pass 3/4: 可分离高斯(H 到 A, V 到 B)
    const blurOnce = (src: GPUTexture, dst: GPUTexture, dir: [number, number]) => {
      const dirBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(dirBuf, 0, new Float32Array([dir[0], dir[1], 2.2, 0]));
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: view(dst), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(this.blurPipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this.blurPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: view(src) },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer: dirBuf } },
        ],
      }));
      pass.draw(3);
      pass.end();
    };
    blurOnce(this.target, this.targetA, [1, 0]);
    blurOnce(this.targetA, this.targetB, [0, 1]);

    // pass 5: 合成到 canvas
    {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: this.context.getCurrentTexture().createView(), loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' }] });
      pass.setPipeline(this.compositePipeline);
      pass.setBindGroup(0, device.createBindGroup({
        layout: this.compositePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.sceneBuf } },
          { binding: 1, resource: view(this.target) },
          { binding: 2, resource: view(this.targetB) },
          { binding: 3, resource: view(this.targetBase) },
          { binding: 4, resource: this.sampler },
        ],
      }));
      pass.draw(3);
      pass.end();
    }

    device.queue.submit([encoder.finish()]);

    // FPS 统计
    this.lastFrameMs = performance.now() - t0;
    this.frameCount++;
    this.fpsAccum += this.lastFrameMs;
    if (this.fpsAccum >= 500) {
      this.fps = Math.round((this.frameCount * 1000) / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }
  }

  get gpuFrameMs(): number {
    return this.lastFrameMs;
  }
}
