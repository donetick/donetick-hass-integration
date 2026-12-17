
# Donetick Home Assistant Integration

A Home Assistant integration for Donetick that provides support for managing todo lists and controlling "things" as Home Assistant entities.

## Contents

- [Features](#features)
- [Services](#services)
- [Installation](#installation)
- [Configuration](#configuration)
- [Task card and advanced actions](#task-card-and-advanced-actions)

## Features

### Todo lists
- **Multiple Todo Lists**: "All Tasks" view, individual assignee lists, and optional project lists
- **Task Management**: Create, update, delete, and complete tasks
- **Task attributes**: Task descriptions, due dates can be managed in Home Assistant


### Task sensors

Each task sensor exposes `points` and `interval_type` alongside its existing attributes.
For interval tasks, `interval_type` is `hours`, `days`, `weeks`, `months`, or `years`:
`frequency: 6` and `interval_type: weeks` means every six weeks.
The interval type is `null` for other schedules or missing interval metadata.
Points preserve an explicit zero; tasks without a point value expose `null`.

### Member points controls

The number platform creates a writable **Points** number entity for each active
circle member. Its value is the member's available balance (`points` minus
`pointsRedeemed`). Set it to a higher or lower whole number to add or remove that
many points; the step is 1, and the balance cannot be reduced below zero. Changes
are recorded in Donetick's points history. The connected Donetick account must be
a circle admin, and the server must support the member points adjustment API.

### Things integration
- **Sync things**: Control Donetick "things" as Home Assistant entities
- **Multiple Entity Types**: 
  - **Switch**: Boolean things (true/false)
  - **Number**: Numeric things with increment/decrement
  - **Text**: Text input things

### Services
- `donetick.create_task` - Create new tasks
- `donetick.update_task` - Update existing tasks
- `donetick.delete_task` - Delete tasks
- `donetick.complete_task` - Mark tasks complete with user attribution
- `donetick.delete_history` - Delete one history entry of a task, e.g. to undo a completion
- `donetick.complete_assigned_task` - Complete a task as its current assignee, or as the API token owner for tasks assigned to Anyone
- `donetick.postpone_task` - Move a task to its next scheduled occurrence without recording a completion
- `donetick.complete_chore` - Complete a chore through Donetick's full API and credit any active circle member, not only its assignees; the assignees stay unchanged. Choose the task from the searchable picker or by task ID, as with `update_task`. Needs an API token of a circle admin or manager, so everyone who can call this action can record completions for any member
- `donetick.redeem_reward` - Request a reward. The claimant picker lists mapped Home Assistant accounts first, followed by unmapped Donetick circle members. In YAML, you can also use Donetick username (`username`), mapped Home Assistant account (`ha_user`), or numeric Donetick ID (`user_id`). Omit the claimant to use the API token owner. Claiming for another member requires admin or manager access, and Donetick may require approval.
- `donetick.get_reward_webhook_url` - Return the Home Assistant callback URL to configure in Donetick for reward approval events.

The bundled task card uses `complete_assigned_task` for its completion control and `postpone_task` for its **Skip
occurrence** action; both resolve the task on the server before acting.

To undo a completion, call `donetick.complete_task` with `response_variable`. The response holds `history_id` (the history entry the completion created), `due_date` (the due date before the completion) and `next_due_date`. Pass `task_id` and `history_id` to `donetick.delete_history`, then restore `due_date` with `donetick.update_task` (with `force_unarchive: true` for a one-off task). A failed completion now raises an error instead of only logging it.

To reactivate an archived task with `donetick.update_task`, set `force_unarchive: true`. This requires a Donetick server that supports `forceUnarchive`.

When calling `donetick.create_task`, set `created_by` to a Donetick circle member's user ID to create and assign the task to that member. Omitting it uses the API token owner. Tasks created from a member's todo list also belong to that member. The optional `due_date` is sent in RFC3339 format.

### Assignment, points, priority, and repeats in automations

`create_task` also accepts `assigned_to` (a Donetick user ID, or `null` for Anyone)
or `assigned_to_username`, independently of `created_by`. Omit both assignee fields
to keep the existing creator-as-assignee behavior. Username choices are scoped to
their integration, as in Update Task. Do not supply both assignee fields.

Both `create_task` and `update_task` accept `points`: a non-negative whole number.
Set `0` for no reward; omit to retain the current value when updating. They also accept
`priority`, Donetick's levels from `1` (urgent) to `4` (low); `0` means none. The repeatable
Reminders selector supports up to five offsets. Add each with **When** (Before, On due
date, or After), **Amount**, and **Unit** (Minutes, Hours, or Days). Reminder choices
are summarized on one line. On update, leave Reminders unset to
keep existing reminders, or remove all entries to disable them.

`create_task` takes the same repeat-schedule fields as `update_task`
(`frequency_type`, `interval_unit`, `weekdays`, `schedule_from`, ...), so a repeating
task can be created in one action. A repeating task needs a first `due_date`.

For example, an automation triggered when the dishwasher finishes can create:

```yaml
action: donetick.create_task
data:
  name: Empty the dishwasher
  assigned_to_username: son
  due_date: "{{ (now() + timedelta(minutes=30)).isoformat() }}"
  points: 3
  reminders:
    - when: "Before due date"
      amount: 30
      unit: minutes
```

A weekly task that is due again one week after it was completed:

```yaml
action: donetick.create_task
data:
  name: Water the plants
  due_date: "2026-11-15"
  frequency_type: weekly
  schedule_from: completion
  priority: 3
```

Extra creation settings are saved through Donetick's task editor after the task is
created, retaining the existing `created_by` behavior. The token needs permission
to edit that task (for another creator, use an authorized circle admin/manager).
If this second step fails, the action reports the created task ID and refreshes
the list. Recover with `update_task` on that ID rather than repeating creation.
Updates preserve unrelated task settings and use the current concurrency timestamp;
points and reminders can be combined with the existing repeat-schedule fields.
Thing trigger configuration remains managed in Donetick.

To assign a task, call `donetick.update_task` with `task_id` and `assigned_to` set to a Donetick circle member's user ID, or `null` for Anyone. Selecting a member outside the task's assignee list adds them to that list while preserving the existing members and assignment strategy; a list with a single person is replaced by the new member instead, keeping its strategy. This and switching to or from Anyone use Donetick's task editor and require permission to edit the task. Donetick remains authoritative on membership and private-project restrictions.
See the [services and automation guide](docs/actions.md) for completion behavior, undoing completions, task creation, points, reminders, and assignment.

## Installation

### Install from Marketplace
1. Open Marketplace in Home Assistant
2. Navigate to Integrations  
3. Click "⋮" → "Custom repositories"
4. Add repository: `https://github.com/donetick/donetick-hass-integration/`
5. Category: Integration
6. Search for "Donetick" and install
7. Restart Home Assistant

## Configuration

Configure via **Settings** → **Devices & Services** → **Add Integration** → **Donetick**

**Required:**
- **Server URL**: 
  - Cloud: `https://api.donetick.com`
  - Self-hosted: `http://your-host:2021` (or your port)
- **API Token**: Generate from Donetick user settings

### Connecting to the Home Assistant app

For the [Donetick Home Assistant app](https://github.com/donetick/hassio-addons),
use `http://<HA-host-IP>:2021`, for example `http://192.168.1.50:2021`.
When Home Assistant and the app run on the same host, `http://localhost:2021`
can also work. If you changed the app's exposed port under its **Network**
settings, use that port instead of `2021`.

The URL must reach Donetick from Home Assistant, rather than from your browser.
Your Home Assistant dashboard URL, ingress URL, or DuckDNS address does not
automatically route to Donetick. A hostname such as `homeassistant.local` only
works if Home Assistant can resolve it and reach Donetick on the specified port.

### Changing the server URL or API token

Go to **Settings > Devices & services > Donetick**, open the integration entry's
three-dot menu, and choose **Reconfigure**. Update the server URL and optionally
enter a replacement API token; leave the token blank to keep the existing one.
The connection is checked before saving, then the integration reloads. Existing
entity IDs, task settings, and user mappings are retained. A failed connection
leaves the saved configuration unchanged.

Use this for an address change or token replacement on the same Donetick server
and circle. To connect to a different server or circle, add a separate integration:
user, task, and project IDs and existing mappings may refer to different records.

### Task list settings

**Optional:**
- **Show Due In**: Days ahead to display upcoming tasks (default: 7)
- **Create Unified List**: Enable "All Tasks" todo list (default: true)  
- **Create Assignee Lists**: Individual todo lists per user (default: false) 

## Task card and advanced actions

The integration bundles two dashboard cards. **Donetick User Tasks** lists and manages existing tasks. **Donetick Create Task** opens a task form with native date and time pickers and a visual editor for the form layout and defaults. Both cards appear in the picker after the integration is configured and work in UI and YAML dashboards.

Expand **Completed tasks** in the editor to adjust:

| Setting | Default | Options |
| --- | --- | --- |
| History period | Today | 1–7 calendar days, including today (`completed_days`) |
| Completed tasks to include | All completions in the period | Match task date filter uses the completed occurrence's original due date (`completed_filter: matching`); `all` ignores due-date filters |
| Maximum completed entries | All | 0 for all, or 1–500 entries, newest first (`completed_limit`) |

These settings disappear in pending-only mode and are preserved when switching
views or appearance presets. Completed entries are always filtered by the selected
performer and list/project. For tasks due today with their completed occurrences:

```yaml
type: custom:donetick-user-todo-card
entity: todo.all_tasks
user_id: all
display_filters: [today]
task_view: both
completed_filter: matching
completed_days: 1
```

Change `completed_filter` to `all` to also include tasks completed today that were
due earlier or had no due date. Increase `completed_days` for a longer history,
or use `task_view: completed` for a separate history card with the same component.

The editor starts with **Basics** (list, user, title, task view), followed by
**Task filters**, **Completed tasks**, **Task details**, **Available actions**, and **Appearance**.
Shared label filters always stay in Task filters, with choices from pending,
Anyone, and completed tasks as well as saved selections. Basics and task filters
start open; detailed settings stay collapsed. Completed-only
mode hides pending actions, sorting, and button appearance. If completion filtering
uses original due dates, its date controls remain available. Action icon, label, and
color settings sit together in a separate **Customize action icons, labels and colors**
section, without nested expandable sections. Task details contains points, recurrence,
labels and date display; Available actions controls completion, skipping, date changes
and reassignment. Appearance contains the preset and button layout controls.
Editable fields can be cleared before typing a replacement without restoring defaults.
Collapsed editor sections load their controls only when opened and retain their
values when closed. Unrelated HA state updates leave the editor and preview intact.

Native Home Assistant to-do lists also expose today's completed occurrences.
Recurring tasks keep their next pending occurrence separately. Completed records
have distinct history IDs and are read-only; edit or remove history in Donetick.
Per-user lists attribute completions to the performer, even if the next occurrence
is assigned to someone else. The integration retrieves seven days of history and
the native list selects today in the Home Assistant timezone. The card uses the
browser's local calendar days for its configured history period.
History requires access to Donetick's `/api/v1/chores/history` endpoint; unavailable
history leaves pending-task functionality intact.

Under **Task details**, enable **Show task points** or **Show recurrence** to display
points as a small badge beside the task name and recurrence on a separate muted line.
The due date and assignee keep their existing layout. Both options are off by default and also work in YAML:
`show_points: true` and `show_recurrence: true`. For example, an interval task can show
`10 points · Every 6 weeks`. Explicit zero points are shown; unset points and incomplete
interval metadata are omitted. The task sensors expose these values independently
of the card options.

Choose one or more **Labels** in the card editor. With two or more selected, **Match labels** offers **Any selected label (OR)** (the default) or **All selected labels (AND)**. Leave the selection empty to show all labels, including unlabelled tasks. Label names are matched exactly and combine with the assigned-user, date and sorting settings. Choices come from tasks in the selected Donetick list; saved selections remain available even when no current task has those labels. YAML supports `label_match: any` or `label_match: all`.

**Show labels** is off by default. Enable it to display small label chips below each task's due date; long names and multiple labels wrap within the task column. Tasks without labels keep their existing layout. YAML supports `show_labels: true`.

Enable **Use Donetick label colors** under **Task details** after enabling **Show labels**
to match each label's Donetick background and black or white text. This is off by
default; labels without color metadata or a valid hex color keep the neutral style.
YAML supports `use_label_colors: true` alongside `show_labels: true`.

**Task spacing** under **Appearance** controls row padding. YAML supports
`row_spacing: auto` (default; extra space for visible labels), `compact`, or `comfortable`
(extra space for every task). Appearance presets preserve this setting.

For a maintenance dashboard with tasks due months ahead, set the integration's upcoming-task window to **0** (unlimited). Then leave **Pending task dates** empty for all tasks, or select **Overdue**, **Today** and **Future** with **Days ahead** empty or **0**. A card cannot show tasks excluded by the integration's window. YAML supports the same selections:

```yaml
type: custom:donetick-user-todo-card
entity: todo.all_tasks
user_id: all
labels:
  - maintenance
  - technical
display_filters: [overdue, today, future]
upcoming_days: 0
```


The **Donetick User Tasks** card is bundled with the integration and loaded
automatically when Donetick is set up, for both UI and YAML dashboards. No separate
card installation or dashboard resource registration is required. Reload your browser
after updating the integration, then add **Donetick User Tasks** to any dashboard.
Existing cards and their settings continue to work. Remove any old manually registered
`/local/donetick/donetick-user-todo-card.js` resource to avoid loading an outdated copy.
Its visual editor lets you choose
a Donetick todo entity, the assigned user, a title and button appearance.
Use the All Tasks entity to display any user's tasks; individual assignee entities also work.
Enable **Include tasks assigned to Anyone** to show Anyone tasks alongside the selected
user's tasks. This is off by default and works with both All Tasks and individual
assignee entities. YAML supports `include_anyone: true`. Date filters and sorting
apply to both groups. **Only tasks assigned to Anyone** filters out assigned tasks;
select **Anyone tasks only** in the Assigned user field (YAML: `user_id: anyone`).
The older `anyone_only: true` YAML option remains supported. Under **Available actions → Credit completion to**, choose
a Donetick member or a mapped Home Assistant user to always credit them without a prompt.
Donetick still enforces whether that person may complete each task. Without a fixed
completion user or performer prompt, Anyone tasks continue to credit the API token owner.
Select **All users** to combine their tasks. **Show assigned user** adds the assignee's
name beside the due date in this view, or when Anyone tasks are included beside a selected user.
Views containing only one user's tasks omit the name. The setting depends on the view's scope, so it stays
useful even when the current filter happens to match only one user's tasks.
**Allow reassignment** enables a user-switch icon on each row.
Tap it to choose **Anyone** or a user, then confirm with the save icon; tap again to close.
The picker includes Anyone even in a single-user circle. By default, user choices
are active members already in the task's eligible assignee list. Tasks without an
eligible list, including Anyone tasks, offer all active circle members.
The current assignee stays listed even after being deactivated.
Enable **Allow assigning any circle member** under **Available actions**
(`allow_any_assignee: true`) to also offer members outside an existing eligible list.
This option is off by default. Selecting a new member adds them to the eligible list,
so they may receive future assignments. Existing members and the assignment strategy
are retained. A list with a single person is replaced by the new member instead. Selecting Anyone disables automatic user assignment;
selecting a user for an Anyone task keeps that user assigned on future occurrences.
Switching to or from Anyone requires permission to edit the task. This uses `donetick.update_task`
with `assigned_to`, preserves recurrence, and refreshes all lists. A reassigned task
leaves its previous user's card. Future completion uses the new current assignee.
YAML supports `user_id: all`, `show_assignee: false`, and `show_reassign: false`.
For a per-user task list such as **admin's Tasks**, the editor hides **Assigned user** and the card uses the list's owner automatically. YAML can omit `user_id` for these lists; any older user selection is overridden by the list's owner.
The editor's **Toggles** section groups label display, assigned names, completion, Skip
occurrence, Change due date, and reassignment. Completion visibility applies to both
the checkbox and button styles. Turn all four off for a display-only card with no
unused action space. Appearance presets preserve these visibility choices.
YAML also supports `show_complete: false`, `show_postpone: false`, and
`show_due_date: false`. All actions remain enabled by default.
The card respects the integration's upcoming-task window. Set it to 0 to show all tasks.

```yaml
type: custom:donetick-user-todo-card
entity: todo.all_tasks
user_id: 1
display_filters: []
button_style: text
button_size: compact
button_shape: pill
button_content: icon
```

Choose one or more groups in **Pending task dates**: **Overdue** (due date/time has passed),
**Today** (due on the current local date), **Future** (from tomorrow onward), and
**Without a due date**. A task appears if it matches any selected group, without duplicates.
Leave the selection empty for all tasks. Today includes tasks overdue earlier today.
Overdue due text uses your theme's warning color, with a clock icon beside the due text.
YAML supports `display_filters: [overdue, today, future, undated]` or `display_filters: []`.
The editor replaces **Include overdue tasks** with the **Overdue** selection. Existing
`display_filter: all/overdue/today/upcoming` and `include_overdue` YAML settings keep
their original behavior until you change **Pending task dates**. New `display_filters`
selections take precedence over those legacy settings.
Each card stores its own filter. Empty cards show the selected user, active filter and
Future day limit so you can see which settings to adjust.
**Sort tasks by** offers earliest due date (the default, with undated tasks last),
highest priority (Urgent through Low, then unspecified), or alphabetical name using
your HA language. Priority ties use due date. YAML supports `sort_by: due_date`,
`sort_by: priority`, and `sort_by: name`. Card visibility remains controlled by HA.
When Future is selected, **Days ahead** limits that group (default 7; empty or 0 means unlimited).
Clearing the field keeps it empty and saves `upcoming_days: null`, without restoring 7.
For example, 3 includes tomorrow through the third day from today, including the whole
last day. The other selected groups remain visible regardless of this limit.
Set `upcoming_days: 3` in YAML or use the card editor's number field.
Filters use the tasks supplied by the integration. Set its upcoming-task window to 0
if you want every future task available to the card.

**Due date display** offers **Date and time** (the existing default), **Relative**
(for example, In 3 days, Tomorrow, Next week, or 13 hours ago), and **Relative and
date/time**. Relative labels follow your HA language and count calendar days across
daylight-saving changes. Date-only deadlines remain due for their whole day.
The full date is available in the tooltip in every mode. YAML supports
`due_display: date`, `due_display: relative`, or `due_display: both`.

By default, Complete fetches the current task from Donetick and attributes completion to its actual
assigned user, even if someone else clicks the button. Tasks assigned to **Anyone** are
completed as the Donetick user who owns the integration's API token. This also applies
to completion from native Home Assistant to-do lists. `donetick.complete_assigned_task`
additionally takes an optional `completed_by` to credit the completion to another circle
member. Donetick alone decides whether it accepts that person — its rules depend on the
task's privacy, its assignment and its project — and rejects anyone else. The action then
fails, carrying Donetick's own reason where it gives one, so the integration never
second-guesses the server. **Skip occurrence** (the `donetick.postpone_task` action) uses Donetick's internal skip/rescheduling endpoint to advance
to the next occurrence. Donetick records a skipped occurrence, keeps the assignee and
calculates the next date from the task's schedule. Tasks without a recurring schedule
have Skip occurrence hidden. Tap the icon to open a confirmation; tap it again to close
without changing the task. Confirming Skip advances the schedule. Actions refresh the list
and show errors in the card.

Each row shows a **Change due date** calendar-edit icon beside the other actions, including
for one-off tasks. Tap to open a slim inline editor below that row, or tap again to close.
Choose a date, then tap the save icon. Save is enabled only for a valid changed date or time.
The clock icon toggles the optional time
field. Tap the original action again to close without saving. The editor stays inline
without an extra task heading.
The inline editor uses HA's native date and time selectors, including its standard
calendar dialog and locale-aware time fields. Browser inputs provide a fallback if
HA's controls cannot be loaded. Tap the task name or due text to expand its description
below the row; tap again to collapse it. Descriptions preserve line breaks and display
as readable plain text, with HTML tags and embedded scripts removed while paragraphs,
line breaks, lists, and decoded entities are preserved. A subtle chevron beside the name indicates an available description
and points upward while expanded. Tasks without a description are plain text and
do not open a panel.
The current time is preserved unless edited with Set time; undated tasks default to 09:00.
Only Save changes the task. Tapping the original action, Escape or tapping outside dismisses the editor.
This uses `donetick.update_task` without skipping an occurrence or changing recurrence.
Dates use your browser's time zone; its name appears only when editing the time. Requests
send explicit UTC timestamps. The editor stays open after a service failure for retry.

By default each compact row has a completion checkbox on the left, the task and date in
the middle, and horizontal action icons on the right: calendar-arrow-right to skip to
the next occurrence, and calendar-edit to choose a date. The checkbox and buttons have
at least 44 × 44 pixel tap targets, with spacing between buttons,
accessible action names and hover tooltips. Due text shows Today, Tomorrow or Overdue,
including the local due time when available (following HA's 12/24-hour preference).
Overdue labels use the theme's warning color. Local 23:59 end-of-day placeholders are
hidden from the label and tooltip. The full date is available in a tooltip.
Tasks sort by due date, with undated tasks last. Completion
briefly shows a checked, struck-through row. Successful actions update the list without
extra confirmation text; failures remain visible. A failure is shown in the panel of the
task it belongs to, or above the list naming that task when its panel has since been
closed or another row's panel is open. An action that succeeds closes its own row's
panel and leaves any other open.

Enable **Mark completed immediately** under **Available actions** (YAML:
`optimistic_completion: true`) to check and strike through the row immediately
while Donetick completes it in the background. This is off by default. Other tasks
remain usable, and duplicate completion clicks are blocked while waiting. On failure,
the row returns to pending and the card shows the error. This also applies to
**Complete as**, after choosing the performer.
**Strike through tasks when completing** is a separate toggle, on by default.
Set `completion_strikethrough: false` to keep task names unchanged while still
checking the checkbox immediately with `optimistic_completion: true`.
With optimistic completion enabled, known one-time tasks disappear immediately
instead of keeping a feedback row. A rejected completion restores the row and
shows the error. Recurring tasks retain the brief completion feedback.
Accepted completions stay hidden while Home Assistant refreshes its task list.
Recurring tasks return as a new occurrence with their next due date, if it matches
the card's date filters.
Rejected completions restore the task and refresh its data without reloading the
dashboard or interrupting other completions. Errors for different tasks remain
visible independently. Duplicate in-flight actions on the same task are rejected;
scheduled completions also check that the occurrence's due date has not changed.

**Complete tasks with** offers a third control besides the checkbox and the button: an
**Initials circle on the left** showing the assignee’s Donetick profile photo or initials, which completes the task
on tap like the checkbox does. One letter is used unless another circle member's name
starts with the same letter, in which case both get two; the full name stays in the
control's tooltip, and a task assigned to **Anyone** shows an empty circle. The circle
keeps the checkbox's 44 × 44 pixel tap target and its accessible name, and the right-hand
action icons are unaffected. YAML supports `complete_control: checkbox`,
`complete_control: initials` and `complete_control: button`; the appearance presets all
use the checkbox, so choosing the circle reports the starting style as Custom.
The card editor uses native Home Assistant form controls: entity and user selectors,
searchable icon pickers, theme color choices, and helper text explaining each setting.
Choose a **Starting style** (HA todo, icons with labels, outlined or filled buttons), then
expand **Fine-tune appearance** or **Customize individual actions** when needed. Presets
reset action icon, label and color overrides while preserving the list, user, filter and
title. Completion-specific action customization appears when completion uses a button.
The HA dashboard editor's live preview reflects each change. Existing YAML options remain
supported, including custom CSS colors and variables such as `var(--success-color)`.

**Complete as** records that somebody other than the assignee did the work. It has two
ways in, both off by default: `show_complete_as: true` adds a row action beside Reassign,
and **Credit completion to** set to *Ask who completed it* (`credit_completion: choose`)
makes the completion control itself, checkbox or button, ask instead of crediting the
assignee, or the mapped user when HA user mapping (below) is enabled. The default,
`credit_completion: assignee`, keeps the one-tap completion. Either way the same inline
panel opens below the task. You can also set `credit_completion: 'donetick:2'` or
`credit_completion: 'ha:<user_id>'` to always credit a specific Donetick member or a
mapped Home Assistant user without opening the picker. With **Complete as picker** on *Chips*
(the default, `complete_as_picker: chips`) it lists the people on offer by full name, and one tap
on a person completes the task for them. *Dropdown* (`complete_as_picker: dropdown`)
scales better to a long list: choose the person, then confirm. Tapping the control
again, Escape or a tap outside closes the panel without changing anything, and choosing a
performer never changes who the task is assigned to.

The panel offers the task's own people, its current assignee first and its other
assignees next, and no **Anyone** entry — a completion is credited to a person. Donetick
refuses to credit anyone else. It would also accept a circle admin or manager on a public
task, but the card cannot see circle roles, so they are not offered. A task with nobody
assigned offers the active circle members, whom Donetick accepts on a public task. The
person this browser last completed a task for comes first of all, remembered per Donetick
account: on a shared tablet that is the likeliest next answer. It only changes the order;
every completion still asks, and the dropdown still needs its confirmation. Donetick can
still refuse a completion, for example on a private task with nobody assigned or one in a
restricted project; the refusal is shown on the row. Without anyone to offer the row action is hidden and the
completion control completes the task as usual. The row action takes `complete_as_icon`,
`complete_as_label` and `complete_as_color` alongside the other per-action options.

### Optional HA user mapping

Open **Settings > Devices & services > Donetick > Configure > User mapping and
completion credit**. Each HA user has their own Donetick dropdown. Review or change
all links on this screen and save them together. Choose **Not mapped** to remove a
link. Mapping is
configured per Donetick integration and is disabled by default. On first opening
the mapping screen, unique matching HA local login usernames and Donetick usernames
are suggested, ignoring case and surrounding spaces. Review the displayed pairs and
check **Apply suggested username matches shown above** to confirm them before saving;
leave unchecked to skip them.
display names and external authentication identities are not matched. Existing links
are preserved, and saving initializes the defaults once, so removed links stay removed.

When enabled, completion in the bundled card, native HA to-do lists, and
`donetick.complete_task` uses the authenticated HA caller's mapped Donetick user.
An explicit `completed_by` overrides mapping, including on
`donetick.complete_assigned_task`. Donetick still enforces permissions, and the
integration does not edit the task's eligible assignee list. Donetick's normal
completion scheduling and assignment strategy still apply.

For unmapped users or actions without user context, choose **Credit the assignee (Anyone tasks: API token owner)** (default) or **Require a mapping or explicit performer**.
Existing behavior credits the task assignee for the card/native lists, or the API
token owner for Anyone tasks and the raw `complete_task` action. Automations
without a user context should provide `completed_by` when mapping is required.
User mapping does not change task visibility or reassignment.

A shared tablet with one HA login cannot identify the person touching the screen.
Use explicit performer selection for that case. This feature does not link logins,
provide SSO, or change completion inside Donetick's own web interface.

### Choose a performer in actions

In **Developer tools > Actions**, or the script and automation action editor,
choose **Donetick: Complete Task** or **Complete as assigned user**. The optional
**Completed by HA user** dropdown lists active HA accounts. The selected account
is resolved through the chosen Donetick integration's user mappings, even when
automatic caller mapping is disabled. This also works for automations without
a logged-in caller. Configure the account's link under **User mapping and
completion credit** first; an unmapped selection fails without completing the task.

Use one performer field: `completed_by_ha_user`, `completed_by_username`, or numeric
`completed_by`. Combining them is an error. Omitting all retains the existing
caller mapping and fallback behavior.
Existing numeric IDs and templates remain supported. With multiple Donetick
integrations, set `config_entry_id` to select the mapping to use.

```yaml
action: donetick.complete_assigned_task
data:
  task_id: 42
  completed_by_ha_user: "HA_USER_ID"
  config_entry_id: "DONETICK_CONFIG_ENTRY_ID"
```

The HA-user dropdown saves the HA account ID, so renaming that account does not
change completion attribution.

### Pick a task or Donetick username

Task actions also offer an optional **Task** dropdown. Search by task name, ID,
assignee, or project ID. Labels identify the integration to distinguish duplicate
names. Choose either **Task** or the existing **Task ID** field; numeric IDs and
templates keep working. The picker lists active tasks; use a direct ID to edit
an archived task or manage its history.

Completion actions offer **Completed by Donetick username**, and **Update Task**
offers **Assignee username**. These resolve the current active circle member to
a Donetick user ID before acting. A missing, inactive, or ambiguous username fails
without changing the task. Use only one assignee field: username or numeric
`assigned_to`. Numeric `assigned_to: null` still means Anyone.

Picker values include their integration, so choosing a task or username also
selects its Donetick integration. If you additionally set `config_entry_id`, all
selections must belong to that integration. HA action descriptions are shared
across integrations, so the dropdown shows labeled choices from all loaded
integrations and rejects combinations across them.

```yaml
action: donetick.update_task
data:
  task: "DONETICK_CONFIG_ENTRY_ID/42"
  assigned_to_username: "DONETICK_CONFIG_ENTRY_ID/alice"
```

For handwritten YAML, username fields also accept a plain username together
with `config_entry_id`. Task choices refresh after integration data updates;
username choices refresh with circle membership. Username-based actions follow
the username, so update them if that Donetick login is renamed, or keep numeric
user IDs for a stable identity.

### Edit a task's repeat schedule

In **Update Task**, expand **Repeat schedule**. Its options follow Donetick's
task editor: one-time, daily, weekly, monthly, yearly, adaptive, custom interval,
selected weekdays, and a day of selected months. **Reschedule from** selects the
previous due date or completion date as the basis for the next occurrence.

The native action editor shows controls for the selected **Repeats** pattern.
**Repeat every** and **Interval unit** appear for custom intervals; weekday and
month controls appear for their own patterns. **Weekday occurrences** appears
when choosing the nth-weekday pattern. Switching patterns in the UI clears
incompatible fields from the action. Existing values loaded from YAML remain
visible for review, and templated patterns show all controls because their
pattern is only known when the action runs.

For custom intervals, set **Repeat every** and **Interval unit**. For selected
weekdays, choose **Days of the week** and either **Every week** or **Nth weekday
of the month**, then select first/second/third/fourth/last occurrences. For a day
of selected months, choose **Months of the year** and **Day of the month**.
**Custom repeat time** applies to these three custom patterns and uses Donetick's
default timezone (currently UTC). Home Assistant does not set a schedule timezone.
Partial edits preserve timezone metadata already stored by Donetick; explicitly
changing the repeat time returns it to the server default.

Unchecked fields keep their current values. When changing pattern, incompatible
old pattern details are cleared, and the new pattern's required fields must be
provided. New intervals default to every 1 day. Repeating tasks need a first
**Due Date**; setting recurrence does not move an existing first due date.
Changing the custom repeat time affects future occurrences. Use **Due Date** to
move the current occurrence or adjust the time of a standard daily/weekly/monthly/
yearly schedule. Date-only values in a recurrence edit mean local end of day.

```yaml
action: donetick.update_task
data:
  task_id: 42
  frequency_type: days_of_the_week
  weekdays: [monday, friday]
  week_pattern: week_of_month
  occurrences: ["1", "-1"]
  schedule_time: "09:00:00"
  schedule_from: due_date
  due_date: "2026-11-02T09:00:00+01:00"
```

Repeat edits use Donetick's task editor permissions and preserve assignment,
labels, subtasks, reminders, projects, points, approval rules, and completion
actions. Donetick controls scheduling and plan restrictions. Always-available
tasks and existing Thing-trigger schedules are also supported; configure new
Thing triggers in Donetick. Switching to a Thing-trigger or always-available
schedule disables reminders, as required by Donetick. Switching away from a
Thing-trigger schedule removes that trigger association.

### Reward catalog and approval events

The **Donetick Rewards** card lists active rewards with descriptions and point prices, shows the existing per-member Points entities, and can request a reward. Add it independently with `type: custom:donetick-rewards-card`.

To let someone choose whose points to use when requesting a reward, turn on
**Choose the claimant on the card** in the card editor or set `show_claimant_picker` in YAML.

```yaml
type: custom:donetick-rewards-card
show_claimant_picker: true
```

If you have more than one Donetick integration, also set `config_entry_id`.
The picker lists mapped Home Assistant users first, then any Donetick members
without a mapping. With no mappings, it lists the active Donetick members.
The optional `username`, `ha_user`, or `user_id` sets the default claimant.
With a default and the picker disabled, the card always requests rewards for that member.

To configure approval webhooks:

1. In Home Assistant, open **Developer tools → Actions** and run **Donetick: Get Reward Approval Webhook URL**. If you have multiple Donetick entries, select the one for this circle. Copy the `url` from the action response.
2. In Donetick, open **Settings → Integrations → Webhooks** as a circle admin with a Donetick Plus account. Enable the webhook, paste the URL from Home Assistant, and save.
3. Request a reward, then approve that redemption in Donetick. HA fires the `donetick_reward_redeem_approved` event with `redemption_id`, `reward_id`, `recipient_user_id`, `timestamp`, and `config_entry_id`, and immediately refreshes point balances. Use that event as the trigger for automations.

Donetick has one webhook destination per circle. Saving the HA URL replaces the circle's existing webhook destination. The Donetick server must be able to reach the URL HA returned; for Docker or reverse-proxy setups, check the hostname and port from the Donetick container. Delivery is best effort, so the configured HA refresh interval remains the fallback if a webhook is missed. The integration records handled redemption IDs to avoid firing the HA event twice.

Member point balances use the configured Donetick refresh interval. When an approval webhook arrives, the integration refreshes its existing coordinator immediately instead of waiting for that interval.

This integration change depends on Donetick's reward API-token access and `reward.redeem_approved` webhook support. Keep this PR unmerged until both Donetick-side changes are available upstream.
- [Task card guide](docs/task-card.md)
