<?php
/**
 * Proxy wrapper — forwards requests to the private app layer.
 * The web root is public/; the actual source files live in app/sources/.
 *
 * HTTP trigger of the background scheduler, for hosts whose only scheduling
 * option is a periodic HTTP request. Disabled unless a token is configured;
 * see app/sources/scheduler_http.php.
 */
if (!defined("TEAMPASS_ROOT")) {
    define("TEAMPASS_ROOT", realpath(__DIR__ . '/..'));
}

require_once TEAMPASS_ROOT . '/app/sources/scheduler_http.php';
