<?php
/**
 * Firefolio Finance API
 *
 * Small self-hosted PHP proxy/cache for Yahoo Finance chart data.
 * It is designed for personal portfolio tracking, not for trading or production data feeds.
 *
 * Endpoints:
 *   GET api/finance.php?action=quotes&symbols=VWCE.DE,AAPL&years=10
 *   GET api/finance.php?action=history&symbol=VWCE.DE&years=10
 *   GET api/finance.php?action=fx&from=USD&to=EUR
 */

declare(strict_types=1);

const CACHE_TTL_SECONDS = 21600; // 6 hours. Use force=1 to refresh immediately.
const CACHE_SCHEMA_VERSION = 2; // bump when cached payload normalisation changes.
const DEFAULT_YEARS = 10;
const MAX_SYMBOLS_PER_REQUEST = 80;

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

try {
    $action = strtolower((string)($_GET['action'] ?? 'quotes'));
    if ($action === 'quotes') {
        $symbols = parse_symbols((string)($_GET['symbols'] ?? ''));
        if (!$symbols) {
            fail('No symbols provided. Use ?action=quotes&symbols=VWCE.DE,AAPL', 400);
        }
        if (count($symbols) > MAX_SYMBOLS_PER_REQUEST) {
            fail('Too many symbols in one request.', 400);
        }
        $years = parse_years($_GET['years'] ?? DEFAULT_YEARS);
        $force = !empty($_GET['force']);
        $quotes = [];
        $errors = [];
        foreach ($symbols as $symbol) {
            try {
                $history = get_history_with_symbol_fallbacks($symbol, $years, '1d', $force);
                // Preserve the caller's key so browser-side symbol maps still line up
                // when XTB-style suffixes are translated to Yahoo-style suffixes.
                $quotes[$symbol] = $history['latest'];
            } catch (Throwable $e) {
                $errors[$symbol] = $e->getMessage();
            }
        }
        respond([
            'ok' => count($quotes) > 0,
            'provider' => 'yahoo-chart',
            'cache_ttl_seconds' => CACHE_TTL_SECONDS,
            'quotes' => $quotes,
            'errors' => $errors,
        ], count($quotes) > 0 ? 200 : 502);
    } elseif ($action === 'history') {
        $symbol = sanitize_symbol((string)($_GET['symbol'] ?? ''));
        $years = parse_years($_GET['years'] ?? DEFAULT_YEARS);
        $force = !empty($_GET['force']);
        respond(get_history_with_symbol_fallbacks($symbol, $years, '1d', $force));
    } elseif ($action === 'fx') {
        $from = sanitize_currency((string)($_GET['from'] ?? ''));
        $to = sanitize_currency((string)($_GET['to'] ?? ''));
        if ($from === $to) {
            respond([
                'ok' => true,
                'provider' => 'identity',
                'rate' => 1.0,
                'from' => $from,
                'to' => $to,
                'as_of' => gmdate('Y-m-d'),
                'cached' => true,
            ]);
        }
        $symbol = $from . $to . '=X';
        $force = !empty($_GET['force']);
        $history = get_history($symbol, 2, '1d', $force);
        $latest = $history['latest'];
        respond([
            'ok' => true,
            'provider' => 'yahoo-chart',
            'rate' => (float)$latest['price'],
            'from' => $from,
            'to' => $to,
            'symbol' => $symbol,
            'as_of' => $latest['as_of'],
            'cached' => (bool)($latest['cached'] ?? false),
            'stale' => (bool)($latest['stale'] ?? false),
            'cache_file' => $history['cache_file'],
        ]);
    } else {
        fail('Unknown action. Use quotes, history, or fx.', 400);
    }
} catch (Throwable $e) {
    fail($e->getMessage(), 500);
}


