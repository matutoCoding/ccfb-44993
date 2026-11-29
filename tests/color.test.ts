import { describe, expect, it } from 'vitest';
import { hexToLinear, linearToHex, linearToSrgbByte } from '../src/core/color';

describe('sRGB 与线性 RGB 互转', () => {
  it('纯红/绿/蓝各自只点亮对应通道且线性值为 1', () => {
    const red = hexToLinear('#ff0000');
    const green = hexToLinear('#00ff00');
    const blue = hexToLinear('#0000ff');
    expect(red.r).toBeCloseTo(1, 6);
    expect(red.g).toBeCloseTo(0, 6);
    expect(red.b).toBeCloseTo(0, 6);
    expect(green.g).toBeCloseTo(1, 6);
    expect(green.r).toBeCloseTo(0, 6);
    expect(green.b).toBeCloseTo(0, 6);
    // 回归: 曾出现 b 通道把 0-255 原值送入转换导致 ~570 的 bug
    expect(blue.b).toBeCloseTo(1, 6);
    expect(blue.r).toBeCloseTo(0, 6);
    expect(blue.g).toBeCloseTo(0, 6);
  });

  it('黑/白往返正确且所有通道在 [0,1]', () => {
    const white = hexToLinear('#ffffff');
    expect(white.r).toBeCloseTo(1, 6);
    expect(white.g).toBeCloseTo(1, 6);
    expect(white.b).toBeCloseTo(1, 6);
    const black = hexToLinear('#000000');
    expect(black.r + black.g + black.b).toBeCloseTo(0, 6);
    for (const c of [red(), green(), blue(), white, black]) {
      for (const v of [c.r, c.g, c.b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('hex → linear → hex 往返色差不超过 1 个量化级', () => {
    for (const hex of ['#0a2a44', '#f2ead6', '#15171a', '#3a7bd5', '#88c070']) {
      const back = linearToHex(hexToLinear(hex));
      const a = parseInt(hex.slice(1), 16);
      const b = parseInt(back.slice(1), 16);
      const dr = Math.abs(((a >> 16) & 255) - ((b >> 16) & 255));
      const dg = Math.abs(((a >> 8) & 255) - ((b >> 8) & 255));
      const db = Math.abs((a & 255) - (b & 255));
      expect(Math.max(dr, dg, db)).toBeLessThanOrEqual(1);
    }
  });

  it('linearToSrgbByte 输出 0-255 整数', () => {
    expect(linearToSrgbByte(0)).toBe(0);
    expect(linearToSrgbByte(1)).toBe(255);
    expect(linearToSrgbByte(0.5)).toBeGreaterThan(0);
    expect(linearToSrgbByte(0.5)).toBeLessThan(255);
  });
});

function red() { return hexToLinear('#ff0000'); }
function green() { return hexToLinear('#00ff00'); }
function blue() { return hexToLinear('#0000ff'); }
