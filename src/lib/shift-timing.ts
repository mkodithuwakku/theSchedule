import type { Shift } from "@/lib/demo-data";
import { storeTimeZoneForDate } from "@/lib/store-time";

export type ShiftTimeStatus = "upcoming" | "in_progress" | "past";

/** Compare schedule wall times in the store's timezone, never the device's timezone. */
export function scheduleLocalMinute(now: Date, timeZone: string, dateOverride?: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: storeTimeZoneForDate(now, timeZone), year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)!.value;
  const date = dateOverride ?? `${part("year")}-${part("month")}-${part("day")}`;
  return `${date}T${part("hour")}:${part("minute")}`;
}

export function shiftTimeStatus(shift: Pick<Shift, "date" | "startTime" | "endTime">, localMinute: string): ShiftTimeStatus {
  if (`${shift.date}T${shift.endTime}` <= localMinute) return "past";
  if (`${shift.date}T${shift.startTime}` <= localMinute) return "in_progress";
  return "upcoming";
}
