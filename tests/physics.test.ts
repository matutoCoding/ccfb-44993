import { describe, expect, it } from 'vitest';
import {
  adaptationGain,
  chargeFraction,
  coatingFactor,
  decayFraction,
  hash2u,
  hashString32,
  layerThicknessEfficiency,
  localThicknessFactor,
  nominalLuminance,
  runQc,
  scotopicBlend,
  toneMap,
  valueNoise,
  LIGHT_SOURCE_PARAMS,
} from '../src/core/physics';
import { SEED_PHOSPHORS, SEED_PROCESSES, seedDials, seedChargePlans } from '../src/core/seed';
import { importDialSvg } from '../src/core/svgImport';

const p = SEED_PHOSPHORS[0];
const proc = SEED_PROCESSES[0];
const charge = seedChargePlans()[0];
const ctx = { phosphor: p, process: proc, charge };

describe('余辉衰减', () => {
  it('t=0 归一, 单调递减, 长时间趋近 0', () => {
    expect(decayFraction(p, 0)).toBeCloseTo(1, 10);
    expect(decayFraction(p, 10)).toBeLessThan(1);
    expect(decayFraction(p, 60)).toBeLessThan(decayFraction(p, 10));
    expect(decayFraction(p, 10000)).toBeLessThan(0.01);
  });
  it('权重和为 1', () => {
    expect(p.w1 + p.w2).toBeCloseTo(1, 10);
  });
  it('快粉 ZnS 在 8h 显著弱于高端粉', () => {
    const zns = SEED_PHOSPHORS.find((x) => x.id === 'ph-zns')!;
    expect(decayFraction(zns, 480)).toBeLessThan(decayFraction(p, 480) * 0.2);
  });
});

describe('涂布系数', () => {
  it('参考厚度下单层效率为 1', () => {
    expect(layerThicknessEfficiency({ layerThicknessUm: 50, referenceThicknessUm: 50, saturationK: 0.45 })).toBeCloseTo(1, 6);
  });
  it('多层薄涂优于等总厚单层(自吸收)', () => {
    const multi = coatingFactor({ layers: 3, layerThicknessUm: 40, referenceThicknessUm: 50, saturationK: 0.45 });
    const single = coatingFactor({ layers: 1, layerThicknessUm: 120, referenceThicknessUm: 50, saturationK: 0.45 });
    expect(multi).toBeGreaterThan(single);
  });
  it('亮度链路随层数单调上升且与衰减可交换', () => {
    const f2 = nominalLuminance({ ...ctx, process: { ...proc, layers: 2 } }, 30);
    const f4 = nominalLuminance({ ...ctx, process: { ...proc, layers: 4 } }, 30);
    expect(f4).toBeGreaterThan(f2);
    // 同一时刻任意页面调用结果完全一致(纯函数)
    expect(nominalLuminance(ctx, 123)).toBe(nominalLuminance(ctx, 123));
  });
});

describe('确定性噪声(GPU 对拍基准)', () => {
  it('hash2u 与 valueNoise 可复现且范围正确', () => {
    expect(hash2u(3, 7, 101)).toBe(hash2u(3, 7, 101));
    expect(hash2u(3, 7, 101)).toBeGreaterThanOrEqual(0);
    expect(hash2u(3, 7, 101)).toBeLessThan(1);
    const n = valueNoise(1.25, -2.5, 101);
    expect(n).toBeGreaterThanOrEqual(0);
    expect(n).toBeLessThanOrEqual(1);
    expect(n).toBe(valueNoise(1.25, -2.5, 101));
  });
  it('hashString32 为稳定 u32', () => {
    expect(hashString32('b0')).toBe(hashString32('b0'));
    expect(hashString32('b0')).toBeLessThanOrEqual(0xffffffff);
  });
  it('局部厚度系数在合理区间, 边缘通常大于中心', () => {
    const center = localThicknessFactor(proc, 0, 0, 0);
    const edge = localThicknessFactor(proc, 0, 0.95, 0.95);
    expect(center).toBeGreaterThan(0.05);
    expect(edge).toBeGreaterThan(center);
  });
});