function get_history_with_symbol_fallbacks(string $requestedSymbol, int $years, string $interval, bool $force = false): array
{
    $requestedSymbol = sanitize_symbol($requestedSymbol);
    $candidates = yahoo_symbol_candidates($requestedSymbol);
    $errors = [];
    foreach ($candidates as $candidate) {
        try {
            $history = get_history($candidate, $years, $interval, $force);
            $history['requested_symbol'] = $requestedSymbol;
            $history['provider_symbol'] = $candidate;
            $history['fallback_candidates'] = $candidates;
            if (!empty($history['latest']) && is_array($history['latest'])) {
                $history['latest']['requested_symbol'] = $requestedSymbol;
                $history['latest']['provider_symbol'] = $candidate;
                $history['latest']['normalized_from'] = $candidate !== $requestedSymbol ? $requestedSymbol : null;
            }
            return $history;
        } catch (Throwable $e) {
            $errors[$candidate] = $e->getMessage();
        }
    }
    throw new RuntimeException('No Yahoo quote found for ' . $requestedSymbol . '. Tried: ' . implode(', ', $candidates) . '. Last error: ' . end($errors));
}

function yahoo_symbol_candidates(string $symbol): array
{
    $symbol = sanitize_symbol($symbol);
    $candidates = [];
    $add = function (string $s) use (&$candidates): void {
        $s = strtoupper(trim($s));
        if ($s !== '' && !in_array($s, $candidates, true)) $candidates[] = $s;
    };

    foreach (xtb_to_yahoo_symbols($symbol) as $candidate) $add($candidate);
    $add($symbol);
    return $candidates;
}

function xtb_to_yahoo_symbols(string $symbol): array
{
    $symbol = strtoupper(trim($symbol));

    // Exact overrides for instruments whose broker ticker no longer matches Yahoo's lookup symbol.
    // HOND.US was HCM II Acquisition Corp. / Terrestrial Energy pre-deSPAC; the listed company now trades as IMSR.
    // OD7F.DE is shown by XTB as the WisdomTree WTI Crude Oil ETC, but Yahoo currently exposes it on Munich/Stuttgart.
    $exactMap = [
        'HOND.US' => ['IMSR'],
        'OD7F.DE' => ['OD7F.MU', 'OD7F.SG'],
    ];
    if (isset($exactMap[$symbol])) return $exactMap[$symbol];

    $suffixMap = [
        '.US' => '',     // XTB: MU.US, KO.US; Yahoo US symbols normally have no suffix.
        '.UK' => '.L',   // London Stock Exchange.
        '.GB' => '.L',
        '.FR' => '.PA',  // Euronext Paris.
        '.NL' => '.AS',  // Euronext Amsterdam.
        '.CH' => '.SW',  // SIX Swiss Exchange.
        '.ES' => '.MC',  // Bolsa de Madrid.
        '.PT' => '.LS',  // Euronext Lisbon.
        '.IT' => '.MI',  // Borsa Italiana.
        '.BE' => '.BR',  // Euronext Brussels.
        '.AT' => '.VI',  // Vienna.
        '.DE' => '.DE',  // Xetra/Germany; usually already Yahoo-compatible.
        '.DK' => '.CO',  // Copenhagen.
        '.SE' => '.ST',  // Stockholm.
        '.NO' => '.OL',  // Oslo.
        '.FI' => '.HE',  // Helsinki.
        '.PL' => '.WA',  // Warsaw.
        '.IE' => '.IR',  // Euronext Dublin.
    ];

    foreach ($suffixMap as $xtbSuffix => $yahooSuffix) {
        if (substr($symbol, -strlen($xtbSuffix)) === $xtbSuffix) {
            $root = substr($symbol, 0, -strlen($xtbSuffix));
            // Yahoo often represents share-class dots inside the root with dashes, e.g. BRK.B -> BRK-B.
            $root = str_replace('.', '-', $root);
            return [$root . $yahooSuffix];
        }
    }
    return [$symbol];
}

