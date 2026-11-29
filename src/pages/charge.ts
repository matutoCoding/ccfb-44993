/** 页面 4: 充能衰减 —— 光源类型/照度/时间 → 充能分数; 关灯后双指数衰减时间线 */
import { el, card, table, button, toast, labelRow, numberField, textField, selectField } from '../ui/dom';
import { lineChart } from '../ui/charts';
import { repo, newId } from '../db/idb';
import {
  CHARGE_SATURATION,
  LIGHT_SOURCE_PARAMS,
  chargeFraction,
  decayFraction,
  formatLuminance,
  nominalLuminance,
} from '../core/physics';
import type { ChargePlan, LightSourceType } from '../core/types';
import { loadSharedContext } from '../state/store';

const SOURCES: LightSourceType[] = ['sunlight', 'desk-lamp', 'phone-flash'];
const SOURCE_COLOR: Record<LightSourceType, string> = {
  sunlight: '#ffc86e',
  'desk-lamp': '#7aa2ff',
  'phone-flash': '#4fd1c5',
};

export function renderChargePage(mount: HTMLElement): () => void {
  let plans: ChargePlan[] = [];
  let selectedId = '';
  let editing: ChargePlan | null = null;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  async function load() {
    [plans] = await Promise.all([repo.chargePlans.all()]);
    if (!selectedId || !plans.some((p) => p.id === selectedId)) selectedId = plans[0]?.id ?? '';
    renderList();
    renderDetail();
  }

  function renderList() {
    const rows = plans.map((p) => el('tr', {
      class: p.id === selectedId ? 'row-fail' : '',
      onclick: () => { selectedId = p.id; editing = null; void load(); },
      style: 'cursor:pointer',
    },
      el('td', {}, p.name),
      el('td', {}, LIGHT_SOURCE_PARAMS[p.source].label),
      el('td', { class: 'num' }, `${p.illuminanceLux} lux`),
      el('td', { class: 'num' }, `${p.durationMin} min`),
      el('td', { class: 'num' }, `${(chargeFraction(p) * 100).toFixed(1)}%`),
    ));
    left.replaceChildren(
      card('充能方案库',
        table(['名称', '光源', '照度', '时长', '充能分数'], rows),
        el('div', { class: 'btn-row' }, button('新增方案', () => {
          editing = { id: newId('chg'), name: '新方案', source: 'desk-lamp', illuminanceLux: 500, durationMin: 60, note: '' };
          renderDetail();
        })),
      ),
    );
  }

  async function renderDetail() {
    const plan = editing ?? plans.find((x) => x.id === selectedId) ?? null;
    if (!plan) { right.replaceChildren(card('详情', el('p', { class: 'muted' }, '请选择或新增方案'))); return; }
    const isNew = editing !== null;
    const set = (patch: Partial<ChargePlan>) => { editing = { ...plan, ...patch }; renderDetail(); };
    const shared = await loadSharedContext();
    const ph = shared.phosphor;
    const proc = shared.process;

    // 三光源充能曲线(同照度随时间; 固定当前照度对比效能差异)
    const chargeSeries = SOURCES.map((src) => ({
      label: LIGHT_SOURCE_PARAMS[src].label,
      color: SOURCE_COLOR[src],
      points: Array.from({ length: 61 }, (_, i) => {
        const t = i * 5;
        const q = chargeFraction({ source: src, illuminanceLux: plan.illuminanceLux, durationMin: t });
        return [t, q] as [number, number];
      }),
    }));

    // 衰减时间线: 当前粉 × 当前工艺 × 当前方案(本页选中)
    const ctx = { phosphor: ph, process: proc, charge: plan };
    const decaySeries = [
      {
        label: '名义亮度',
        color: linearHex(ph),
        points: Array.from({ length: 97 }, (_, i) => {
          const t = i * 5;
          return [t, nominalLuminance(ctx, t)] as [number, number];
        }),
      },
    ];

    const checkRows = [0, 10, 60, 480].map((t) => el('tr', {},
      el('td', {}, t === 0 ? 't=0(刚关灯)' : `t=${t} 分钟`),
      el('td', { class: 'num' }, decayFraction(ph, t).toFixed(4)),
      el('td', { class: 'num' }, formatLuminance(nominalLuminance(ctx, t))),
      el('td', { class: 'num' }, formatLuminance(sharedLum(shared, plan, t))),
    ));

    right.replaceChildren(
      card(isNew ? '新增充能方案' : `编辑: ${plan.name}`,
        labelRow('方案名称', textField(plan.name, (v) => set({ name: v }))),
        labelRow('光源类型', selectField(plan.source, SOURCES.map((s) => ({ value: s, label: LIGHT_SOURCE_PARAMS[s].label })),
          (v) => set({ source: v as LightSourceType, illuminanceLux: LIGHT_SOURCE_PARAMS[v as LightSourceType].defaultLux }))),
        labelRow('照度 (lux)', numberField(plan.illuminanceLux, (v) => set({ illuminanceLux: Math.max(0, v) }))),
        labelRow('照射时长 (分钟)', numberField(plan.durationMin, (v) => set({ durationMin: Math.max(0, v) }))),
        labelRow('备注', textField(plan.note, (v) => set({ note: v }))),
        el('p', { class: 'muted', style: 'font-size:12px' },
          `光源效能 e=${LIGHT_SOURCE_PARAMS[plan.source].efficacy}; 饱和常数 Lsat=${CHARGE_SATURATION.toLocaleString()} lux·min; 当前充能分数 ${(chargeFraction(plan) * 100).toFixed(2)}%`),
        el('div', { class: 'btn-row' },
          button('保存', async () => {
            await repo.chargePlans.save(plan);
            toast(`已保存 ${plan.name}`);
            editing = null;
            await load();
          }),
          isNew ? button('取消', () => { editing = null; renderDetail(); }, 'ghost') :
            button('删除', async () => {
              await repo.chargePlans.remove(plan.id);
              selectedId = '';
              await load();
            }, 'danger'),
        ),
      ),
      card('三光源充能对比(同照度、光谱效能不同)',
        lineChart(chargeSeries, {
          xLabel: '照射时间 (分钟)', yLabel: '充能分数',
          yMin: 0, markers: [{ x: plan.durationMin, label: '当前时长' }],
          formatY: (v) => `${(v * 100).toFixed(0)}%`,
        }),
      ),
      card('关灯后衰减时间线(当前粉/工艺/方案)',
        lineChart(decaySeries, {
          xLabel: '关灯后 (分钟)', yLabel: '亮度 cd/m²', logY: true,
          markers: [10, 60, 480].map((t) => ({ x: t, label: `${t}m` })),
          formatY: (v) => v >= 1 ? v.toFixed(2) : v.toExponential(1),
        }),
      ),
      card('关键时刻数值(与预览/质检完全同公式)',
        table(['时刻', '衰减系数', '本方案亮度', '共享方案亮度(对照)'], checkRows)),
    );
  }

  void load();
  return () => {};
}

function linearHex(ph: { color: { r: number; g: number; b: number } }): string {
  const c = ph.color;
  const to = (v: number) => Math.round(Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)) * 255)
    .toString(16).padStart(2, '0');
  return `#${to(c.r)}${to(c.g)}${to(c.b)}`;
}

function sharedLum(shared: Awaited<ReturnType<typeof loadSharedContext>>, plan: ChargePlan, t: number): number {
  void plan;
  return nominalLuminance(shared.ctx, t);
}
