<?php
/**
 * Przetargi Alert — backend PHP dla hostingu współdzielonego (seohost).
 * Odpowiada za: zapisy, potwierdzenia, ustawienia, wypisywanie, podgląd i statystyki strony,
 * a także za API wewnętrzne, z którego korzysta GitHub Actions (pobieranie BZP + wysyłka alertów).
 *
 * Logika dopasowań jest kopią src/match.ts i src/industries.ts — przy zmianach aktualizuj oba miejsca.
 * Słowniki (branże, województwa, plany) generuje `npm run build:site` do meta.json z kodu TS.
 */
declare(strict_types=1);

const DAY = 86400;

// ---------- konfiguracja ----------

function cfg(): array
{
    static $c;
    if ($c === null) {
        $c = require __DIR__ . '/config.php';
        $c['data_dir'] = ($c['data_dir'] ?? '') !== '' ? $c['data_dir'] : __DIR__ . '/data';
    }
    return $c;
}

function meta(): array
{
    static $m;
    return $m ??= json_decode((string) file_get_contents(__DIR__ . '/meta.json'), true, 512, JSON_THROW_ON_ERROR);
}

final class HttpErr extends Exception
{
    public function __construct(public int $status, string $msg)
    {
        parent::__construct($msg);
    }
}

final class ValidationError extends Exception
{
    public function __construct(public array $fields)
    {
        parent::__construct('Popraw zaznaczone pola');
    }
}

/** Data w formacie ISO jak w JS (toISOString), żeby porównania tekstowe działały tak samo. */
function iso(?float $ts = null): string
{
    $ts ??= microtime(true);
    return gmdate('Y-m-d\TH:i:s', (int) $ts) . sprintf('.%03dZ', (int) (($ts - floor($ts)) * 1000));
}

function iso_ts(?string $iso): float
{
    if (!$iso) return 0;
    $t = strtotime($iso);
    return $t === false ? 0 : (float) $t;
}

// ---------- baza (SQLite) ----------