function get_history(string $symbol, int $years, string $interval, bool $force = false): array
{
    $symbol = sanitize_symbol($symbol);
    if ($interval !== '1d') {
        fail('Only daily interval is currently supported.', 400);
    }

    $cacheDir = cache_dir();
    $cacheFile = $cacheDir . '/' . cache_key($symbol, $interval) . '.json';
    $cached = read_cache($cacheFile);
    if ($cached && (int)($cached['cache_schema_version'] ?? 0) !== CACHE_SCHEMA_VERSION) {
        // Old cache files may contain unnormalised London pence prices, so ignore them.
        $cached = null;
    }
    $now = time();

    if (!$force && $cached && isset($cached['fetched_at']) && ($now - (int)$cached['fetched_at'] < CACHE_TTL_SECONDS)) {
        $cached['latest']['cached'] = true;
        $cached['latest']['stale'] = false;
        $cached['ok'] = true;
        $cached['cache_file'] = basename($cacheFile);
        return $cached;
    }

    $period2 = $now + 86400;
    $initialPeriod1 = $now - ($years * 366 * 86400);
    $period1 = $initialPeriod1;

    if ($cached && !empty($cached['bars'])) {
        $lastDate = (string)end($cached['bars'])['date'];
        $lastTs = strtotime($lastDate . ' UTC');
        if ($lastTs !== false) {
            // Overlap a week so late corrections, splits or adjusted closes can be merged safely.
            $period1 = max($initialPeriod1, $lastTs - 7 * 86400);
        }
    }

    try {
        $remote = fetch_yahoo_chart($symbol, $period1, $period2, $interval);
        $bars = merge_bars($cached['bars'] ?? [], $remote['bars']);
        if (!$bars) {
            throw new RuntimeException('No price bars returned for ' . $symbol);
        }
        $latest = latest_from_bars(
            $symbol,
            $remote['currency'] ?? ($cached['currency'] ?? ''),
            $bars,
            $remote['exchange'] ?? ($cached['exchange'] ?? ''),
            $remote['instrument_type'] ?? ($cached['instrument_type'] ?? '')
        );
        $payload = [
            'ok' => true,
            'provider' => 'yahoo-chart',
            'symbol' => $symbol,
            'currency' => $remote['currency'] ?? ($cached['currency'] ?? ''),
            'exchange' => $remote['exchange'] ?? ($cached['exchange'] ?? ''),
            'instrument_type' => $remote['instrument_type'] ?? ($cached['instrument_type'] ?? ''),
            'timezone' => $remote['timezone'] ?? ($cached['timezone'] ?? 'UTC'),
            'interval' => $interval,
            'fetched_at' => $now,
            'cache_schema_version' => CACHE_SCHEMA_VERSION,
            'from_cache_after' => $cached && !empty($cached['bars']) ? end($cached['bars'])['date'] : null,
            'bars' => $bars,
            'latest' => array_merge($latest, [
                'cached' => false,
                'stale' => false,
            ]),
            'cache_file' => basename($cacheFile),
        ];
        write_cache($cacheFile, $payload);
        return $payload;
    } catch (Throwable $e) {
        if ($cached && !empty($cached['latest'])) {
            $cached['latest']['cached'] = true;
            $cached['latest']['stale'] = true;
            $cached['ok'] = true;
            $cached['warning'] = 'Remote refresh failed; returned stale cache. ' . $e->getMessage();
            $cached['cache_file'] = basename($cacheFile);
            return $cached;
        }
        throw $e;
    }
}

