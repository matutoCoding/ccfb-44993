/** 页面 6: 质检 —— 8 小时可读亮度判定、不合格块红框、GPU↔CPU 对拍、报告导出 */
import { el, card, table, button, badge, toast, labelRow, numberField } from '../ui/dom';
import { createDialCanvas, type DialCanvasHandle } from '../ui/DialCanvas';
import { globalSelectors, loadEntities } from '../ui/selectors';
import { getSelections, loadSharedContext } from '../state/store';
import {
  DEFAULT_QC_SPEC,
  formatLuminance,
  formatMinutes,
  runQc,
  type QcReport,
} from '../core/physics';
import type { QcSpec } from '../core/types';
import { loadQcSpec, put } from '../db/idb';
import { isWebGpuSupported } from '../gpu/device';
import { runParityCheck, type ParityReport } from '../gpu/parity';

export function renderQcPage(mount: HTMLElement): () => void {
  let handle: DialCanvasHandle | null = null;
  let spec: QcSpec = { ...DEFAULT_QC_SPEC };
  let report: QcReport | null = null;
  let parity: ParityReport | null = null;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  async function rebuild() {
    const [entities, c, savedSpec] = await Promise.all([loadEntities(), loadSharedContext(), loadQcSpec()]);
    spec = { ...savedSpec };
    const sel = getSelections();
    report = runQc(c.ctx, c.dial.lumeBlocks.map((b) => ({ id: b.id, label: b.label })), spec);
    const failIds = report.results.filter((r) => !r.pass).map((r) => r.blockId);

    // 画布(固定在判读时刻, 红框标注)
    if (!handle) {
      handle = createDialCanvas({
        dial: c.dial,
        context: c.ctx,
        initial: { timeMin: spec.readTimeMin, adaptMin: 30, qcHighlight: 1, bloom: 0.7, ambient: 0.08 },
        showReadout: true,
      });
      left.replaceChildren(handle.root);
    } else {
      handle.setDial(c.dial);
      handle.setContext(c.ctx);
      handle.setParams({ timeMin: spec.readTimeMin, qcHighlight: 1 });
    }
    handle.setQcFailures(failIds);

    const resultRows = report.results.map((r, i) => {
      const block = c.dial.lumeBlocks[i];
      return el('tr', { class: r.pass ? '' : 'row-fail' },
        el('td', {}, r.label),
        el('td', {}, badge(block?.kind === 'hand' ? '指针' : block?.kind === 'numeral' ? '数字' : '刻度', 'muted')),
        el('td', { class: 'num' }, formatLuminance(r.minLuminance)),
        el('td', { class: 'num' }, formatLuminance(r.meanLuminance)),
        el('td', {}, r.pass ? badge('合格', 'ok') : badge('不合格', 'bad')),
      );
    });

    const parityCard = el('div', { id: 'parity-slot' },
      el('p', { class: 'muted' }, isWebGpuSupported() ? '点击按钮运行 WGSL compute 与 TS 参考实现的逐字段对拍。' : '当前环境不支持 WebGPU, 无法对拍。'));

    right.replaceChildren(
      card('共享上下文选择', globalSelectors(entities, sel, rebuild)),
      card('质检规格',
        labelRow('判读时间 (分钟)', numberField(spec.readTimeMin, (v) => saveSpec({ readTimeMin: v }), 1)),
        labelRow('可读亮度阈值 (cd/m²)', numberField(spec.readabilityThreshold, (v) => saveSpec({ readabilityThreshold: v }), 0.0005)),
        el('p', { class: 'muted', style: 'font-size:12px' },
          `默认 8 小时(${formatMinutes(DEFAULT_QC_SPEC.readTimeMin)})后块内最差点 ≥ ${formatLuminance(DEFAULT_QC_SPEC.readabilityThreshold)} 判合格。判定基于与渲染同一噪声场的最小局部厚度。`),
      ),
      card('判定总览',
        el('div', { style: 'display:flex;gap:12px;align-items:center;margin-bottom:10px' },
          report.allPass ? badge('整盘合格', 'ok') : badge(`${report.failCount} 块不合格`, 'bad'),
          el('span', { class: 'muted' }, `共 ${report.results.length} 块 · 合格 ${report.passCount} · 不合格 ${report.failCount}`),
        ),
        table(['夜光块', '类别', '最差点亮度', '平均亮度', '判定'], resultRows),
      ),
      card('GPU ↔ CPU 公式对拍', parityCard,
        el('div', { class: 'btn-row' },
          button('运行对拍(256 测试点)', async () => {
            const slot = document.getElementById('parity-slot');
            if (slot) slot.textContent = '对拍运行中…';
            try {
              parity = await runParityCheck(c.phosphor, c.process.seed);
              renderParity(parityCard);
            } catch (e) {
              toast(`对拍失败: ${(e as Error).message}`);
            }
          }),
        ),
      ),
      card('报告',
        el('div', { class: 'btn-row' },
          button('导出 JSON 报告', () => exportReport(c.dial.name, report!), 'ghost'),
          button('复制摘要文本', async () => {
            const txt = buildSummary(c.dial.name, report!);
            await navigator.clipboard.writeText(txt);
            toast('摘要已复制到剪贴板');
          }, 'ghost'),
        ),
      ),
    );
  }

  function renderParity(slot: HTMLElement) {
    if (!parity) return;
    slot.replaceChildren(
      el('div', { style: 'margin-bottom:8px' },
        parity.ok ? badge(`对拍通过 (${parity.sampleCount} 点, 最大相对误差 < 1e-4)`, 'ok')
          : badge('对拍超差, 请检查 shader 与 physics.ts 是否同步', 'bad')),
      table(['公式字段', '最大相对误差', '最大绝对误差'],
        parity.fields.map((f) => el('tr', {},
          el('td', { class: 'mono' }, f.key),
          el('td', { class: 'num' }, f.maxRelError.toExponential(2)),
          el('td', { class: 'num' }, f.maxAbsError.toExponential(2))))),
    );
  }

  async function saveSpec(patch: Partial<QcSpec>) {
    spec = { ...spec, ...patch, id: 'default' };
    await put('qcSpecs', spec as Required<Pick<QcSpec, 'id'>> & QcSpec);
    await rebuild();
  }

  function exportReport(dialName: string, r: QcReport) {
    const payload = {
      exportedAt: new Date().toISOString(),
      dial: dialName,
      spec: r.spec,
      summary: { total: r.results.length, pass: r.passCount, fail: r.failCount, allPass: r.allPass },
      blocks: r.results,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qc-report-${dialName}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('报告已导出');
  }

  function buildSummary(dialName: string, r: QcReport) {
    const lines = [
      `夜光盘面质检报告: ${dialName}`,
      `判读时刻: 关灯后 ${formatMinutes(r.spec.readTimeMin)}, 阈值 ${formatLuminance(r.spec.readabilityThreshold)}`,
      `结果: ${r.allPass ? '整盘合格' : `${r.failCount}/${r.results.length} 块不合格`}`,
      ...r.results.map((x) => `- [${x.pass ? 'PASS' : 'FAIL'}] ${x.label}: 最差 ${formatLuminance(x.minLuminance)}, 均值 ${formatLuminance(x.meanLuminance)}`),
    ];
    return lines.join('\n');
  }

  void rebuild();
  return () => handle?.destroy();
}
