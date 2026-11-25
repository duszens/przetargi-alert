<?php
/**
 * Wejście API: /api/<route> (przepisywane w .htaccess na api.php?route=<route>).
 * Publiczne: meta, stats, preview, signup, confirm, unsubscribe, subscription.
 * Wewnętrzne (nagłówek X-Api-Token): internal/notices, internal/state, internal/sent, internal/admin/*.
 */
declare(strict_types=1);
require __DIR__ . '/_app/lib.php';

function json_out(int $status, $data): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function body(int $max = 32000): array
{
    $raw = (string) file_get_contents('php://input', false, null, 0, $max + 1);
    if (strlen($raw) > $max) throw new HttpErr(413, 'Za duże zapytanie');
    if ($raw === '') return [];
    $v = json_decode($raw, true);
    if (!is_array($v)) throw new HttpErr(400, 'Nieprawidłowy JSON');
    return $v;
}

function client_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? '?');
}

function require_token(): void
{
    $expected = (string) (cfg()['api_token'] ?? '');
    $given = (string) ($_SERVER['HTTP_X_API_TOKEN'] ?? '');
    if (strlen($expected) < 24 || !hash_equals($expected, $given)) throw new HttpErr(401, 'Brak dostępu');
}

function public_stats(): array
{
    $since7 = iso(microtime(true) - 7 * DAY);
    $last = q('SELECT max(publication_date) FROM notices')->fetchColumn();
    $lastDay = $last ? substr($last, 0, 10) : null;
    $byType = [];
    foreach (q('SELECT order_type t, count(*) n FROM notices WHERE publication_date >= ? GROUP BY order_type', [$since7]) as $r) $byType[$r['t']] = (int) $r['n'];
    return [
        'last7days' => (int) q('SELECT count(*) FROM notices WHERE publication_date >= ?', [$since7])->fetchColumn(),
        'lastDay' => $lastDay,
        'lastDayCount' => $lastDay ? (int) q('SELECT count(*) FROM notices WHERE substr(publication_date,1,10) = ?', [$lastDay])->fetchColumn() : 0,
        'byType' => (object) $byType,
    ];
}

function preview(array $body): array
{
    $errors = [];
    $prefs = parse_prefs($body, $errors);
    if ($errors) throw new ValidationError($errors);
    $notices = notices_since(iso(microtime(true) - 7 * DAY));
    // minDaysToDeadline pomijamy — pokazujemy, ile było ogłoszeń, a nie ile jeszcze trwa
    $items = match_all($notices, ['minDaysToDeadline' => 0] + prefs_to_filters($prefs));
    $prov = meta()['provinces'];
    return [
        'count' => count($items),
        'examples' => array_map(fn($m) => [
            'title' => $m['notice']['title'], 'buyer' => $m['notice']['buyer'], 'city' => $m['notice']['city'],
            'province' => $prov[$m['notice']['province']] ?? $m['notice']['province'], 'deadline' => $m['notice']['deadline'],
            'value' => pretty_value($m['notice']['value']), 'url' => notice_url($m['notice']['objectId']),
        ], array_slice($items, 0, 5)),
    ];
}

/** Ile ogłoszeń z ostatnich 7 dni pasuje do klienta (tekst maila powitalnego). */
function welcome_count(array $row): int
{
    return count(match_all(notices_since(iso(microtime(true) - 7 * DAY)), prefs_to_filters($row['prefs'])));
}

