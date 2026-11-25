(async () => {
  const { buildPrefs, setPrefs, readPrefs, showErrors, api, msg, fmtDate, token, meta } = window.PA;
  const t = token();
  const info = document.getElementById('s-info');
  const form = document.getElementById('settings');
  const { ok, data } = await api('GET', `/api/subscription?t=${encodeURIComponent(t)}`);
  if (!ok) { info.textContent = data.error ?? 'Nie udało się wczytać ustawień. Otwórz link z maila.'; return; }
  const m = await meta();
  await buildPrefs(form);
  setPrefs(form, data.prefs);
  form.querySelector('#f-company').value = data.company;
  document.getElementById('s-unsub').href = `/wypisz?t=${encodeURIComponent(t)}`;
  const statusText = data.status === 'active'
    ? (data.paidUntil ? `opłacone do ${fmtDate(data.paidUntil)}` : `okres próbny do ${fmtDate(data.trialUntil)}`)
    : data.status === 'pending' ? 'niepotwierdzone — kliknij link z maila' : 'wypisane — zapisz ustawienia, a potem zapisz się ponownie na stronie głównej';
  info.textContent = `${data.email} · plan ${m.plans[data.plan].name} · ${statusText}`;
  form.hidden = false;

  const preview = async () => {
    const r = await api('POST', '/api/preview', readPrefs(form));
    document.getElementById('s-preview').textContent = r.ok
      ? `Z tymi ustawieniami w ostatnich 7 dniach dostał(a)byś ${r.data.count} przetargów.`
      : '';
  };
  form.addEventListener('change', preview);
  preview();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await api('PUT', '/api/subscription', { t, company: form.querySelector('#f-company').value, ...readPrefs(form) });
    showErrors(form, r.data.fields);
    msg(document.getElementById('s-msg'), r.ok ? 'Zapisano. Nowe ustawienia obowiązują od najbliższego alertu.' : (r.data.error ?? 'Błąd zapisu'), r.ok ? 'ok' : 'err');
  });
})();
