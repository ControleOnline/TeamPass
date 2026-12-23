<!-- docs/manage/tasks.md -->

## Generalities

> Permits to handle heavy treatment using background server jobs. 

It is by default enabled and mandatory for Teampass usage.

As an administrator, open Menu option `Tasks` and select tab `Settings`.

## Tasks scheduling definition

![Settings tasks options](../_media/tp3_tasks_04.png)

Mandatory tasks are:
* sending emails,
* managing user keys,
* performing statistics (used in the tree view).

For those, you need to the frequency at which they have to be executed. They need to run several times by hour in order to garantee a kind of real-time for users.

Maintenance tasks can run on lower frequencies. You can select how to run them or keep them to value `Not defined` to disabled the corresponding task.

> Tip, you should ensure that maintenance tasks are not performed at the same minute.

## Options

> You should use the options to set up the tasks management to fit your PHP server configuration.


![Settings tasks options](../_media/tp3_tasks_05.png)

1. Define if logging in database each task execution is requested. _It permits to check if everything works as defined and should be disabled once working_
2. Set the maximum duration a script can execute in background. 
_It is suggested to define a higher value that the `max_execution_time` defined in `php.ini` file. Value `0` indicates that any time for the script is allowed._ 
_The generation of a user's encryption keys (task `create_user_keys`, run when an account is created or its keys are regenerated) re-encrypts every shared item of the vault, so it can last longer than this limit on a large vault. It runs in slices that each stay within the limit, and keeps everything already done between two slices. A slice that is still stopped at the limit has its last batch replayed; a batch that is stopped 3 times fails the task with the message `Batch … was interrupted … times by the task time limit`: raise this value, or lower the number of items treated by the script (next option), then ask the user to sign in again — the generation resumes where it stopped._ 
1. Set the number of items will be treated by the script. _This value is to adapt depending on what happen. But you should not change it._
1. Set the delay after which the data is refreshed in the tasks management follow up page.


## Setting up the cron job

To be enabled, it is required to add a new entry inside the crontab. Only one entry is expected, each job has its own execution frequency.

First you need to get the location to php (you can run `locate php`).

Notice that during installation, the server crontab is updated with the next job.
More details may be found on how this works by reading [CrontabManager documentation](https://github.com/TiBeN/CrontabManager).

Then open the crons manager with the same user as the one used by php (example: `crontab -u www-data -e`) and add the input permitting the job to run each 5 minutes for example. ``* * * * * /path/to/phpbin /path/to/Teampass/app/sources/scheduler.php #Teampass scheduler``

> :pushpin: 
> Set it to run every minute.
> Add the comment `#Teampass scheduler` after the command

### Windows servers

There is no crontab on Windows: create the job in the **Task Scheduler** instead, and the installer does not do it for you.

- **Action**: *Start a program*. Program `C:\path\to\php\php.exe`, arguments `C:\path\to\Teampass\app\sources\scheduler.php`.
- **Trigger**: daily, repeated every **1 minute** for an indefinite duration.
- **General**: select **Run whether user is logged on or not**, with the account that runs the web server or a dedicated service account that can write to `storage/`.

> :pushpin:
> *Run whether user is logged on or not* starts the job outside the desktop session, so no console window appears every minute. TeamPass starts the scripts it launches from the scheduler without a window, but the first `php.exe` is launched by Windows, and only this option hides it.

### Hosts without exec() / proc_open() (shared hosting)

Many shared hosts list `exec`, `proc_open`, `popen`, `shell_exec`, `system`, `passthru` and `escapeshellarg` in `disable_functions`, for PHP-FPM and for the command line alike. TeamPass detects it and switches to the **inline** mode: the scheduler runs the due scripts one after the other **inside its own PHP process**, and the tasks handler runs each queued task in-process instead of starting a worker. Each scheduled script is guarded by a database lock (`GET_LOCK`), so two runs never execute the same job at the same time; jobs that cannot start within the maximum run time wait for the next tick, and the handler runs at most one batch (`task_batch_size`) of tasks per run. Where `exec()` is available, nothing changes.

The **Tasks** page shows the mode used by the last scheduler run.

If the host lets you add a cron job, keep the usual entry (`php /path/to/Teampass/app/sources/scheduler.php`).

If the only scheduling the host offers is an **HTTP request every N minutes**, use the HTTP trigger:

1. Choose a random token of at least 32 characters, for example `php -r 'echo bin2hex(random_bytes(24)), PHP_EOL;'`.
2. Add it to `app/config/settings.php`: `define('TP_SCHEDULER_HTTP_TOKEN', 'your-token');` (or set the `TEAMPASS_SCHEDULER_TOKEN` environment variable).
3. Schedule a request to `https://teampass.example.com/cron.php`, every minute if possible, with the token in the `X-TeamPass-Cron-Token` header, or in the URL (`/cron.php?token=your-token`) when the scheduler cannot send headers.

Without a token, `cron.php` answers `404`; with a wrong token, `403`. Keep the token secret: anyone holding it can trigger the background jobs (never more often than their locks allow). When it ends, the request answers `ok` and the run duration. The run goes on even if the scheduler stops waiting for the answer.

| Use of `exec()` / processes | File | Without `exec()` |
|---|---|---|
| Starting each scheduled job (php-cron-scheduler) | `app/sources/scheduler.php` | Jobs run inline |
| Starting the task workers (Symfony Process, `exec` fallback) | `app/scripts/background_tasks___handler.php` | Tasks run inline |
| Waking the handler right after a new task is queued | `main.functions.php` (`tpSpawnDetachedPhpScript`) | Skipped: the next scheduler tick picks the task up |
| Running a maintenance task from the Tasks page | `app/sources/tasks.queries.php` | Runs inline in the request |
| WebSocket service status, start and stop (`lsof`, `stat`, `systemctl`) | `app/sources/admin.queries.php` | Status only checks the port; start/stop report that `exec()` is disabled |
| Recovery and command-line upgrade | `recovery.functions.php`, `upgrade_cli.functions.php` | Unchanged: they are command-line tools for servers with a shell; use the web upgrade on shared hosting |

## Tasks management follow up page

> This page permits to:
> * define the job execution frequency,
> * follow on-going task execution,
> * get track of all tasks being performed in time.

Navigate to `Tasks` and select tab `In progress`.

![Settings tasks definition](../_media/settings_tasks_options_02.png)