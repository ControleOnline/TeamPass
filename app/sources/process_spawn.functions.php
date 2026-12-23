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
 * @file      process_spawn.functions.php
 * @copyright 2009-2026 Teampass.net
 * @license   GPL-3.0
 * @see       https://www.teampass.net
 *
 * Background tasks without child processes.
 *
 * Shared hosting commonly lists exec, proc_open, popen, shell_exec, system,
 * passthru and escapeshellarg in disable_functions, for PHP-FPM and for the
 * command line alike. The scheduler library starts every job with exec() and
 * the tasks handler starts its workers with proc_open(), so on such hosts no
 * background task ever ran. When processes cannot be started, the scheduler
 * and the handler run the same scripts inside the current PHP process instead
 * ("inline" mode): one job at a time, each behind a database lock, within a
 * time budget. Where processes can be started, nothing changes.
 */

const TP_TASKS_MODE_PROCESSES = 'processes';
const TP_TASKS_MODE_INLINE = 'inline';

/**
 * Functions the process-based mode needs, per platform.
 *
 * - exec: php-cron-scheduler jobs and tpSpawnDetachedPhpScript() on Linux/macOS;
 * - proc_open: Symfony Process (handler workers) and Windows launches;
 * - escapeshellarg: every command line built for the two above.
 *
 * @return array<int,string>
 */
function tpProcessSpawningFunctions(): array
{
    return PHP_OS_FAMILY === 'Windows'
        ? ['proc_open', 'proc_get_status']
        : ['exec', 'proc_open', 'proc_get_status', 'escapeshellarg'];
}

/**
 * Tell whether this PHP can start child processes.
 *
 * PHP 8 removes disabled functions, so function_exists() alone is enough at
 * runtime; disable_functions is parsed as well so that the decision can be
 * tested and stays right on builds that keep a stub.
 *
 * @param string|null   $disabledFunctions Value of disable_functions (null: read ini).
 * @param callable|null $functionExists    function_exists() replacement (tests).
 */
function tpProcessSpawningAvailable(?string $disabledFunctions = null, ?callable $functionExists = null): bool
{
    $disabled = array_filter(array_map(
        static fn (string $name): string => strtolower(trim($name)),
        explode(',', $disabledFunctions ?? (string) ini_get('disable_functions'))
    ));
    $functionExists ??= 'function_exists';

    foreach (tpProcessSpawningFunctions() as $function) {
        if (in_array($function, $disabled, true) || $functionExists($function) !== true) {
            return false;
        }
    }
    return true;
}

/**
 * Execution mode of the background tasks for this PHP process.
 */
function tpBackgroundTasksMode(?string $disabledFunctions = null, ?callable $functionExists = null): string
{
    return tpProcessSpawningAvailable($disabledFunctions, $functionExists)
        ? TP_TASKS_MODE_PROCESSES
        : TP_TASKS_MODE_INLINE;
}

/**
 * Name of the database lock guarding one scheduled script (MySQL caps names at 64 characters).
 */
function tpSchedulerLockName(string $script): string
{
    return 'teampass_job_' . substr(hash('sha256', basename($script)), 0, 40);
}

/**
 * Pick the scripts whose job is due now, in their queue order.
 *
 * @param array<int,array{job: \GO\Job, script: string}> $entries Scheduler jobs and their script.
 * @return array<int,string>
 */
function tpSchedulerDueScripts(array $entries, DateTime $now): array
{
    $due = [];
    foreach ($entries as $entry) {
        if ($entry['job']->isDue($now) === true && in_array($entry['script'], $due, true) === false) {
            $due[] = $entry['script'];
        }
    }
    return $due;
}

/**
 * Run a PHP script inside the current process, in its own variable scope.
 *
 * The scripts keep working as stand-alone CLI scripts: they load their own
 * dependencies with require_once, which is a no-op for what is already loaded.
 * Output is discarded, like the /dev/null redirection of the process mode.
 *
 * @return bool False when the script threw.
 */
function tpRunPhpScriptInline(string $script): bool
{
    $level = ob_get_level();
    $errorReporting = error_reporting();
    ob_start();
    try {
        (static function (string $tpInlineScript): void {
            include $tpInlineScript;
        })($script);
        return true;
    } catch (Throwable $error) {
        // Class and location only: messages may carry task data.
        error_log('TEAMPASS inline task ' . basename($script) . ' failed (' . get_class($error)
            . ' at ' . basename($error->getFile()) . ':' . $error->getLine() . ')');
        return false;
    } finally {
        while (ob_get_level() > $level) {
            ob_end_clean();
        }
        // The scripts lower error_reporting for themselves.
        error_reporting($errorReporting);
    }
}

/**
 * Take a named database lock without waiting. Returns false when another run holds it.
 */
function tpAcquireDbLock(string $name): bool
{
    return (int) DB::queryFirstField('SELECT GET_LOCK(%s, 0)', $name) === 1;
}

function tpReleaseDbLock(string $name): void
{
    DB::queryFirstField('SELECT RELEASE_LOCK(%s)', $name);
}

/**
 * Run the due scheduled scripts one after the other, each behind its own lock.
 *
 * A job whose lock is held (still running from a previous tick, or started by
 * the other trigger: cron vs HTTP) is skipped. Jobs not started before the
 * deadline wait for the next tick.
 *
 * @param array<int,string> $scripts  Due scripts, in order.
 * @param callable|null     $runner   fn(string $script): bool (tests).
 * @param callable|null     $lock     fn(string $name): bool (tests).
 * @param callable|null     $unlock   fn(string $name): void (tests).
 * @param callable|null     $clock    fn(): int (tests).
 * @return array<string,string> Script basename => ran|failed|busy|deferred.
 */
function tpRunScriptsInline(
    array $scripts,
    int $deadline,
    ?callable $runner = null,
    ?callable $lock = null,
    ?callable $unlock = null,
    ?callable $clock = null
): array {
    $runner ??= 'tpRunPhpScriptInline';
    $lock ??= 'tpAcquireDbLock';
    $unlock ??= 'tpReleaseDbLock';
    $clock ??= 'time';

    $report = [];
    foreach ($scripts as $script) {
        $name = basename($script);
        if ($clock() >= $deadline) {
            $report[$name] = 'deferred';
            continue;
        }
        $lockName = tpSchedulerLockName($script);
        if ($lock($lockName) !== true) {
            $report[$name] = 'busy';
            continue;
        }
        try {
            $report[$name] = $runner($script) === true ? 'ran' : 'failed';
        } finally {
            $unlock($lockName);
        }
    }
    return $report;
}

/**
 * Token protecting the HTTP trigger of the scheduler, or '' when the trigger is off.
 *
 * Set TP_SCHEDULER_HTTP_TOKEN in app/config/settings.php, or the
 * TEAMPASS_SCHEDULER_TOKEN environment variable. Shorter than 32 characters
 * counts as not set.
 */
function tpSchedulerHttpToken(): string
{
    $token = defined('TP_SCHEDULER_HTTP_TOKEN') ? (string) constant('TP_SCHEDULER_HTTP_TOKEN') : '';
    if ($token === '') {
        $token = (string) (getenv('TEAMPASS_SCHEDULER_TOKEN') ?: '');
    }
    return strlen($token) >= 32 ? $token : '';
}

/**
 * Constant-time check of a token presented to the HTTP trigger.
 */
function tpSchedulerHttpTokenMatches(string $expected, string $given): bool
{
    return $expected !== '' && $given !== '' && hash_equals($expected, $given);
}
