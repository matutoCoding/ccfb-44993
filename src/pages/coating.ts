/** 页面 3: 涂布工艺 —— 层数/厚度/边缘堆积/厚薄不匀, 实时算涂布系数与块内亮度分布 */
import { el, card, table, button, toast, labelRow, numberField, textField, slider } from '../ui/dom';
import { repo, newId } from '../db/idb';
import {
  coatingFactor,
  decayFraction,
  formatLuminance,
  layerThicknessEfficiency,
  localThicknessFactor,
  meanLocalThicknessFactor,
  minLocalThicknessFactor,
  nominalLuminance,
  chargeFraction,
} from '../core/physics';
import type { CoatingProcess, Phosphor } from '../core/types';

export function renderCoatingPage(mount: HTMLElement): () => void {
  let list: CoatingProcess[] = [];
  let phosphors: Phosphor[] = [];
  let selectedId = '';
  let editing: CoatingProcess | null = null;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  async function load() {
    [list, phosphors] = await Promise.all([repo.processes.all(), repo.phosphors.all()]);
    if (!selectedId || !list.some((p) => p.id === selectedId)) selectedId = list[0]?.id ?? '';
    renderList();
    renderDetail();
  }

  function renderList() {
    const rows = list.map((p) => el('tr', {
      class: p.id === selectedId ? 'row-fail' : '',
      onclick: () => { selectedId = p.id; editing = null; void load(); },
      style: 'cursor:pointer',
    },
      el('td', {}, p.name),
      el('td', { class: 'num' }, `${p.layers}层`),
      el('td', { class: 'num' }, `${p.layerThicknessUm}μm`),
      el('td', { class: 'num' }, `CV ${(p.thicknessCv * 100).toFixed(0)}%`),
      el('td', { class: 'num' }, `×${coatingFactor(p).toFixed(3)}`),
    ));
    left.replaceChildren(
      card('涂布工艺库',
        table(['名称', '层数', '单层厚度', '不匀 CV', '涂布系数'], rows),
        el('div', { class: 'btn-row' }, button('新增工艺', () => {
          editing = {
            id: newId('proc'), name: '新工艺', phosphorId: phosphors[0]?.id ?? '', layers: 2,
            layerThicknessUm: 50, referenceThicknessUm: 50, saturationK: 0.45,
            edgePooling: 0.1, thicknessCv: 0.1, seed: Math.floor(Math.random() * 1000), note: '',
          };
          renderDetail();
        })),
      ),
    );
  }

  /** 块内厚度热力图(24×24, 与 GPU 同一 localThicknessFactor 噪声场) */
  function heatmap(proc: CoatingProcess): HTMLElement {
    const canvas = el('canvas', { width: 240, height: 240, style: 'border-radius:10px;width:240px;height:240px' }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    const n = 24;
    const cell = canvas.width / n;
    const vals: number[] = [];
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const u = -1 + ((ix + 0.5) / n) * 2;
        const v = -1 + ((iy + 0.5) / n) * 2;
        vals.push(localThicknessFactor(proc, 0, u, v));
      }
    }
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    vals.forEach((f, i) => {
      const t = (f - lo) / Math.max(hi - lo, 1e-6);
      const ix = i % n;
      const iy = Math.floor(i / n);
      const r = Math.round(60 + t * 195);
      const g = Math.round(120 + Math.sin(t * Math.PI) * 110);
      const b = Math.round(200 - t * 180);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(ix * cell, iy * cell, cell + 0.5, cell + 0.5);
    });
    return el('div', { style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap' },
      canvas,
      el('div', { class: 'kv' },
        el('span', { class: 'k' }, '最薄点系数'), el('span', { class: 'v mono' }, minLocalThicknessFactor(proc, 0).toFixed(3)),
        el('span', { class: 'k' }, '平均系数'), el('span', { class: 'v mono' }, meanLocalThicknessFactor(proc, 0).toFixed(3)),
        el('span', { class: 'k' }, '最厚点系数'), el('span', { class: 'v mono' }, Math.max(...vals).toFixed(3)),
        el('span', { class: 'k' }, '随机种子'), el('span', { class: 'v mono' }, String(proc.seed)),
      ),
    );
  }

  /** 厚度饱和曲线小图 */
  function satChart(proc: CoatingProcess): HTMLElement {
    const canvas = el('canvas', { width: 420, height: 200, style: 'width:100%;max-width:460px' }) as HTMLCanvasElement;
    const c = canvas.getContext('2d')!;
    const W = canvas.width, H = canvas.height, pl = 44, pb = 28, pt = 12, pr = 10;
    const points: Array<[number, number]> = [];
    for (let d = 10; d <= 120; d += 2) points.push([d, coatingFactor({ ...proc, layerThicknessUm: d })]);
    const curF = coatingFactor(proc);
    const yMax = Math.max(...points.map((p) => p[1])) * 1.1;
    const sx = (x: number) => pl + (x / 120) * (W - pl - pr);
    const sy = (y: number) => pt + (H - pt - pb) * (1 - y / yMax);
    c.clearRect(0, 0, W, H);
    c.strokeStyle = 'rgba(140,160,190,0.2)';
    c.beginPath(); c.moveTo(pl, pt); c.lineTo(pl, H - pb); c.lineTo(W - pr, H - pb); c.stroke();
    c.strokeStyle = '#4fd1c5'; c.lineWidth = 2;
    c.beginPath();
    points.forEach(([x, y], i) => i ? c.lineTo(sx(x), sy(y)) : c.moveTo(sx(x), sy(y)));
    c.stroke();
    c.fillStyle = '#ffc86e';
    c.beginPath(); c.arc(sx(proc.layerThicknessUm), sy(curF), 4, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#93a3b8'; c.font = '11px system-ui';
    c.fillText('厚度 μm', W - 60, H - 8);
    c.save(); c.translate(12, H / 2); c.rotate(-Math.PI / 2); c.fillText('涂布系数 F', 0, 0); c.restore();
    return canvas;
  }

  /** 仅刷新动态区, 不重建表单(保证滑块拖拽不中断) */
  function renderDynamic(proc: CoatingProcess) {
    const ph = phosphors.find((p) => p.id === proc.phosphorId) ?? phosphors[0];
    const fullCharge = { source: 'sunlight' as const, illuminanceLux: 50000, durationMin: 600 };
    const curF = coatingFactor(proc);
    const dyn = document.getElementById('coating-dynamic');
    if (!dyn || !ph) return;
    dyn.replaceChildren(
      card('实时计算口径',
        el('div', { class: 'kv' },
          el('span', { class: 'k' }, '单层效率 g(d)'), el('span', { class: 'v mono' }, layerThicknessEfficiency(proc).toFixed(4)),
          el('span', { class: 'k' }, '总涂布系数 F'), el('span', { class: 'v mono' }, `×${curF.toFixed(4)}`),
          el('span', { class: 'k' }, '满电充能分数'), el('span', { class: 'v mono' }, `${(chargeFraction(fullCharge) * 100).toFixed(1)}%`),
          el('span', { class: 'k' }, '8h 衰减系数'), el('span', { class: 'v mono' }, decayFraction(ph, 480).toFixed(4)),
        ),
        el('div', { class: 'section-gap' }),
        table(['时刻', '名义亮度(满电)'],
          [0, 10, 60, 480].map((t) => el('tr', {},
            el('td', {}, t === 0 ? 't=0' : `${t} 分钟`),
            el('td', { class: 'num' }, formatLuminance(nominalLuminance({ phosphor: ph, process: proc, charge: fullCharge as never }, t)))))),
      ),
      card('单层厚度 → 涂布系数(饱和曲线)', satChart(proc)),
      card('块内厚度分布热力图(与渲染同一噪声场)', heatmap(proc)),
    );
  }

  function renderDetail() {
    const proc = editing ?? list.find((x) => x.id === selectedId) ?? null;
    if (!proc) { right.replaceChildren(card('详情', el('p', { class: 'muted' }, '请选择或新增工艺'))); return; }
    const isNew = editing !== null;
    // 表单内编辑: 写 editing 并只刷新动态区
    const patch = (p: Partial<CoatingProcess>) => {
      editing = { ...proc, ...p };
      renderDynamic(editing);
    };

    right.replaceChildren(
      card(isNew ? '新增涂布工艺' : `编辑: ${proc.name}`,
        labelRow('工艺名称', textField(proc.name, (v) => patch({ name: v }))),
        labelRow('绑定夜光粉', el('select', {
          onchange: (e: Event) => patch({ phosphorId: (e.target as HTMLSelectElement).value }),
        }, ...phosphors.map((p) => el('option', { value: p.id, selected: p.id === proc.phosphorId }, p.name)))),
        el('h4', {}, '层数与厚度'),
        labelRow('涂布层数', numberField(proc.layers, (v) => patch({ layers: Math.max(1, Math.round(v)) }))),
        slider({ min: 10, max: 120, step: 1, value: proc.layerThicknessUm, unit: 'μm', onInput: (v) => patch({ layerThicknessUm: v }) }),
        labelRow('基准厚度 Tref (μm)', numberField(proc.referenceThicknessUm, (v) => patch({ referenceThicknessUm: v }))),
        labelRow('厚度饱和系数 k', numberField(proc.saturationK, (v) => patch({ saturationK: v }), 0.05)),
        el('h4', {}, '边缘堆积与厚薄不匀'),
        slider({ min: 0, max: 0.5, step: 0.01, value: proc.edgePooling, format: (v) => `${(v * 100).toFixed(0)}%`, onInput: (v) => patch({ edgePooling: v }) }),
        slider({ min: 0, max: 0.4, step: 0.01, value: proc.thicknessCv, format: (v) => `CV ${(v * 100).toFixed(0)}%`, onInput: (v) => patch({ thicknessCv: v }) }),
        labelRow('随机种子', numberField(proc.seed, (v) => patch({ seed: Math.round(v) }))),
        labelRow('备注', textField(proc.note, (v) => patch({ note: v }))),
        el('div', { class: 'btn-row' },
          button('保存', async () => {
            await repo.processes.save(editing ?? proc);
            toast(`已保存 ${(editing ?? proc).name}`);
            editing = null;
            await load();
          }),
          isNew ? button('取消', () => { editing = null; renderDetail(); }, 'ghost') :
            button('删除', async () => {
              await repo.processes.remove(proc.id);
              selectedId = '';
              await load();
            }, 'danger'),
        ),
      ),
      el('div', { id: 'coating-dynamic' }),
    );
    renderDynamic(proc);
  }

  void load();
  return () => {};
}
