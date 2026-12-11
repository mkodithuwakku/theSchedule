# Codex Project Context

This file is the quick handoff for new Codex sessions working on The Schedule. Read this before making changes, then inspect the relevant source files directly.

## Project

The Schedule is a Next.js scheduling MVP based on the uploaded Store Scheduler SRS. It is currently focused on one mall store, Men Are From Mars, and replaces an Excel/paper scheduling workflow with manager and employee views.

The current product goal is hosted, authenticated UAT with Google identities and Neon-backed shared state:

- Employees can accept a mocked Gmail invite, submit unavailable days, submit no unavailable days, view shifts, request coverage, offer coverage, and request swaps.
- Managers can invite employees by Gmail, track availability, generate and assign schedules, review publish warnings, publish schedules, approve coverage/swaps, preview notifications, export reports, and log UAT issues.
- The test accounts are `m.kodithuwakku803@gmail.com` as manager/floor staff, plus `kodithuw@ualberta.ca`, `m.kodithuwakku.hockey@gmail.com`, and `bobby.cazby@gmail.com` as employees. A clean reset retains m.kodithuwakku803@gmail.com and a.t.morris03@gmail.com as managers and schedulable staff. Other employees must be invited; the workspace has no shifts or history and suggests future period dates from the real Edmonton reset date.
- The app has light/dark mode saved per test identity and a Men Are From Mars visual theme.
- Reported UAT issues and software-impacting notification failures should alert the owner email, currently `m.kodithuwakku803@gmail.com`.
- The future multi-store direction is documented, but the active test build is intentionally single-store.

## Current Architecture

- `src/components/the-schedule-app.tsx` is the main interactive MVP surface. Most current UI and test-mode workflow behavior lives here.
- `src/lib/demo-data.ts` holds seeded business data, scheduling helpers, availability conflict logic, hours calculations, and notification/log types.
- `src/lib/test-state-shared.ts` defines the persisted JSON test-state contract used by the client and API route.
- `src/lib/test-state.ts` normalizes the JSON-backed test-state payload.
- `src/lib/guided-uat.ts` defines the ordered, click-by-click normal schedule journey shown first in Test Plan, including progression into the next schedule.
- `src/lib/uat-checklist.ts` defines the 119-flow advanced production UAT plan and validates persisted manual results; guided steps reuse matching advanced IDs.
- `src/lib/schedule-progression.ts` creates semi-monthly schedule periods (days 1-15, then day 16 through month-end), advances the shared manager-controlled UAT date, and keeps bounded six-period publication history.
- `src/lib/uat-reset.ts` performs the manager-only clean-run reset, clears OAuth/session and UAT artifacts, retains both default managers, removes all employee memberships and orphaned users, and creates a new run identifier.
- `src/lib/auth.ts` configures Google/Auth.js and permits verified Google identities to link to pre-seeded or invited user records on first login.
- `src/lib/access.ts` resolves the signed-in Google account to an active Neon store membership.
- `src/lib/workspace-state.ts` persists and role-filters the shared schedule workspace in Neon.
- `src/lib/workspace-backup.ts` keeps one overwritten, SHA-256-verified workspace snapshot per store and performs guarded restores with stale-tab invalidation.
- `src/app/api/test-state/route.ts` requires authentication, allows managers full writes, and sanitizes employee writes to their own permitted workflow data.
- `src/app/api/notifications/test-email/route.ts` handles test notification sends/logging.
- `src/app/api/cron/schedule-rollout/route.ts` is the `CRON_SECRET`-protected daily Vercel job that opens due schedule windows on the real clock, overwrites protected snapshots, and sends availability reminders starting three Edmonton calendar days before release with catch-up through the deadline.
- `src/app/api/schedule/publish/route.ts` is the manager-only publication path that persists publication and sends one consolidated schedule email per active member.
- `src/lib/schedule-rollout.ts` contains pure Edmonton date, recipient, consolidation, and retry-deduplication planning logic.
- `src/lib/schedule-notifications.ts` connects rollout plans to Prisma notification claims and Resend delivery.
- `src/app/api/invites/route.ts` creates production invite records and sends invite emails.
- `src/app/api/invites/accept/route.ts` lets invited employees accept a token after Google sign-in.
- `src/lib/email.ts` wraps email delivery and defines the owner alert email fallback. Without `RESEND_API_KEY`, notifications safely return queued/logged behavior.
- `src/lib/app-url.ts` centralizes the public app URL used in invite links.
- `prisma/schema.prisma` contains the production-facing data model, including Store and StoreMembership for future multi-store expansion.
- `StoreWorkspaceState` is the current hosted shared-state bridge while schedule workflows are moved into normalized Prisma models.
- `public/men-are-from-mars-logo.png` is the current store logo asset.
- `docs/LAUNCH_VERIFICATION.md` lists the current release gates and evidence needed. The owner confirmed the hosted configuration/email/cron/multi-device/restore checks on September 8. The owner clarified that the published September schedule was test data and requested a blank slate for real employee onboarding. A live clean reset was completed September 8 at 21:18 UTC, preserving a verified pre-reset backup. Workspace version 175 contains only the two default managers, an empty September 15–30 draft, no shifts/history/availability/invitations, and the real clock. Three old test employee users were removed. Do not restore or repopulate the test schedule; invite real employees and build the actual schedule.
- `README.md` is the user-facing project overview and setup guide.
- `PRODUCTION_SETUP.md` is the hosted UAT checklist and manager domain/payment handoff.
- `docs/README.md` is the documentation index. Its architecture, API, user, UAT, and operations guides are the maintained project reference and should be updated with relevant behavior changes.

