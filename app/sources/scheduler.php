<?php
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
 * 
 * Certain components of this file may be under different licenses. For
 * details, see the `licenses` directory or individual file headers.
 * ---
 * @file      scheduler.php
 * @author    Nils Laumaillé (nils@teampass.net)
 * @copyright 2009-2026 Teampass.net
 * @license   GPL-3.0
 * @see       https://www.teampass.net
 * 
 * Optimized Scheduler for Background Tasks
 */

use GO\Scheduler;
use TeampassClasses\ConfigManager\ConfigManager;

// CLI-only entry point: cron invokes this file directly (see docs/manage/tasks.md).
// Served over HTTP it would let an unauthenticated request dispatch the privileged
// background jobs, so refuse anything that is not a command-line invocation.
// The token-protected HTTP trigger (public/cron.php) defines TP_SCHEDULER_HTTP_AUTHORIZED
// after checking the token.
if (PHP_SAPI !== 'cli' && defined('TP_SCHEDULER_HTTP_AUTHORIZED') === false) {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/restore_guard.php';
if (tpBackupRestoreIsInProgress()) {
    exit(0);
}

// Load config
require_once __DIR__.'/../config/include.php';
require_once __DIR__.'/../config/settings.php';

// Load library
require_once __DIR__.'/../vendor/autoload.php';
require_once __DIR__.'/main.functions.php';
require_once __DIR__.'/process_spawn.functions.php';

// Create a new scheduler
$scheduler = new Scheduler();

// Load config
$configManager = new ConfigManager();
$SETTINGS = $configManager->getAllSettings();

// Update last cron execution timestamp (upsert)
DB::query(
    'INSERT INTO %l (type, intitule, valeur, updated_at)
     VALUES (%s, %s, %i, %i)
     ON DUPLICATE KEY UPDATE valeur = VALUES(valeur), updated_at = VALUES(updated_at)',
    prefixTable('misc'),
    'admin',
    'last_cron_exec',
    time(),
    time()
);

// Without exec/proc_open (shared hosting), jobs run inside this process.
$tpTasksMode = tpBackgroundTasksMode();
DB::query(
    'INSERT INTO %l (type, intitule, valeur, updated_at)
     VALUES (%s, %s, %s, %i)
     ON DUPLICATE KEY UPDATE valeur = VALUES(valeur), updated_at = VALUES(updated_at)',
    prefixTable('misc'),
    'admin',
    'background_tasks_mode',
    $tpTasksMode,
    time()
);

// Configuration des tâches de fond avec des fréquences dynamiques
$backgroundTasks = [
    'items_statistics' => [
        'script' => __DIR__.'/../scripts/background_tasks___do_calculation.php',
        'frequency' => $SETTINGS['items_statistics_job_frequency'] ?? 5
    ],
    'items_handler' => [
        'script' => __DIR__.'/../scripts/background_tasks___handler.php',
        'frequency' => $SETTINGS['items_ops_job_frequency'] ?? 1
    ]
];

// Ajout dynamique des tâches de maintenance
$maintenanceTasks = [
    'users_personal_folder' => [
        'script' => __DIR__.'/../scripts/task_maintenance_users_personal_folder.php',
        'setting' => 'users_personal_folder_task'
    ],
    'clean_orphan_objects' => [
        'script' => __DIR__.'/../scripts/task_maintenance_clean_orphan_objects.php',
        'setting' => 'clean_orphan_objects_task'
    ],
    'purge_temporary_files' => [
        'script' => __DIR__.'/../scripts/task_maintenance_purge_old_files.php',
        'setting' => 'purge_temporary_files_task'
    ],
    'reload_cache_table' => [
        'script' => __DIR__.'/../scripts/task_maintenance_reload_cache_table.php',
        'setting' => 'reload_cache_table_task'
    ]
];

// Queue a PHP script. On Windows, the library's php() jobs compile to a Unix
// shell line ("> /dev/null 2>&1 &") that cmd.exe cannot run, and each console
// process they start opens a visible window: start the script through
// tpSpawnDetachedPhpScript() instead, which launches it without a window.
$tpQueuedScripts = [];
$queueScript = static function (string $script) use ($scheduler, $tpTasksMode, &$tpQueuedScripts): \GO\Job {
    if ($tpTasksMode === TP_TASKS_MODE_INLINE) {
        // Only used for its schedule: the job is never run by the library (that needs exec).
        $job = $scheduler->php($script);
        $tpQueuedScripts[] = ['job' => $job, 'script' => $script];
        return $job;
    }
    if (PHP_OS_FAMILY === 'Windows') {
        return $scheduler->call(
            static function () use ($script): void {
                tpSpawnDetachedPhpScript($script);
            },
            [],
            basename($script, '.php')
        );
    }
    return $scheduler->php($script);
};

// Ajouter les tâches de fond
foreach ($backgroundTasks as $taskName => $taskConfig) {
    $queueScript($taskConfig['script'])->everyMinute($taskConfig['frequency']);
}

// Ajouter les tâches de maintenance configurées
foreach ($maintenanceTasks as $taskName => $taskConfig) {
    if (isset($SETTINGS[$taskConfig['setting']]) && !empty($SETTINGS[$taskConfig['setting']])) {
        $maintenanceTaskParams = explode(';', $SETTINGS[$taskConfig['setting']]);
        
        if (count($maintenanceTaskParams) === 2) {
            if ($maintenanceTaskParams[0] === 'hourly') {
                $time = explode(':', $maintenanceTaskParams[1]);
                $queueScript($taskConfig['script'])->hourly(is_numeric($time[0]) ? $time[0] : 0);
            } elseif (!empty($maintenanceTaskParams[0])) {
                $queueScript($taskConfig['script'])->{$maintenanceTaskParams[0]}($maintenanceTaskParams[1]);
            }
        }
    }
}

// Exécuter le scheduler
if ($tpTasksMode === TP_TASKS_MODE_INLINE) {
    // One job at a time, each behind a database lock; what does not start within
    // the budget waits for the next tick.
    $tpInlineBudget = max(30, min(3600, (int) ($SETTINGS['task_maximum_run_time'] ?? 600)));
    tpRunScriptsInline(
        tpSchedulerDueScripts($tpQueuedScripts, new DateTime()),
        time() + $tpInlineBudget
    );
} else {
    $scheduler->run();
}
