// Strona główna: statystyki na żywo, przykład maila, „sprawdź swoją branżę”, formularz zapisu.
(async () => {
  const { meta, el, chip, buildPrefs, readPrefs, showErrors, api, msg, fmtDate } = window.PA;
  const nf = new Intl.NumberFormat('pl-PL');
  const daysLeft = (iso) => {
    if (!iso) return '';
    const d = Math.ceil((Date.parse(iso) - Date.now()) / 86400000);
    return d <= 0 ? 'termin minął' : d === 1 ? 'zostało: 1 dzień' : `zostało: ${d} dni`;
  };

  // Statystyki
  fetch('/api/stats').then((r) => r.json()).then((s) => {
    document.getElementById('stat-week').textContent = nf.format(s.last7days);
    document.getElementById('stat-day').textContent = nf.format(s.lastDayCount);
    if (s.lastDay) document.getElementById('stat-day-label').textContent = `nowych ogłoszeń ${fmtDate(s.lastDay)}`;
  }).catch(() => {});

  const m = await meta();

  // Przykładowy mail z prawdziwymi ogłoszeniami
  api('POST', '/api/preview', { industries: ['budynki'], provinces: [] }).then(({ ok, data }) => {
    if (!ok || !data.examples.length) return;
    document.getElementById('hero-items').replaceChildren(...data.examples.slice(0, 3).map((x) =>
      el('div', { class: 'mail-item' },
        el('small', {}, `${x.city}, ${x.province}`),
        el('strong', {}, x.title.length > 110 ? x.title.slice(0, 107) + '…' : x.title),
        el('small', {}, x.buyer),
        el('span', { class: 'due' }, `⏰ Oferty do ${fmtDate(x.deadline)}${x.value ? ` · 💰 ${x.value}` : ''}`))));
  });

  // Lista branż
  document.getElementById('industry-list').replaceChildren(...m.industries.map((i) => el('li', {}, i.name)));

  // Sprawdź swoją branżę
  const tryForm = document.getElementById('try-form');
  const indSel = document.getElementById('try-industry');
  const provSel = document.getElementById('try-province');
  indSel.replaceChildren(...m.industries.map((i) => el('option', { value: i.id }, i.name)));
  provSel.append(...Object.entries(m.provinces).map(([k, v]) => el('option', { value: k }, v)));
  const runTry = async () => {
    const countEl = document.getElementById('try-count');
    countEl.style.opacity = .4;
    const { ok, data } = await api('POST', '/api/preview', { industries: [indSel.value], provinces: provSel.value ? [provSel.value] : [] });
    countEl.style.opacity = 1;
    if (!ok) return;
    countEl.textContent = nf.format(data.count);
    const where = provSel.value ? `woj. ${m.provinces[provSel.value]}` : 'w całej Polsce';
    document.getElementById('try-label').textContent = `przetargów w ostatnich 7 dniach · ${m.industries.find((i) => i.id === indSel.value).name} · ${where}`;
    document.getElementById('try-examples').replaceChildren(...data.examples.map((x) =>
      el('li', {}, el('a', { href: x.url, target: '_blank', rel: 'noopener' }, x.title.length > 120 ? x.title.slice(0, 117) + '…' : x.title),
        el('small', {}, `${x.buyer} · ${x.city} · oferty do ${fmtDate(x.deadline)} (${daysLeft(x.deadline)})`))));
  };
  tryForm.addEventListener('change', runTry);
  runTry();
  // Przycisk pod wynikiem przenosi wybór do formularza
  document.getElementById('try-cta').addEventListener('click', () => {
    const box = signup.querySelector(`input[name=industries][value="${indSel.value}"]`);
    if (box) box.checked = true;
    if (provSel.value) {
      signup.querySelector('#f-all-pl').checked = false;
      signup.querySelector('#f-all-pl').dispatchEvent(new Event('change'));
      signup.querySelector(`input[name=provinces][value="${provSel.value}"]`).checked = true;
    }
  });

  // Formularz zapisu
  const signup = document.getElementById('signup');
  await buildPrefs(signup);
  document.getElementById('f-plans').replaceChildren(...Object.entries(m.plans).map(([id, p]) =>
    chip('plan', id, `${p.name} — ${p.price} zł/mies.`, id === 'firma', 'radio')));
  document.querySelectorAll('[data-plan]').forEach((a) => a.addEventListener('click', () => {
    signup.querySelector(`input[name=plan][value="${a.dataset.plan}"]`).checked = true;
  }));

  signup.addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = document.getElementById('signup-msg');
    const btn = signup.querySelector('button[type=submit]');
    const f = new FormData(signup);
    const body = {
      ...readPrefs(signup),
      company: f.get('company'), email: f.get('email'), nip: f.get('nip'), phone: f.get('phone'),
      plan: f.get('plan'), terms: signup.querySelector('#f-terms').checked, website: f.get('website'),
    };
    btn.disabled = true;
    try {
      const { ok, status, data } = await api('POST', '/api/signup', body);
      showErrors(signup, data.fields);
      if (ok) {
        signup.querySelectorAll('fieldset, .field[data-field=terms], button').forEach((x) => (x.hidden = true));
        msg(box, `Gotowe! Wysłaliśmy e-mail na ${body.email}. Kliknij link w wiadomości, aby potwierdzić zapis i uruchomić alerty. Nie widzisz maila? Sprawdź folder „Oferty” lub „Spam”.`, 'ok');
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        msg(box, data.error ?? `Błąd (${status}) — spróbuj ponownie`, 'err');
      }
    } catch {
      msg(box, 'Brak połączenia — spróbuj ponownie.', 'err');
    } finally {
      btn.disabled = false;
    }
  });
})();