## Local Commands

```bash
npm run dev
npm test
npm run lint
npm run typecheck
npm run build
```

The dev app usually runs at `http://127.0.0.1:3000`. If `npm run build` leaves the dev server returning 500s, stop the dev server, clear `.next`, and restart `npm run dev -- --hostname 127.0.0.1 --port 3000`.

Starting the development server does not reset Neon. Use the manager-only `Test Plan` clean-run control only when a deliberately destructive first-login UAT restart is required; development scenario presets remain available for non-destructive local setup.

## UAT Flow To Preserve

The app should start before schedule release so the manager can test the whole cycle:

1. Manager sends live invitations to every employee (including UAlberta when testing); each employee accepts from email with the matching Google account.
2. Employee submits unavailable days, or submits no unavailable days.
3. Manager checks availability status and missing-submission highlights.
4. Manager generates a draft schedule.
5. Manager assigns employees from the Sunday-start calendar builder.
6. Manager reviews publish confirmation, warnings, employee notifications, and hours snapshot.
7. Manager publishes.
8. Employees review their shifts and team calendar.
9. Coverage requests and swaps can be tested after publishing.
10. UAT issues can be logged, resolved/reopened, and exported.

Authentication rules to preserve:

- Every page visit requires Google sign-in and an active `User` plus active `StoreMembership`.
- Employees are bound to the profile matching their signed-in email and cannot switch identities.
- Managers can use manager tools and their own employee view, but cannot impersonate another employee.
- Manager permissions must be checked again in route handlers; hiding a control is not sufficient authorization.

Important UX expectations from the user:

- The calendar must look like a real calendar, with weeks starting on Sunday.
- Names in calendar cells should not be cut off.
- The UI should feel modern, spacious, and not tiny or cluttered.
- Roles should remain simple: manager or employee only. Do not add store job roles.
- Managers can work floor shifts. Keep manager/employee as access roles, but active managers must be schedulable and able to use the employee view for their own availability, shifts, coverage, and swaps.
- Employees who have not submitted availability should have a visible highlighted notification/prompt.
- Dark mode should be personal preference, not a global store toggle.

## Current Test Features

