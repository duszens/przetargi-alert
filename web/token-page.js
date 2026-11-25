// Potwierdzenie zapisu i rezygnacja. Akcja dopiero po kliknięciu (skanery linków w poczcie firmowej
// otwierają linki z maili — gdyby potwierdzenie działało na samo wejście, aktywowałyby konta same).
(() => {
  const { api, msg, fmtDate, token } = window.PA;
  const t = token();
  const isConfirm = location.pathname.startsWith('/potwierdz');
  const btn = document.getElementById('t-btn');
  const box = document.getElementById('t-msg');
  const alt = document.getElementById('t-alt');
  if (alt) alt.href = `/ustawienia?t=${encodeURIComponent(t)}`;
  if (!t) { btn.hidden = true; msg(box, 'Brak kodu w linku. Otwórz link bezpośrednio z maila.', 'err'); return; }

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const { ok, data } = await api('POST', isConfirm ? '/api/confirm' : '/api/unsubscribe', { t });
    btn.disabled = false;
    if (!ok) return msg(box, data.error ?? 'Coś poszło nie tak — spróbuj ponownie.', 'err');
    btn.hidden = true;
    if (alt) alt.hidden = true;
    if (isConfirm) {
      document.querySelector('h1').textContent = 'Alerty są aktywne 🎉';
      document.getElementById('t-text').textContent =
        `Okres próbny trwa do ${fmtDate(data.trialUntil)}. Pasujące przetargi z ostatnich 7 dni wyślemy na ${data.email} w najbliższym alercie. Alerty przychodzą w dni robocze rano i po południu.`;
      const a = document.createElement('a');
      a.href = data.settings; a.className = 'btn ghost'; a.textContent = 'Dopasuj ustawienia';
      box.replaceChildren(a);
    } else {
      document.querySelector('h1').textContent = 'Wypisano';
      document.getElementById('t-text').textContent = `Adres ${data.email} nie będzie już dostawać alertów. Dziękujemy za skorzystanie z serwisu.`;
    }
  });
})();
