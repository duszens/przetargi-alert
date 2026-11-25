# Przetargi Alert

Codzienny e-mail z **nowymi przetargami publicznymi dopasowanymi do firmy**: branża (CPV + słowa kluczowe), województwo, rodzaj zamówienia i minimalny czas na złożenie oferty.

Źródło: oficjalne, darmowe API Biuletynu Zamówień Publicznych (ezamowienia.gov.pl). Codziennie publikuje się tam ok. **600 ogłoszeń o zamówieniach**. Mała firma nie ma czasu ich przeglądać, więc to robimy za nią.

## Szybki start

```bash
npm install
cp .env.example .env           # uzupełnij dane firmy (COMPANY_*) i SMTP
npm run fetch -- --days 7      # pobierz ogłoszenia z ostatnich 7 dni (~3 min)
npm run serve                  # strona + formularz: http://localhost:8790
```

Bez SMTP maile (potwierdzenie, powitanie, alerty) zapisują się jako pliki HTML w `out/`, więc całość da się przetestować lokalnie.

| Polecenie | Co robi |
|---|---|
| `npm run serve` | strona WWW + API + (opcjonalnie) harmonogram `SCHEDULE_TIMES` |
| `npm run dev` | to samo z automatycznym restartem po zmianie kodu |
| `npm run fetch -- --days N` | pobiera ogłoszenia z BZP |
| `npm run send` / `-- --dry-run` | wysyła alerty wszystkim aktywnym klientom |
| `npm run search -- dach --woj śląskie` | wyszukiwarka do rozmów sprzedażowych |
| `npm run admin -- list` | lista klientów (🟢 aktywny, 🟡 niepotwierdzony, ⚪ wygasły/wypisany) |
| `npm run admin -- paid email 2027-01-31` | oznacz klienta jako opłaconego do dnia |
| `npm test` | 16 testów: dopasowania, parser, API, pełny cykl zapisu, limity |

## Strona WWW (`web/`)

| Adres | Zawartość |
|---|---|
| `/` | strona sprzedażowa: statystyki na żywo z BZP, przykład alertu z prawdziwymi ogłoszeniami, **„Sprawdź, ile przetargów przegapiłeś”** (interaktywnie, dane z 7 dni), branże, cennik, formularz zapisu, FAQ |
| `/potwierdz?t=…` | potwierdzenie zapisu (double opt-in), aktywuje 14-dniowy okres próbny i od razu wysyła dopasowania z ostatnich 7 dni |
| `/ustawienia?t=…` | zmiana branż, regionów i słów, z podglądem „ile przetargów byś dostał” |
| `/wypisz?t=…` | rezygnacja jednym kliknięciem (link w każdym mailu) |
| `/regulamin`, `/polityka-prywatnosci` | **wzory** z danymi z `.env`, do weryfikacji przez prawnika |

**Formularz:** 16 gotowych profili branżowych (słowa + CPV w `src/industries.ts`, klient nie musi znać kodów), województwa, własne słowa i słowa wykluczające, rodzaj zamówienia, minimalny czas na ofertę, NIP z kontrolą sumy, plan, zgoda na regulamin.

**Bezpieczeństwo:** potwierdzenie i wypisanie działają dopiero po kliknięciu przycisku. Skanery linków w poczcie firmowej nie aktywują więc kont same. Do tego: losowe tokeny w linkach, limit prób na IP, ukryte pole na boty (honeypot), nagłówki CSP, odpowiedź niezdradzająca, czy e-mail już jest klientem, limit rozmiaru zapytań, automatyczne usuwanie niepotwierdzonych zapisów po 30 dniach.

### Wdrożenie: hosting PHP (seohost) + GitHub Actions

Na hostingu współdzielonym bez Node.js działa **backend PHP** (`php/`): strona, zapisy, potwierdzenia, ustawienia, wypisywanie, podgląd. Baza SQLite leży w `_app/data/` (zablokowana w `.htaccess`) albo w katalogu z `REMOTE_DATA_DIR`. **GitHub Actions** pobiera BZP, wysyła ogłoszenia do backendu przez API wewnętrzne (`X-Api-Token`) i rozsyła alerty przez SMTP.

| Workflow | Kiedy | Co robi |
|---|---|---|
| `deploy` | push do `main` (web/, php/) lub ręcznie | `npm run build:site` → `dist/` → FTP na hosting |
| `daily-alerts` | dni robocze 6:30 i 13:30 | `npm run remote -- daily`: BZP → backend → maile |
| `test` | każdy push | typecheck + testy (także backendu PHP) |

Ustawienia repo (Settings → Secrets and variables → Actions):
- **Sekrety:** `FTP_SERVER`, `FTP_USERNAME`, `FTP_PASSWORD`, `FTP_DIR` (z `/` na końcu), `API_TOKEN` (losowy, min. 24 znaki), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, opcjonalnie `SUBSCRIBERS_JSON`.
- **Zmienne:** `SITE_URL` (np. `https://twojadomena.pl`), `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_NIP`, `CONTACT_EMAIL`, opcjonalnie `REMOTE_DATA_DIR`.

Panel klientów z terminala (z `API_TOKEN` i `SITE_URL` w `.env`): `npm run remote -- list`, `npm run remote -- paid email 2027-01-31`, `npm run remote -- plan email firma`.

