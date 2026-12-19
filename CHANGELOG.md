# Changelog

What users notice, newest first. Each version's entry is also its GitHub release text. Keep it plain and under 2,000 characters, the limit of Orca's "What's new" section.

## Unreleased

## 0.2.0 (2026-12-19)

- Expand a recent failure to see the end of its log, without opening a terminal. Colors and progress bars are cleaned up, and buttons copy the log or the job's ID.
- Repeated failures of the same job on the same machine now share one row, such as "failed 2× · 18m ago", so they no longer push other failures out of the list.
- The new History view lists Takt's recent jobs, with a search, a filter for failed ones, and their logs.
- Jobs of the project you are working on in Orca stand out, and one press hides the others.
- A job's details say who asked for it, such as "Requested by Claude Code".
- Notifications, all off until you turn them on in the plugin's settings: when a job fails, when one waits long in the queue, and when an account's limit is nearly used up. Several at once become one.
- Takt can now be controlled from the panel: cancel a job, wake a machine or put it to sleep, turn its jobs, automatic sleep or Interactive mode on or off, and switch accounts or let Takt switch them by itself. Open a row to find what Takt allows there.
- Every change asks you first and says what it does, is checked with Takt again right before, and then tells you how it went.
- Accounts say when a limit would run out before it resets, such as "At this pace, used up in about 14h, before it resets".
- Updating asks you to approve new access: to show notifications, to read the plugin's own settings, which say which ones you want, and to see which project the focused workspace belongs to.

## 0.1.0 (2026-12-18)

First release.

- Fleet: machines with recent CPU, memory, GPU, disk and network history, what each running job reserved, queued jobs with the reason they wait, and recent failures.
- Accounts: usage of your agent accounts, with reset times, warnings and limits for single models.
- Status bar: counts of running and queued jobs, or the problem when Takt can't be read. Press it to open the panel.