- Test-mode scenario buttons: Fresh pre-release, Availability submitted, Draft generated, Published.
- Server-backed test persistence through `/api/test-state`, without browser workspace caching; legacy caches are cleared and failed authenticated reads never use a cache fallback.
- Shared workspace state revalidates whenever a browser tab becomes active, and active manager sessions check revisions every thirty seconds and employee sessions every sixty seconds, pausing after five minutes without interaction so employee submissions appear without a manual resubmission or page reload. Client saves are debounced and serialized. Every write requires a matching workspaceVersion and uatRunId; conflicts pause saving and offer download/reload recovery. Employee GET and PUT responses are allowlisted, and cached state never substitutes for a failed authenticated read.
- Production-visible guided full schedule run followed by a 119-flow advanced manager UAT plan, with shared manual status tracking, filtering, and CSV/JSON export.
- Manager-only day progression can archive a published period, open the next draft, advance or jump to the reminder date, run real deduplicated reminder delivery, and repeat after the next publication.
- One bounded Neon schedule backup per store, overwritten daily or on demand, automatically refreshed before destructive resets, and restorable by an active manager.
- Every successful workspace save refreshes the same backup row; the cron covers idle days, while same-day manual and `pre_reset` snapshots are preserved from automatic save overwrites.
- Manager-only clean-run reset for first-login retesting, guarded by typed confirmation and stale-run write rejection. It removes every employee membership and orphaned employee user from Neon, leaving both default managers. There are no shifts, employee records, requests, or schedule history. Suggested schedule dates use the real reset date, without creating a normalized schedule period.
- UAT issue tracker and exports.
- Notification preview center and notification log.
- Owner alerts for reported UAT issues, notification delivery failures, and notification API outages.
- Publish confirmation screen before final publish.
- Phone-optimized Google sign-in and an employee-only layout below 768px with a compact account header, fixed bottom navigation, touch-sized shift actions, and a vertical team agenda. Manager tools and the existing desktop employee/calendar views remain desktop layouts. The signed-out desktop landing page uses a non-personalized feature overview and explicitly says real schedule data appears only after sign-in.
- Database-deduplicated availability reminder emails three days before release.
- Consolidated schedule publication emails with Resend provider IDs and failure reasons in `NotificationLog`.
- Invitation email actions open the regular application sign-in page in a fresh browser context and preserve the token acceptance route as the same-origin Google callback for reliable mobile handoff.
- Managers can correct the name or email on a pending invitation and resend it; resending replaces the token, renews the 14-day expiry, logs delivery, and is unavailable after acceptance.
- Schedule auto-complete assigns an employee at most once per day. Unfillable slots, duplicate same-day assignments, availability conflicts, and invalid time ranges are blocking errors; manual cover resolves an otherwise unfillable slot, and the publication API independently enforces the same rules.

## Future Expansion Notes

Multi-store support is planned but not active yet. When it is added:

- Keep stores, employees, memberships, periods, shifts, availability, notifications, and reports scoped by store.
- One Gmail account may belong to multiple stores through memberships.
- Add a manager store switcher.
- Add store-specific branding while keeping light/dark mode personal.
- Replace or reshape the single-store JSON test repository before multi-store UAT.

## Default managers

`m.kodithuwakku803@gmail.com` and `a.t.morris03@gmail.com` have manager access and can work shifts using their own employee view. `src/lib/default-managers.ts` defines the accounts retained by clean resets. Owner alerts continue using the original owner email.

## Real employee onboarding baseline

The September 8 clean reset cleared all test sessions and Google account links, so both managers sign in again. The empty September 15–30 draft opens availability September 8, deadline September 12, planned publication September 14. No schedule has been published. Existing pre-reset tabs cannot save over the new run. Do not reset again once real invitations or scheduling begin unless the user requests it.

## Production schedule lifecycle

- `src/lib/schedule-lifecycle.ts` runs before daily reminders. It snapshots and atomically opens the next draft on its availability opening date, retaining ongoing published shifts and requests.
- October 1–15 opens September 23; reminder September 27, availability deadline September 28, planned manager publication September 30. October 16–31 opens October 8 if the previous period is published.
- Automatic rollover never assigns or publishes shifts and never discards an unfinished draft. Keep `dayProgression.enabled` false in production.
- Employees see published windows while the manager prepares a later draft. Coverage/swaps update the appropriate historical or current publication. Availability counts and edits belong to the work period; older submissions remain for ongoing shift validation.
- Local suite: 64 passing tests, including real-clock transitions, repeated/missed cron invocations, preserved September workflows, distinct October notification keys, shift-specific availability, and draft email suppression. Browser checks use isolated mocked persistence.

## September 11 period boundary correction