function deny_dir(string $dir): void
{
    if (!file_exists("$dir/.htaccess")) {
        @file_put_contents("$dir/.htaccess", "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
    }
}

function db(): PDO
{
    static $db;
    if ($db) return $db;
    $dir = cfg()['data_dir'];
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException("Nie mogę utworzyć $dir");
    deny_dir($dir);
    $db = new PDO('sqlite:' . $dir . '/przetargi.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA busy_timeout = 10000');
    $db->exec(<<<SQL
        CREATE TABLE IF NOT EXISTS notices (
          notice_number TEXT PRIMARY KEY,
          object_id TEXT NOT NULL,
          publication_date TEXT NOT NULL,
          deadline TEXT,
          order_type TEXT NOT NULL,
          title TEXT NOT NULL,
          cpv TEXT NOT NULL,
          cpv_label TEXT NOT NULL,
          buyer TEXT NOT NULL,
          city TEXT NOT NULL,
          province TEXT NOT NULL,
          below_eu INTEGER NOT NULL,
          value TEXT,
          procedure_url TEXT,
          fetched_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS notices_pub ON notices(publication_date);
        CREATE TABLE IF NOT EXISTS sent (
          subscriber_id TEXT NOT NULL,
          notice_number TEXT NOT NULL,
          sent_at TEXT NOT NULL,
          PRIMARY KEY (subscriber_id, notice_number)
        );
        CREATE TABLE IF NOT EXISTS subscribers (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          company TEXT NOT NULL,
          nip TEXT,
          phone TEXT,
          plan TEXT NOT NULL,
          prefs TEXT NOT NULL,
          status TEXT NOT NULL,
          token TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          confirmed_at TEXT,
          trial_until TEXT,
          paid_until TEXT,
          consent_terms_at TEXT NOT NULL,
          consent_ip TEXT,
          welcomed_at TEXT
        );
        CREATE TABLE IF NOT EXISTS hits (k TEXT NOT NULL, t REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS hits_k ON hits(k, t);
        SQL);
    return $db;
}

function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $st->execute($params);
    return $st;
}

/** Prosty limit zapytań na IP (w bazie, bo PHP nie trzyma stanu między zapytaniami). */
function rate_limit(string $key, int $max, int $windowSec): void
{
    $now = microtime(true);
    if (random_int(1, 50) === 1) q('DELETE FROM hits WHERE t < ?', [$now - 3600]);
    $n = (int) q('SELECT count(*) FROM hits WHERE k = ? AND t > ?', [$key, $now - $windowSec])->fetchColumn();
    if ($n >= $max) throw new HttpErr(429, 'Za dużo prób — spróbuj za kilka minut');
    q('INSERT INTO hits VALUES (?, ?)', [$key, $now]);
}

// ---------- ogłoszenia ----------

function notice_from_row(array $r): array
{
    return [
        'noticeNumber' => $r['notice_number'],
        'objectId' => $r['object_id'],
        'publicationDate' => $r['publication_date'],
        'deadline' => $r['deadline'],
        'orderType' => $r['order_type'],
        'title' => $r['title'],
        'cpv' => $r['cpv'] !== '' ? explode(' ', $r['cpv']) : [],
        'cpvLabel' => $r['cpv_label'],
        'buyer' => $r['buyer'],
        'city' => $r['city'],
        'province' => $r['province'],
        'belowEu' => (int) $r['below_eu'] === 1,
        'value' => $r['value'],
        'procedureUrl' => $r['procedure_url'],
    ];
}

function upsert_notices(array $notices): int
{
    $db = db();
    $st = $db->prepare(<<<SQL
        INSERT INTO notices VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(notice_number) DO UPDATE SET
          deadline = excluded.deadline, value = excluded.value, procedure_url = excluded.procedure_url
        SQL);
    $now = iso();
    $s = fn($v, $max = 2000) => is_string($v) ? substr($v, 0, $max) : null;
    $db->beginTransaction();
    $n = 0;
    foreach ($notices as $x) {
        if (!is_array($x) || !is_string($x['noticeNumber'] ?? null) || !is_string($x['publicationDate'] ?? null)) continue;
        $cpv = array_values(array_filter((array) ($x['cpv'] ?? []), fn($c) => is_string($c) && preg_match('/^\d{8}$/', $c)));
        $st->execute([
            $s($x['noticeNumber'], 100), (string) $s($x['objectId'] ?? '', 100), $s($x['publicationDate'], 40), $s($x['deadline'] ?? null, 40),
            (string) $s($x['orderType'] ?? '', 20), (string) $s($x['title'] ?? ''), implode(' ', $cpv), (string) $s($x['cpvLabel'] ?? ''),
            (string) $s($x['buyer'] ?? '', 500), (string) $s($x['city'] ?? '', 200), (string) $s($x['province'] ?? '', 10),
            !empty($x['belowEu']) ? 1 : 0, $s($x['value'] ?? null, 300), $s($x['procedureUrl'] ?? null, 500), $now,
        ]);
        $n++;
    }
    $db->commit();
    return $n;
}

function notices_since(string $sinceIso): array
{
    $rows = q('SELECT * FROM notices WHERE publication_date >= ? ORDER BY publication_date DESC', [$sinceIso])->fetchAll();
    return array_map('notice_from_row', $rows);
}

function notice_url(string $objectId): string
{
    return 'https://ezamowienia.gov.pl/mo-client-board/bzp/notice-details/id/' . rawurlencode($objectId);
}

/** „4450254,63 PLN” → „4 450 254,63 PLN” (jak toLocaleString('pl-PL')). */
function pretty_value(?string $v): ?string
{
    if ($v === null || $v === '') return $v;
    return preg_replace_callback('/\d{4,}(?=[,.]\d{2}\b|\s*(?:PLN|zł)|$)/u', function ($m) {
        return strlen($m[0]) < 5 ? $m[0] : number_format((float) $m[0], 0, '', "\u{00A0}");
    }, $v) ?? $v;
}

// ---------- tekst ----------

const PL_LOWER = [
    'Ą' => 'ą', 'Ć' => 'ć', 'Ę' => 'ę', 'Ł' => 'ł', 'Ń' => 'ń', 'Ó' => 'ó', 'Ś' => 'ś', 'Ź' => 'ź', 'Ż' => 'ż',
];
const FOLD = [
    'ą' => 'a', 'ć' => 'c', 'ę' => 'e', 'ł' => 'l', 'ń' => 'n', 'ó' => 'o', 'ś' => 's', 'ź' => 'z', 'ż' => 'z',
    'á' => 'a', 'à' => 'a', 'ä' => 'a', 'â' => 'a', 'é' => 'e', 'è' => 'e', 'ë' => 'e', 'ě' => 'e', 'í' => 'i',
    'ö' => 'o', 'ô' => 'o', 'ú' => 'u', 'ü' => 'u', 'ů' => 'u', 'č' => 'c', 'ř' => 'r', 'š' => 's', 'ž' => 'z', 'ý' => 'y',
];

function lower(string $s): string
{
    return function_exists('mb_strtolower') ? mb_strtolower($s, 'UTF-8') : strtolower(strtr($s, PL_LOWER));
}

function ulen(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : (int) preg_match_all('/./us', $s);
}

/** Pierwsze $max znaków (UTF-8). */
function cut(string $s, int $max): string
{
    return preg_match('/^.{0,' . $max . '}/us', $s, $m) ? $m[0] : substr($s, 0, $max);
}

/** Małe litery + bez polskich znaków (jak norm() w src/match.ts). */
function norm(string $s): string
{
    return (string) preg_replace('/\s+/u', ' ', strtr(lower($s), FOLD));
}

function esc(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

// ---------- branże i dopasowania (kopia src/industries.ts + src/match.ts) ----------

function industry_by_id(string $id): ?array
{
    foreach (meta()['industries'] as $i) if ($i['id'] === $id) return $i;
    return null;
}

function prefs_to_filters(array $p): array
{
    $inds = array_values(array_filter(array_map('industry_by_id', $p['industries'] ?? [])));
    $cpv = [];
    $kw = array_fill_keys($p['keywords'] ?? [], true);
    $ot = [];
    foreach ($inds as $i) {
        foreach ($i['cpvPrefixes'] as $c) $cpv[$c] = true;
        foreach ($i['keywords'] as $k) $kw[$k] = true;
        foreach ($i['orderTypes'] ?? ['Works', 'Delivery', 'Services'] as $o) $ot[$o] = true;
    }
    return [
        'provinces' => $p['provinces'] ?? [],
        'orderTypes' => !empty($p['orderTypes']) ? $p['orderTypes'] : ($inds ? array_keys($ot) : []),
        'cpvPrefixes' => array_map('strval', array_keys($cpv)),
        'keywords' => array_map('strval', array_keys($kw)),
        'excludeKeywords' => $p['excludeKeywords'] ?? [],
        'minDaysToDeadline' => $p['minDaysToDeadline'] ?? 0,
    ];
}

function match_notice(array $n, array $f, float $now): ?array
{
    if (!empty($f['provinces']) && !in_array($n['province'], $f['provinces'], true)) return null;
    if (!empty($f['orderTypes']) && !in_array($n['orderType'], $f['orderTypes'], true)) return null;
    if (!empty($f['minDaysToDeadline']) && $n['deadline']) {
        $daysLeft = (iso_ts($n['deadline']) - $now) / DAY;
        if ($daysLeft < $f['minDaysToDeadline']) return null;
    }
    $text = norm($n['title'] . ' ' . $n['cpvLabel']);
    foreach ($f['excludeKeywords'] ?? [] as $k) if (str_contains($text, norm($k))) return null;

    $reasons = [];
    foreach ($f['cpvPrefixes'] ?? [] as $p) {
        foreach ($n['cpv'] as $c) if (str_starts_with($c, $p)) { $reasons[] = "CPV {$p}…"; break; }
    }
    foreach ($f['keywords'] ?? [] as $k) if (str_contains($text, norm($k))) $reasons[] = "„{$k}”";
    $hasIndustry = count($f['cpvPrefixes'] ?? []) + count($f['keywords'] ?? []) > 0;
    if ($hasIndustry && !$reasons) return null;
    return $reasons;
}

function match_all(array $notices, array $f, ?float $now = null): array
{
    $now ??= microtime(true);
    $out = [];
    foreach ($notices as $n) {
        $r = match_notice($n, $f, $now);
        if ($r !== null) $out[] = ['notice' => $n, 'reasons' => $r];
    }
    usort($out, fn($a, $b) => strcmp($a['notice']['deadline'] ?? '9', $b['notice']['deadline'] ?? '9'));
    return $out;
}

// ---------- walidacja (kopia src/validate.ts) ----------

function v_str($v, int $max = 200): string
{
    return is_string($v) ? cut(trim($v), $max) : '';
}

function v_list($v, int $max = 30): array
{
    if (!is_array($v)) return [];
    $out = [];
    foreach ($v as $x) if (is_string($x) && ($x = trim($x)) !== '') $out[] = $x;
    return array_slice($out, 0, $max);
}

/** „dach, elewacja; docieplenie” → ['dach','elewacja','docieplenie'] */
function v_words($v): array
{
    $s = is_array($v) ? implode(',', array_filter($v, 'is_string')) : v_str($v, 1000);
    $out = [];
    foreach (preg_split('/[,;\n]/', $s) as $w) {
        $w = lower(trim($w));
        if (ulen($w) >= 3) $out[] = $w;
    }
    return array_slice($out, 0, 30);
}

function is_email(string $s): bool
{
    return (bool) preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u', $s) && strlen($s) <= 254;
}

function is_nip(string $raw): bool
{
    $d = preg_replace('/[\s-]/', '', $raw);
    if (!preg_match('/^\d{10}$/', $d)) return false;
    $w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
    $sum = 0;
    foreach ($w as $i => $x) $sum += $x * (int) $d[$i];
    $sum %= 11;
    return $sum !== 10 && $sum === (int) $d[9];
}

function parse_prefs(array $b, array &$errors): array
{
    $ids = array_column(meta()['industries'], 'id');
    $industries = array_values(array_filter(v_list($b['industries'] ?? null), fn($id) => in_array($id, $ids, true)));
    $provinces = array_values(array_filter(v_list($b['provinces'] ?? null), fn($p) => isset(meta()['provinces'][$p])));
    $orderTypes = array_values(array_filter(v_list($b['orderTypes'] ?? null), fn($o) => in_array($o, ['Works', 'Delivery', 'Services'], true)));
    $keywords = v_words($b['keywords'] ?? null);
    $exclude = v_words($b['excludeKeywords'] ?? null);
    $raw = $b['minDaysToDeadline'] ?? 3;
    $minDays = is_numeric($raw) ? (int) max(0, min(30, (float) $raw)) : 0;
    if (!$industries && !$keywords) $errors['industries'] = 'Wybierz co najmniej jedną branżę albo wpisz słowa kluczowe';
    return [
        'industries' => $industries, 'provinces' => $provinces, 'orderTypes' => $orderTypes,
        'keywords' => $keywords, 'excludeKeywords' => $exclude, 'minDaysToDeadline' => $minDays,
    ];
}

function parse_signup(array $b): array
{
    $errors = [];
    $email = lower(v_str($b['email'] ?? null, 254));
    $company = v_str($b['company'] ?? null, 120);
    $nip = v_str($b['nip'] ?? null, 20);
    $phone = v_str($b['phone'] ?? null, 30);
    $plan = v_str($b['plan'] ?? null, 10);
    if (!is_email($email)) $errors['email'] = 'Podaj poprawny adres e-mail';
    if (ulen($company) < 2) $errors['company'] = 'Podaj nazwę firmy';
    if ($nip !== '' && !is_nip($nip)) $errors['nip'] = 'Nieprawidłowy NIP (sprawdź cyfry)';
    if ($phone !== '' && !preg_match('/^[+\d\s()-]{7,20}$/', $phone)) $errors['phone'] = 'Nieprawidłowy numer telefonu';
    if (!isset(meta()['plans'][$plan])) $errors['plan'] = 'Wybierz plan';
    if (($b['terms'] ?? null) !== true) $errors['terms'] = 'Wymagana akceptacja regulaminu i polityki prywatności';
    $prefs = parse_prefs($b, $errors);
    if ($errors) throw new ValidationError($errors);
    return [
        'email' => $email, 'company' => $company, 'nip' => $nip !== '' ? preg_replace('/[\s-]/', '', $nip) : null,
        'phone' => $phone !== '' ? $phone : null, 'plan' => $plan, 'prefs' => $prefs,
    ];
}

// ---------- klienci (kopia src/subscribers.ts) ----------

function new_token(): string
{
    return rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
}

function sub_parse($r): ?array
{
    if (!$r) return null;
    $r['prefs'] = json_decode($r['prefs'], true);
    return $r;
}

function find_by_token(string $t): ?array
{
    if ($t === '') return null;
    return sub_parse(q('SELECT * FROM subscribers WHERE token = ?', [$t])->fetch());
}

function find_by_email(string $e): ?array
{
    return sub_parse(q('SELECT * FROM subscribers WHERE email = ?', [$e])->fetch());
}

/** Zapis z formularza. Aktywnego konta nie nadpisujemy z formularza publicznego. */
function create_pending(array $s, ?string $ip): array
{
    $existing = find_by_email($s['email']);
    if ($existing && $existing['status'] === 'active') return [$existing, true];
    $now = iso();
    $token = new_token();
    $prefs = json_encode($s['prefs'], JSON_UNESCAPED_UNICODE);
    if ($existing) {
        q("UPDATE subscribers SET company=?, nip=?, phone=?, plan=?, prefs=?, status='pending', token=?, consent_terms_at=?, consent_ip=? WHERE id=?",
            [$s['company'], $s['nip'], $s['phone'], $s['plan'], $prefs, $token, $now, $ip, $existing['id']]);
    } else {
        q("INSERT INTO subscribers (id,email,company,nip,phone,plan,prefs,status,token,created_at,consent_terms_at,consent_ip)
           VALUES (?,?,?,?,?,?,?,'pending',?,?,?,?)",
            ['sub_' . bin2hex(random_bytes(8)), $s['email'], $s['company'], $s['nip'], $s['phone'], $s['plan'], $prefs, $token, $now, $now, $ip]);
    }
    return [find_by_token($token), false];
}

function confirm_sub(string $token): ?array
{
    $row = find_by_token($token);
    if (!$row) return null;
    if ($row['status'] !== 'active') {
        $now = microtime(true);
        $trial = $row['trial_until'] ?? iso($now + meta()['trialDays'] * DAY);
        q("UPDATE subscribers SET status='active', confirmed_at=COALESCE(confirmed_at, ?), trial_until=? WHERE id=?", [iso($now), $trial, $row['id']]);
    }
    return find_by_token($token);
}

function unsubscribe_sub(string $token): ?array
{
    $row = find_by_token($token);
    if ($row) q("UPDATE subscribers SET status='unsubscribed' WHERE id=?", [$row['id']]);
    return $row ? find_by_token($token) : null;
}

function update_prefs(string $token, array $prefs, ?string $company): ?array
{
    $row = find_by_token($token);
    if (!$row) return null;
    q('UPDATE subscribers SET prefs=?, company=COALESCE(?, company) WHERE id=?', [json_encode($prefs, JSON_UNESCAPED_UNICODE), $company, $row['id']]);
    return find_by_token($token);
}

/** Aktywny i (w okresie próbnym albo opłacony). */
function is_entitled(array $r, ?float $now = null): bool
{
    if ($r['status'] !== 'active') return false;
    return max(iso_ts($r['trial_until']), iso_ts($r['paid_until'])) > ($now ?? microtime(true));
}

function purge_stale_pending(int $days = 30): int
{
    return q("DELETE FROM subscribers WHERE status='pending' AND confirmed_at IS NULL AND created_at < ?", [iso(microtime(true) - $days * DAY)])->rowCount();
}

// ---------- e-maile ----------

function mail_layout(string $title, string $body): string
{
    $c = cfg()['company'];
    return '<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>' . esc($title) . '</title></head>
<body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827">
<table role="presentation" width="100%"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:8px;padding:24px">
<tr><td style="font-size:15px;line-height:1.6">
<div style="font-weight:700;font-size:18px;margin-bottom:12px">Przetargi Alert</div>
' . $body . '
<p style="font-size:12px;color:#9ca3af;margin-top:24px">' . esc($c['name']) . ' · ' . esc($c['address']) . ' · NIP ' . esc($c['nip']) . '<br>
Kontakt: ' . esc($c['email']) . '</p>
</td></tr></table></td></tr></table></body></html>';
}

function mail_button(string $href, string $label): string
{
    return '<p style="margin:20px 0"><a href="' . esc($href) . '" style="background:#0f5132;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:700">' . esc($label) . '</a></p>';
}

function confirm_email(array $r): array
{
    $url = cfg()['site_url'] . '/potwierdz?t=' . $r['token'];
    $days = meta()['trialDays'];
    $plan = meta()['plans'][$r['plan']]['name'] ?? $r['plan'];
    return ['Potwierdź zapis do Przetargi Alert', mail_layout('Potwierdź zapis', '
      <p>Dzień dobry,</p>
      <p>ktoś (mamy nadzieję, że Pan/Pani) zapisał adres <b>' . esc($r['email']) . '</b> firmy <b>' . esc($r['company']) . '</b> do codziennych alertów o przetargach.</p>
      <p>Kliknij, aby potwierdzić i rozpocząć <b>' . $days . '-dniowy bezpłatny okres próbny</b> planu ' . esc($plan) . ':</p>
      ' . mail_button($url, 'Potwierdzam zapis') . '
      <p style="font-size:13px;color:#6b7280">Jeśli to nie Ty — zignoruj tę wiadomość. Bez potwierdzenia nie wyślemy niczego więcej.</p>')];
}

function welcome_email(array $r, int $matches): array
{
    $until = (new DateTime($r['trial_until']))->setTimezone(new DateTimeZone('Europe/Warsaw'))->format('j.m.Y');
    $first = $matches
        ? "W ostatnich 7 dniach znaleźliśmy <b>$matches</b> pasujących przetargów — wyślemy je w najbliższym alercie (dni robocze, rano i po południu)."
        : 'W ostatnich 7 dniach nie było przetargów pasujących do filtrów — pierwszy alert przyjdzie, gdy tylko się pojawią. Warto dodać więcej słów kluczowych lub regionów.';
    return ['Gotowe — alerty o przetargach są aktywne', mail_layout('Alerty aktywne', '
      <p>Dziękujemy za potwierdzenie! Od teraz w dni robocze rano i po południu wysyłamy nowe przetargi dopasowane do Twojej firmy.</p>
      <p>' . $first . '</p>
      <p>Okres próbny trwa do <b>' . $until . '</b>. Przed jego końcem napiszemy, jak przedłużyć dostęp — nic nie pobieramy automatycznie.</p>
      ' . mail_button(cfg()['site_url'] . '/ustawienia?t=' . $r['token'], 'Zmień branże i regiony'))];
}

/** "Przetargi Alert <alerty@x.pl>" → ['Przetargi Alert', 'alerty@x.pl'] */
function parse_from(string $from): array
{
    if (preg_match('/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/', $from, $m)) return [trim($m[1]), trim($m[2])];
    return ['', trim($from)];
}

function enc_header(string $s): string
{
    return preg_match('/[^\x20-\x7e]/', $s) ? '=?UTF-8?B?' . base64_encode($s) . '?=' : $s;
}

function send_mail(string $to, string $subject, string $html): string
{
    $c = cfg();
    if (!is_email($to) || preg_match('/[\r\n]/', $to)) throw new RuntimeException('Nieprawidłowy adres odbiorcy');
    if (!empty($c['mail_out_dir'])) {
        @mkdir($c['mail_out_dir'], 0700, true);
        $file = $c['mail_out_dir'] . '/' . gmdate('Y-m-d') . '-' . preg_replace('/[^a-z0-9]+/i', '_', $to) . '-' . bin2hex(random_bytes(4)) . '.html';
        file_put_contents($file, "<!-- Subject: $subject -->\n" . $html);
        return "zapisano $file";
    }
    [$fromName, $fromAddr] = parse_from($c['mail_from']);
    $domain = substr(strrchr($fromAddr, '@') ?: '@localhost', 1);
    $headers = [
        'From: ' . ($fromName !== '' ? enc_header($fromName) . ' ' : '') . "<$fromAddr>",
        "To: <$to>",
        'Subject: ' . enc_header($subject),
        'Date: ' . date(DATE_RFC2822),
        'Message-ID: <' . bin2hex(random_bytes(12)) . "@$domain>",
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
    ];
    $body = chunk_split(base64_encode($html), 76, "\r\n");
    if (empty($c['smtp']['host'])) {
        // Bez SMTP: funkcja mail() hostingu (To i Subject przekazujemy osobno).
        $extra = array_values(array_filter($headers, fn($h) => !preg_match('/^(To|Subject):/', $h)));
        if (!mail($to, enc_header($subject), $body, implode("\r\n", $extra), '-f' . $fromAddr)) throw new RuntimeException('mail() nie wysłał wiadomości');
        return "wysłano (mail) do $to";
    }
    smtp_send($c['smtp'], $fromAddr, $to, implode("\r\n", $headers) . "\r\n\r\n" . $body);
    return "wysłano do $to";
}

/** Minimalny klient SMTP: SSL (465) albo STARTTLS (587), AUTH LOGIN. */
function smtp_send(array $s, string $from, string $to, string $data): void
{
    $port = (int) ($s['port'] ?: 587);
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'SNI_enabled' => true]]);
    $fp = @stream_socket_client(($port === 465 ? 'ssl://' : 'tcp://') . $s['host'] . ':' . $port, $errno, $errstr, 20, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) throw new RuntimeException("SMTP: brak połączenia ($errstr)");
    stream_set_timeout($fp, 30);
    $read = function () use ($fp): string {
        $out = '';
        while (($line = fgets($fp, 1024)) !== false) {
            $out .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break;
        }
        return $out;
    };
    $cmd = function (?string $c, array $expect) use ($fp, $read): string {
        if ($c !== null) fwrite($fp, $c . "\r\n");
        $r = $read();
        if (!in_array((int) substr($r, 0, 3), $expect, true)) throw new RuntimeException('SMTP: ' . trim($r));
        return $r;
    };
    try {
        $cmd(null, [220]);
        $ehlo = 'EHLO ' . (preg_replace('/[^a-z0-9.-]/i', '', (string) ($_SERVER['SERVER_NAME'] ?? '')) ?: 'localhost');
        $caps = $cmd($ehlo, [250]);
        if ($port !== 465 && stripos($caps, 'STARTTLS') !== false) {
            $cmd('STARTTLS', [220]);
            $method = STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT') ? STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT : 0);
            if (!stream_socket_enable_crypto($fp, true, $method)) throw new RuntimeException('SMTP: STARTTLS nie powiódł się');
            $cmd($ehlo, [250]);
        }
        if (($s['user'] ?? '') !== '') {
            $cmd('AUTH LOGIN', [334]);
            $cmd(base64_encode($s['user']), [334]);
            $cmd(base64_encode($s['pass'] ?? ''), [235]);
        }
        $cmd("MAIL FROM:<$from>", [250]);
        $cmd("RCPT TO:<$to>", [250, 251]);
        $cmd('DATA', [354]);
        // Kropka na początku linii musi być podwojona (dot-stuffing).
        $cmd(preg_replace('/^\./m', '..', $data) . "\r\n.", [250]);
        fwrite($fp, "QUIT\r\n");
    } finally {
        fclose($fp);
    }
}
