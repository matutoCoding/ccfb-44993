// 主应用六页面冒烟: 逐 hash 路由加载, 收集异常与关键 DOM, 每个页面截图。
const endpoint = process.argv[2];
const base = process.argv[3];
const routes = ['#dial', '#phosphor', '#coating', '#charge', '#preview', '#qc'];

const list = await fetch(`${endpoint}/json`).then((r) => r.json());
const page = list.find((t) => t.type === 'page') ?? list[0];
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const errors = [];
const send = (method, params = {}) => new Promise((res) => {
  const mid = ++id;
  pending.set(mid, res);
  ws.send(JSON.stringify({ id: mid, method, params }));
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
await send('Page.enable'); await send('Runtime.enable');

const { writeFileSync } = await import('node:fs');
let allOk = true;
for (let i = 0; i < routes.length; i++) {
  errors.length = 0;
  await send('Page.navigate', { url: `${base}/${routes[i]}` });
  await new Promise((r) => setTimeout(r, 2600));
  const info = await send('Runtime.evaluate', {
    expression: `JSON.stringify({
      cards: document.querySelectorAll('.card').length,
      tables: document.querySelectorAll('.data-table').length,
      canvas: document.querySelectorAll('canvas.webgpu').length,
      nogpu: !!document.querySelector('.stage-nogpu'),
      head: document.querySelector('.page-head h2')?.textContent ?? ''
    })`,
    returnByValue: true,
  });
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`.tmp-chrome/page-${i}-${routes[i].slice(1)}.png`, Buffer.from(shot.data, 'base64'));
  const parsed = JSON.parse(info.result.value);
  const ok = parsed.cards > 0 && !errors.length && !parsed.nogpu;
  if (!ok) allOk = false;
  console.log(`${routes[i].padEnd(10)} ${JSON.stringify(parsed)} ${ok ? 'OK' : 'FAIL'} ${errors.length ? ':: ' + errors.join(' | ').slice(0, 200) : ''}`);
}
console.log('SMOKE RESULT:', allOk ? 'PASS' : 'FAIL');
process.exit(allOk ? 0 : 1);