- Scheduling periods now cover days 1–15 and 16–month-end, including February and leap years. The production lifecycle and UAT progression use the same corrected generator.
- The live September draft was corrected at 21:07 UTC from September 15–30 to September 16–30, workspace version 501 → 502. Its existing ID `period_20260915_20260930` intentionally remains unchanged so all availability references remain valid. Do not rename that ID to match the corrected start date.
- All 5 submitted availability records (including any September 15 entries), saved availability drafts, 7 workspace people, 5 invitation records, acceptance records, and all 36 remaining shifts/assignments/edited times were preserved. Two draft shifts on September 15 were removed from the active draft and retained in the backup. No emails, reset, seed, schema migration, or restore were run.
- Preserve the manager's existing collection/publication dates: availability opened September 7, deadline September 13, planned release September 15. These differ from the original September 8 reset baseline described above.
- The explicit repair script is `scripts/correct-schedule-period.ts`; dry run is the default. Applying requires the store, period ID and expected workspace version, saves a manual backup atomically, and rejects concurrent changes. It leaves published/history periods unchanged. It is not run automatically at build, startup, or on reads.
- Recovery: Neon snapshot creation hit the plan's snapshot limit, so the September 10 full Neon snapshot was preserved. A checksum-verified, mode-0600 export of all 20 application tables was saved outside the repo at `/Users/mkodi/.codex/backups/the-schedule/2026-09-11-period-boundary-before.json` (SHA-256 `01e5ba09cb22c8d81e84abfee9513b940a456d1d864b5c54c969d531018e4564`). The protected manual Neon workspace backup contains version 501 with all 38 original shifts and checksum `8a4898eb3668e4b3700a8aa97683b0de1447a41ac92e01b3595c37dad08090db`.
- Validation: 69 automated tests, lint, typecheck and production build passed with an unreachable test database and disabled email. Regression coverage includes 96 consecutive periods across four years, leap February, availability linkage, retained edits and rejection of stale pre-correction versions.

## Next Likely Work

### September 10 bug fixes

- Real employees have now been invited and some have submitted availability. Preserve all live accounts, invitations, and workspace data; do not reset or reseed.
- Shift-specific availability matches the selected shift's submitted start/end times, allowing other overlapping templates (Open/Mid/Close and Sunday). Custom time ranges still use overlap and full-day entries still block the whole day. Existing submissions work without a migration or resubmission.
- Draft assignment/unassignment/removal/time changes do not create notifications or send emails. The shared `shift-notification-policy.ts` is applied in the client and notification API, including old open tabs. Publishing still sends consolidated emails; published shift-change emails remain enabled.
- Regression tests cover all template pairs, custom/full-day restrictions, unchanged submitted data, auto-assignment/publication validation, and the real notification route with mocked authentication, database, and email dependencies.
- Validation: 64 tests, lint, typecheck, and production build passed again before the user-authorized commit/push/deployment. Tests/build used an unreachable local database URL and disabled email credentials.
- Production release protection: full Neon snapshot `snap-dawn-cherry-a6za6t20` (`pre-shift-fixes-2026-09-10`) was created and listed successfully on September 10 at 23:41:42 UTC, from production branch `br-rough-sound-a6svpd1g` in project `restless-bar-72431784`. This includes accounts and invitations as well as workspace data. The read-only pre-deploy baseline was workspace version 399, 7 workspace people, 3 availability submissions, and 5 invitation records. No reset, seed, migration, or restore is part of this release.

Before broader real-user UAT:

- Monitor the September 23 automatic opening and September 27 reminder using the owner-confirmed production cron configuration.
- Version-checked saves now reject stale snapshots atomically. Normalized transactional operations remain a future improvement to reduce conflicts; verify the new conflict/download/reload flow across devices before launch.
- Add browser-level authentication tests for signed-out, uninvited, inactive, employee, and manager accounts; the current unit suite covers employee state-write authorization.
- Add manager-controlled activate/deactivate and promote/demote controls backed by `StoreMembership`, with audit logging and protection against removing the final active manager.
- Complete hosted mobile UAT for the employee dashboard, availability, team agenda, coverage, and swaps on a real phone.
- Complete hosted invite, login, availability, schedule, coverage, and swap UAT across manager and employee devices.

## September 28 availability and coverage corrections

