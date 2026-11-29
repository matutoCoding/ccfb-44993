/**
 * 种子数据: 3 款表盘(潜水/正装/飞行) + 4 种夜光粉 + 涂布工艺 + 充能方案
 * 表盘以程序化生成的 SVG 文本走真实 importDialSvg 导入链路, 不绕过任何模块。
 */
import type { ChargePlan, CoatingProcess, Dial, LightSourceType, Phosphor } from './types';
import { importDialSvg } from './svgImport';
import { LIGHT_SOURCE_PARAMS } from './physics';

/* ----------------------------- 夜光粉库 ----------------------------- */

export const SEED_PHOSPHORS: Phosphor[] = [
  {
    id: 'ph-bgw9',
    name: 'Super-LumiNova BGW9(蓝绿)',
    color: { r: 0.26, g: 0.88, b: 0.95 },
    particleSizeUm: 18,
    baseLuminance: 2.4,
    w1: 0.55,
    w2: 0.45,
    tau1: 28,
    tau2: 420,
    note: '高端潜水表常用; 关灯呈蓝绿色, 长余辉慢分量充足',
  },
  {
    id: 'ph-c3',
    name: 'Super-LumiNova C3(绿光)',
    color: { r: 0.42, g: 1.0, b: 0.32 },
    particleSizeUm: 22,
    baseLuminance: 2.8,
    w1: 0.62,
    w2: 0.38,
    tau1: 24,
    tau2: 380,
    note: '人眼暗视觉最敏感的绿光波段, 初始亮度最高',
  },
  {
    id: 'ph-blue',
    name: 'LumiNova Blue(蓝光)',
    color: { r: 0.2, g: 0.42, b: 1.0 },
    particleSizeUm: 20,
    baseLuminance: 1.9,
    w1: 0.58,
    w2: 0.42,
    tau1: 20,
    tau2: 330,
    note: '正装表风格蓝色; 蓝光暗视觉效率低于绿光',
  },
  {
    id: 'ph-zns',
    name: '硫化锌 ZnS:Cu(经济型绿)',
    color: { r: 0.5, g: 0.95, b: 0.25 },
    particleSizeUm: 30,
    baseLuminance: 2.1,
    w1: 0.82,
    w2: 0.18,
    tau1: 9,
    tau2: 75,
    note: '廉价老材料; 衰减极快, 8 小时余辉通常不过检, 用于质检对照',
  },
];

/* ----------------------------- 表盘 SVG ----------------------------- */

const VB = 'viewBox="-100 -100 200 200"';

/** 径向矩形(rect 中心在极坐标 r/angle 处) */
function radialRect(r: number, angleDeg: number, w: number, h: number, kind: string, label: string): string {
  const rad = (angleDeg * Math.PI) / 180;
  const cx = r * Math.sin(rad);
  const cy = -r * Math.cos(rad);
  return `  <rect x="${(cx - w / 2).toFixed(2)}" y="${(cy - h / 2).toFixed(2)}" width="${w}" height="${h}" rx="1.2" fill="#d8e6c8" data-lume="${kind}" data-label="${label}"/>`;
}

function radialCircle(r: number, angleDeg: number, radP: number, kind: string, label: string): string {
  const rad = (angleDeg * Math.PI) / 180;
  const cx = r * Math.sin(rad);
  const cy = -r * Math.cos(rad);
  return `  <circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${radP}" fill="#d8e6c8" data-lume="${kind}" data-label="${label}"/>`;
}

/** 指针: 以表盘中心为底边的长条矩形(12 点方向) */
function handRect(length: number, width: number, label: string): string {
  return `  <rect x="${(-width / 2).toFixed(2)}" y="${-length.toFixed(2)}" width="${width}" height="${length}" rx="${width / 2}" fill="#e8f2d8" data-lume="hand" data-label="${label}"/>`;
}

/** 潜水表: 12 点位加宽时标 + 11 个常规时标 + 60 分圈圆点 + 时分针 */
function diverSvg(): string {
  const lines: string[] = [];
  for (let h = 0; h < 12; h++) {
    const angle = h * 30;
    if (h === 0) {
      lines.push(radialRect(78, angle, 14, 26, 'marker', '12'));
    } else {
      lines.push(radialRect(80, angle, 7, 18, 'marker', String(h === 0 ? 12 : h)));
    }
  }
  for (let m = 0; m < 60; m++) {
    if (m % 5 !== 0) lines.push(radialCircle(93, m * 6, 1.4, 'marker', `${m}分`));
  }
  lines.push(handRect(58, 7, '分针'));
  lines.push(handRect(44, 9, '时针'));
  return `<svg xmlns="http://www.w3.org/2000/svg" ${VB}>\n${lines.join('\n')}\n</svg>`;
}

