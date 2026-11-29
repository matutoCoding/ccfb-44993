/**
 * GPU↔CPU 物理对拍
 *
 * 同一组输入并行跑 WGSL compute 与 src/core/physics.ts, 逐字段比较相对误差。
 * 质检页与暗处预览页会展示对拍结果; CI 中也有 vitest 单测覆盖公式形状。
 */
import { getGpuDevice } from './device';
import { PHYSICS_WGSL } from './wgsl/physics.wgsl';
import {
  adaptationGain,
  chargeFraction,
  coatingFactor,
  decayFraction,
  localThicknessFactorPhase,
  nominalLuminance,
  scotopicBlend,
  toneMap,
} from '../core/physics';
import type { Phosphor } from '../core/types';

export interface ParityField {
  key: string;
  maxRelError: number;
  maxAbsError: number;
}

export interface ParityReport {
  ok: boolean;
  sampleCount: number;
  fields: ParityField[];
}

/** 每个测试点的输入(20 个 f32/uint 槽位) */
const FIELDS = [
  'decay',
  'coatingFactor',
  'localFactor',
  'charge',
  'nominal',
  'localLum',
  'adaptGain',
  'scotopicBlend',
  'toneMap',
] as const;

const COMPUTE_WGSL = /* wgsl */ `
${PHYSICS_WGSL}

struct Inputs {
  seed: u32,
  phase: u32,
  pad0: f32,
  pad1: f32,
  u: f32,
  v: f32,
  tMin: f32,
  tAdapt: f32,
  efficacy: f32,
  lux: f32,
  chargeMin: f32,
  baseLum: f32,
  layers: f32,
  layerThickness: f32,
  refThickness: f32,
  k: f32,
  edgePooling: f32,
  cv: f32,
  w1: f32,
  w2: f32,
  tau1: f32,
  tau2: f32,
};

struct Outputs {
  vals: array<f32, 9>,
};

@group(0) @binding(0) var<uniform> inp: Inputs;
@group(0) @binding(1) var<storage, read_write> out: Outputs;

@compute @workgroup_size(1)
fn main() {
  let decay = decayFraction(inp.w1, inp.w2, inp.tau1, inp.tau2, inp.tMin);
  let coatF = coatingFactor(inp.layers, inp.layerThickness, inp.refThickness, inp.k);
  let localF = localThicknessFactor(inp.edgePooling, inp.cv, inp.seed, inp.phase, inp.u, inp.v);
  let chg = chargeFraction(inp.efficacy, inp.lux, inp.chargeMin);
  let nom = nominalLuminance(inp.baseLum, coatF, chg, inp.w1, inp.w2, inp.tau1, inp.tau2, inp.tMin);
  let localL = nom * localF;
  out.vals[0] = decay;
  out.vals[1] = coatF;
  out.vals[2] = localF;
  out.vals[3] = chg;
  out.vals[4] = nom;
  out.vals[5] = localL;
  out.vals[6] = adaptationGain(inp.tAdapt);
  out.vals[7] = scotopicBlend(inp.tAdapt);
  out.vals[8] = toneMap(nom, inp.tAdapt);
}
`;

interface CaseInput {
  seed: number;
  phase: number;
  u: number;
  v: number;
  tMin: number;
  tAdapt: number;
  efficacy: number;
  lux: number;
  chargeMin: number;
  baseLum: number;
  layers: number;
  layerThickness: number;
  refThickness: number;
  k: number;
  edgePooling: number;
  cv: number;
  w1: number;
  w2: number;
  tau1: number;
  tau2: number;
}

/** 固定测试点: 覆盖 t=0、整夜、块内边角、典型工艺参数 */
function buildCases(p: Phosphor, procSeed: number): CaseInput[] {
  const cases: CaseInput[] = [];
  const ts = [0, 1, 10, 30, 60, 120, 240, 480];
  const uvs: Array<[number, number]> = [
    [0, 0],
    [0.5, -0.5],
    [-0.9, 0.9],
    [1, 1],
  ];
  for (const tMin of ts) {
    for (const [u, v] of uvs) {
      cases.push({
        seed: procSeed,
        phase: 17,
        u,
        v,
        tMin,
        tAdapt: tMin === 0 ? 0 : Math.min(tMin, 30),
        efficacy: 0.8,
        lux: 2000,
        chargeMin: 30,
        baseLum: p.baseLuminance,
        layers: 3,
        layerThickness: 60,
        refThickness: 50,
        k: 0.45,
        edgePooling: 0.12,
        cv: 0.1,
        w1: p.w1,
        w2: p.w2,
        tau1: p.tau1,
        tau2: p.tau2,
      });
    }
  }
  return cases;
}