- Availability checks now require and match `shift.schedulePeriodId` as well as employee ID. Retained September submissions no longer shadow October availability. The shared helper governs manual/automatic assignment, coverage/swaps, and publication validation. Shift-specific exact-time matching, custom overlap, and full-day semantics are unchanged. No migration or resubmission is needed; existing conflicting assignments are flagged, not rewritten.
- `src/lib/coverage-policy.ts` makes only open/offered coverage block a new request. The new assigned employee can reopen coverage after approval on desktop and mobile, while completed request history is retained. Employee writes also reject duplicate active requests. Coverage approvals reject requests whose requester no longer owns the shift.
- Managers can use Dashboard → Published schedules → **Correct who worked a past shift** for dates before today. `src/lib/worked-shift-correction.ts` preserves original published assignments and other period data, records the actor/reason, closes pending requests involving the corrected shift, and leaves completed request history intact. Corrections use existing version-checked persistence and send no emails. Actual-work corrections intentionally bypass planning availability/daily-assignment restrictions.
- Reports now select a current or historical period, and CSV exports use that selected period.
- Read-only pre-release export: `/Users/mkodi/.codex/backups/the-schedule/2026-09-28-scheduling-fixes-before.json`, mode 0600, SHA-256 `515f77a46ec5226d1c3e062cc74ded1e6754788dbf379e2da8d44f099589ebeb`. Exported 21 public tables in one repeatable-read, read-only transaction. Workspace version 696: 7 people, 35 October draft shifts, 13 availability submissions (7 September, 6 October), one historical schedule. New checks find one existing availability conflict; manager must resolve it. No live schedule correction, migration, reset, seed, or restore is part of this release.
- Validation: 75 automated tests, lint, typecheck, and production build pass with unreachable database and disabled email credentials. Regression coverage includes the actual publication route, mixed-period submission order, repeated coverage, duplicate prevention, historical/current worked corrections, original hours, role restrictions, and preservation of unrelated data.
- Isolated browser verification passed for the October unavailable assignment button, persisted historical correction and September report totals, desktop/mobile repeat coverage, employee exclusion from manager correction controls, and no browser errors. Browser harness and screenshots are outside the repository at `/tmp/the-schedule-regression`; all saves/emails were mocked.

## September 30 completed times and holiday mall hours

- Dashboard → Published schedules → **Correct a completed shift** now records actual start/end times as well as the employee, for current or historical published periods. Time-only corrections preserve manual cover; original times remain available in reports/CSV, repeated corrections retain the baseline, and invalid time ranges are rejected. Existing audit, pending-request cleanup, and no-email behavior remain.
- Managers can select the gray mall-hours range below a published calendar date to change opening/closing times for that date or restore regular hours. `SchedulePeriod.mallHoursOverrides` persists with the publication through rollover; `src/lib/schedule-hours.ts` resolves defaults, validates updates and adds audit entries. Shift times remain independent. Employee desktop/mobile calendars and image/PDF exports use the overridden hours. Employee state writes cannot change overrides.
- Validation: 80 tests, lint, typecheck, and production build passed. Isolated browser verification exercised actual-time corrections, saved holiday hours, employee desktop/mobile rendering, permission hiding, and no browser errors. Harness and screenshots are outside the repository at `/tmp/the-schedule-regression`; persistence and email were mocked. No live data migration/reset/seed was required.

## November 12 former-employee roster removal

- An employee was deactivated by owner request in production: User, StoreMembership, and workspace person are inactive, and sessions expired. Workspace version 1441 → 1442; the database AuditLog preserves the pre-change workspace. Draft shifts, published history, and all other people were verified unchanged. Do not reactivate inactive profiles through old invitation notifications or restore the earlier roster.
- Inactive people are hidden from Employees, availability, assignment choices, account activity, and email logs. The inactive status takes precedence over old invitations or acceptances. Publication independently rejects inactive assignments.
- Keep inactive workspace profiles for historical identity and hours. Employee responses omit those profiles but retain their names on published shifts. Reports/CSV retain both original published and actual worked hours, including reassigned historical shifts. Completed-shift corrections list a former employee only when already recorded as that shift's original or actual assignee.
- Validation: 82 automated tests pass; lint, typecheck and production build pass with unreachable database and disabled email. Isolated browser checks cover the employee directory, assignment picker, current/historical hours, old invitation hiding, and employee team-calendar history. Harness lives outside the repository at `/tmp/the-schedule-roster-check`; persistence and email are mocked. No schema change or further live data mutation is required.


