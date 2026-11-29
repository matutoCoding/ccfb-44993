/** 页面 1: 表盘设计 —— SVG 导入、夜光块(刻度/数字/指针)分组管理、外观配置 */
import { el, card, table, button, toast, badge, labelRow, numberField, textField, selectField } from '../ui/dom';
import { repo, newId } from '../db/idb';
import { importDialSvg } from '../core/svgImport';
import type { Dial, DialTexture, CrystalType, LumeBlock, LumeShape } from '../core/types';

const TEXTURES: Array<[DialTexture, string]> = [
  ['flat', '纯色平面'],
  ['geneve', '日内瓦纹'],
  ['sunburst', '太阳纹'],
];
const CRYSTALS: Array<[CrystalType, string]> = [
  ['none', '无表镜'],
  ['sapphire', '蓝宝石'],
  ['sapphire-ar', '蓝宝石镀膜(AR)'],
];
const SHAPES: LumeShape[] = ['rect', 'circle', 'trapezoid', 'ring', 'custom'];
const KIND_LABEL: Record<LumeBlock['kind'], string> = { marker: '刻度', numeral: '数字', hand: '指针' };

export function renderDialPage(mount: HTMLElement): () => void {
  let dials: Dial[] = [];
  let selectedId = '';
  let editing: Dial | null = null;

  const left = el('div');
  const right = el('div');
  mount.append(el('div', { class: 'grid-2' }, left, right));

  async function load() {
    dials = await repo.dials.all();
    if (!selectedId || !dials.some((d) => d.id === selectedId)) selectedId = dials[0]?.id ?? '';
    renderList();
    renderDetail();
  }

  function renderList() {
    const rows = dials.map((d) => el('tr', {
      class: d.id === selectedId ? 'row-fail' : '',
      onclick: () => { selectedId = d.id; editing = null; void load(); },
      style: 'cursor:pointer',
    },
      el('td', {}, d.name),
      el('td', {}, badge({ diver: '潜水表', dress: '正装表', pilot: '飞行表' }[d.style], 'muted')),
      el('td', { class: 'num' }, String(d.lumeBlocks.length)),
      el('td', {}, TEXTURES.find((t) => t[0] === d.texture)?.[1] ?? d.texture),
    ));
    left.replaceChildren(
      card('表盘库',
        table(['名称', '风格', '夜光块', '纹理'], rows),
        el('div', { class: 'btn-row' },
          button('新增空白表盘', () => {
            editing = {
              id: newId('dial'), name: '新表盘', style: 'dress', baseColor: '#111820', texture: 'flat',
              crystal: 'sapphire-ar', radiusMm: 20, lumeBlocks: [], createdAt: Date.now(), updatedAt: Date.now(),
            };
            renderDetail();
          }),
        ),
      ),
      card('SVG 导入',
        el('p', { class: 'muted', style: 'font-size:12px' },
          '约定 viewBox="-100 -100 200 200", 给夜光元素加 data-lume="marker|numeral|hand" 与 data-label。支持 rect / circle / polygon。'),
        el('textarea', { id: 'svg-input', placeholder: '<svg ...>...</svg>' }),
        el('div', { class: 'btn-row' },
          button('解析并新建表盘', () => {
            const txt = (document.getElementById('svg-input') as HTMLTextAreaElement).value;
            if (!txt.trim()) { toast('请先粘贴 SVG'); return; }
            try {
              const imported = importDialSvg(txt, newId('imp'));
              if (!imported.blocks.length) { toast('未找到 data-lume 元素'); return; }
              editing = {
                id: newId('dial'), name: 'SVG 导入表盘', style: 'dress', baseColor: '#10161f',
                texture: 'flat', crystal: 'sapphire-ar', radiusMm: 20,
                lumeBlocks: imported.blocks, svgSource: txt, createdAt: Date.now(), updatedAt: Date.now(),
              };
              toast(`导入 ${imported.blocks.length} 个夜光块: 刻度×${imported.counts.marker} 数字×${imported.counts.numeral} 指针×${imported.counts.hand}`);
              renderDetail();
            } catch (e) {
              toast(`SVG 解析失败: ${(e as Error).message}`);
            }
          }),
        ),
      ),
    );
  }

  function blockTable(dial: Dial) {
    const groups: Array<LumeBlock['kind']> = ['marker', 'numeral', 'hand'];
    return groups.map((kind) => {
      const blocks = dial.lumeBlocks.filter((b) => b.kind === kind);
      if (!blocks.length) return null;
      const rows = blocks.map((b) => {
        const idx = dial.lumeBlocks.indexOf(b);
        return el('tr', {},
          el('td', {}, b.label),
          el('td', { class: 'num' }, `${b.angleDeg.toFixed(0)}°`),
          el('td', { class: 'num' }, b.radius.toFixed(3)),
          el('td', { class: 'num' }, b.shape),
          el('td', {}, el('button', {
            class: 'btn btn-ghost',
            style: 'padding:3px 8px;font-size:12px',
            onclick: () => editBlock(dial, idx),
          }, '编辑')),
          el('td', {}, el('button', {
            class: 'btn btn-danger',
            style: 'padding:3px 8px;font-size:12px',
            onclick: () => {
              editing = { ...dial, lumeBlocks: dial.lumeBlocks.filter((x) => x !== b), updatedAt: Date.now() };
              renderDetail();
            },
          }, '删')),
        );
      });
      return card(`${KIND_LABEL[kind]}夜光块 (${blocks.length})`, table(['标签', '角度', '半径', '形状', '', ''], rows));
    });
  }

  function editBlock(dial: Dial, idx: number) {
    const b = dial.lumeBlocks[idx];
    const patch = (p: Partial<LumeBlock>) => {
      const blocks = dial.lumeBlocks.slice();
      blocks[idx] = { ...b, ...p };
      editing = { ...dial, lumeBlocks: blocks, updatedAt: Date.now() };
      renderDetail();
    };
    const panel = el('div', { class: 'card', style: 'border-color:var(--accent-2)' },
      el('h3', {}, `编辑块: ${b.label}`),
      labelRow('标签', textField(b.label, (v) => patch({ label: v }))),
      labelRow('角度 (度)', numberField(b.angleDeg, (v) => patch({ angleDeg: v }), 1)),
      labelRow('半径比例', numberField(b.radius, (v) => patch({ radius: v }), 0.01)),
      labelRow('径向尺寸', numberField(b.size, (v) => patch({ size: v }), 0.01)),
      labelRow('切向尺寸', numberField(b.width, (v) => patch({ width: v }), 0.01)),
      labelRow('形状', selectField(b.shape, SHAPES.map((s) => ({ value: s, label: s })), (v) => patch({ shape: v as LumeShape }))),
      el('div', { class: 'btn-row' }, button('完成', () => { editing = { ...dial }; renderDetail(); }, 'ghost')),
    );
    const host = document.getElementById('block-editor-slot');
    host?.replaceChildren(panel);
  }

  function renderDetail() {
    const dial = editing ?? dials.find((d) => d.id === selectedId) ?? null;
    if (!dial) { right.replaceChildren(card('详情', el('p', { class: 'muted' }, '请选择表盘'))); return; }
    const isNew = editing !== null;
    const set = (patch: Partial<Dial>) => { editing = { ...dial, ...patch, updatedAt: Date.now() }; renderDetail(); };

    const counts: Record<LumeBlock['kind'], number> = { marker: 0, numeral: 0, hand: 0 };
    dial.lumeBlocks.forEach((b) => counts[b.kind]++);

    right.replaceChildren(
      card(isNew ? '新增表盘' : `编辑: ${dial.name}`,
        labelRow('表盘名称', textField(dial.name, (v) => set({ name: v }))),
        labelRow('风格', selectField(dial.style,
          [{ value: 'diver', label: '潜水表' }, { value: 'dress', label: '正装表' }, { value: 'pilot', label: '飞行表' }],
          (v) => set({ style: v as Dial['style'] }))),
        labelRow('底色', el('input', { type: 'color', value: dial.baseColor, oninput: (e: Event) => set({ baseColor: (e.target as HTMLInputElement).value }) })),
        labelRow('盘面纹理', selectField(dial.texture, TEXTURES.map(([v, l]) => ({ value: v, label: l })), (v) => set({ texture: v as DialTexture }))),
        labelRow('表镜', selectField(dial.crystal, CRYSTALS.map(([v, l]) => ({ value: v, label: l })), (v) => set({ crystal: v as CrystalType }))),
        labelRow('表盘半径 (mm)', numberField(dial.radiusMm, (v) => set({ radiusMm: v }), 0.5)),
        el('div', { class: 'kv', style: 'margin-top:8px' },
          el('span', { class: 'k' }, '夜光块总数'), el('span', { class: 'v mono' }, String(dial.lumeBlocks.length)),
          el('span', { class: 'k' }, '刻度 / 数字 / 指针'), el('span', { class: 'v mono' }, `${counts.marker} / ${counts.numeral} / ${counts.hand}`),
        ),
        el('div', { class: 'btn-row' },
          button('保存表盘', async () => {
            if (!dial.lumeBlocks.length) { toast('表盘至少需要 1 个夜光块'); return; }
            await repo.dials.save(dial);
            toast(`已保存 ${dial.name}`);
            editing = null;
            await load();
          }),
          isNew ? button('取消', () => { editing = null; renderDetail(); }, 'ghost') :
            button('删除表盘', async () => {
              if (dials.length <= 1) { toast('至少保留一个表盘'); return; }
              await repo.dials.remove(dial.id);
              selectedId = '';
              await load();
            }, 'danger'),
          button('追加刻度块', () => {
            const nb: LumeBlock = {
              id: newId('blk'), kind: 'marker', label: `块${dial.lumeBlocks.length + 1}`,
              shape: 'rect', angleDeg: 0, radius: 0.8, size: 0.12, width: 0.05, rotationDeg: 0,
            };
            editing = { ...dial, lumeBlocks: [...dial.lumeBlocks, nb], updatedAt: Date.now() };
            renderDetail();
          }, 'ghost'),
        ),
      ),
      el('div', { id: 'block-editor-slot' }),
      ...(blockTable(dial).filter(Boolean) as HTMLElement[]),
    );
  }

  void load();
  return () => {};
}
