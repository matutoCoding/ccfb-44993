/** 跨页面通用的实体选择器(改选项即更新全局共享上下文) */
import { el, selectField } from './dom';
import { updateSelections, type Selections } from '../state/store';
import { repo } from '../db/idb';
import type { ChargePlan, CoatingProcess, Dial, Phosphor } from '../core/types';

export interface AllEntities {
  dials: Dial[];
  phosphors: Phosphor[];
  processes: CoatingProcess[];
  plans: ChargePlan[];
}

export async function loadEntities(): Promise<AllEntities> {
  const [dials, phosphors, processes, plans] = await Promise.all([
    repo.dials.all(),
    repo.phosphors.all(),
    repo.processes.all(),
    repo.chargePlans.all(),
  ]);
  return { dials, phosphors, processes, plans };
}

function bindSelector(
  current: string,
  options: Array<{ value: string; label: string }>,
  key: keyof Selections,
  onChanged: () => void,
): HTMLSelectElement {
  return selectField(current, options, (v) => {
    updateSelections({ [key]: v } as Partial<Selections>);
    onChanged();
  });
}

/** 全局选择面板: 表盘/夜光粉/工艺/充能, 所有页面共用保证口径统一 */
export function globalSelectors(entities: AllEntities, sel: Selections, onChanged: () => void): HTMLElement {
  return el('div', {},
    el('label', { class: 'field-row' },
      el('span', { class: 'field-label' }, '表盘'),
      bindSelector(sel.dialId, entities.dials.map((d) => ({ value: d.id, label: d.name })), 'dialId', onChanged)),
    el('label', { class: 'field-row' },
      el('span', { class: 'field-label' }, '夜光粉'),
      bindSelector(sel.phosphorId, entities.phosphors.map((p) => ({ value: p.id, label: p.name })), 'phosphorId', onChanged)),
    el('label', { class: 'field-row' },
      el('span', { class: 'field-label' }, '涂布工艺'),
      bindSelector(sel.processId, entities.processes.map((p) => ({ value: p.id, label: p.name })), 'processId', onChanged)),
    el('label', { class: 'field-row' },
      el('span', { class: 'field-label' }, '充能方案'),
      bindSelector(sel.chargePlanId, entities.plans.map((p) => ({ value: p.id, label: p.name })), 'chargePlanId', onChanged)),
  );
}