## November 18 network-transfer reduction

- Browser refreshes use `GET /api/test-state?view=compact` with `X-Workspace-Revision`. Authentication/membership and a small database revision query run first; an unchanged authorized view returns `204` without fetching workspace JSON. Tokens include run, role, user, employee membership roster, view options and the effective Edmonton date.
- Active managers check every 30 seconds; employees every 60 seconds. Hidden/offline tabs pause, visible tabs pause after five minutes without interaction, and returning/interacting resumes checking. Focus/visibility events are coalesced; transient errors use bounded backoff. No workspace browser cache was added.
- PostgreSQL projects compact reads before data leaves Neon: six recent audit entries, recent plus operational invitation/current-period email records, and ongoing/future schedules or schedules referenced by pending requests. The UI loads full activity/email history and older retained schedules only on request. Existing six-period archival retention is unchanged; no stored records are removed by this change.
- Compact manager PUTs send `X-Workspace-View: compact`. The server merges loaded audit/notification/archive records by ID into the current full state before version-checked persistence, so unloaded history cannot be erased. Employee writes still use the existing allowlist. Full responses and old clients remain supported.
- Every successful save still refreshes the backup, subject to the existing same-day manual/pre-reset protection. Backup metadata checks and upsert responses select metadata only; the snapshot/checksum/restore content remains complete.
- Added embedded PostgreSQL (`@electric-sql/pglite`, dev-only) API/SQL regression coverage and deterministic polling lifecycle tests. Validation: 84 tests, lint, typecheck, production build; isolated browser checks cover manager reports/logs, no echo saves, hidden history preservation, idle/resume, remote updates and mobile employee history. Harness: `/tmp/theschedule-egress-check`, with real API handlers and an embedded fixture database, no live email/auth/database calls.
- Production rollout was explicitly authorized on November 18 via the existing `main` → Vercel Git deployment workflow. Verify the deployment commit/status before assuming it is live. Reload existing tabs after rollout; old already-open clients retain their previous polling behavior. No production data, schema or plan changes are required.


## December 10 builder holiday hours

- Builder and the active draft dashboard now expose the same per-date mall-hours pencil as published calendars. `Holiday / closed` persists as `{ closed: true }` in `SchedulePeriod.mallHoursOverrides`, removes only that date’s draft shifts, hides add-shift actions, and prevents moving shifts onto the closed day. Restoring regular hours reopens the date without recreating deleted assignments.
- `src/lib/mall-hours.ts` owns regular hours, date/override validation, holiday resolution, the existing 15-minute opening/closing work allowance, and fitting templates to special hours. Newly generated/added shifts preserve template positions and overlap proportionally across the revised day, with quarter-hour interior boundaries; shift lengths can change. Existing shifts retain times and assignments and are flagged for manual review if outside revised hours.
- Builder and the publication API enforce identical per-date bounds, including manual cover, closed dates, invalid dates and malformed overrides. Auto-complete skips slots outside date hours and checks fitted shift times against existing availability semantics. A period with every date explicitly closed may be published without shifts. Published actual-work corrections remain independent of planning bounds.
- Overrides survive normalization, publication, historical retention, desktop/mobile calendars and image/PDF exports. Employee writes retain the existing allowlist and cannot alter hours. No schema migration, live data update, reset or seed is needed.
- Validation: 90 automated tests pass, including the actual publication API and embedded PostgreSQL compact-save/backup preservation of closure and custom-hour values. Lint, typecheck and production build pass with an unreachable database and disabled email. Isolated browser checks passed for draft pencils, Christmas closure/removal, Boxing Day persistence and reload, publication blocking, fitted new shifts, and mobile employee labels/permission hiding, with zero browser errors or email calls. Harness and screenshots: `/tmp/the-schedule-holiday-check`; no production data changed.


## December 10 production release and manager promotion