function fetch_yahoo_chart(string $symbol, int $period1, int $period2, string $interval): array
{
    $url = 'https://query1.finance.yahoo.com/v8/finance/chart/' . rawurlencode($symbol)
        . '?period1=' . $period1
        . '&period2=' . $period2
        . '&interval=' . rawurlencode($interval)
        . '&events=div%2Csplits'
        . '&includeAdjustedClose=true';

    $json = http_get($url);
    $data = json_decode($json, true);
    if (!is_array($data)) {
        throw new RuntimeException('Invalid JSON from Yahoo chart endpoint.');
    }
    $error = $data['chart']['error'] ?? null;
    if ($error) {
        $description = is_array($error) ? ($error['description'] ?? json_encode($error)) : (string)$error;
        throw new RuntimeException('Yahoo chart error: ' . $description);
    }
    $result = $data['chart']['result'][0] ?? null;
    if (!$result) {
        throw new RuntimeException('Yahoo chart returned no result for ' . $symbol);
    }

    $meta = $result['meta'] ?? [];
    $timestamps = $result['timestamp'] ?? [];
    $quote = $result['indicators']['quote'][0] ?? [];
    $adj = $result['indicators']['adjclose'][0]['adjclose'] ?? [];
    $bars = [];
    foreach ($timestamps as $i => $ts) {
        if (!$ts) continue;
        $close = $quote['close'][$i] ?? null;
        if ($close === null && isset($adj[$i])) $close = $adj[$i];
        if ($close === null) continue;
        $bars[] = [
            'date' => gmdate('Y-m-d', (int)$ts),
            'open' => nullable_float($quote['open'][$i] ?? null),
            'high' => nullable_float($quote['high'][$i] ?? null),
            'low' => nullable_float($quote['low'][$i] ?? null),
            'close' => nullable_float($close),
            'adj_close' => nullable_float($adj[$i] ?? $close),
            'volume' => nullable_int($quote['volume'][$i] ?? null),
        ];
    }

    return [
        'symbol' => $symbol,
        'currency' => (string)($meta['currency'] ?? ''),
        'exchange' => (string)($meta['exchangeName'] ?? ($meta['exchange'] ?? '')),
        'instrument_type' => (string)($meta['instrumentType'] ?? ''),
        'timezone' => (string)($meta['timezone'] ?? 'UTC'),
        'bars' => $bars,
    ];
}

function latest_from_bars(string $symbol, string $currency, array $bars, string $exchange = '', string $instrumentType = ''): array
{
    $last = end($bars);
    $rawCurrency = (string)$currency;
    $rawPrice = (float)$last['close'];
    $normalised = normalise_yahoo_price_currency($symbol, $rawCurrency, $rawPrice, $exchange, $instrumentType);
    return [
        'symbol' => $symbol,
        'currency' => $normalised['currency'],
        'price' => $normalised['price'],
        'raw_currency' => $rawCurrency,
        'raw_price' => $rawPrice,
        'price_scale' => $normalised['scale'],
        'price_unit' => $normalised['unit'],
        'currency_note' => $normalised['note'],
        'as_of' => (string)$last['date'],
        'source' => 'yahoo-chart',
    ];
}

function normalise_yahoo_price_currency(string $symbol, string $currency, float $price, string $exchange = '', string $instrumentType = ''): array
{
    $raw = trim($currency);
    $upper = strtoupper($raw);
    $scale = 1.0;
    $unit = null;
    $note = null;

    $penceCurrencies = ['GBX', 'GBPENCE', 'GBP PENCE', 'GBP PENCE STERLING'];
    if (in_array($upper, $penceCurrencies, true) || $raw === 'GBp') {
        $upper = 'GBP';
        $scale = 0.01;
        $unit = 'GBp';
        $note = 'Yahoo price was quoted in London pence/GBp and was divided by 100 to store GBP.';
    } elseif (is_london_pence_quote($symbol, $upper, $price, $exchange, $instrumentType)) {
        // Some Yahoo chart responses report currency=GBP for LSE ordinary shares while the close is still in pence.
        // WISE.L is the concrete case from the XTB export: ~968 means 968 GBp = 9.68 GBP, not 968 GBP.
        $upper = 'GBP';
        $scale = 0.01;
        $unit = 'GBp';
        $note = 'LSE equity-style quote looked like pence despite currency=GBP; divided by 100 to store GBP.';
    }

    return [
        'currency' => $upper,
        'price' => $price * $scale,
        'scale' => $scale,
        'unit' => $unit,
        'note' => $note,
    ];
}

function is_london_pence_quote(string $symbol, string $currency, float $price, string $exchange = '', string $instrumentType = ''): bool
{
    if ($currency !== 'GBP') return false;
    $symbol = strtoupper(trim($symbol));
    $exchange = strtoupper(trim($exchange));
    $instrumentType = strtoupper(trim($instrumentType));
    $isLondon = substr($symbol, -2) === '.L' || strpos($exchange, 'LSE') !== false || strpos($exchange, 'LONDON') !== false;
    if (!$isLondon) return false;

    $alwaysPence = [
        'WISE.L' => true,
    ];
    if (isset($alwaysPence[$symbol])) return true;

    // LSE ordinary shares are commonly quoted in pence. ETFs/ETCs on LSE can be quoted in GBP/USD/EUR,
    // so keep this heuristic restricted to equity-like instruments and high-enough raw prices.
    if ($instrumentType === 'EQUITY' && $price >= 100.0) return true;

    return false;
}

