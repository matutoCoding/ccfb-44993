// 领域类型定义 —— 全系统共享的数据结构

/** sRGB 颜色（0-1） */
export interface RGB {
  r: number;
  g: number;
  b: number;
}

/**
 * 夜光粉（磷光材料）
 * 衰减模型为双指数:
 *   f(t) = w1 * exp(-t/tau1) + w2 * exp(-t/tau2),  t 单位分钟
 * L0 为单位涂布(1层/基准厚度)刚关灯归一亮度, 实际亮度另乘涂布系数
 */
export interface Phosphor {
  id: string;
  name: string;
  /** 发光颜色(线性 RGB, 0-1) */
  color: RGB;
  /** 粒径 D50, 微米 */
  particleSizeUm: number;
  /** 单位涂布初始亮度 cd/m²(1层、基准厚度、充满电、t=0) */
  baseLuminance: number;
  /** 快衰减分量权重 */
  w1: number;
  /** 慢衰减分量权重, 要求 w1+w2=1 */
  w2: number;
  /** 快/慢时间常数, 分钟 */
  tau1: number;
  tau2: number;
  /** 备注 */
  note: string;
}

/** 夜光块几何形状 */
export type LumeShape = 'rect' | 'circle' | 'trapezoid' | 'ring' | 'custom';

/** 表盘上的一个夜光块(刻度/数字/指针上的发光体) */
export interface LumeBlock {
  id: string;
  /** 类别: 刻度 / 数字 / 指针 */
  kind: 'marker' | 'numeral' | 'hand';
  label: string;
  shape: LumeShape;
  /** 极坐标角度(度, 12点=0, 顺时针) */
  angleDeg: number;
  /** 中心半径(占表盘半径比例 0-1) */
  radius: number;
  /** 尺寸(占表盘半径比例): 主尺寸与次尺寸 */
  size: number;
  width: number;
  /** 旋转(度), 0 表示沿径向 */
  rotationDeg: number;
  /** 自定义 SVG path(shape=custom 时使用), 局部坐标 -1..1 */
  pathData?: string;
  /** custom 形状: 扇形三角化顶点(uv 对, 已归一化, 渲染用) */
  vertices?: number[];
  /** custom 形状: 原始凸包顶点(uv 对, SDF 内外判定用) */
  polygonPoints?: number[];
}

/** 表盘纹理 */
export type DialTexture = 'flat' | 'geneve' | 'sunburst';

/** 表镜类型 */
export type CrystalType = 'none' | 'sapphire' | 'sapphire-ar';

/** 表盘设计 */
export interface Dial {
  id: string;
  name: string;
  /** 风格标签 */
  style: 'diver' | 'dress' | 'pilot';
  /** 底色(sRGB hex) */
  baseColor: string;
  texture: DialTexture;
  /** 表镜 */
  crystal: CrystalType;
  /** 表盘半径, mm */
  radiusMm: number;
  lumeBlocks: LumeBlock[];
  /** 原始 SVG 文本(可选, 导入留存) */
  svgSource?: string;
  createdAt: number;
  updatedAt: number;
}

/** 涂布工艺(绑定夜光粉 + 层数/厚度参数) */
export interface CoatingProcess {
  id: string;
  name: string;
  phosphorId: string;
  /** 涂布层数(整数) */
  layers: number;
  /** 单层厚度, 微米 */
  layerThicknessUm: number;
  /** 基准厚度, 微米(涂布系数=1 时的厚度) */
  referenceThicknessUm: number;
  /** 厚度饱和系数 k(见 coatingFactor 文档) */
  saturationK: number;
  /** 边缘堆积系数 0-1(边缘相对中心的额外厚度比例) */
  edgePooling: number;
  /** 厚薄不匀(变异系数 CV = 标准差/均值) */
  thicknessCv: number;
  /** 随机种子(不匀纹理可复现) */
  seed: number;
  note: string;
}

/** 光源类型 */
export type LightSourceType = 'sunlight' | 'desk-lamp' | 'phone-flash';

/** 充能方案 */
export interface ChargePlan {
  id: string;
  name: string;
  source: LightSourceType;
  /** 照度 lux */
  illuminanceLux: number;
  /** 照射时间, 分钟 */
  durationMin: number;
  note: string;
}

/** 质检配置 */
export interface QcSpec {
  /** IndexedDB 主键(仅持久化层使用) */
  id?: string;
  /** 判读时间, 关灯后分钟 */
  readTimeMin: number;
  /** 可读亮度阈值 cd/m²(8 小时后低于此值判不合格) */
  readabilityThreshold: number;
}

/** IndexedDB 存储集合名 */
export type StoreName = 'phosphors' | 'dials' | 'processes' | 'chargePlans' | 'qcSpecs' | 'meta';
