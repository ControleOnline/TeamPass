<?php

declare(strict_types=1);

/**
 * Teampass - a collaborative passwords manager.
 * ---
 * This file is part of the TeamPass project.
 *
 * TeamPass is free software: you can redistribute it and/or modify it
 * under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * TeamPass is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 * ---
 * @file      scheduler_http.php
 * @copyright 2009-2026 Teampass.net
 * @license   GPL-3.0
 * @see       https://www.teampass.net
 *
 * HTTP trigger of the scheduler (public/cron.php).
 *
 * For hosts where the only possible schedule is an HTTP request every N minutes.
 * Off by default: it answers 404 until TP_SCHEDULER_HTTP_TOKEN (app/config/settings.php)
 * or the TEAMPASS_SCHEDULER_TOKEN environment variable holds a token of at least
 * 32 characters. The token is sent in the X-TeamPass-Cron-Token header or, for
 * schedulers that can only call a URL, in the "token" query parameter.
 */

require_once __DIR__ . '/../config/include.php';
require_once __DIR__ . '/../config/settings.php';
require_once __DIR__ . '/process_spawn.functions.php';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

$tpCronExpected = tpSchedulerHttpToken();
if ($tpCronExpected === '') {
    http_response_code(404);
    exit;
}

$tpCronGiven = (string) ($_SERVER['HTTP_X_TEAMPASS_CRON_TOKEN'] ?? '');
if ($tpCronGiven === '' && isset($_GET['token']) && is_string($_GET['token'])) {
    $tpCronGiven = $_GET['token'];
}
if (tpSchedulerHttpTokenMatches($tpCronExpected, $tpCronGiven) === false) {
    http_response_code(403);
    echo "forbidden\n";
    exit;
}
unset($tpCronExpected, $tpCronGiven);

// The work continues if the scheduler's HTTP client gives up waiting.
ignore_user_abort(true);
@set_time_limit(0);

define('TP_SCHEDULER_HTTP_AUTHORIZED', true);
$tpCronStartedAt = microtime(true);
require __DIR__ . '/scheduler.php';

echo 'ok ' . round(microtime(true) - $tpCronStartedAt, 1) . "s\n";