- Holiday-hours fix committed as `16147743ddee89af83d9ab21e679a4332806e4da` and deployed successfully through `main` to the production project `the-schedule`, deployment `dpl_EyftBjVEerWyNuXothyNDHKiBFB9`. Canonical domain: `https://mafm-schedule.vercel.app`.
- An owner-authorized active member promotion updated the account, store membership and matching workspace profile to manager in one audited serializable transaction. Workspace version 1967 → 1968; all 46 draft shifts and every unrelated workspace field were preserved. A protected manual backup retains version 1967. Server authorization reads membership roles live; the promoted member must reload for manager navigation.
- `scripts/promote-store-manager.ts` is a database-authenticated, dry-run-by-default administrative utility. It requires explicit store/member/actor arguments and `--apply --expected-version N` for mutation, rejects inactive members or a nonmanager actor, saves a pre-change backup, synchronizes the three roles, audits and verifies preservation. It is idempotent and adds no account-specific grant to application code. The two default managers retained by clean resets are unchanged.


## December 10 compact builder error list

- The builder's `Schedule Errors` panel shows three or fewer issues in full. More than three use a native keyboard-accessible disclosure, collapsed by default with the total count and Show/Hide errors controls. Expanded long lists scroll within a bounded height. Crossing down to three issues automatically shows the remaining list; error selection still opens the relevant shift. Publish validation and the final publication review are unchanged.
- Validation: 90 automated tests, lint, typecheck and production build pass. Isolated browser checks cover 0/1/3/4/40 issues, default collapse, Show/Hide and keyboard controls, bounded scrolling, error-to-shift selection, both threshold transitions, and no browser errors or workspace writes from toggling. Harness/screenshots: `/tmp/the-schedule-holiday-check/error-list.cjs` and `errors-collapsed.png`. This is a display-only change with no schema or production data updates.


## December 10 employee timing, account menu and approved dark mode

- `src/lib/shift-timing.ts` compares shift wall times in the store’s Edmonton timezone, including same-day start/end boundaries and the shared UAT date. Desktop/mobile dashboards and the mobile next-shift hero now include only future starts. My Shifts keeps the period’s shifts with Upcoming, In progress and Past shift labels; past shifts have no new coverage button. No assignments or worked hours are rewritten.
- The mobile account menu closes on outside pointer/click/focus, Escape (restoring trigger focus), and action selection. A click inside account information leaves it open; clicking outside can still activate the underlying control.
- Approved dark palette uses slate/blue surfaces, silver text, muted blue text accents and darker filled controls. Fill and text tokens are separate so white-on-blue actions stay readable. The mobile header uses the theme surface rather than a translucent fixed white background. Light-mode brand values remain unchanged.
- The user approved the dark-mode previews on December 10 and explicitly authorized pushing and deploying all three fixes to production. Previews are saved under `/Users/mkodi/.codex/visualizations/2026/12/10/01a26217-3f20-7ca2-8220-aa5f8790bd3c/`.
- Browser testing found a real ICU timezone-data mismatch: Alberta adopted permanent UTC-6 Alberta Time on November 1, 2026 (official guidance: https://www.alberta.ca/albertas-new-time-system-abt). `src/lib/store-time.ts` resolves Edmonton to an established UTC-6 zone after the old fall-back instant, preserving historical DST and other zones. Both `dateInTimeZone` and the shift clock use it, so server/client dates and status boundaries agree even on older runtimes. No stored timestamps or schedule data are changed.
- Final validation: 96 automated tests, lint, type checking and production build pass. Isolated desktop/mobile browser checks passed for future-only dashboards, same-day status transitions, past coverage-action hiding, outside tap/navigation/Escape menu dismissal, inside-menu clicks, personal theme toggles, all-past empty states, and no browser errors or workspace writes from read-only interactions. Previews: `the-schedule-dark-mode-mobile.png`, `the-schedule-dark-mode-desktop.png`, `the-schedule-dark-mode-shifts.png`, and the light-mode comparison in the visualization directory above. Browser harness: `/tmp/the-schedule-holiday-check/employee-ux.cjs`. Main text/accent/filled-action palette contrast checks are 13.62:1, 7.55:1 and 8.1:1 respectively. Validation used fixture data with mocked persistence/email; no production data or schema changes are part of this release.