/** 正装表: 罗马字位四方位夜光块 + 纤细棒形时标 + 细指针 */
function dressSvg(): string {
  const lines: string[] = [];
  const quarters: Record<number, string> = { 0: 'XII', 3: 'III', 6: 'VI', 9: 'IX' };
  for (let h = 0; h < 12; h++) {
    const angle = h * 30;
    if (quarters[h] !== undefined) {
      lines.push(radialRect(74, angle, 5, 12, 'numeral', quarters[h]));
    } else {
      lines.push(radialRect(78, angle, 3, 10, 'marker', String(h)));
    }
  }
  lines.push(handRect(62, 3.2, '分针'));
  lines.push(handRect(46, 4.2, '时针'));
  return `<svg xmlns="http://www.w3.org/2000/svg" ${VB}>\n${lines.join('\n')}\n</svg>`;
}

/** 飞行表: 大三角 12 点 + 粗时标 + 大数字夜光块 + 粗阔剑指针 */
function pilotSvg(): string {
  const lines: string[] = [];
  // 12 点三角(凸多边形, 走 polygon 三角化链路)
  lines.push(
    `  <polygon points="-9,-92 9,-92 0,-70" fill="#d8e6c8" data-lume="marker" data-label="12三角"/>`,
  );
  for (let h = 1; h < 12; h++) {
    const angle = h * 30;
    const big = h % 3 === 0;
    lines.push(radialRect(76, angle, big ? 9 : 6, big ? 16 : 12, big ? 'numeral' : 'marker', String(h)));
  }
  lines.push(handRect(60, 9, '分针'));
  lines.push(handRect(42, 11, '时针'));
  return `<svg xmlns="http://www.w3.org/2000/svg" ${VB}>\n${lines.join('\n')}\n</svg>`;
}

function makeDial(
  id: string,
  name: string,
  style: Dial['style'],
  baseColor: string,
  texture: Dial['texture'],
  crystal: Dial['crystal'],
  radiusMm: number,
  svg: string,
  now: number,
): Dial {
  const imported = importDialSvg(svg, id);
  return {
    id,
    name,
    style,
    baseColor,
    texture,
    crystal,
    radiusMm,
    lumeBlocks: imported.blocks,
    svgSource: svg,
    createdAt: now,
    updatedAt: now,
  };
}

export function seedDials(now = 1_733_000_000_000): Dial[] {
  return [
    makeDial('dial-diver', '深海 300M 潜水表', 'diver', '#0a2a44', 'sunburst', 'sapphire-ar', 21.5, diverSvg(), now),
    makeDial('dial-dress', '典雅正装表', 'dress', '#f2ead6', 'geneve', 'sapphire-ar', 20, dressSvg(), now + 1),
    makeDial('dial-pilot', '领航飞行表', 'pilot', '#15171a', 'flat', 'sapphire', 24, pilotSvg(), now + 2),
  ];
}

/* ----------------------------- 涂布工艺 ----------------------------- */

export const SEED_PROCESSES: CoatingProcess[] = [
  {
    id: 'proc-diver',
    name: '潜水表多层厚涂(标准)',
    phosphorId: 'ph-bgw9',
    layers: 3,
    layerThicknessUm: 60,
    referenceThicknessUm: 50,
    saturationK: 0.45,
    edgePooling: 0.12,
    thicknessCv: 0.08,
    seed: 101,
    note: '三层薄涂兼顾亮度与均匀性, 边缘轻微堆积',
  },
  {
    id: 'proc-dress',
    name: '正装表薄涂(精细)',
    phosphorId: 'ph-blue',
    layers: 2,
    layerThicknessUm: 35,
    referenceThicknessUm: 50,
    saturationK: 0.45,
    edgePooling: 0.06,
    thicknessCv: 0.05,
    seed: 202,
    note: '薄涂追求盘面整洁, 亮度让位于外观',
  },
  {
    id: 'proc-pilot',
    name: '飞行表厚涂(高亮)',
    phosphorId: 'ph-c3',
    layers: 4,
    layerThicknessUm: 70,
    referenceThicknessUm: 50,
    saturationK: 0.45,
    edgePooling: 0.18,
    thicknessCv: 0.12,
    seed: 303,
    note: '军规可读性优先, 允许可见的边缘堆积',
  },
  {
    id: 'proc-cheap',
    name: '廉价单层快涂(质检对照)',
    phosphorId: 'ph-zns',
    layers: 1,
    layerThicknessUm: 40,
    referenceThicknessUm: 50,
    saturationK: 0.45,
    edgePooling: 0.25,
    thicknessCv: 0.22,
    seed: 404,
    note: '单层、不匀、ZnS 快衰减 —— 用于演示不合格判定',
  },
];

/* ----------------------------- 充能方案 ----------------------------- */

function plan(id: string, name: string, source: LightSourceType, durationMin: number, note: string): ChargePlan {
  return {
    id,
    name,
    source,
    illuminanceLux: LIGHT_SOURCE_PARAMS[source].defaultLux,
    durationMin,
    note,
  };
}

export function seedChargePlans(): ChargePlan[] {
  return [
    plan('chg-sun30', '正午阳光 30 分钟', 'sunlight', 30, '户外佩戴后的典型充能'),
    plan('chg-desk120', '台灯 2 小时', 'desk-lamp', 120, '室内办公场景'),
    plan('chg-flash5', '手机闪光灯 5 分钟', 'phone-flash', 5, '应急补光, 照度高但时间短'),
  ];
}
