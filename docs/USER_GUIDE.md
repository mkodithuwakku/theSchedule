# Application user guide

This guide describes normal actions a manager or employee performs in The Schedule. For test result tracking, clean resets, and deliberate failure cases, use the [Testing and UAT runbook](./TESTING_UAT.md).

## Sign in and choose the correct session

1. Open [mafm-schedule.vercel.app](https://mafm-schedule.vercel.app).
2. Select `Continue with Google`.
3. Choose the exact Google account that was invited or seeded.
4. Confirm the signed-in name and access level in the application header.
5. Wait for the save indicator to settle before making another critical cross-account change.

An unapproved account sees an access message and no schedule data. If Google is already signed into the wrong account, sign out of the application and use a separate browser profile or private window.

Phones show a compact sign-in screen with the same Google authentication. The original split landing page remains the desktop presentation.

Approved users receive a rolling ten-year browser session. They normally remain signed in on the same browser unless they sign out, clear browser data, a manager deactivates their access, or a clean UAT reset removes active sessions.

## Updates and older records

Your saves are immediate. Changes made by someone else normally appear within approximately 30 seconds for managers or 60 seconds for employees while actively using the app. Returning to the tab triggers a check. Automatic checks pause when the tab is hidden, offline, or unused for five minutes, and resume when you interact again; this does not sign you out or discard edits.

Use **Load older schedules** above published schedules or in Reports to access earlier retained periods. Select the desired period after loading, then view or export its report as usual. On the manager Dashboard, **Load full activity history** expands older audit entries. In Notifications, **Load full email history** expands previous email records. Wait for **Saved** before loading history. Loading records does not change or save them.

## Manager navigation

Managers have these primary areas:

| Area | Use it for |
| --- | --- |
| `Dashboard` | Current schedule status, readiness, alerts, and shortcuts |
| `Employees` | Directory, profile edits, and invitations |
| `Availability` | Submission tracker and staff availability detail |
| `Builder` | Generate, assign, edit, review, and publish the schedule |
| `Requests` | Coverage and swap decisions |
| `Reports` | Initial versus final hours, CSV, and print |
| `Test Plan` | Guided run, advanced checklist, progression, backup test, and clean reset |
| `UAT Issues` | Review, resolve, reopen, and export reported issues |
| `Notifications` | Preview messages and review send status |
| `Settings` | Dates, hours/templates, email test, and schedule recovery |

The header switch changes between `Manager tools` and `My employee view`. The employee view is always the manager's own staff identity; it does not impersonate another person.

## Employee navigation

Employees have these areas:

| Area | Use it for |
| --- | --- |
| `Dashboard` | Deadlines, next shifts, prompts, and quick actions |
| `My shifts` | Personal published schedule and shift actions |
| `Availability` | Unavailable entries or a no-unavailable-days submission |
| `Team schedule` | Published schedule for the full team |
| `Coverage` | Open requests, offers, and swap activity |

Below 768px, employees receive a phone-specific layout with a compact account menu and fixed bottom navigation. `Team schedule` becomes a vertical day-by-day agenda instead of the desktop seven-column calendar. The data and actions are shared with desktop, but the presentation is optimized for touch. Manager tools retain the desktop layout. Employees never see manager navigation or an identity selector.

## Manager: prepare a schedule period

### Review dates and store settings

1. Sign in as the manager.
2. Select `Settings`.
3. Review the schedule period, availability window/deadline, release date, store hours, and shift templates.
4. If a date or setting must change, edit it and wait for `Saved`.
5. Refresh once and verify that the intended setting remains.

Do this before employees submit availability. Changing period dates during an active collection window can make employee entries confusing.

### Review or edit an employee

1. Select `Employees`.
2. Locate the employee.
3. Select `Edit`.
4. Update only the intended fields.
5. Select `Save` and confirm the directory shows the change.

The employee's signed-in Google email is their identity. Avoid changing it unless the person will actually use the replacement address.

Deactivated employees are hidden from the employee directory, availability roster, assignment choices, and their account activity/email entries. They cannot be auto-assigned or included in a newly published schedule. Their names and worked hours remain in previous schedules, reports, and exports, including the employee team calendar. When correcting a completed shift, a former employee is available only if they were already its original or actual assignee. Deactivation currently requires an administrative update to the user, store membership, and workspace profile; there is no deactivation button.

### Invite a new employee

1. Select `Employees`.
2. Enter the person's first name, last name, and exact Google email.
3. Select `Invite`.
4. Confirm the employee appears in the directory with an invitation state.
5. Open `Notifications` and confirm an invitation attempt is recorded.
6. Ask the employee to open the newest invitation email.

The link expires after 14 days and may only be accepted once. The employee must choose the same Google email that received the invitation.

If an invited email is incorrect, select `Edit`, correct the address, and save while the person still shows `Invited`. Then select `Resend invite`. The app replaces the old token, renews the invitation for 14 days, sends the corrected address a fresh email, and records the attempt in Notifications. Once the employee is active, the pending-invitation edit and resend actions are no longer available.

After a clean reset, `m.kodithuwakku803@gmail.com` and `a.t.morris03@gmail.com` remain as managers and schedulable staff. Use this flow to invite every employee, including UAlberta if using the test accounts.

### Accept an invitation as the employee

1. Open the invitation email in a private window or the employee's own browser profile.
2. Select `Accept invitation`. On mobile, the invitation opens the normal app sign-in page in a fresh browser context. If the button does not open, copy the fallback link shown directly below it into the browser.
3. If prompted, select `Continue with Google`.
4. Choose the exact invited email.
5. Wait for the employee dashboard and accepted-invitation message.

Choosing a different Google account produces an email-mismatch result and does not activate that account.

## Employee: submit availability

Availability is a two-stage action: first add entries to the draft, then submit the draft.

### Submit a full unavailable day

1. Select `Availability`.
2. Choose a date inside the active schedule period.
3. Choose `Full day`.
4. Optionally enter a short note.
5. Select `1. Add unavailable day`.
6. Review the draft entry.
7. Select `2. Submit draft`.
8. Confirm the status says `Submitted`.

### Submit shift-specific unavailability

1. Select `Availability`.
2. Choose the date.
3. Choose `Shift-specific`.
4. Select the applicable shift template.
5. Select `1. Add unavailable day`.
6. Select `2. Submit draft`.

Only a shift matching the selected template's submitted start and end times is unavailable. Other shifts remain assignable even when their hours overlap: for example, selecting Close (3:15–9:15 PM) does not block Open (9:45 AM–3:45 PM). This also applies to Mid and Sunday shifts. Use `Custom time range` when the employee cannot work during particular hours regardless of shift.

### Submit a custom unavailable time

1. Select `Availability`.
2. Choose the date.
3. Choose `Custom time range`.
4. Enter a start time earlier than the end time.
5. Select `1. Add unavailable day`.
6. Select `2. Submit draft`.

The builder treats a shift as conflicting when its time overlaps the submitted range.

### Submit no unavailable days

1. Select `Availability`.
2. Leave the draft empty.
3. Select `2. Submit no days`.
4. Confirm the status says `Submitted` and indicates full availability.

### Correct a submission

1. Return to `Availability` before the deadline.
2. Select `Unsubmit`.
3. Remove or change the draft entries.
4. Add the corrected entries.
5. Select `2. Submit draft`, or `2. Submit no days` when appropriate.

After the availability deadline, the employee should contact the manager rather than relying on an out-of-window edit.

## Manager: track availability

1. Select `Availability`.
2. Review the count of missing submissions.
3. Open each staff card to see unavailable dates/times or full availability.
4. Confirm the manager's own submission appears because managers can work floor shifts.
5. Follow up with any highlighted person before generating the schedule.

The dashboard and navigation badge should also show missing submissions. If the deadline is approaching, the daily reminder path sends one email per active member three Edmonton calendar days before release.

## Manager: create the draft schedule

### Generate and auto-complete

1. Select `Builder`.
2. Review the readiness panel and missing availability warnings.
3. Select `Auto complete`.
4. Wait for the calendar to populate.
5. Review every week from Sunday through Saturday.

Auto-complete uses store templates and availability rules. It assigns each employee at most once per calendar day. If no eligible employee remains, the shift stays unfilled and appears as a blocking schedule error for manual cover.

### Set holiday closures and special mall hours

1. In `Builder`, select the pencil beside the mall hours below a calendar date.
2. For Christmas or another closure, select `Holiday / closed` and then `Save mall hours`. This removes that date’s draft shifts; the closed day needs no shifts for publication.
3. For Boxing Day or another special opening, enter the opening and closing times and save.
4. Review existing shifts. Their times stay unchanged, and any shift outside the new hours blocks publication. Edit or remove those shifts as needed.
5. Wait for `Saved`. The override applies only to that date and remains after refresh, publication, and archival.

Newly generated or added shifts fit the date’s hours, including the usual 15 minutes before opening and after closing. Generation preserves the templates’ relative opening/mid/closing positions and overlaps, so special hours can change shift lengths. Auto-complete checks the resulting shift times against availability. Closed days have no add-shift action and cannot receive moved shifts. **Use regular hours** removes the override; reopening does not recreate deleted shifts, so add shifts as needed. Draft hour changes send no employee emails.

### Assign or reassign a shift

1. Select a shift card in the calendar.
2. Review the date, time, current employee, and availability warnings.
3. Choose an available employee.
4. Confirm the name changes on the calendar.
5. Wait for `Saved`.

An unavailable employee or an employee already working another shift that day cannot be assigned. If nobody eligible remains, enter a name in `Manual cover` for that shift.

Assigning, reassigning, unassigning, deleting, or changing shifts in a draft does not email employees. Publishing sends each active member one consolidated schedule email. Changes made after publication continue to send shift-change notifications.

### Add a shift

1. Choose the correct calendar date.
2. Select `Add shift`.
3. Enter valid start and end times.
4. Choose an available employee or leave it unassigned while planning.
5. Save and confirm the new card is on the intended date.

### Edit or remove a shift

1. Select the shift card.
2. Change its time or employee and save, or select the remove action.
3. Confirm only the chosen shift changed.
4. Wait for `Saved` and refresh if the change is important.

### Find unfinished work

The `Schedule Errors` panel shows up to three errors in full. With more than three, it starts collapsed with the total count; select **Show errors** to expand the scrollable list and **Hide errors** to collapse it. Select an error to edit its shift. Once three or fewer remain, all remaining errors are shown automatically. Publication still requires every blocking error to be resolved.

1. Select the `Unassigned` filter.
2. Resolve every visible unassigned shift by choosing an eligible employee or entering `Manual cover`.
3. Turn the filter off.
4. Review the whole calendar for readable names, correct dates, reasonable hours, and availability conflicts.

## Manager: review and publish

1. In `Builder`, select `Publish`.
2. Read the full confirmation screen.
3. Review every blocking error and warning. Final publication stays disabled until every unfilled, duplicate same-day, availability-conflict, invalid-time, or mall-hours error is resolved.
4. Confirm the notification recipient list includes every active staff member.
5. Review the per-employee hours snapshot.
6. If anything is wrong, cancel, correct the draft, and reopen the review.
7. Select the final publish confirmation once.
8. Wait for the published status and delivery summary.
9. Open `Notifications` and verify one publication entry per active member.
10. Ask employees to refresh and confirm their inboxes and schedules.

Publication sends one consolidated email per active member containing that person's assigned shifts and the application link. Repeating the same provider operation should be deduplicated, but the manager should still avoid double-clicking while the first request is pending.

## Employee: review a published schedule

1. Refresh the application after the manager publishes.
2. Select `My shifts` and compare the listed shifts with the email.
3. Select `Team schedule`. On desktop, inspect the Sunday-start calendar; on a phone, inspect the vertical day-by-day agenda.
4. Confirm dates, times, names, and the employee's own shifts.
5. On a phone, confirm the same information is readable without clipped names.

The employee dashboard lists only shifts that have not started, using the store’s Edmonton date and time. `My shifts` retains the period’s shifts and labels them **Upcoming**, **In progress**, or **Past shift**. These labels describe scheduled times; worked-hours corrections remain in Reports. Past shifts no longer offer a new coverage request.

On a phone, the profile menu closes when you click or tap outside it, navigate away, press Escape, or choose an action. Theme preference remains personal. Dark mode uses slate surfaces, silver text, and muted store-blue accents.

Only a published period should be treated as the official schedule.

## Preparing the next schedule

The app opens the next draft automatically on its availability opening date. For October 1–15, 2026, this is September 23. Submit fresh availability for the dates shown; a September submission does not count as an October submission. The reminder is September 27 and the deadline is September 28. The manager completes assignments and publishes by the planned September 30 release date.

While October is being prepared, `My shifts` and `Team schedule` continue showing published September shifts. Use the `Published schedules` selector when multiple publications are available. Coverage and swaps remain attached to their original published shifts. A draft is never automatically assigned or published. The manager dashboard shows both the work period and published schedules.

## Coverage workflow

### Assigned employee requests coverage

1. Open `My shifts`.
2. Select the published shift that needs coverage.
3. Choose the coverage request action.
4. Enter a reason if appropriate.
5. Submit and confirm the request is open.

### Another employee offers coverage

1. Open `Coverage` in a different employee account.
2. Locate the open request.
3. Review the shift time and any availability conflict.
4. Select the offer action.
5. Confirm the request now waits for manager review.

### Manager decides

1. Switch to the manager and select `Requests`.
2. Open the offered coverage request.
3. Verify the offering employee is available and the resulting hours are acceptable.
4. Select `Approve` or `Reject`.
5. Confirm approval changes the shift assignment; rejection leaves it unchanged.
6. Verify the related notification entries.

## Swap workflow

### Employee proposes a swap

1. Open `My shifts` or `Coverage`.
2. Select one of the employee's published shifts.
3. Choose the swap action.
4. Select another employee and one of that employee's eligible shifts.
5. Enter a reason and submit.

### Target employee answers

1. Open the target employee's `Coverage` area.
2. Review both shifts and any conflicts.
3. Accept or decline.
4. Confirm an acceptance moves the request to manager review; a decline ends it without changing assignments.

### Manager decides

1. Select `Requests`.
2. Open the accepted swap.
3. Verify both employees, shifts, availability, and hours.
4. Approve or reject.
5. Confirm approval exchanges the assignments and rejection preserves them.

## Reports and printing

1. As manager, select `Reports`.
2. Compare initial published hours with final worked hours.
3. Review changes caused by approved coverage and swaps.
4. Select the CSV export and open the downloaded file.
5. Use the print action and inspect print preview before saving or printing.

Initial hours preserve the publication baseline. Final hours reflect approved changes.

## Notifications and issue reporting

### Review notification delivery

1. As manager, select `Notifications`.
2. Filter or scan by action and recipient.
3. Interpret status:
   - `sent`: Resend accepted the message;
   - `queued`: no live provider was configured for that execution;
   - `failed`: the provider call failed and needs investigation.
4. Check the actual inbox for live-email tests; a `sent` provider status does not guarantee inbox placement.

### Report and manage a UAT issue

1. Select `Report issue` from the test banner or mobile employee dashboard.
2. Describe what you did, what happened, and what you expected.
3. Submit the issue.
4. As manager, open `UAT Issues`.
5. Resolve the issue after a verified fix, or reopen it if the behavior returns.
6. Export CSV or JSON when sharing results.

## Back up and restore the schedule

### Make an intentional recovery point

1. As manager, select `Settings`.
2. Find `Schedule Backup`.
3. Select `Back up now`.
4. Confirm the time, source version, byte size, and integrity identifier update.

Ordinary saves and the daily cron protect the same single row automatically. `Back up now` is useful immediately after an important midweek change.

### Restore the latest backup

1. Tell active users to stop editing and close old schedule tabs.
2. In `Settings` → `Schedule Backup`, review the backup time and reason.
3. Type `RESTORE LATEST BACKUP` exactly.
4. Confirm the restore.
5. Refresh all browsers.
6. Inspect the period, shifts, availability, and requests against the expected recovery point.
7. Make a new manual backup after the recovered schedule is confirmed.

Restore verifies checksum and size before changing the workspace. It also creates a new run ID, so an old tab receives a conflict instead of silently overwriting recovered data.

## Sign out safely

1. Wait for `Saved`.
2. Select `Sign out`.
3. If the device is shared, also sign out of the Google browser profile or close the private window.
4. Use Back and refresh once to confirm protected schedule data is not displayed.

## Repeated coverage and past shift corrections

After coverage is approved, the new assigned employee can request coverage again from My Shifts on desktop or mobile. Only an open request or an offer awaiting manager review blocks another request. Earlier approved, rejected, and cancelled requests remain in history.

Managers can correct who actually worked a past shift from Dashboard → Published schedules. Select the published period, choose a completed shift from a previous day, choose the employee who worked it, set the actual start and end times, enter a reason, and select **Save worked shift correction**. Wait for **Saved**. The calendar and final worked hours update, while the original published assignment and times remain intact. The correction is audited and does not send shift-change emails. Pending coverage or swap requests involving that completed shift are closed; completed request history stays intact. Availability and same-day planning restrictions do not prevent recording work that already occurred.

In Reports, select the schedule period to view or export its original published hours and final worked hours, including corrections to older published schedules.

Availability always applies to the shift's own schedule period, even while a new draft and an older published schedule coexist. Shift-specific selections block only the exact submitted shift; custom ranges block overlapping shifts and full-day entries block the whole day. Existing draft conflicts are flagged for the manager to resolve; assignments are not automatically rewritten.

Managers can edit mall hours for an individual published date by selecting the gray hours below the date in Dashboard → Published schedules. Enter opening and closing times and select **Save mall hours**, then wait for **Saved**. **Use regular hours** removes that date’s override. These hours appear in desktop and mobile team calendars and image/PDF exports, and remain with historical schedules. Editing mall hours does not change employee shift times or send shift emails.
