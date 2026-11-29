/**
 * 夜光物理核心 —— 全系统唯一真值源 (single source of truth)
 *
 * 所有亮度相关计算只允许出现在本文件; WGSL shader (src/gpu/shaders) 必须
 * 逐函数镜像这里的公式, 由 src/gpu/parity.ts 的 GPU↔CPU 对拍测试守护。
 *
 * 亮度链路 (任一页面、任一时刻都走同一条链):
 *   L(t) = baseLuminance × coatingFactor × localFactor × chargeFraction × decayFraction(t)
 *
 * 单位: 亮度 cd/m², 时间 分钟, 厚度 微米, 照度 lux
 */
import type {
  ChargePlan,
  CoatingProcess,
  LightSourceType,
  Phosphor,
  QcSpec,
  RGB,
} from './types';

/* ------------------------------------------------------------------ */
/* 1. 余辉衰减: 双指数模型                                              */
/* ------------------------------------------------------------------ */

/**
 * 衰减系数 f(t) ∈ (0,1]
 * f(t) = w1·exp(-t/τ1) + w2·exp(-t/τ2)
 * 快分量 τ1 对应关灯初期的快速跌落, 慢分量 τ2 对应整夜余辉。
 */
export function decayFraction(p: Pick<Phosphor, 'w1' | 'w2' | 'tau1' | 'tau2'>, tMin: number): number {
  const t = Math.max(0, tMin);
  return p.w1 * Math.exp(-t / p.tau1) + p.w2 * Math.exp(-t / p.tau2);
}

/* ------------------------------------------------------------------ */
/* 2. 涂布: 层数 × 厚度(饱和) × 边缘堆积 × 厚薄不匀                      */
/* ------------------------------------------------------------------ */

/**
 * 单层厚度效率 g(d): 单位参考厚度时 g=1, 厚度继续增加因自吸收而饱和。
 * g(d) = (1 - exp(-d / (k·Tref))) / (1 - exp(-1/k))
 */
export function layerThicknessEfficiency(proc: Pick<CoatingProcess, 'layerThicknessUm' | 'referenceThicknessUm' | 'saturationK'>): number {
  const num = 1 - Math.exp(-proc.layerThicknessUm / (proc.saturationK * proc.referenceThicknessUm));
  const den = 1 - Math.exp(-1 / proc.saturationK);
  return num / den;
}

/**
 * 涂布系数 F = 层数 n × 单层效率 g(d)
 * 同样总厚度下, 多层薄涂优于单层厚涂(自吸收更小), 与车间经验一致。
 */
export function coatingFactor(proc: Pick<CoatingProcess, 'layers' | 'layerThicknessUm' | 'referenceThicknessUm' | 'saturationK'>): number {
  return proc.layers * layerThicknessEfficiency(proc);
}

/* ---- 确定性整数哈希: TS(f64+Uint32) 与 WGSL(u32) 位级一致 ---- */

/** 32 位字符串哈希(FNV-1a), 用于把 id 变成稳定的 u32 */
export function hashString32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * 网格哈希噪声, 返回 [0,1)。
 * WGSL 中对应同名函数, 全部 u32 回绕运算, 两边逐位相同。
 */
