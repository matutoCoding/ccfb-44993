/**
 * WGSL 物理镜像 —— 与 src/core/physics.ts 逐函数同构。
 * 改任何公式必须两边同步, 由 src/gpu/parity.ts 的 GPU↔CPU 对拍守护。
 * 以纯字符串导出, 供渲染与对拍 compute shader 拼接复用。
 */
export const PHYSICS_WGSL = /* wgsl */ `
// ===== 1. 余辉衰减(双指数), 对应 decayFraction =====
fn decayFraction(w1: f32, w2: f32, tau1: f32, tau2: f32, tMin: f32) -> f32 {
  let t = max(0.0, tMin);
  return w1 * exp(-t / tau1) + w2 * exp(-t / tau2);
}

// ===== 2. 涂布: 厚度饱和效率与层数系数 =====
fn layerThicknessEfficiency(layerThickness: f32, refThickness: f32, k: f32) -> f32 {
  let num = 1.0 - exp(-layerThickness / (k * refThickness));
  let den = 1.0 - exp(-1.0 / k);
  return num / den;
}

fn coatingFactor(layers: f32, layerThickness: f32, refThickness: f32, k: f32) -> f32 {
  return layers * layerThicknessEfficiency(layerThickness, refThickness, k);
}

// ===== 确定性哈希噪声, 与 TS hash2u/valueNoise 位级对应 =====
fn hash2u(cx: u32, cy: u32, seed: u32) -> f32 {
  var h = cx * 374761393u;
  h = h + cy * 668265263u;
  h = h + seed * 2246822519u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return f32(h & 0x00ffffffu) / 16777216.0;
}

fn valueNoise(x: f32, y: f32, seed: u32) -> f32 {
  let fx0 = floor(x);
  let fy0 = floor(y);
  let x0 = i32(fx0);
  let y0 = i32(fy0);
  let fx = x - fx0;
  let fy = y - fy0;
  let sx = fx * fx * (3.0 - 2.0 * fx);
  let sy = fy * fy * (3.0 - 2.0 * fy);
  let n00 = hash2u(u32(x0), u32(y0), seed);
  let n10 = hash2u(u32(x0 + 1), u32(y0), seed);
  let n01 = hash2u(u32(x0), u32(y0 + 1), seed);
  let n11 = hash2u(u32(x0 + 1), u32(y0 + 1), seed);
  let nx0 = n00 + (n10 - n00) * sx;
  let nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

fn localThicknessFactor(edgePooling: f32, cv: f32, seed: u32, phase: u32, u: f32, v: f32) -> f32 {
  let edge = smoothstep(0.7, 1.0, length(vec2f(u, v)));
  let n = valueNoise(u * 4.0 + f32(phase), v * 4.0 + f32(phase), seed) * 2.0 - 1.0;
  return clamp(1.0 + edgePooling * edge + cv * n, 0.05, 3.0);
}

// ===== 3. 充能: 光源效能 × 照度 × 时间, 饱和充电 =====
fn chargeFraction(efficacy: f32, lux: f32, minutes: f32) -> f32 {
  let x = (efficacy * lux * max(0.0, minutes)) / 300000.0;
  return 1.0 - exp(-x);
}

// ===== 4. 亮度总链路(名义/局部) =====
fn nominalLuminance(baseLum: f32, coatF: f32, chargeF: f32,
                    w1: f32, w2: f32, tau1: f32, tau2: f32, tMin: f32) -> f32 {
  return baseLum * coatF * chargeF * decayFraction(w1, w2, tau1, tau2, tMin);
}

// ===== 5. 暗适应 / Purkinje / 色调映射 =====
fn adaptationGain(tAdaptMin: f32) -> f32 {
  return 1.0 + 17.0 * (1.0 - exp(-max(0.0, tAdaptMin) / 8.0));
}

fn scotopicBlend(tAdaptMin: f32) -> f32 {
  return 1.0 - exp(-max(0.0, tAdaptMin) / 6.0);
}

fn perceivedColor(col: vec3f, tAdaptMin: f32) -> vec3f {
  let b = scotopicBlend(tAdaptMin);
  let w = vec3f(0.10, 0.85, 0.45);
  let tint = vec3f(0.45, 0.78, 1.0);
  let scot = dot(col, w);
  return col * (1.0 - b) + scot * tint * b;
}

fn toneMap(luminance: f32, tAdaptMin: f32) -> f32 {
  return 1.0 - exp(-(luminance * adaptationGain(tAdaptMin)) / 8.0);
}

fn linearToSrgb(c: f32) -> f32 {
  if (c <= 0.0031308) { return c * 12.92; }
  return 1.055 * pow(clamp(c, 0.0, 1.0), 1.0 / 2.4) - 0.055;
}
`;