const CASE_FLOATS = 22;

export async function runParityCheck(phosphor: Phosphor, processSeed: number): Promise<ParityReport> {
  const device = await getGpuDevice();
  const cases = buildCases(phosphor, processSeed);
  const module = device.createShaderModule({ code: COMPUTE_WGSL });
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });

  const maxErr: Record<string, { rel: number; abs: number }> = Object.fromEntries(
    FIELDS.map((f) => [f, { rel: 0, abs: 0 }]),
  );

  for (const c of cases) {
    const inputArr = new Float32Array(CASE_FLOATS);
    // u32 与 f32 同宽, 直接写位模式槽位
    inputArr[0] = new Float32Array(new Uint32Array([c.seed]).buffer)[0];
    inputArr[1] = new Float32Array(new Uint32Array([c.phase]).buffer)[0];
    inputArr[4] = c.u;
    inputArr[5] = c.v;
    inputArr[6] = c.tMin;
    inputArr[7] = c.tAdapt;
    inputArr[8] = c.efficacy;
    inputArr[9] = c.lux;
    inputArr[10] = c.chargeMin;
    inputArr[11] = c.baseLum;
    inputArr[12] = c.layers;
    inputArr[13] = c.layerThickness;
    inputArr[14] = c.refThickness;
    inputArr[15] = c.k;
    inputArr[16] = c.edgePooling;
    inputArr[17] = c.cv;
    inputArr[18] = c.w1;
    inputArr[19] = c.w2;
    inputArr[20] = c.tau1;
    inputArr[21] = c.tau2;

    const inBuf = device.createBuffer({
      size: inputArr.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(inBuf, 0, inputArr);

    const outBuf = device.createBuffer({
      size: FIELDS.length * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const readBuf = device.createBuffer({
      size: FIELDS.length * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: inBuf } },
        { binding: 1, resource: { buffer: outBuf } },
      ],
    }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(outBuf, 0, readBuf, 0, readBuf.size);
    device.queue.submit([encoder.finish()]);

    await readBuf.mapAsync(GPUMapMode.READ);
    const gpuVals = new Float32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();

    // CPU 参考(physics.ts, f64)
    const procLike = {
      layers: c.layers,
      layerThicknessUm: c.layerThickness,
      referenceThicknessUm: c.refThickness,
      saturationK: c.k,
      edgePooling: c.edgePooling,
      thicknessCv: c.cv,
      seed: c.seed,
    };
    const phosLike = { w1: c.w1, w2: c.w2, tau1: c.tau1, tau2: c.tau2, baseLuminance: c.baseLum };
    const planLike = { source: 'phone-flash' as const, illuminanceLux: c.lux, durationMin: c.chargeMin };
    const coatF = coatingFactor(procLike);
    // WGSL compute 直接使用 inp.phase 作为噪声相位, CPU 端走同口径的 phase 版函数
    const localF = localThicknessFactorPhase(procLike, c.phase, c.u, c.v);
    const chg = chargeFraction(planLike);
    const decay = decayFraction(phosLike, c.tMin);
    const nom = nominalLuminance(
      { phosphor: phosLike as Phosphor, process: procLike as never, charge: planLike as never },
      c.tMin,
    );
    const cpuVals = [
      decay,
      coatF,
      localF,
      chg,
      nom,
      nom * localF,
      adaptationGain(c.tAdapt),
      scotopicBlend(c.tAdapt),
      toneMap(nom, c.tAdapt),
    ];

    FIELDS.forEach((key, i) => {
      const g = gpuVals[i];
      const v = cpuVals[i];
      const absErr = Math.abs(g - v);
      const relErr = v !== 0 ? absErr / Math.max(Math.abs(v), 1e-12) : absErr;
      maxErr[key].rel = Math.max(maxErr[key].rel, relErr);
      maxErr[key].abs = Math.max(maxErr[key].abs, absErr);
    });

    inBuf.destroy();
    outBuf.destroy();
    readBuf.destroy();
  }

  const fields: ParityField[] = FIELDS.map((key) => ({
    key,
    maxRelError: maxErr[key].rel,
    maxAbsError: maxErr[key].abs,
  }));
  // f32 对 f64 的合理容差
  const ok = fields.every((f) => f.maxRelError < 1e-4);
  return { ok, sampleCount: cases.length, fields };
}
