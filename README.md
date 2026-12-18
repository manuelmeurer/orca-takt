# Sidebar for Takt

An unofficial [Orca](https://orca.dev) plugin that shows what [Takt](https://takt.now) is doing. It is not made or endorsed by Takt's author. It has no controls that change anything: it cannot cancel jobs, switch accounts or change machines.

![Two panels: the fleet with charts, bars and jobs, and agent accounts with their usage](images/cover.png)

- **Fleet:** machines with their state, recent CPU, memory, GPU, disk and network history, and what each running job reserved, colored by priority. Below them queued jobs with the reason they wait, and recent failures. Expand a row for details, or close a machine to one line. Failures of the same job on the same machine share a row, such as "failed 2× · 18m ago". Expand it to see the end of the newest one's log, and to copy that or the job's ID.
- **Accounts:** usage of your agent accounts, with reset times, warnings and limits for single models. Expand an account for the exact reset dates. When a limit would run out before it resets, it says roughly when, such as "At this pace, used up in about 14h, before it resets". See [Forecast](#forecast).
- **History:** the 50 or so newest jobs Takt knows, one per line, with unfinished ones first. Search by title, project, requester, machine or job ID, or show only failures. Expand a finished job for its details and the end of its log. What Takt reports about a machine, such as a failed image download, is listed as a machine event; only the newest 10 of those show.
- **This project:** jobs of the project whose workspace is focused in Orca are highlighted. "Only this project" hides the others in the Fleet and History views, and says how many; totals and bars still cover the whole fleet. It shows only if Takt lists a job of that project, which it recognizes by the name of its repository's folder, or by the project's name in Orca if it can't tell that folder.
- **Notifications:** for failed jobs, long waits and limits that are nearly used up. All are off until you turn them on. See [Notifications](#notifications).
- **Status bar:** "2 running · 1 queued". Press it to open the panel; this works only while a workspace is showing. When Takt can't be read, it names the problem instead of showing old counts.

The panel refreshes the fleet, which the history is part of, every 2 seconds and accounts every 10, each only while its view is showing. On a CPU or memory bar, the tick marks what is in use, and the hatched part is kept free for the person using an Interactive machine. The status bar item is refreshed every 15 seconds otherwise.

A machine that Takt has history for opens by itself when it runs a job, and stays open until you close it. If no job has run since the panel was opened, the first such machine is open. All others show one line until you open them.

## Notifications

Turn them on in the plugin's settings in Orca, under Settings → Plugins. They also come with the panel closed, and changes apply at once.

- **A job fails**, or is lost, such as when its machine went away.
- **A job waits long:** longer than 10 minutes, or any time from 1 minute to a day. A job that Takt puts back into the queue waits from then on. One that shares another job's run doesn't count as waiting.
- **An account's limit is nearly used up:** at 90%, once until it resets or falls below 85%. It also covers limits for single models. While this is on, the plugin reads your accounts every 10 minutes, which [can start programs or switch accounts](#access).

You are told once per job, and never of what was already so when Orca started or when you turned the notification on. Nor are you told of jobs that are already over a new number of minutes when you change it. What happens within a minute of a notification is gathered into the next one. Takt lists only its 50 newest jobs, so you are not told when a job fails after 50 newer ones were started.

Notifications name jobs, projects and accounts. If you paired a phone with Orca, it can get them too.

## Forecast

The forecast takes the average pace since the limit's window began. It shows only once a tenth of the window has passed, and only for a current reading: not when Takt says that it is from a while ago. It covers weekly limits of Claude, Codex and Antigravity, and Claude's 5 hour session. Takt doesn't say how long the sessions of the others are. A single model's limit has one only if it resets together with the account's.

## Install

> [!WARNING]
> This plugin runs a worker outside Orca's sandbox, with **your user account's full access**. Orca asks you to approve that. See [Access](#access) for what it starts.

In Orca, turn on plugins under Settings → Plugins, then add this Git URL:

```
https://github.com/manuelmeurer/orca-takt.git
```

## Requirements

- macOS with the Orca desktop app 1.4.313 or newer
- Takt (tested with 0.2.0), as `takt` on Orca's `PATH`, in `/opt/homebrew/bin` or in `/usr/local/bin`
- Takt's default state folder: a custom `TAKT_STATE_DIR` does not reach the plugin, because Orca does not pass it on to plugin workers

## Access

The plugin has a worker, which Orca runs outside its sandbox with **your user account's full access**. Orca keeps it running while the plugin is enabled, because of the status bar item. It starts only these programs, without a shell:

- `takt panel --json fleet` and `takt panel --json accounts`, the second only while the Accounts view is showing or its notification is on
- `takt logs <job ID>`, for a finished job whose row is open, and only if it is in the latest reading
- `orca plugin list --json` and `orca plugin open <this plugin>`, when you press the status bar item or run the "Show Takt panel" command

Reading accounts is not always passive on Takt's side. Every few minutes Takt itself starts `codex` and `agy` to ask for current usage, and if you turned on Takt's automatic account switching, a reading can trigger a switch. With the panel closed, the plugin reads accounts only while you have its notification for limits turned on, about every 10 minutes.

Logs can hold secrets. A log is read only once its row is open: when you expand it, or when a job fails whose row, or whose earlier failure's row, you left open. The plugin keeps at most the last 200 lines, each cut after 1,000 characters, in the panel's memory, until you close the row, the job leaves the list or is filtered out, or the panel closes. It never writes logs to disk or to the plugin's own log. "Copy log" puts the shown lines on the clipboard, without starting a program.

It asks Orca for these capabilities:

- `notifications:show`, for the [notifications](#notifications) you turn on
- `settings:own`, to read its own settings, which say which notifications you want
- `workspace:read`, to tell which project the focused workspace belongs to. Orca words it more broadly, as it covers all your workspaces and their terminals' names.

It stores only which view was open last and whether the jobs of other projects are hidden.

## Develop

There is no build step.

```sh
orca plugin dev watch .    # load it into Orca, reload on save; Ctrl-C unloads it
orca plugin validate .
takt run --feature darwin --isolation native --name "orca-takt: tests" -- orca plugin test .
takt run --feature darwin --isolation native --name "orca-takt: check" -- orca plugin check .
```

The last two run on the Mac itself (`--isolation native`), because Takt's sandbox cannot start the installed Orca app.

The panel is a plain web page, `src/panel.html`, in Orca's sandboxed frame. `src/dom.ts` updates it in place, so a refresh keeps focus, open rows and scroll positions. Its tests run in Node against `src/dom-stub.ts`, which knows nothing of layout: look at visual changes with `orca plugin shot .`.

`src/demo-data.ts` holds synthetic data from `takt panel --json --demo`. Never commit real output, which names your machines and projects.

## Release

1. In `CHANGELOG.md`, turn "Unreleased" into the new version with its date, and add an empty "Unreleased" above it.
2. Set the same `version` in `orca-plugin.json`, run the tests and checks above, commit and push.
3. Tag that commit and push the tag: `git tag -a v1.2.3 -m v1.2.3 && git push origin v1.2.3`. Orca's community catalog lists the newest tag; a listed version never changes, so fix mistakes in a new one.
4. Create the GitHub release with the version's changelog entry as its text: `gh release create v1.2.3 --verify-tag --title v1.2.3 --notes-file -`.

## License

[MIT](LICENSE)
