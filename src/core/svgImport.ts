/**
 * SVG 表盘导入器
 *
 * 约定: SVG viewBox 以表盘中心为原点、半径 100 单位(如 viewBox="-100 -100 200 200")。
 * 带 data-lume 属性的元素被提取为夜光块, 其余作为表盘外观保留原文:
 *   data-lume="marker | numeral | hand"
 *   data-label="12"  data-kind 缺省按形状推断
 * 支持 rect / circle / polygon / path。
 */
import type { LumeBlock } from './types';

const DEG = 180 / Math.PI;

/** SVG 坐标 → 极坐标(12 点为 0°, 顺时针) */
function toPolar(x: number, y: number): { angleDeg: number; radius: number } {
  return { angleDeg: Math.atan2(x, -y) * DEG, radius: Math.hypot(x, y) / 100 };
}

/** 凸多边形扇形三角化(以质心为扇心), 输出扁平 uv 顶点, 已归一化 */
function fanTriangulate(points: Array<[number, number]>): number[] {
  const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  const out: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    for (const [px, py] of [[cx, cy], a, b] as Array<[number, number]>) {
      out.push(px / 100, -py / 100); // uv: y 取负, 屏幕下为正
    }
  }
  return out;
}

/** 凸包顶点直接输出为扁平 uv 对(SDF 判定用, 保持顺序) */
function polygonPoints(points: Array<[number, number]>): number[] {
  const out: number[] = [];
  for (const [x, y] of points) out.push(x / 100, -y / 100);
  return out;
}

function num(el: Element, attr: string): number {
  return parseFloat(el.getAttribute(attr) ?? 'NaN');
}

function kindOf(el: Element): LumeBlock['kind'] {
  const v = el.getAttribute('data-lume');
  if (v === 'marker' || v === 'numeral' || v === 'hand') return v;
  return 'marker';
}

let seq = 0;
function bid(kind: string): string {
  seq += 1;
  return `imp-${kind}-${seq}`;
}

/** 解析单个 data-lume 元素为夜光块 */
function parseElement(el: Element, idPrefix: string): LumeBlock | null {
  const kind = kindOf(el);
  const label = el.getAttribute('data-label') ?? kind;
  const tag = el.tagName.toLowerCase();

  if (tag === 'rect') {
    const x = num(el, 'x');
    const y = num(el, 'y');
    const w = num(el, 'width');
    const h = num(el, 'height');
    // 矩形中心(rect 的 y 向下, 转数学坐标)
    const cx = x + w / 2;
    const cy = -(y + h / 2);
    const { angleDeg, radius } = toPolar(cx, cy);
    // 径向尺寸=较长者; 指针/刻度均沿径向放置, 渲染端自动朝向
    const radial = Math.max(w, h) / 100;
    const tangential = Math.min(w, h) / 100;
    return {
      id: `${idPrefix}-${bid(kind)}`,
      kind,
      label,
      shape: 'rect',
      // 指针以 12 点为零位, 由渲染端按表针时间旋转
      angleDeg: kind === 'hand' ? 0 : angleDeg,
      radius,
      size: radial,
      width: tangential,
      rotationDeg: 0,
    };
  }

  if (tag === 'circle') {
    const cx = num(el, 'cx');
    const cy = -num(el, 'cy');
    const r = num(el, 'r');
    const polar = toPolar(cx, cy);
    return {
      id: `${idPrefix}-${bid(kind)}`,
      kind,
      label,
      shape: 'circle',
      angleDeg: polar.angleDeg,
      radius: polar.radius,
      size: r / 100,
      width: r / 100,
      rotationDeg: 0,
    };
  }

  if (tag === 'polygon' || tag === 'path') {
    let points: Array<[number, number]> = [];
    let pathData: string | undefined;
    if (tag === 'polygon') {
      points = (el.getAttribute('points') ?? '')
        .trim()
        .split(/[\s,]+/)
        .reduce<Array<[number, number]>>((acc, _v, i, arr) => {
          if (i % 2 === 0 && i + 1 < arr.length) acc.push([parseFloat(arr[i]), parseFloat(arr[i + 1])]);
          return acc;
        }, []);
    } else {
      pathData = el.getAttribute('d') ?? '';
      // path 仅留存原文, 不做三角化(种子数据不使用)
    }
    const usePoints = points.length >= 3 ? points : null;
    const ref = usePoints
      ? ([usePoints.reduce((s, p) => s + p[0], 0) / usePoints.length,
          usePoints.reduce((s, p) => s + p[1], 0) / usePoints.length] as [number, number])
      : ([0, 0] as [number, number]);
    const polar = toPolar(ref[0], -ref[1]);
    // 外接半径用于尺寸归一
    const ext = usePoints ? Math.max(...usePoints.map((p) => Math.hypot(p[0] - ref[0], p[1] - ref[1]))) / 100 : 0.1;
    const localPts = usePoints
      ? usePoints.map((p) => [(p[0] - ref[0]) / (ext * 100), (p[1] - ref[1]) / (ext * 100)] as [number, number])
      : [];
    return {
      id: `${idPrefix}-${bid(kind)}`,
      kind,
      label,
      shape: 'custom',
      angleDeg: polar.angleDeg,
      radius: polar.radius,
      size: ext,
      width: ext,
      rotationDeg: 0,
      pathData,
      vertices: localPts.length ? fanTriangulate(localPts) : undefined,
      polygonPoints: localPts.length ? polygonPoints(localPts) : undefined,
    };
  }

  return null;
}

export interface ImportedDial {
  blocks: LumeBlock[];
  /** 按类别分组统计 */
  counts: Record<LumeBlock['kind'], number>;
}

/** 从 SVG 文本提取全部夜光块 */
export function importDialSvg(svgText: string, idPrefix = 'svg'): ImportedDial {
  seq = 0;
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const els = Array.from(doc.querySelectorAll('[data-lume]'));
  const blocks = els.map((el) => parseElement(el, idPrefix)).filter((b): b is LumeBlock => b !== null);
  const counts: Record<LumeBlock['kind'], number> = { marker: 0, numeral: 0, hand: 0 };
  for (const b of blocks) counts[b.kind] += 1;
  return { blocks, counts };
}
