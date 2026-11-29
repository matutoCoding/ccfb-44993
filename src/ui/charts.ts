/** Canvas 2D 折线图(衰减曲线/充能曲线), 支持对数 Y 轴与参考时刻标记 */
import { el } from './dom';

export interface ChartSeries {
  label: string;
  color: string;
  points: Array<[number, number]>;
  dashed?: boolean;
}

export interface ChartOpts {
  xLabel: string;
  yLabel: string;
  logY?: boolean;
  yMin?: number;
  height?: number;
  /** 参考时刻竖线(如 10min/60min/480min) */
  markers?: Array<{ x: number; label: string }>;
  /** 阈值横线 */
  threshold?: { y: number; label: string };
  formatX?: (v: number) => string;
  formatY?: (v: number) => string;
}

export function lineChart(series: ChartSeries[], opts: ChartOpts): HTMLElement {
  const height = opts.height ?? 260;
  const canvas = el('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const wrap = el('div', { class: 'chart-wrap' }, canvas);

  const draw = () => {
    const dpr = Math.min(window.devicePixelRatio ?? 1, 2);
    const w = wrap.clientWidth || 600;
    canvas.width = w * dpr;
    canvas.height = height * dpr;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const padL = 64;
    const padR = 16;
    const padT = 18;
    const padB = 40;
    const plotW = w - padL - padR;
    const plotH = height - padT - padB;

    const allPts = series.flatMap((s) => s.points);
    if (!allPts.length) return;
    const xMax = Math.max(...allPts.map((p) => p[0]));
    let yMin = opts.yMin;
    let yMax = Math.max(...allPts.map((p) => p[1]), opts.threshold?.y ?? 0);
    if (opts.logY) {
      yMin = yMin ?? Math.min(...allPts.filter((p) => p[1] > 0).map((p) => p[1])) * 0.8;
      yMax = Math.max(yMax, yMin * 10);
    } else {
      yMin = yMin ?? 0;
    }

    const sx = (x: number) => padL + (x / xMax) * plotW;
    const sy = (y: number) => {
      if (opts.logY) {
        const lo = Math.log10(yMin!);
        const hi = Math.log10(yMax);
        return padT + plotH - ((Math.log10(Math.max(y, yMin!)) - lo) / (hi - lo)) * plotH;
      }
      return padT + plotH - ((y - yMin!) / (yMax - yMin!)) * plotH;
    };

    // 网格
    ctx.strokeStyle = 'rgba(140,160,190,0.16)';
    ctx.fillStyle = 'rgba(180,195,215,0.75)';
    ctx.font = '11px system-ui';
    ctx.lineWidth = 1;
    const yTicks = 5;
    for (let i = 0; i <= yTicks; i++) {
      const yv = opts.logY
        ? Math.pow(10, Math.log10(yMin!) + (i / yTicks) * (Math.log10(yMax) - Math.log10(yMin!)))
        : yMin! + (i / yTicks) * (yMax - yMin!);
      const yy = sy(yv);
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      ctx.fillText(opts.formatY ? opts.formatY(yv) : yv.toExponential(1), 6, yy + 3);
    }
    const xTicks = 6;
    for (let i = 0; i <= xTicks; i++) {
      const xv = (i / xTicks) * xMax;
      ctx.fillText(opts.formatX ? opts.formatX(xv) : `${Math.round(xv)}`, sx(xv) - 12, height - 14);
    }

    // 参考时刻
    if (opts.markers) {
      ctx.strokeStyle = 'rgba(255,200,110,0.5)';
      ctx.setLineDash([4, 4]);
      for (const m of opts.markers) {
        const xx = sx(m.x);
        ctx.beginPath();
        ctx.moveTo(xx, padT);
        ctx.lineTo(xx, padT + plotH);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,200,110,0.9)';
        ctx.fillText(m.label, xx - 16, padT + 12);
        ctx.fillStyle = 'rgba(180,195,215,0.75)';
      }
      ctx.setLineDash([]);
    }

    // 阈值线
    if (opts.threshold) {
      ctx.strokeStyle = 'rgba(255,90,90,0.8)';
      ctx.setLineDash([6, 4]);
      const yy = sy(opts.threshold.y);
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,110,110,0.95)';
      ctx.fillText(opts.threshold.label, padL + 6, yy - 4);
    }

    // 数据线
    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.setLineDash(s.dashed ? [5, 4] : []);
      ctx.beginPath();
      s.points.forEach(([x, y], i) => {
        const px = sx(x);
        const py = sy(y);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 图例
    ctx.font = '12px system-ui';
    let lx = padL;
    series.forEach((s) => {
      ctx.fillStyle = s.color;
      ctx.fillRect(lx, height - 30, 18, 3);
      ctx.fillStyle = 'rgba(200,210,225,0.9)';
      ctx.fillText(s.label, lx + 24, height - 27);
      lx += ctx.measureText(s.label).width + 60;
    });
    ctx.fillStyle = 'rgba(160,175,195,0.8)';
    ctx.fillText(opts.xLabel, padL + plotW - 60, height - 2);
    ctx.save();
    ctx.translate(14, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(opts.yLabel, 0, 0);
    ctx.restore();
  };

  requestAnimationFrame(draw);
  return wrap;
}
