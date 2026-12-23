<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../app/sources/process_spawn.functions.php';

/**
 * Background tasks on hosts where exec()/proc_open() are disabled (inline mode).
 */
class ProcessSpawnTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        $this->dir = sys_get_temp_dir() . '/tp-inline-' . bin2hex(random_bytes(4));
        mkdir($this->dir);
    }

    protected function tearDown(): void
    {
        foreach (glob($this->dir . '/*') ?: [] as $file) {
            unlink($file);
        }
        rmdir($this->dir);
    }

    private static function allExist(): callable
    {
        return static fn (string $name): bool => true;
    }

    public function testSpawningIsAvailableWhenNothingIsDisabled(): void
    {
        self::assertTrue(tpProcessSpawningAvailable('', self::allExist()));
        self::assertSame(TP_TASKS_MODE_PROCESSES, tpBackgroundTasksMode('', self::allExist()));
    }

    public function testSharedHostingDisableListSwitchesToInline(): void
    {
        $sharedHosting = 'exec, shell_exec,system ,passthru,proc_open,popen,escapeshellarg';
        self::assertFalse(tpProcessSpawningAvailable($sharedHosting, self::allExist()));
        self::assertSame(TP_TASKS_MODE_INLINE, tpBackgroundTasksMode($sharedHosting, self::allExist()));
    }

    public function testAnyMissingRequiredFunctionSwitchesToInline(): void
    {
        foreach (tpProcessSpawningFunctions() as $missing) {
            $exists = static fn (string $name): bool => $name !== $missing;
            self::assertFalse(tpProcessSpawningAvailable('', $exists), $missing);
            self::assertFalse(tpProcessSpawningAvailable(strtoupper($missing), self::allExist()), $missing);
        }
    }

    public function testUnrelatedDisabledFunctionsKeepProcesses(): void
    {
        self::assertTrue(tpProcessSpawningAvailable('pcntl_fork,dl,show_source', self::allExist()));
    }

    public function testLockNamesFitMysqlAndDifferPerScript(): void
    {
        $a = tpSchedulerLockName('/var/www/app/scripts/background_tasks___handler.php');
        $b = tpSchedulerLockName('/var/www/app/scripts/task_maintenance_purge_old_files.php');
        self::assertLessThanOrEqual(64, strlen($a));
        self::assertNotSame($a, $b);
        self::assertSame($a, tpSchedulerLockName('/other/root/app/scripts/background_tasks___handler.php'));
    }

    public function testDueScriptsFollowTheJobsSchedule(): void
    {
        $job = static fn (string $cron): \GO\Job => (new \GO\Job('true'))->at($cron);
        $entries = [
            ['job' => $job('* * * * *'), 'script' => '/s/a.php'],
            ['job' => $job('0 3 * * *'), 'script' => '/s/b.php'],
            ['job' => $job('*/5 * * * *'), 'script' => '/s/c.php'],
            ['job' => $job('* * * * *'), 'script' => '/s/a.php'],
        ];
        $noon = new DateTime('2026-06-15 12:00:00');
        self::assertSame(['/s/a.php', '/s/c.php'], tpSchedulerDueScripts($entries, $noon));
        self::assertSame(['/s/a.php', '/s/b.php', '/s/c.php'], tpSchedulerDueScripts($entries, new DateTime('2026-06-15 03:00:00')));
    }

    public function testScriptsRunInOrderEachBehindItsLock(): void
    {
        $events = [];
        $report = tpRunScriptsInline(
            ['/s/a.php', '/s/b.php', '/s/c.php'],
            PHP_INT_MAX,
            static function (string $script) use (&$events): bool {
                $events[] = 'run ' . basename($script);
                return basename($script) !== 'c.php';
            },
            static function (string $name) use (&$events): bool {
                $events[] = 'lock';
                return true;
            },
            static function (string $name) use (&$events): void {
                $events[] = 'unlock';
            }
        );
        self::assertSame(['a.php' => 'ran', 'b.php' => 'ran', 'c.php' => 'failed'], $report);
        self::assertSame(
            ['lock', 'run a.php', 'unlock', 'lock', 'run b.php', 'unlock', 'lock', 'run c.php', 'unlock'],
            $events
        );
    }

    public function testBusyJobsAreSkippedAndLateJobsDeferred(): void
    {
        $now = 100;
        $ran = [];
        $report = tpRunScriptsInline(
            ['/s/busy.php', '/s/slow.php', '/s/late.php'],
            150,
            static function (string $script) use (&$ran, &$now): bool {
                $ran[] = basename($script);
                $now += 60; // the slow job uses the whole budget
                return true;
            },
            static fn (string $name): bool => $name !== tpSchedulerLockName('/s/busy.php'),
            static function (string $name): void {
            },
            static function () use (&$now): int {
                return $now;
            }
        );
        self::assertSame(['busy.php' => 'busy', 'slow.php' => 'ran', 'late.php' => 'deferred'], $report);
        self::assertSame(['slow.php'], $ran);
    }

    public function testInlineScriptRunsInItsOwnScopeWithoutOutput(): void
    {
        $script = $this->dir . '/job.php';
        file_put_contents(
            $script,
            '<?php $collision = "script"; echo "noise"; error_reporting(E_ERROR); $GLOBALS["tpInlineTestRan"] = true;'
        );
        $collision = 'caller';
        $reporting = error_reporting();

        ob_start();
        $ok = tpRunPhpScriptInline($script);
        $output = ob_get_clean();

        self::assertTrue($ok);
        self::assertTrue($GLOBALS['tpInlineTestRan'] ?? false);
        self::assertSame('caller', $collision);
        self::assertSame('', $output);
        self::assertSame($reporting, error_reporting());
        unset($GLOBALS['tpInlineTestRan']);
    }

    public function testInlineScriptFailureIsReportedNotThrown(): void
    {
        $script = $this->dir . '/boom.php';
        file_put_contents($script, '<?php throw new RuntimeException("secret task data");');
        $log = ini_set('error_log', $this->dir . '/error.log');
        try {
            self::assertFalse(tpRunPhpScriptInline($script));
        } finally {
            ini_set('error_log', (string) $log);
        }
        $logged = (string) file_get_contents($this->dir . '/error.log');
        self::assertStringContainsString('boom.php', $logged);
        self::assertStringNotContainsString('secret task data', $logged);
    }

    public function testHttpTokenComparison(): void
    {
        $token = str_repeat('a1', 20);
        self::assertTrue(tpSchedulerHttpTokenMatches($token, $token));
        self::assertFalse(tpSchedulerHttpTokenMatches($token, $token . 'x'));
        self::assertFalse(tpSchedulerHttpTokenMatches($token, ''));
        self::assertFalse(tpSchedulerHttpTokenMatches('', ''));
    }

    public function testHttpTokenFromEnvironmentNeedsThirtyTwoCharacters(): void
    {
        $previous = getenv('TEAMPASS_SCHEDULER_TOKEN');
        try {
            if (defined('TP_SCHEDULER_HTTP_TOKEN')) {
                self::markTestSkipped('TP_SCHEDULER_HTTP_TOKEN is defined in this environment');
            }
            putenv('TEAMPASS_SCHEDULER_TOKEN=short');
            self::assertSame('', tpSchedulerHttpToken());
            putenv('TEAMPASS_SCHEDULER_TOKEN=' . str_repeat('k', 32));
            self::assertSame(str_repeat('k', 32), tpSchedulerHttpToken());
        } finally {
            putenv($previous === false ? 'TEAMPASS_SCHEDULER_TOKEN' : 'TEAMPASS_SCHEDULER_TOKEN=' . $previous);
        }
    }
}
