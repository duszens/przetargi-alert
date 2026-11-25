// Wspólne dla formularza zapisu (strona główna) i strony ustawień.
window.PA = (() => {
  let metaPromise;
  const meta = () => (metaPromise ??= fetch('/api/meta').then((r) => r.json()));

  const el = (tag, attrs = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'checked') e.checked = v; else if (v != null) e.setAttribute(k, v);
    }
    for (const c of children) e.append(c);
    return e;
  };
  const chip = (name, value, label, checked = false, type = 'checkbox') =>
    el('label', {}, el('input', { type, name, value, checked }), label);

  async function buildPrefs(form) {
    const m = await meta();
    form.querySelector('#f-industries').replaceChildren(...m.industries.map((i) => chip('industries', i.id, i.name)));
    form.querySelector('#f-provinces').replaceChildren(...Object.entries(m.provinces).map(([k, v]) => chip('provinces', k, v)));
    form.querySelector('#f-ordertypes').replaceChildren(...Object.entries(m.orderTypes).map(([k, v]) => chip('orderTypes', k, v)));
    const all = form.querySelector('#f-all-pl');
    const provBox = form.querySelector('#f-provinces');
    const sync = () => {
      provBox.hidden = all.checked;
      if (all.checked) provBox.querySelectorAll('input').forEach((i) => (i.checked = false));
    };
    all.addEventListener('change', sync);
    sync();
    return m;
  }

  function setPrefs(form, p) {
    const tick = (name, values) => form.querySelectorAll(`input[name=${name}]`).forEach((i) => (i.checked = values.includes(i.value)));
    tick('industries', p.industries);
    tick('provinces', p.provinces);
    tick('orderTypes', p.orderTypes);
    form.querySelector('#f-all-pl').checked = p.provinces.length === 0;
    form.querySelector('#f-all-pl').dispatchEvent(new Event('change'));
    form.querySelector('#f-keywords').value = p.keywords.join(', ');
    form.querySelector('#f-exclude').value = p.excludeKeywords.join(', ');
    form.querySelector('#f-mindays').value = String(p.minDaysToDeadline);
  }

  function readPrefs(form) {
    const vals = (name) => [...form.querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value);
    return {
      industries: vals('industries'),
      provinces: form.querySelector('#f-all-pl').checked ? [] : vals('provinces'),
      orderTypes: vals('orderTypes'),
      keywords: form.querySelector('#f-keywords').value,
      excludeKeywords: form.querySelector('#f-exclude').value,
      minDaysToDeadline: Number(form.querySelector('#f-mindays').value),
    };
  }

  function showErrors(form, fields = {}) {
    form.querySelectorAll('[data-field]').forEach((f) => {
      const msg = fields[f.dataset.field] ?? '';
      f.classList.toggle('invalid', !!msg);
      const box = f.querySelector('.field-error');
      if (box) box.textContent = msg;
    });
    const first = form.querySelector('.invalid');
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function api(method, url, body) {
    const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  const msg = (box, text, kind) => {
    box.className = `alert ${kind}`;
    box.textContent = text;
  };

  const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const token = () => new URLSearchParams(location.search).get('t') ?? '';

  return { meta, el, chip, buildPrefs, setPrefs, readPrefs, showErrors, api, msg, fmtDate, token };
})();
