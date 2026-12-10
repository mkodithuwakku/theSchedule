import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultTestState, normalizeTestState } from "@/lib/test-state";
import { mallHoursForDate, updateMallHours, updatePublishedMallHours } from "@/lib/schedule-hours";
import { generateDefaultShifts } from "@/lib/demo-data";
import { autoAssignDraftShifts, getScheduleBlockingIssues } from "@/lib/schedule-builder";
import { shiftMallHoursError, validateMallHoursOverrides, type MallHours } from "@/lib/mall-hours";
import { openDueScheduleCycle, publishedScheduleWindows } from "@/lib/schedule-progression";
import { authorizeEmployeeStateUpdate } from "@/lib/workspace-state";

function fixture(archived = false) {
  let state = createDefaultTestState();
  state.period.status = "published";
  const manager = state.people.find((person) => person.role === "manager")!;
  const employee = state.people.find((person) => person.role === "employee")!;
  const input = { periodId: state.period.id, date: state.period.startDate, hours: { openTime: "11:00", closeTime: "17:00" }, actorId: manager.id, now: "2026-09-28T18:00:00Z", auditId: "hours" };
  if (archived) state = openDueScheduleCycle(state, new Date(input.now));
  return { state, input, employee };
}

test("published mall hours are date-specific, persisted, audited and manager-only for current and historical periods", () => {
  for (const archived of [false, true]) {
    const { state, input, employee } = fixture(archived);
    const original = structuredClone(state);
    const result = updatePublishedMallHours(state, input);
    const period = publishedScheduleWindows(result).find((entry) => entry.period.id === input.periodId)!.period;
    assert.deepEqual(mallHoursForDate(period, input.date), input.hours);
    assert.deepEqual(mallHoursForDate(period, "2026-09-17"), mallHoursForDate(publishedScheduleWindows(state)[0].period, "2026-09-17"));
    assert.deepEqual(result.shifts, state.shifts);
    assert.deepEqual(result.notifications, state.notifications);
    assert.deepEqual(result.coverage, state.coverage);
    assert.deepEqual(result.swaps, state.swaps);
    assert.equal(result.auditLog[0].actorId, input.actorId);
    assert.match(result.auditLog[0].summary, /11:00-17:00/);
    assert.deepEqual(state, original);
    if (archived) assert.deepEqual(result.period, state.period);
    assert.equal(updatePublishedMallHours(result, input), result);
    const reloaded = normalizeTestState(JSON.parse(JSON.stringify(result)));
    assert.deepEqual(mallHoursForDate(publishedScheduleWindows(reloaded).find((entry) => entry.period.id === input.periodId)!.period, input.date), input.hours);
    const forged = authorizeEmployeeStateUpdate(state, result, employee.id);
    assert.deepEqual(forged.period, state.period);
    assert.deepEqual(forged.scheduleHistory, state.scheduleHistory);
    const reset = updatePublishedMallHours(result, { ...input, hours: null });
    assert.deepEqual(mallHoursForDate(publishedScheduleWindows(reset).find((entry) => entry.period.id === input.periodId)!.period, input.date), mallHoursForDate(publishedScheduleWindows(state)[0].period, input.date));
  }
});

test("mall hours survive rollover without leaking into the new draft", () => {
  const { state, input } = fixture();
  const result = openDueScheduleCycle(updatePublishedMallHours(state, input), new Date(input.now));
  assert.equal(result.period.mallHoursOverrides, undefined);
  assert.deepEqual(result.scheduleHistory[0].period.mallHoursOverrides?.[input.date], input.hours);
});

test("mall hours reject unauthorized users, drafts, invalid dates and invalid times", () => {
  const { state, input, employee } = fixture();
  assert.throws(() => updatePublishedMallHours(state, { ...input, actorId: employee.id }), /Only managers/);
  for (const date of ["2026-09-01", "2026-09-31", "invalid"]) assert.throws(() => updatePublishedMallHours(state, { ...input, date }), /published schedule/);
  assert.throws(() => updatePublishedMallHours({ ...state, period: { ...state.period, status: "draft" } }, input), /published schedule/);
  for (const [openTime, closeTime] of [["", "17:00"], ["25:00", "26:00"], ["17:00", "11:00"], ["11:00", "11:00"]]) {
    assert.throws(() => updatePublishedMallHours(state, { ...input, hours: { openTime, closeTime } }), /valid mall hours/);
  }
});

function decemberFixture() {
  const state = createDefaultTestState();
  state.period = { ...state.period, id: "december", startDate: "2026-12-16", endDate: "2026-12-31", status: "draft" };
  state.shifts = generateDefaultShifts(state.period);
  const input = { periodId: state.period.id, date: "2026-12-25", hours: { closed: true } as MallHours,
    actorId: state.people.find((person) => person.role === "manager")!.id, now: "2026-12-10T18:00:00Z", auditId: "holiday" };
  return { state, input };
}

