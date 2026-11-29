import './ui/styles.css';
import { mountShell, registerRoute } from './ui/router';
import { seedIfEmpty } from './db/idb';
import { renderDialPage } from './pages/dial';
import { renderPhosphorPage } from './pages/phosphor';
import { renderCoatingPage } from './pages/coating';
import { renderChargePage } from './pages/charge';
import { renderPreviewPage } from './pages/preview';
import { renderQcPage } from './pages/qc';
import { el } from './ui/dom';

registerRoute('dial', '表盘设计', '1', renderDialPage);
registerRoute('phosphor', '夜光粉库', '2', renderPhosphorPage);
registerRoute('coating', '涂布工艺', '3', renderCoatingPage);
registerRoute('charge', '充能衰减', '4', renderChargePage);
registerRoute('preview', '暗处预览', '5', renderPreviewPage);
registerRoute('qc', '质检', '6', renderQcPage);

const app = document.getElementById('app')!;

seedIfEmpty()
  .then(() => mountShell(app))
  .catch((err: Error) => {
    app.replaceChildren(
      el('div', { style: 'padding:40px;color:#ff6b6b' },
        `初始化失败(IndexedDB): ${err.message}. 请确认浏览器未禁用本地存储。`),
    );
  });
