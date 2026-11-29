/**
 * 全局选择状态(当前表盘/夜光粉/工艺/充能方案)。
 * 选择项持久化到 localStorage, 六个页面共享同一份上下文 —— 这是
 * "同一参数在不同页面数值对得上"的组织保证: 所有页面只从这里取上下文。
 */
import { repo } from '../db/idb';
import type { ChargePlan, CoatingProcess, Dial, Phosphor } from '../core/types';
import { nominalLuminance, type LumeContext } from '../core/physics';

const LS_KEY = 'lume-studio-selections-v1';

export interface Selections {
  dialId: string;
  phosphorId: string;
  processId: string;
  chargePlanId: string;
}

type SelListener = (s: Selections) => void;
const selListeners = new Set<SelListener>();

function load(): Selections {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return { ...defaults(), ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return defaults();
}

function defaults(): Selections {
  return { dialId: 'dial-diver', phosphorId: 'ph-bgw9', processId: 'proc-diver', chargePlanId: 'chg-sun30' };
}

let selections = load();

export function getSelections(): Selections {
  return selections;
}

export function updateSelections(patch: Partial<Selections>): void {
  selections = { ...selections, ...patch };
  localStorage.setItem(LS_KEY, JSON.stringify(selections));
  for (const fn of selListeners) fn(selections);
}

export function onSelections(fn: SelListener): () => void {
  selListeners.add(fn);
  return () => selListeners.delete(fn);
}

/** 跨页面共享的完整物理上下文; 任一页拿到的都是同一组实体 */
export interface SharedContext {
  dial: Dial;
  phosphor: Phosphor;
  process: CoatingProcess;
  charge: ChargePlan;
  ctx: LumeContext;
}

export async function loadSharedContext(): Promise<SharedContext> {
  const sel = getSelections();
  const [dials, phosphors, processes, plans] = await Promise.all([
    repo.dials.all(),
    repo.phosphors.all(),
    repo.processes.all(),
    repo.chargePlans.all(),
  ]);
  const pick = <T extends { id: string }>(list: T[], id: string): T =>
    list.find((x) => x.id === id) ?? list[0];
  const dial = pick(dials, sel.dialId);
  const phosphor = pick(phosphors, sel.phosphorId);
  const process = pick(processes, sel.processId);
  const charge = pick(plans, sel.chargePlanId);
  return { dial, phosphor, process, charge, ctx: { phosphor, process, charge } };
}

/** 统一数值口径: 任何页面要显示"当前 t 分钟亮度"都走这里 */
export function sharedLuminanceAt(c: SharedContext, tMin: number): number {
  return nominalLuminance(c.ctx, tMin);
}