test("closing Christmas removes only that draft day's shifts, persists and cannot be changed by employees", () => {
  const { state, input } = decemberFixture();
  const original = structuredClone(state);
  const result = updateMallHours(state, input);
  assert(state.shifts.some((shift) => shift.date === input.date));
  assert(!result.shifts.some((shift) => shift.date === input.date));
  assert.deepEqual(result.shifts, state.shifts.filter((shift) => shift.date !== input.date));
  assert.deepEqual(result.scheduleHistory, state.scheduleHistory);
  assert.deepEqual(result.notifications, state.notifications);
  assert.deepEqual(result.availability, state.availability);
  assert.deepEqual(state, original);
  assert.match(result.auditLog[0].summary, /Holiday \/ closed.*Removed 3 draft shifts/);
  const reloaded = normalizeTestState(JSON.parse(JSON.stringify(result)));
  assert.deepEqual(mallHoursForDate(reloaded.period, input.date), { closed: true });
  assert(!generateDefaultShifts(reloaded.period).some((shift) => shift.date === input.date));
  const employee = state.people.find((person) => person.role === "employee")!;
  assert.throws(() => updateMallHours(state, { ...input, actorId: employee.id }), /Only managers/);
  const forged = authorizeEmployeeStateUpdate(state, result, employee.id);
  assert.deepEqual(forged.period, state.period);
  assert.deepEqual(forged.shifts, state.shifts);
  const reopened = updateMallHours(reloaded, { ...input, hours: null });
  assert(!mallHoursForDate(reopened.period, input.date).closed);
  assert(generateDefaultShifts(reopened.period).some((shift) => shift.date === input.date));
  // Reopening never silently recreates deleted assignments.
  assert.deepEqual(reopened.shifts, reloaded.shifts);
});

test("Boxing Day generation fits shortened, extended, and non-quarter-hour mall hours", () => {
  const { state, input } = decemberFixture();
  for (const [openTime, closeTime] of [["08:00", "23:00"], ["12:00", "16:00"], ["09:50", "17:20"], ["00:00", "23:59"]]) {
    const result = updateMallHours(state, { ...input, date: "2026-12-26", hours: { openTime, closeTime } });
    assert.deepEqual(result.shifts, state.shifts);
    const generated = generateDefaultShifts(result.period);
    const boxingDay = generated.filter((shift) => shift.date === "2026-12-26");
    assert.equal(boxingDay.length, 3);
    for (const shift of boxingDay) assert.equal(shiftMallHoursError(result.period, shift), null);
    assert.equal(boxingDay[0].startTime, openTime === "00:00" ? "00:00" : openTime === "08:00" ? "07:45" : openTime === "12:00" ? "11:45" : "09:35");
    assert.equal(boxingDay.at(-1)?.endTime, closeTime === "23:59" ? "23:59" : closeTime === "23:00" ? "23:15" : closeTime === "16:00" ? "16:15" : "17:35");
    assert.deepEqual(generated.filter((shift) => shift.date !== "2026-12-26"), state.shifts.filter((shift) => shift.date !== "2026-12-26"));
  }
});

test("new hours flag existing shifts, skip invalid auto-assignments and recheck availability on fitted shifts", () => {
  const { state, input } = decemberFixture();
  const result = updateMallHours(state, { ...input, date: "2026-12-26", hours: { openTime: "08:00", closeTime: "16:00" } });
  const oldClosing = state.shifts.find((shift) => shift.date === "2026-12-26" && shift.endTime === "21:15")!;
  assert(getScheduleBlockingIssues([{ ...oldClosing, externalAssigneeName: "Cover" }], [], [], result.period).some((issue) => issue.code === "mall_hours_conflict"));
  assert.equal(autoAssignDraftShifts([oldClosing], state.people, [], () => 0, result.period)[0].employeeId, undefined);
  const opening = generateDefaultShifts(result.period).find((shift) => shift.date === "2026-12-26")!;
  const employee = state.people[0];
  const availability = [{ id: "early", userId: employee.id, schedulePeriodId: result.period.id, submittedAt: input.now,
    unavailable: [{ id: "early", userId: employee.id, date: opening.date, allDay: false, unavailableType: "custom_time_range" as const, startTime: "07:00", endTime: "09:00" }] }];
  assert.equal(autoAssignDraftShifts([opening], [employee], availability, () => 0, result.period)[0].employeeId, undefined);
  assert(getScheduleBlockingIssues([{ ...opening, employeeId: employee.id }], availability, state.people, result.period).some((issue) => issue.code === "availability_conflict"));
  const holiday = updateMallHours(result, input);
  assert.equal(getScheduleBlockingIssues([], [], [], holiday.period).length, 0);
  assert(getScheduleBlockingIssues([{ ...opening, date: input.date, externalAssigneeName: "Cover" }], [], [], holiday.period).some((issue) => issue.code === "mall_hours_conflict"));
});

test("holiday hours survive publication and rollover, with no changes to published work", () => {
  const { state, input } = decemberFixture();
  const closed = updateMallHours(state, input);
  closed.period.status = "published";
  const next = openDueScheduleCycle(closed, new Date("2026-12-31T18:00:00Z"));
  assert.equal(next.period.mallHoursOverrides, undefined);
  assert.deepEqual(next.scheduleHistory[0].period.mallHoursOverrides?.[input.date], { closed: true });
  state.period.status = "published";
  const published = updateMallHours(state, input);
  assert.deepEqual(published.shifts, state.shifts);
});

test("draft hour updates and publication reject invalid override dates and malformed closures", () => {
  const { state, input } = decemberFixture();
  assert.throws(() => updateMallHours(state, { ...input, date: "2026-12-32" }), /date in this schedule/);
  assert.throws(() => updateMallHours(state, { ...input, date: "2027-01-01" }), /date in this schedule/);
  for (const hours of [{ openTime: "20:00", closeTime: "08:00" }, { closed: true, openTime: "10:00", closeTime: "18:00" }, { closed: "yes" }, {}]) {
    assert.throws(() => validateMallHoursOverrides({ ...state.period, mallHoursOverrides: { [input.date]: hours as MallHours } }), /valid mall hours/);
  }
});