function route(string $method, string $route): never
{
    $ip = client_ip();
    $m = meta();
    switch ("$method $route") {
        case 'GET meta':
            json_out(200, [
                'industries' => array_map(fn($i) => ['id' => $i['id'], 'name' => $i['name']], $m['industries']),
                'provinces' => $m['provinces'], 'orderTypes' => $m['orderTypes'], 'plans' => $m['plans'], 'trialDays' => $m['trialDays'],
            ]);
        case 'GET stats':
            json_out(200, public_stats());
        case 'GET healthz':
            db();
            json_out(200, ['ok' => true]);
        case 'POST preview':
            rate_limit("preview:$ip", 30, 60);
            json_out(200, preview(body()));
        case 'POST signup':
            $b = body();
            if (!empty($b['website'])) json_out(200, ['ok' => true]); // honeypot — bot, udajemy sukces
            rate_limit("signup:$ip", 5, 600);
            $data = parse_signup($b);
            [$row, $existedActive] = create_pending($data, $ip);
            if (!$existedActive) {
                [$subject, $html] = confirm_email($row);
                send_mail($row['email'], $subject, $html);
            }
            // Ta sama odpowiedź niezależnie od tego, czy adres już istniał.
            json_out(200, ['ok' => true]);
        case 'POST confirm':
            rate_limit("token:$ip", 30, 60);
            $t = body()['t'] ?? null;
            $before = is_string($t) ? find_by_token($t) : null;
            $row = $before ? confirm_sub($before['token']) : null;
            if (!$row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            if ($before['status'] !== 'active') {
                try {
                    [$subject, $html] = welcome_email($row, welcome_count($row));
                    send_mail($row['email'], $subject, $html);
                } catch (Throwable $e) {
                    error_log('[przetargi] mail powitalny: ' . $e->getMessage());
                }
            }
            json_out(200, ['ok' => true, 'email' => $row['email'], 'trialUntil' => $row['trial_until'], 'settings' => '/ustawienia?t=' . $row['token']]);
        case 'POST unsubscribe':
            rate_limit("token:$ip", 30, 60);
            $t = body()['t'] ?? null;
            $row = is_string($t) ? unsubscribe_sub($t) : null;
            if (!$row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            json_out(200, ['ok' => true, 'email' => $row['email']]);
        case 'GET subscription':
            rate_limit("token:$ip", 60, 60);
            $row = find_by_token((string) ($_GET['t'] ?? ''));
            if (!$row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            json_out(200, [
                'email' => $row['email'], 'company' => $row['company'], 'plan' => $row['plan'], 'status' => $row['status'],
                'prefs' => $row['prefs'], 'trialUntil' => $row['trial_until'], 'paidUntil' => $row['paid_until'],
            ]);
        case 'PUT subscription':
            rate_limit("token:$ip", 60, 60);
            $b = body();
            $errors = [];
            $prefs = parse_prefs($b, $errors);
            if ($errors) throw new ValidationError($errors);
            $company = is_string($b['company'] ?? null) && ulen(trim($b['company'])) >= 2 ? cut(trim($b['company']), 120) : null;
            $row = update_prefs(is_string($b['t'] ?? null) ? $b['t'] : '', $prefs, $company);
            if (!$row) throw new HttpErr(404, 'Link wygasł lub jest nieprawidłowy');
            json_out(200, ['ok' => true]);

        // ---------- API wewnętrzne (GitHub Actions) ----------
        case 'POST internal/notices':
            require_token();
            $n = upsert_notices((array) (body(20_000_000)['notices'] ?? []));
            json_out(200, ['saved' => $n]);
        case 'POST internal/state':
            require_token();
            $b = body();
            $days = max(1, min(30, (int) ($b['days'] ?? 7)));
            $now = microtime(true);
            $purged = purge_stale_pending();
            q('DELETE FROM notices WHERE publication_date < ?', [iso($now - 45 * DAY)]);
            q('DELETE FROM sent WHERE sent_at < ?', [iso($now - 60 * DAY)]);
            $subs = [];
            foreach (q("SELECT * FROM subscribers WHERE status='active'")->fetchAll() as $r) {
                $r = sub_parse($r);
                if (!is_entitled($r, $now)) continue;
                $subs[] = ['id' => $r['id'], 'email' => $r['email'], 'name' => $r['company'], 'token' => $r['token'], 'prefs' => $r['prefs'], 'welcome' => $r['welcomed_at'] === null];
            }
            $sent = [];
            foreach (q('SELECT subscriber_id, notice_number FROM sent WHERE sent_at >= ?', [iso($now - ($days + 3) * DAY)]) as $r) $sent[$r['subscriber_id']][] = $r['notice_number'];
            json_out(200, ['notices' => notices_since(iso($now - $days * DAY)), 'subscribers' => $subs, 'sent' => (object) $sent, 'purged' => $purged]);
        case 'POST internal/sent':
            require_token();
            $b = body(2_000_000);
            $id = v_str($b['subscriberId'] ?? null, 100);
            if ($id === '') throw new HttpErr(400, 'Brak subscriberId');
            $db = db();
            $db->beginTransaction();
            $st = $db->prepare('INSERT OR IGNORE INTO sent VALUES (?,?,?)');
            $now = iso();
            foreach (v_list($b['noticeNumbers'] ?? null, 10000) as $nn) $st->execute([$id, $nn, $now]);
            if (!empty($b['welcomed'])) q('UPDATE subscribers SET welcomed_at = COALESCE(welcomed_at, ?) WHERE id = ?', [$now, $id]);
            $db->commit();
            json_out(200, ['ok' => true]);
        case 'GET internal/admin/list':
            require_token();
            $rows = array_map(function ($r) {
                $r = sub_parse($r);
                $r['entitled'] = is_entitled($r);
                unset($r['token']);
                return $r;
            }, q('SELECT * FROM subscribers ORDER BY created_at DESC')->fetchAll());
            json_out(200, ['subscribers' => $rows]);
        case 'POST internal/admin/update':
            require_token();
            $b = body();
            $row = find_by_email(lower(v_str($b['email'] ?? null, 254)));
            if (!$row) throw new HttpErr(404, 'Nie ma takiego klienta');
            if (isset($b['paidUntil'])) {
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $b['paidUntil'])) throw new HttpErr(400, 'paidUntil: RRRR-MM-DD');
                $until = (new DateTime($b['paidUntil'] . ' 23:59:59', new DateTimeZone('Europe/Warsaw')))->getTimestamp();
                q('UPDATE subscribers SET paid_until=? WHERE id=?', [iso((float) $until), $row['id']]);
            }
            if (isset($b['plan'])) {
                if (!isset($m['plans'][$b['plan']])) throw new HttpErr(400, 'Nieznany plan');
                q('UPDATE subscribers SET plan=? WHERE id=?', [$b['plan'], $row['id']]);
            }
            json_out(200, ['ok' => true]);
    }
    throw new HttpErr(404, 'Nie ma takiego adresu API');
}

try {
    $route = trim((string) ($_GET['route'] ?? ''), '/');
    route($_SERVER['REQUEST_METHOD'] ?? 'GET', $route);
} catch (ValidationError $e) {
    json_out(422, ['error' => $e->getMessage(), 'fields' => (object) $e->fields]);
} catch (HttpErr $e) {
    json_out($e->status, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    try {
        if (db()->inTransaction()) db()->rollBack();
    } catch (Throwable) {
    }
    error_log('[przetargi] ' . $e);
    json_out(500, ['error' => 'Błąd serwera — spróbuj ponownie za chwilę']);
}
