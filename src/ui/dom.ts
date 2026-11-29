/** 极简 DOM 构建工具(无框架) */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      node.className = String(v);
    } else if (k === 'html') {
      node.innerHTML = String(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function clear(node: HTMLElement): void {
  node.replaceChildren();
}

export interface SliderOpts {
  min: number;
  max: number;
  step: number;
  value: number;
  onInput: (v: number) => void;
  unit?: string;
  format?: (v: number) => string;
}

export function slider(opts: SliderOpts): HTMLElement {
  const val = el('span', { class: 'slider-val' }, opts.format ? opts.format(opts.value) : `${opts.value}${opts.unit ?? ''}`);
  const input = el('input', {
    type: 'range',
    min: opts.min,
    max: opts.max,
    step: opts.step,
    value: opts.value,
    oninput: () => {
      const v = parseFloat((input as HTMLInputElement).value);
      opts.onInput(v);
      val.textContent = opts.format ? opts.format(v) : `${v}${opts.unit ?? ''}`;
    },
  }) as HTMLInputElement;
  return el('label', { class: 'slider' }, input, val);
}

export function selectField(
  value: string,
  options: Array<{ value: string; label: string }>,
  onChange: (v: string) => void,
): HTMLSelectElement {
  const s = el('select', {
    onchange: () => onChange((s as HTMLSelectElement).value),
  }) as HTMLSelectElement;
  for (const o of options) {
    s.append(el('option', { value: o.value, selected: o.value === value }, o.label));
  }
  return s;
}

export function numberField(value: number, onChange: (v: number) => void, step = 1): HTMLInputElement {
  const i = el('input', {
    type: 'number',
    step,
    value,
    onchange: () => {
      const v = parseFloat((i as HTMLInputElement).value);
      if (!Number.isNaN(v)) onChange(v);
    },
  }) as HTMLInputElement;
  return i;
}

export function textField(value: string, onChange: (v: string) => void): HTMLInputElement {
  const i = el('input', {
    type: 'text',
    value,
    onchange: () => onChange((i as HTMLInputElement).value),
  }) as HTMLInputElement;
  return i;
}

export function colorField(value: string, onChange: (v: string) => void): HTMLInputElement {
  const i = el('input', {
    type: 'color',
    value,
    oninput: () => onChange((i as HTMLInputElement).value),
  }) as HTMLInputElement;
  return i;
}

export function labelRow(text: string, control: HTMLElement): HTMLElement {
  return el('label', { class: 'field-row' }, el('span', { class: 'field-label' }, text), control);
}

export function card(title: string, ...children: Array<Node | string>): HTMLElement {
  return el('section', { class: 'card' }, el('h3', {}, title), ...children);
}

export function button(text: string, onClick: () => void, kind: 'primary' | 'ghost' | 'danger' = 'primary'): HTMLButtonElement {
  return el('button', { class: `btn btn-${kind}`, onclick: onClick }, text);
}

export function badge(text: string, tone: 'ok' | 'bad' | 'muted'): HTMLElement {
  return el('span', { class: `badge badge-${tone}` }, text);
}

export function table(headers: string[], rows: HTMLTableRowElement[] | HTMLElement[][]): HTMLElement {
  const thead = el('thead', {}, el('tr', {}, ...headers.map((h) => el('th', {}, h))));
  const tbody = el('tbody', {});
  for (const r of rows) {
    if (r instanceof HTMLTableRowElement) tbody.append(r);
    else tbody.append(el('tr', {}, ...r.map((c) => el('td', {}, c))));
  }
  return el('table', { class: 'data-table' }, thead, tbody);
}

let toastTimer = 0;
export function toast(msg: string): void {
  let t = document.getElementById('toast');
  if (!t) {
    t = el('div', { id: 'toast', class: 'toast' });
    document.body.append(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t?.classList.remove('show'), 2600);
}