function merge_bars(array $old, array $new): array
{
    $byDate = [];
    foreach (array_merge($old, $new) as $bar) {
        if (empty($bar['date'])) continue;
        $byDate[(string)$bar['date']] = $bar;
    }
    ksort($byDate);
    return array_values($byDate);
}

function http_get(string $url): string
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_USERAGENT => 'Firefolio/1.4 personal portfolio tracker',
            CURLOPT_HTTPHEADER => ['Accept: application/json,text/plain,*/*'],
        ]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($body === false || $status >= 400) {
            throw new RuntimeException('HTTP fetch failed with status ' . $status . ($err ? ': ' . $err : ''));
        }
        return (string)$body;
    }

    $context = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => 20,
            'header' => "User-Agent: Firefolio/1.3 personal portfolio tracker\r\nAccept: application/json,text/plain,*/*\r\n",
        ],
    ]);
    $body = @file_get_contents($url, false, $context);
    if ($body === false) {
        throw new RuntimeException('HTTP fetch failed. Enable cURL or allow_url_fopen.');
    }
    return $body;
}

function cache_dir(): string
{
    $dir = __DIR__ . '/../data/finance-cache';
    if (!is_dir($dir) && !mkdir($dir, 0750, true) && !is_dir($dir)) {
        throw new RuntimeException('Could not create cache directory: ' . $dir);
    }
    if (!is_writable($dir)) {
        throw new RuntimeException('Cache directory is not writable by PHP: ' . $dir);
    }
    return $dir;
}

function cache_key(string $symbol, string $interval): string
{
    return sha1(strtoupper($symbol) . '|' . $interval);
}

function read_cache(string $file): ?array
{
    if (!is_file($file)) return null;
    $json = file_get_contents($file);
    if ($json === false) return null;
    $data = json_decode($json, true);
    return is_array($data) ? $data : null;
}

function write_cache(string $file, array $payload): void
{
    $tmp = $file . '.tmp';
    $json = json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    if ($json === false) throw new RuntimeException('Could not encode cache JSON.');
    if (file_put_contents($tmp, $json, LOCK_EX) === false) {
        throw new RuntimeException('Could not write cache file.');
    }
    rename($tmp, $file);
}

function parse_symbols(string $raw): array
{
    $parts = preg_split('/[\s,;]+/', trim($raw)) ?: [];
    $out = [];
    foreach ($parts as $part) {
        if ($part === '') continue;
        $out[] = sanitize_symbol($part);
    }
    return array_values(array_unique($out));
}

function sanitize_symbol(string $symbol): string
{
    $symbol = strtoupper(trim($symbol));
    if ($symbol === '' || !preg_match('/^[A-Z0-9.\-_=^]{1,40}$/', $symbol)) {
        fail('Invalid symbol: ' . $symbol, 400);
    }
    return $symbol;
}

function sanitize_currency(string $currency): string
{
    $currency = strtoupper(trim($currency));
    if (!preg_match('/^[A-Z]{3}$/', $currency)) {
        fail('Invalid currency code: ' . $currency, 400);
    }
    return $currency;
}

function parse_years(mixed $value): int
{
    $years = (int)$value;
    if ($years < 1) $years = DEFAULT_YEARS;
    if ($years > 40) $years = 40;
    return $years;
}

function nullable_float(mixed $value): ?float
{
    if ($value === null || $value === '') return null;
    return is_numeric($value) ? (float)$value : null;
}

function nullable_int(mixed $value): ?int
{
    if ($value === null || $value === '') return null;
    return is_numeric($value) ? (int)$value : null;
}

function respond(array $payload, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $status = 400): never
{
    respond(['ok' => false, 'error' => $message], $status);
}