describe('充能', () => {
  it('零时间零照度 → 0, 长时阳光 → 接近 1', () => {
    expect(chargeFraction({ source: 'sunlight', illuminanceLux: 50000, durationMin: 0 })).toBe(0);
    expect(chargeFraction({ source: 'sunlight', illuminanceLux: 50000, durationMin: 600 })).toBeGreaterThan(0.99);
  });
  it('同照度同时间, 阳光充能强于台灯(效能差异)', () => {
    const sun = chargeFraction({ source: 'sunlight', illuminanceLux: 1000, durationMin: 30 });
    const lamp = chargeFraction({ source: 'desk-lamp', illuminanceLux: 1000, durationMin: 30 });
    expect(sun).toBeGreaterThan(lamp);
    expect(LIGHT_SOURCE_PARAMS.sunlight.efficacy).toBeGreaterThan(LIGHT_SOURCE_PARAMS['desk-lamp'].efficacy);
  });
});

describe('暗适应与色调映射', () => {
  it('增益从 1 上升到约 18 倍, Purkinje 混合从 0 趋近 1', () => {
    expect(adaptationGain(0)).toBeCloseTo(1, 6);
    expect(adaptationGain(120)).toBeGreaterThan(17);
    expect(scotopicBlend(0)).toBe(0);
    expect(scotopicBlend(120)).toBeGreaterThan(0.99);
  });
  it('色调映射有界且单调', () => {
    expect(toneMap(0, 0)).toBe(0);
    expect(toneMap(100, 0)).toBeLessThan(1);
    expect(toneMap(5, 10)).toBeGreaterThan(toneMap(5, 0));
  });
});

describe('种子数据与 SVG 导入', () => {
  it('三款表盘均含刻度与指针夜光块, 块几何合法', () => {
    const dials = seedDials();
    expect(dials).toHaveLength(3);
    for (const d of dials) {
      expect(d.lumeBlocks.length).toBeGreaterThan(10);
      expect(d.lumeBlocks.filter((b) => b.kind === 'hand').length).toBe(2);
      for (const b of d.lumeBlocks) {
        expect(b.radius).toBeGreaterThan(0);
        expect(b.size).toBeGreaterThan(0);
      }
    }
  });
  it('SVG 往返导入保持块数量与类别', () => {
    const d = seedDials()[0];
    const imp = importDialSvg(d.svgSource!, 'rt');
    expect(imp.blocks.length).toBe(d.lumeBlocks.length);
    expect(imp.counts.hand).toBe(2);
    expect(imp.counts.marker).toBeGreaterThan(10);
  });
  it('polygon 三角化产生顶点与凸包', () => {
    const d = seedDials().find((x) => x.style === 'pilot')!;
    const tri = d.lumeBlocks.find((b) => b.shape === 'custom')!;
    expect(tri.vertices && tri.vertices.length).toBeGreaterThanOrEqual(6);
    expect(tri.polygonPoints && tri.polygonPoints.length).toBeGreaterThanOrEqual(6);
  });
});

describe('质检', () => {
  it('潜水表标准工艺满电 8h 通过, ZnS 廉价工艺失败', () => {
    const blocks = seedDials()[0].lumeBlocks.map((b) => ({ id: b.id, label: b.label }));
    const good = runQc(ctx, blocks);
    expect(good.allPass).toBe(true);
    const badProc = SEED_PROCESSES.find((x) => x.id === 'proc-cheap')!;
    const badPhos = SEED_PHOSPHORS.find((x) => x.id === 'ph-zns')!;
    const bad = runQc({ phosphor: badPhos, process: badProc, charge: seedChargePlans()[1] }, blocks);
    expect(bad.allPass).toBe(false);
    expect(bad.failCount).toBeGreaterThan(0);
  });
});
