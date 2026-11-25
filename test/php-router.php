<?php
// Router dla wbudowanego serwera PHP (php -S) w testach — emuluje reguły z php/.htaccess.
$path = (string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('#^/api/(.*)$#', $path, $m)) {
    $_GET['route'] = $m[1];
    require $_SERVER['DOCUMENT_ROOT'] . '/api.php';
    return true;
}
if (str_starts_with($path, '/_app')) {
    http_response_code(403);
    return true;
}
if (preg_match('#^/([a-z0-9-]+)/?$#', $path, $m) && is_file($_SERVER['DOCUMENT_ROOT'] . "/{$m[1]}.html")) {
    readfile($_SERVER['DOCUMENT_ROOT'] . "/{$m[1]}.html");
    return true;
}
return false;