export function hash2u(cellX: number, cellY: number, seed: number): number {
  let h = Math.imul(cellX | 0, 374761393) >>> 0;
  h = (h + Math.imul(cellY | 0, 668265263)) >>> 0;
  h = (h + Math.imul(seed | 0, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = h ^ (h >>> 16);
  return (h & 0x00ffffff) / 0x01000000;
}

/** 平滑插值噪声 [0,1], 双线性混合 4 个网格哈希 */
export function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hash2u(x0, y0, seed);
  const n10 = hash2u(x0 + 1, y0, seed);
  const n01 = hash2u(x0, y0 + 1, seed);
  const n11 = hash2u(x0 + 1, y0 + 1, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 夜光块局部厚度系数(空间变化), 直接给定噪声相位。
 * WGSL 端 localThicknessFactor 与此函数同构(渲染器实例缓冲中的 phase
 * 由 hashString32(`b${index}`) 预算, 因此与 index 版结果一致)。
 * @param phase 噪声相位偏移
 * @param u v   块内局部坐标, 约定 [-1,1]²
 * 边缘堆积: 距中心越远涂层越厚; 厚薄不匀: 零均值 CV 噪声。
 */
export function localThicknessFactorPhase(
  proc: Pick<CoatingProcess, 'edgePooling' | 'thicknessCv' | 'seed'>,
  phase: number,
  u: number,
  v: number,
): number {
  const edge = smoothstep(0.7, 1.0, Math.hypot(u, v));
  const n = valueNoise(u * 4 + phase, v * 4 + phase, proc.seed) * 2 - 1; // [-1,1]
  return clamp(1 + proc.edgePooling * edge + proc.thicknessCv * n, 0.05, 3);
}

/** 块序号版: 先把 index 映射为稳定相位再计算(QC/热力图使用) */
export function localThicknessFactor(
  proc: Pick<CoatingProcess, 'edgePooling' | 'thicknessCv' | 'seed'>,
  index: number,
  u: number,
  v: number,
): number {
  const phase = hashString32(`b${index}`) % 1024;
  return localThicknessFactorPhase(proc, phase, u, v);
}

/** 块内局部系数的网格最小值(QC 最差点判定与渲染共用同一噪声场) */
export function minLocalThicknessFactor(
  proc: Pick<CoatingProcess, 'edgePooling' | 'thicknessCv' | 'seed'>,
  index: number,
  grid = 8,
): number {
  const phase = hashString32(`b${index}`) % 1024;
  let min = Infinity;
  for (let iy = 0; iy < grid; iy++) {
    for (let ix = 0; ix < grid; ix++) {
      const u = -1 + ((ix + 0.5) / grid) * 2;
      const v = -1 + ((iy + 0.5) / grid) * 2;
      min = Math.min(min, localThicknessFactorPhase(proc, phase, u, v));
    }
  }
  return min;
}

/** 块内平均局部系数(质检均值与页面数值表共用) */
export function meanLocalThicknessFactor(
  proc: Pick<CoatingProcess, 'edgePooling' | 'thicknessCv' | 'seed'>,
  index: number,
  grid = 8,
): number {
  const phase = hashString32(`b${index}`) % 1024;
  let sum = 0;
  for (let iy = 0; iy < grid; iy++) {
    for (let ix = 0; ix < grid; ix++) {
      const u = -1 + ((ix + 0.5) / grid) * 2;
      const v = -1 + ((iy + 0.5) / grid) * 2;
      sum += localThicknessFactorPhase(proc, phase, u, v);
    }
  }
  return sum / (grid * grid);
}

/* ------------------------------------------------------------------ */
/* 3. 充能: 光源类型 × 照度 × 时间, 饱和充电                            */
/* ------------------------------------------------------------------ */

/** 光源充电效能参数: efficacy 为相对太阳的充电效率, 默认照度用于新建方案 */
export const LIGHT_SOURCE_PARAMS: Record<LightSourceType, { efficacy: number; defaultLux: number; label: string }> = {
  sunlight: { efficacy: 1.0, defaultLux: 50000, label: '阳光' },
  'desk-lamp': { efficacy: 0.6, defaultLux: 500, label: '台灯' },
  'phone-flash': { efficacy: 0.8, defaultLux: 2000, label: '手机闪光灯' },
};

/** 充电饱和常数 lux·min: 阳光 50000lux 30min 达到 ~99% */
export const CHARGE_SATURATION = 300_000;

/**
 * 充能分数 q ∈ (0,1): q = 1 - exp(-e·E·t / Lsat)
 * 不同光源即便照度相同, 因光谱效率 e 不同, 充能速度也不同。
 */
export function chargeFraction(plan: Pick<ChargePlan, 'source' | 'illuminanceLux' | 'durationMin'>): number {
  const e = LIGHT_SOURCE_PARAMS[plan.source].efficacy;
  const x = (e * plan.illuminanceLux * Math.max(0, plan.durationMin)) / CHARGE_SATURATION;
  return 1 - Math.exp(-x);
}

/* ------------------------------------------------------------------ */
/* 4. 亮度总链路                                                        */
/* ------------------------------------------------------------------ */

export interface LumeContext {
  phosphor: Phosphor;
  process: CoatingProcess;
  charge: ChargePlan;
}

/** 名义亮度(忽略空间不匀, QC 数值表与曲线页使用) */
export function nominalLuminance(ctx: LumeContext, tMin: number): number {
  return (
    ctx.phosphor.baseLuminance *
    coatingFactor(ctx.process) *
    chargeFraction(ctx.charge) *
    decayFraction(ctx.phosphor, tMin)
  );
}

/** 某夜光块某局部点的实际亮度(渲染与空间质检使用) */
export function localLuminance(ctx: LumeContext, index: number, u: number, v: number, tMin: number): number {
  return (
    ctx.phosphor.baseLuminance *
    coatingFactor(ctx.process) *
    localThicknessFactor(ctx.process, index, u, v) *
    chargeFraction(ctx.charge) *
    decayFraction(ctx.phosphor, tMin)
  );
}

/** 块最差点亮度(8 小时可读性判定) */
export function blockMinLuminance(ctx: LumeContext, index: number, tMin: number, grid = 8): number {
  return (
    ctx.phosphor.baseLuminance *
    coatingFactor(ctx.process) *
    minLocalThicknessFactor(ctx.process, index, grid) *
    chargeFraction(ctx.charge) *
    decayFraction(ctx.phosphor, tMin)
  );
}

/* ------------------------------------------------------------------ */
/* 5. 人眼暗适应 + Purkinje 效应 + 显示色调映射                         */
/* ------------------------------------------------------------------ */

/** 暗适应灵敏度增益: 刚关灯 G=1, 充分适应后约 18 倍, τ=8min */
export function adaptationGain(tAdaptMin: number): number {
  const G0 = 1;
  const GMAX = 18;
  const TAU = 8;
  return G0 + (GMAX - G0) * (1 - Math.exp(-Math.max(0, tAdaptMin) / TAU));
}

/** 视杆细胞接管比例 b∈[0,1): 暗适应后视觉转向蓝灰色调(Purkinje 效应) */
export function scotopicBlend(tAdaptMin: number): number {
  return 1 - Math.exp(-Math.max(0, tAdaptMin) / 6);
}

/** 暗视觉相对光谱权重(绿峰主导, 红衰减) */
export const SCOTOPIC_WEIGHTS: RGB = { r: 0.10, g: 0.85, b: 0.45 };
/** 暗视觉色调(蓝灰) */
export const SCOTOPIC_TINT: RGB = { r: 0.45, g: 0.78, b: 1.0 };

/** 给定适应时间下发光颜色的实际感知色(线性 RGB) */
export function perceivedColor(color: RGB, tAdaptMin: number): RGB {
  const b = scotopicBlend(tAdaptMin);
  const scot = color.r * SCOTOPIC_WEIGHTS.r + color.g * SCOTOPIC_WEIGHTS.g + color.b * SCOTOPIC_WEIGHTS.b;
  return {
    r: color.r * (1 - b) + scot * SCOTOPIC_TINT.r * b,
    g: color.g * (1 - b) + scot * SCOTOPIC_TINT.g * b,
    b: color.b * (1 - b) + scot * SCOTOPIC_TINT.b * b,
  };
}

/** 显示端白色参考亮度 cd/m², 指数色调映射的拐点 */
export const DISPLAY_L_WHITE = 8;

/**
 * 显示色调映射(线性亮度 → 0-1 显示线性值), 指数软压缩避免"手电感"爆表。
 * 暗处预览页与表盘渲染共用。
 */
export function toneMap(luminance: number, tAdaptMin: number): number {
  return 1 - Math.exp(-(luminance * adaptationGain(tAdaptMin)) / DISPLAY_L_WHITE);
}

/* ------------------------------------------------------------------ */
/* 6. 质检                                                              */
/* ------------------------------------------------------------------ */

export const DEFAULT_QC_SPEC: QcSpec = {
  readTimeMin: 8 * 60,
  readabilityThreshold: 0.003, // 3 mcd/m²
};

export interface QcBlockResult {
  blockId: string;
  label: string;
  /** 最差点亮度 cd/m² */
  minLuminance: number;
  /** 平均亮度 cd/m² */
  meanLuminance: number;
  pass: boolean;
}

export interface QcReport {
  spec: QcSpec;
  results: QcBlockResult[];
  passCount: number;
  failCount: number;
  allPass: boolean;
}

/** 8 小时(可配置)可读性质检: 块内最差点低于阈值即不合格 */
export function runQc(ctx: LumeContext, blocks: { id: string; label: string }[], spec: QcSpec = DEFAULT_QC_SPEC): QcReport {
  const results: QcBlockResult[] = blocks.map((blk, i) => {
    const minL = blockMinLuminance(ctx, i, spec.readTimeMin);
    const meanFactor = meanLocalThicknessFactor(ctx.process, i);
    const meanL =
      ctx.phosphor.baseLuminance *
      coatingFactor(ctx.process) *
      meanFactor *
      chargeFraction(ctx.charge) *
      decayFraction(ctx.phosphor, spec.readTimeMin);
    return {
      blockId: blk.id,
      label: blk.label,
      minLuminance: minL,
      meanLuminance: meanL,
      pass: minL >= spec.readabilityThreshold,
    };
  });
  const failCount = results.filter((r) => !r.pass).length;
  return {
    spec,
    results,
    passCount: results.length - failCount,
    failCount,
    allPass: failCount === 0,
  };
}

/* ------------------------------------------------------------------ */
/* 7. 单位与展示工具                                                    */
/* ------------------------------------------------------------------ */

/** 亮度格式化: 自动 cd/m² 与 mcd/m² */
export function formatLuminance(cd: number): string {
  if (cd >= 1) return `${cd.toFixed(3)} cd/m²`;
  return `${(cd * 1000).toFixed(2)} mcd/m²`;
}

/** 分钟格式化为 时:分 */
export function formatMinutes(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h > 0 ? `${h}小时${r > 0 ? `${r}分` : ''}` : `${r}分钟`;
}
