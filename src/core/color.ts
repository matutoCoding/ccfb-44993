/** 颜色工具: sRGB hex 与线性 RGB 互转(物理与渲染共用) */
import type { RGB } from './types';

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export function hexToLinear(hex: string): RGB {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return {
    r: srgbToLinear(((n >> 16) & 255) / 255),
    g: srgbToLinear(((n >> 8) & 255) / 255),
    b: srgbToLinear((n & 255) / 255),
  };
}

export function linearToHex(c: RGB): string {
  const to = (v: number) =>
    Math.round(Math.min(1, Math.max(0, linearToSrgb(v))) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(c.r)}${to(c.g)}${to(c.b)}`;
}

/** 线性 RGB → 0-255 sRGB 分量 */
export function linearToSrgbByte(c: number): number {
  return Math.round(Math.min(1, Math.max(0, linearToSrgb(c))) * 255);
}

export function rgbCss(c: RGB, alpha = 1): string {
  return `rgba(${linearToSrgbByte(c.r)}, ${linearToSrgbByte(c.g)}, ${linearToSrgbByte(c.b)}, ${alpha})`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
