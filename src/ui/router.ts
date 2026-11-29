/** Hash 路由与应用外壳 */
import { el, clear } from './dom';
 type PageRenderer = (mount: HTMLElement) => void | (() => void);

const routes = new Map<string, { title: string; idx: string; render: PageRenderer }>();
let cleanup: void | (() => void);

export function registerRoute(hash: string, title: string, idx: string, render: PageRenderer): void {
  routes.set(hash, { title, idx, render });
}

export function navigate(hash: string): void {
  window.location.hash = hash;
}

export function mountShell(mount: HTMLElement): void {
  const main = el('main', { id: 'main-view' });
  const sidebar = el('nav', { class: 'sidebar' },
    el('div', { class: 'logo' }, '夜光表盘涂布工作室'),
  );

  for (const [hash, r] of routes) {
    const item = el('a', { class: 'nav-item', href: `#${hash}` },
      el('span', { class: 'idx' }, r.idx),
      el('span', {}, r.title),
    ) as HTMLAnchorElement;
    sidebar.append(item);
  }
  sidebar.append(el('div', { class: 'foot' },
    '所有亮度计算经 GPU↔CPU 对拍校验', el('br'),
    '数据存储于浏览器 IndexedDB'));

  mount.append(sidebar, main);

  const renderRoute = () => {
    const hash = window.location.hash.replace('#', '') || 'preview';
    const route = routes.get(hash) ?? routes.get('preview')!;
    sidebar.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', (n as HTMLAnchorElement).hash === `#${hash}`));
    clear(main);
    main.append(el('div', { class: 'page-head' }, el('h2', {}, route.title)));
    const content = el('div', { class: 'page-content' });
    main.append(content);
    if (typeof cleanup === 'function') cleanup();
    cleanup = route.render(content) ?? undefined;
  };

  window.addEventListener('hashchange', renderRoute);
  renderRoute();
}