Logika dopasowań istnieje w dwóch kopiach: `src/match.ts` i `php/_app/lib.php` (podgląd na stronie). Test `test/php-api.test.ts` pilnuje, żeby dawały te same wyniki.

### Uruchomienie produkcyjne (serwer z Node.js)
1. Serwer z Node 24 (VPS albo hosting Node z trwałym dyskiem na `data/`). Za reverse proxy (Caddy/nginx z HTTPS) ustaw `TRUST_PROXY=1`, `HOST=127.0.0.1`, `SITE_URL=https://twoja-domena.pl`.
2. `SCHEDULE_TIMES=06:30,13:30`: serwer sam pobiera i wysyła w dni robocze (wtedy workflow GitHub Actions nie jest potrzebny).
3. SMTP z własnej domeny (SPF, DKIM, DMARC), żeby maile nie trafiały do spamu.
4. `.env`: COMPANY_NAME, COMPANY_ADDRESS, COMPANY_NIP, CONTACT_EMAIL. Pojawiają się w stopce, mailach i dokumentach.

### Przed przyjęciem pierwszej płatności (checklista)
- [ ] Działalność gospodarcza lub inna forma rozliczania przychodu
- [ ] Regulamin i polityka prywatności sprawdzone przez prawnika, uzupełniona data i lista dostawców (hosting, SMTP)
- [ ] Umowy powierzenia danych z hostingiem i dostawcą SMTP
- [ ] Domena + HTTPS + SMTP z SPF/DKIM
- [ ] Testowy zapis z własnym adresem przez 2–3 dni robocze

### Co jest obsługiwane ręcznie (na start wystarczy)
- **Płatności:** faktura z przelewem, potem `npm run admin -- paid …`. Automatyczne subskrypcje (Stripe/Przelewy24) są w planie.
- **Plany Firma/Pro (kilka profili lub adresów):** dodatkowe profile dopisujesz w `config/subscribers.json`.
- **Przypomnienie o końcu okresu próbnego:** sprawdzaj `npm run admin -- list` i pisz do klientów osobiście. To też najlepszy moment na rozmowę sprzedażową.

## Biznes

**Klient:** małe i średnie firmy, które *mogłyby* startować w przetargach, ale nie śledzą BZP: budowlanka, remonty, drogi, zieleń, sprzątanie, catering, IT, transport, dostawy sprzętu, szkolenia.

**Cennik (propozycja):**

| Plan | Cena | Co daje |
|---|---|---|
| Start | 49 zł/mies. | 1 profil (branża + region), mail raz dziennie |
| Firma | 99 zł/mies. | 3 profile, 2 maile dziennie, wartość i link do dokumentów |
| Pro | 199 zł/mies. | bez limitu, alerty o wynikach przetargów (kto wygrał, za ile), eksport CSV |

Argument sprzedażowy: *„Jeden wygrany przetarg zwraca abonament na lata.”*
Cel: 50 klientów × ~80 zł ≈ **4 000 zł/mies.** przy kosztach bliskich zera (GitHub Actions + SMTP).

**Konkurencja:** istnieją duże, drogie serwisy przetargowe (setki zł/mies., rozbudowane). Nasza przewaga: tanio, prosto, „ustawiamy za Ciebie w 5 minut przez telefon”, bez logowania. Wystarczy mail.

**Jak zdobyć pierwszych klientów:**
1. `npm run search` dla danej branży i regionu, potem telefon lub mail do firmy: *„W zeszłym tygodniu w śląskim było 14 przetargów na dachy. Ile z nich Pan widział?”* Mailing do firm (B2B) wymaga ostrożności, bo informacja handlowa bez zgody jest zabroniona. Bezpieczniej zacząć od telefonu, a mail wysłać po zgodzie.
2. **14 dni za darmo** i alerty od razu, potem płatność.
3. Grupy na Facebooku dla wykonawców, lokalne izby rzemieślnicze, księgowi (polecają klientom).
4. Strona z publicznym „Przetargi na dachy w śląskim, aktualizacja codzienna” (SEO): każda strona branża × region przyciąga ruch z Google.

## Plan rozwoju
- [x] Pobieranie BZP, dopasowanie, mail HTML, CLI do wyszukiwania, testy, automat w GitHub Actions
- [x] Strona sprzedażowa, formularz zapisu, double opt-in, okres próbny, ustawienia, wypisywanie, regulamin i polityka (wzory)
- [ ] Automatyczny mail 3 dni przed końcem okresu próbnego
- [ ] Płatności cykliczne (Stripe lub Przelewy24, subskrypcja)
- [ ] Ogłoszenia o wyniku (`NoticeType=TenderResultNotice`): kto wygrał i za ile, czyli wywiad o konkurencji (plan Pro)
- [ ] Przetargi unijne z TED (powyżej progów UE)
- [ ] Strony SEO branża × województwo (statyczny eksport jak w lot-hunter)

## Prawo i RODO
- Dane z BZP są publiczne. Zamawiający to instytucje, nie osoby prywatne.
- Przetwarzamy e-maile klientów, więc potrzebne są: polityka prywatności, regulamin usługi i link do rezygnacji w każdym mailu.
- Sprzedaż subskrypcji wymaga działalności gospodarczej. Na start można sprawdzić działalność nierejestrowaną, ale obowiązuje limit przychodu, więc trzeba zweryfikować aktualną kwotę.
