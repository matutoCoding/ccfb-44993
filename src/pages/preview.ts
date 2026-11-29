/** 页面 5: 暗处预览 —— 关灯时间推进、暗适应、表镜/辉光、拖拽旋转 */
import { el, card, slider, button } from '../ui/dom';
import { createDialCanvas, type DialCanvasHandle } from '../ui/DialCanvas';
import { globalSelectors, loadEntities } from '../ui/selectors';
import { getSelections, loadSharedContext } from '../state/store';
import {
  adaptationGain,
  chargeFraction,
  formatLuminance,
  formatMinutes,
  nominalLuminance,
  scotopicBlend,
} from '../core/physics';

const PRESETS = [
  { label: '刚关灯 0min', t: 0, adapt: 0 },
  { label: '10 分钟', t: 10, adapt: 10 },
  { label: '1 小时', t: 60, adapt: 30 },
  { label: '8 小时', t: 480, adapt: 30 },
];

export function renderPreviewPage(mount: HTMLElement): () => void {
  let handle: DialCanvasHandle | null = null;
  let timeMin = 10;
  let adaptMin = 10;
  let autoAdapt = true;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  function rebuild() {
    Promise.all([loadEntities(), loadSharedContext()]).then(([entities, c]) => {
      const sel = getSelections();
      const presetRow = el('div', { class: 'preset-row' });

      const stats = el('div', { class: 'kv' });
      const refreshStats = () => {
        const lum = nominalLuminance(c.ctx, timeMin);
        stats.replaceChildren(
          el('span', { class: 'k' }, '当前名义亮度'), el('span', { class: 'v mono' }, formatLuminance(lum)),
          el('span', { class: 'k' }, '暗适应增益'), el('span', { class: 'v mono' }, `×${adaptationGain(adaptMin).toFixed(2)}`),
          el('span', { class: 'k' }, '视杆接管比例'), el('span', { class: 'v mono' }, `${(scotopicBlend(adaptMin) * 100).toFixed(0)}%`),
          el('span', { class: 'k' }, '充能分数'), el('span', { class: 'v mono' }, `${(chargeFraction(c.charge) * 100).toFixed(1)}%`),
        );
      };

      PRESETS.forEach((p) => {
        presetRow.append(el('button', {
          class: `preset ${p.t === timeMin ? 'active' : ''}`,
          onclick: () => {
            timeMin = p.t;
            adaptMin = p.adapt;
            handle?.setParams({ timeMin, adaptMin });
            refreshStats();
            rebuild();
          },
        }, p.label));
      });

      const timeSlider = slider({
        min: 0, max: 480, step: 1, value: timeMin,
        format: (v) => formatMinutes(v),
        onInput: (v) => {
          timeMin = v;
          if (autoAdapt) adaptMin = Math.min(v, 30);
          handle?.setParams({ timeMin, adaptMin });
          refreshStats();
        },
      });
      const adaptSlider = slider({
        min: 0, max: 30, step: 1, value: adaptMin,
        format: (v) => formatMinutes(v),
        onInput: (v) => { adaptMin = v; autoAdapt = false; handle?.setParams({ adaptMin }); refreshStats(); },
      });
      const bloomSlider = slider({
        min: 0, max: 1.5, step: 0.05, value: handle?.getParams().bloom ?? 0.9,
        onInput: (v) => handle?.setParams({ bloom: v }),
      });
      const ambientSlider = slider({
        min: 0, max: 0.4, step: 0.01, value: handle?.getParams().ambient ?? 0.06,
        onInput: (v) => handle?.setParams({ ambient: v }),
      });
      const handSlider = slider({
        min: 0, max: 60, step: 1, value: 10,
        format: (v) => `分针 ${v} 分`,
        // 分针 60 分转满一圈(2π): 角度 = v/60·2π = v·π/30
        onInput: (v) => handle?.setParams({ handAngleMin: (v * Math.PI) / 30 }),
      });

      right.replaceChildren(
        card('共享上下文选择', globalSelectors(entities, sel, rebuild)),
        card('关灯时刻', presetRow, timeSlider),
        card('人眼暗适应',
          el('p', { class: 'muted', style: 'margin:0 0 8px;font-size:12px' },
            '刚关灯视杆细胞尚未接管; 适应半小时后灵敏度提升约 18 倍, 视觉转向蓝灰色调(Purkinje 效应)'),
          el('label', { class: 'field-row' },
            el('span', { class: 'field-label' }, '适应时间跟随关灯'),
            el('input', {
              type: 'checkbox',
              checked: autoAdapt,
              onchange: (e: Event) => { autoAdapt = (e.target as HTMLInputElement).checked; },
            })),
          adaptSlider),
        card('渲染表现',
          el('h4', {}, '辉光强度'), bloomSlider,
          el('h4', {}, '环境微光(轮廓可见度)'), ambientSlider,
          el('h4', {}, '表针时间'), handSlider),
        card('实时读数', (() => { refreshStats(); return stats; })()),
        el('div', { class: 'btn-row' }, button('重置旋转', () => handle?.setParams({ dialRotation: 0 }), 'ghost')),
      );

      if (!handle) {
        handle = createDialCanvas({
          dial: c.dial,
          context: c.ctx,
          initial: { timeMin, adaptMin },
          showReadout: true,
          autoSpin: true,
        });
        left.append(handle.root);
      } else {
        handle.setDial(c.dial);
        handle.setContext(c.ctx);
        handle.setParams({ timeMin, adaptMin });
      }
    });
  }

  rebuild();
  return () => handle?.destroy();
}
