/** 页面 2: 夜光粉库 —— 录入/编辑颜色、粒径、初始亮度、双指数衰减参数 */
import { el, card, table, button, badge, toast, labelRow, numberField, textField, colorField } from '../ui/dom';
import { lineChart } from '../ui/charts';
import { repo, newId } from '../db/idb';
import { hexToLinear, linearToHex } from '../core/color';
import {
  coatingFactor,
  chargeFraction,
  decayFraction,
  formatLuminance,
  nominalLuminance,
} from '../core/physics';
import type { Phosphor } from '../core/types';

const CHECK_TS = [0, 10, 60, 480];

export function renderPhosphorPage(mount: HTMLElement): () => void {
  let list: Phosphor[] = [];
  let selectedId = '';
  let editing: Phosphor | null = null;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  async function load() {
    list = await repo.phosphors.all();
    if (!selectedId || !list.some((p) => p.id === selectedId)) selectedId = list[0]?.id ?? '';
    renderList();
    renderDetail();
  }

  function renderList() {
    const rows = list.map((p) => el('tr', {
      class: p.id === selectedId ? 'row-fail' : '',
      onclick: () => { selectedId = p.id; editing = null; load(); },
      style: 'cursor:pointer',
    },
      el('td', {}, el('span', { class: 'swatch', style: `background:${linearToHex(p.color)}` })),
      el('td', {}, p.name),
      el('td', { class: 'num' }, `${p.particleSizeUm} μm`),
      el('td', { class: 'num' }, formatLuminance(p.baseLuminance)),
      el('td', {}, badge(`${(decayFraction(p, 480) * 100).toFixed(1)}%@8h`, decayFraction(p, 480) > 0.05 ? 'ok' : 'muted')),
    ));
    left.replaceChildren(
      card('夜光粉库',
        table(['', '名称', '粒径 D50', '初始亮度', '8h 余辉'], rows),
        el('div', { class: 'btn-row' },
          button('新增夜光粉', () => {
            editing = {
              id: newId('ph'), name: '新夜光粉', color: { r: 0.3, g: 0.9, b: 0.5 }, particleSizeUm: 20,
              baseLuminance: 2.0, w1: 0.6, w2: 0.4, tau1: 25, tau2: 400, note: '',
            };
            renderDetail();
          }),
        ),
      ),
    );
  }

  function renderDetail() {
    const p = editing ?? list.find((x) => x.id === selectedId) ?? null;
    if (!p) { right.replaceChildren(card('详情', el('p', { class: 'muted' }, '请选择或新增夜光粉'))); return; }
    const isNew = editing !== null;

    const set = (patch: Partial<Phosphor>) => {
      editing = { ...p, ...patch };
      renderDetail();
    };

    // 衰减曲线(所有粉叠加对比, 高亮当前)
    const series = list.map((q) => ({
      label: q.name,
      color: linearToHex(q.color),
      dashed: q.id !== p.id,
      points: Array.from({ length: 97 }, (_, i) => {
        const t = i * 5;
        return [t, q.baseLuminance * decayFraction(q, t)] as [number, number];
      }),
    }));

    // 关键时间点数值(口径 = nominalLuminance, 用中性单位涂布/满电以便只看衰减差异)
    const unitProc = { layers: 1, layerThicknessUm: 50, referenceThicknessUm: 50, saturationK: 0.45, edgePooling: 0, thicknessCv: 0, seed: 1 };
    const fullCharge = { source: 'sunlight' as const, illuminanceLux: 50000, durationMin: 600 };
    const valueRows = CHECK_TS.map((t) => {
      const lum = nominalLuminance(
        { phosphor: p, process: unitProc as never, charge: fullCharge as never },
        t,
      );
      return el('tr', {},
        el('td', {}, t === 0 ? 't=0' : `${t} 分钟`),
        el('td', { class: 'num' }, decayFraction(p, t).toFixed(4)),
        el('td', { class: 'num' }, formatLuminance(lum)),
      );
    });

    right.replaceChildren(
      card(isNew ? '新增夜光粉' : `编辑: ${p.name}`,
        labelRow('名称', textField(p.name, (v) => set({ name: v }))),
        labelRow('发光颜色(sRGB)', colorField(linearToHex(p.color), (hex) => set({ color: hexToLinear(hex) }))),
        labelRow('粒径 D50 (μm)', numberField(p.particleSizeUm, (v) => set({ particleSizeUm: v }))),
        labelRow('单位初始亮度 cd/m²', numberField(p.baseLuminance, (v) => set({ baseLuminance: v }))),
        el('h4', {}, '双指数衰减  f(t) = w1·e^(−t/τ1) + w2·e^(−t/τ2)'),
        labelRow('快分量权重 w1', numberField(p.w1, (v) => set({ w1: v, w2: 1 - v }), 0.01)),
        labelRow('慢分量权重 w2', numberField(p.w2, (v) => set({ w2: v, w1: 1 - v }), 0.01)),
        labelRow('快时间常数 τ1 (min)', numberField(p.tau1, (v) => set({ tau1: v }))),
        labelRow('慢时间常数 τ2 (min)', numberField(p.tau2, (v) => set({ tau2: v }))),
        labelRow('备注', textField(p.note, (v) => set({ note: v }))),
        el('p', { class: 'muted', style: 'font-size:12px' },
          `校验: w1+w2=${(p.w1 + p.w2).toFixed(2)}; 涂布系数(单位)=${coatingFactor(unitProc).toFixed(3)}; 满电分数=${(chargeFraction(fullCharge) * 100).toFixed(1)}%`),
        el('div', { class: 'btn-row' },
          button('保存', async () => {
            if (Math.abs(p.w1 + p.w2 - 1) > 0.001) { toast('w1 + w2 必须等于 1'); return; }
            await repo.phosphors.save(p);
            toast(`已保存 ${p.name}`);
            editing = null;
            await load();
          }),
          isNew ? button('取消', () => { editing = null; renderDetail(); }, 'ghost') : null,
          !isNew ? button('删除', async () => {
            if (list.length <= 1) { toast('至少保留一种夜光粉'); return; }
            await repo.phosphors.remove(p.id);
            toast('已删除');
            selectedId = '';
            await load();
          }, 'danger') : null,
        ),
      ),
      card('余辉衰减曲线(单位涂布、满电口径)',
        lineChart(series, {
          xLabel: '关灯后 (分钟)', yLabel: '亮度 cd/m²', logY: true,
          markers: CHECK_TS.filter((t) => t > 0).map((t) => ({ x: t, label: `${t}m` })),
          formatY: (v) => v >= 1 ? v.toFixed(2) : v.toExponential(1),
        }),
      ),
      card('关键时刻数值(与渲染/质检同公式)', table(['时刻', '衰减系数', '亮度'], valueRows)),
    );
  }

  void load();
  return () => {};
}
