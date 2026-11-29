/**
 * IndexedDB 持久层: 夜光粉 / 表盘 / 工艺 / 充能方案 / 质检配置
 * 首次启动自动播种种子数据; 所有实体带 id, 仓储提供订阅通知。
 */
import type { ChargePlan, CoatingProcess, Dial, Phosphor, QcSpec, StoreName } from '../core/types';
import { DEFAULT_QC_SPEC } from '../core/physics';
import { SEED_PHOSPHORS, SEED_PROCESSES, seedChargePlans, seedDials } from '../core/seed';

const DB_NAME = 'lume-dial-studio';
const DB_VERSION = 1;

const STORES: StoreName[] = ['phosphors', 'dials', 'processes', 'chargePlans', 'qcSpecs', 'meta'];

export interface Entity {
  id: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function getById<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
}

export async function put<T extends Entity>(store: StoreName, value: T): Promise<T> {
  await tx(store, 'readwrite', (s) => s.put(value));
  notify(store);
  return value;
}

export async function bulkPut<T extends Entity>(store: StoreName, values: T[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  notify(store);
}

export async function remove(store: StoreName, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
  notify(store);
}

export async function clearStore(store: StoreName): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
  notify(store);
}

/* ------------------------------ 订阅 ------------------------------ */

type Listener = (store: StoreName) => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(store: StoreName): void {
  for (const fn of listeners) fn(store);
}

/* ------------------------------ 播种 ------------------------------ */

export async function seedIfEmpty(): Promise<void> {
  const meta = await getById<{ id: string; seeded: boolean }>('meta', 'bootstrap');
  if (meta?.seeded) return;

  await bulkPut('phosphors', SEED_PHOSPHORS);
  await bulkPut('dials', seedDials());
  await bulkPut('processes', SEED_PROCESSES);
  await bulkPut('chargePlans', seedChargePlans());
  await put('qcSpecs', { id: 'default', ...DEFAULT_QC_SPEC });
  await put('meta', { id: 'bootstrap', seeded: true });
}

export async function loadQcSpec(): Promise<QcSpec> {
  const v = await getById<QcSpec>('qcSpecs', 'default');
  return v ?? { id: 'default', ...DEFAULT_QC_SPEC };
}

/** 恢复出厂种子(设置页调用) */
export async function resetAll(): Promise<void> {
  for (const s of STORES) await clearStore(s);
  await seedIfEmpty();
}

/* ------------------------------ 类型化便捷封装 ------------------------------ */

export const repo = {
  phosphors: {
    all: () => getAll<Phosphor>('phosphors'),
    save: (v: Phosphor) => put('phosphors', v),
    remove: (id: string) => remove('phosphors', id),
  },
  dials: {
    all: () => getAll<Dial>('dials'),
    save: (v: Dial) => put('dials', v),
    remove: (id: string) => remove('dials', id),
  },
  processes: {
    all: () => getAll<CoatingProcess>('processes'),
    save: (v: CoatingProcess) => put('processes', v),
    remove: (id: string) => remove('processes', id),
  },
  chargePlans: {
    all: () => getAll<ChargePlan>('chargePlans'),
    save: (v: ChargePlan) => put('chargePlans', v),
    remove: (id: string) => remove('chargePlans', id),
  },
};

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
