// 通过 CDP 驱动无头 Chrome 跑 WebGPU 自检页, 收集 console/异常/DOM 文本。
// 用法: node scripts/gpu-selftest.mjs <ws-or-http-endpoint> <url>
const endpoint = process.argv[2];
const targetUrl = process.argv[3];

async function getWsUrl() {
  // endpoint 形如 http://127.0.0.1:9222
  const created = await fetch(`${endpoint}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' }).then((r) => r.json()).catch(() => null);
  if (created?.webSocketDebuggerUrl) return created.webSocketDebuggerUrl;
  const list = await fetch(`${endpoint}/json`).then((r) => r.json());
  const page = list.find((t) => t.type === 'page') ?? list[0];
  return page.webSocketDebuggerUrl;
}

const ws = new WebSocket(await getWsUrl());
let id = 0;
const pending = new Map();
const logs = [];

function send(method, params = {}) {
  return new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    logs.push(`[console.${msg.params.type}] ${text}`);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    logs.push(`[EXCEPTION] ${d.exception?.description ?? d.text}`);
  }
  if (msg.method === 'Log.entryAdded') {
    logs.push(`[browser.${msg.params.entry.level}] ${msg.params.entry.text}`);
  }
});

await new Promise((r) => ws.addEventListener('open', r, { once: true }));
await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Page.navigate', { url: targetUrl });

// 轮询页面标题(自检完成会把结果写进 document.title)
const deadline = Date.now() + 45000;
let title = '';
let body = '';
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 1000));
  const res = await send('Runtime.evaluate', {
    expression: 'JSON.stringify({ title: document.title, text: document.body?.innerText ?? "" })',
    returnByValue: true,
  });
  const parsed = JSON.parse(res.result.value);
  title = parsed.title;
  body = parsed.text;
  if (title.startsWith('GPU_SELFTEST') || title === 'NO_WEBGPU') break;
}

import { writeFileSync } from 'node:fs';

const outPng = process.argv[4] ?? '.tmp-chrome/shot.png';
console.log('=== TITLE:', title);
console.log('=== PAGE TEXT ===');
console.log(body);
console.log('=== CONSOLE / BROWSER LOG ===');
console.log(logs.join('\n') || '(none)');

// 截一张视口图用于人工核验
try {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
  console.log('=== SCREENSHOT saved:', outPng);
} catch (e) {
  console.log('=== SCREENSHOT failed:', e?.message ?? e);
}
process.exit(title.includes('PASS') ? 0 : 1);
