import type { MallHours } from "@/lib/mall-hours";
import { dateInSchedulePeriod, mallHoursForDate, validateMallHours } from "@/lib/mall-hours";
import { publishedScheduleWindows } from "@/lib/schedule-progression";
import type { StoredTestState } from "@/lib/test-state-shared";
export { mallHoursForDate, validTimeRange } from "@/lib/mall-hours";

type HoursState = Pick<StoredTestState, "period" | "shifts" | "scheduleHistory" | "people" | "auditLog">;

type MallHoursUpdate = {
  periodId: string; date: string; hours: MallHours | null;
  actorId: string; now: string; auditId: string;
};

export function updateMallHours<T extends HoursState>(state: T, input: MallHoursUpdate): T {
  const actor = state.people.find((person) => person.id === input.actorId);
  if (!actor?.active || actor.role !== "manager") throw new Error("Only managers can edit mall hours.");
  const period = state.period.id === input.periodId ? state.period :
    publishedScheduleWindows(state).find((entry) => entry.period.id === input.periodId)?.period;
  if (!period || !dateInSchedulePeriod(period, input.date)) {
    throw new Error("Select a date in this schedule.");
  }
  if (input.hours) validateMallHours(input.hours);
  const before = mallHoursForDate(period, input.date);
  const overrides = { ...period.mallHoursOverrides };
  if (input.hours) overrides[input.date] = input.hours.closed ? { closed: true } : { openTime: input.hours.openTime, closeTime: input.hours.closeTime };
  else delete overrides[input.date];
  const updated = { ...period, mallHoursOverrides: overrides };
  const after = mallHoursForDate(updated, input.date);
  const shifts = period.status === "draft" && after.closed
    ? state.shifts.filter((shift) => shift.schedulePeriodId !== period.id || shift.date !== input.date)
    : state.shifts;
  if (JSON.stringify(overrides) === JSON.stringify(period.mallHoursOverrides ?? {}) && shifts.length === state.shifts.length) return state;
  const label = (hours: MallHours) => hours.closed ? "Holiday / closed" : `${hours.openTime}-${hours.closeTime}`;
  return {
    ...state,
    period: state.period.id === updated.id ? updated : state.period,
    shifts,
    scheduleHistory: state.scheduleHistory.map((entry) => entry.period.id === updated.id ? { ...entry, period: updated } : entry),
    auditLog: [{ id: input.auditId, actorId: input.actorId, action: "mall_hours_updated", entityType: "SchedulePeriod", entityId: updated.id,
      summary: `${input.date}: mall hours changed from ${label(before)} to ${label(after)}${input.hours ? "" : " (regular hours restored)"}.${shifts.length !== state.shifts.length ? ` Removed ${state.shifts.length - shifts.length} draft shifts.` : ""}`, createdAt: input.now }, ...state.auditLog]
  };
}

export function updatePublishedMallHours<T extends HoursState>(state: T, input: MallHoursUpdate): T {
  if (!publishedScheduleWindows(state).some((entry) => entry.period.id === input.periodId && dateInSchedulePeriod(entry.period, input.date))) {
    throw new Error("Select a date in a published schedule.");
  }
  return updateMallHours(state, input);
}
