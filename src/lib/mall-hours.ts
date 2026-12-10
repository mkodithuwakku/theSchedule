import type { SchedulePeriod, Shift, StoreHours } from "@/lib/demo-data";

export type MallHours =
  | { openTime: string; closeTime: string; closed?: false }
  | { closed: true; openTime?: never; closeTime?: never };

export const storeHours: StoreHours[] = [
  { dayOfWeek: 1, day: "Monday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 2, day: "Tuesday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 3, day: "Wednesday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 4, day: "Thursday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 5, day: "Friday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 6, day: "Saturday", openTime: "10:00", closeTime: "21:00", label: "Mall hours", active: true },
  { dayOfWeek: 0, day: "Sunday", openTime: "11:00", closeTime: "18:00", label: "Sunday hours", active: true }
];

export const MALL_SHIFT_BUFFER_MINUTES = 15;

export function validTimeRange(start: string, end: string) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  return time.test(start) && time.test(end) && start < end;
}

export function dateInSchedulePeriod(period: SchedulePeriod, date: string) {
  const parsed = new Date(`${date}T12:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date && date >= period.startDate && date <= period.endDate;
}

export function regularMallHoursForDate(date: string) {
  return storeHours.find((hours) => hours.dayOfWeek === new Date(`${date}T12:00:00Z`).getUTCDay())!;
}

export function mallHoursForDate(period: SchedulePeriod, date: string): MallHours {
  return period.mallHoursOverrides?.[date] ?? regularMallHoursForDate(date);
}

export function validateMallHours(hours: MallHours) {
  if (!hours || (hours.closed !== undefined && hours.closed !== false && hours.closed !== true) ||
      (hours.closed ? hours.openTime !== undefined || hours.closeTime !== undefined : !validTimeRange(hours.openTime, hours.closeTime))) {
    throw new Error("Enter valid mall hours with closing time after opening time, or choose Holiday / closed.");
  }
}

export function validateMallHoursOverrides(period: SchedulePeriod) {
  for (const [date, hours] of Object.entries(period.mallHoursOverrides ?? {})) {
    if (!dateInSchedulePeriod(period, date)) throw new Error("Mall hours must belong to a date in this schedule.");
    validateMallHours(hours);
  }
}

export function isEntireScheduleClosed(period: SchedulePeriod) {
  if (!dateInSchedulePeriod(period, period.startDate) || !dateInSchedulePeriod(period, period.endDate)) return false;
  const dayCount = (Date.parse(`${period.endDate}T12:00:00Z`) - Date.parse(`${period.startDate}T12:00:00Z`)) / 86_400_000 + 1;
  return Object.entries(period.mallHoursOverrides ?? {}).filter(([date, hours]) =>
    dateInSchedulePeriod(period, date) && hours.closed
  ).length === dayCount;
}

function minutes(time: string) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

function timeFromMinutes(value: number) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

export function mallShiftBounds(hours: Exclude<MallHours, { closed: true }>) {
  return { start: Math.max(0, minutes(hours.openTime) - MALL_SHIFT_BUFFER_MINUTES),
    end: Math.min(1439, minutes(hours.closeTime) + MALL_SHIFT_BUFFER_MINUTES) };
}

// Fit the template's relative position to this day's hours, keeping opening/closing
// coverage and overlap while rounding interior boundaries to quarter hours.
export function fitShiftToMallHours(period: SchedulePeriod, date: string, template: Pick<Shift, "startTime" | "endTime">) {
  const hours = mallHoursForDate(period, date);
  if (hours.closed) return null;
  if (!period.mallHoursOverrides?.[date]) return { startTime: template.startTime, endTime: template.endTime };
  const regular = mallShiftBounds(regularMallHoursForDate(date));
  const custom = mallShiftBounds(hours);
  const fit = (time: string) => {
    const position = (minutes(time) - regular.start) / (regular.end - regular.start);
    if (position <= 0) return custom.start;
    if (position >= 1) return custom.end;
    const mapped = custom.start + position * (custom.end - custom.start);
    return Math.max(custom.start, Math.min(custom.end, Math.round(mapped / 15) * 15));
  };
  const start = fit(template.startTime);
  const end = fit(template.endTime);
  return start < end ? { startTime: timeFromMinutes(start), endTime: timeFromMinutes(end) } : null;
}

export function shiftMallHoursError(period: SchedulePeriod, shift: Pick<Shift, "date" | "startTime" | "endTime">) {
  if (!dateInSchedulePeriod(period, shift.date)) return "Shift date must be inside this schedule period.";
  const hours = mallHoursForDate(period, shift.date);
  if (hours.closed) return `${shift.date} is Holiday / closed. Remove this shift or reopen the date.`;
  const bounds = mallShiftBounds(hours);
  if (validTimeRange(shift.startTime, shift.endTime) &&
      (minutes(shift.startTime) < bounds.start || minutes(shift.endTime) > bounds.end)) {
    return `${shift.date} shift must fit mall hours ${hours.openTime}-${hours.closeTime}, allowing 15 minutes before opening and after closing.`;
  }
  return null;
}
